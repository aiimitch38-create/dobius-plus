"""Tiny read-only layout/descriptor fixtures, never an application installation."""
from contextlib import contextmanager
import errno
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SPACE = load('layout_capacity_fixture', ROOT / 'scripts/install-space.py')


@unittest.skipUnless(os.name == 'posix', 'Descriptor layout fixtures are POSIX-only')
class InstallLayoutTests(unittest.TestCase):
    def setUp(self):
        temp = ROOT / 'out' / 'install-layout-fixtures'
        temp.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=temp)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.applications = self.root / 'Applications'
        self.applications.mkdir()
        self.destination = self.applications / 'Dobius+.app'
        self.destination.mkdir()
        (self.destination / 'keep').write_bytes(b'installed-fixture')
        self.stage = self.applications / 'Dobius+.new.app'
        self.backup = self.root / 'backups'
        self.backup.mkdir()
        self.rollback = self.backup / 'Dobius+.previous'
        self.rollback.mkdir()
        (self.rollback / 'keep').write_bytes(b'rollback-fixture')
        self.record = self.backup / 'INSTALL-PROVENANCE.json'
        self.record.write_text('{"fixture":true}')
        self.layout = load('install_layout_fixture', ROOT / 'scripts/install-transaction-layout.py')

    def capture(self, **options):
        return self.layout.capture_layout(self.destination, self.backup,
                                          open_directory=SPACE._open_directory, **options)

    def bind(self, receipt, descriptor, **options):
        return self.layout.bind_stage(receipt, descriptor,
                                      open_directory=SPACE._open_directory, **options)

    def verify(self, receipt, **options):
        return self.layout.verify_layout(receipt, open_directory=SPACE._open_directory, **options)

    def test_capture_same_volume_and_json_roundtrip_are_read_only(self):
        receipt = self.capture()
        self.assertEqual(receipt['phase'], 'before-stage')
        self.assertIsNone(receipt['stage'])
        self.assertEqual(receipt['destination']['inode'], self.destination.stat().st_ino)
        self.assertEqual(receipt['backup']['device'], self.applications.stat().st_dev)
        self.assertFalse(receipt['enforcedByInstaller'])
        self.assertFalse(receipt['ownershipVerified'])
        self.assertEqual(self.verify(json.loads(json.dumps(receipt))), receipt)
        self.assertFalse(self.stage.exists())
        self.assertEqual((self.destination / 'keep').read_bytes(), b'installed-fixture')
        self.assertEqual((self.rollback / 'keep').read_bytes(), b'rollback-fixture')

    def test_absent_destination_is_a_first_install_observation(self):
        destination = self.applications / 'First.app'
        receipt = self.layout.capture_layout(destination, self.backup,
                                             open_directory=SPACE._open_directory)
        self.assertIsNone(receipt['destination'])
        self.assertFalse(destination.exists())

    def test_preexisting_stage_refuses_without_deleting_recovery_data(self):
        self.stage.mkdir()
        marker = self.stage / 'previous-bundle'
        marker.write_bytes(b'only-recovery-copy')
        with self.assertRaisesRegex(ValueError, 'stage_exists'):
            self.capture()
        self.assertEqual(marker.read_bytes(), b'only-recovery-copy')
        self.assertTrue(self.record.exists())

    def test_dangling_stage_symlink_is_not_an_absent_stage(self):
        self.stage.symlink_to(self.root / 'missing')
        with self.assertRaisesRegex(ValueError, 'stage_exists'):
            self.capture()
        self.assertTrue(self.stage.is_symlink())

    def test_missing_backup_directory_refuses_without_creating_it(self):
        missing = self.root / 'missing' / 'backups'
        with self.assertRaises((OSError, ValueError)):
            self.layout.capture_layout(self.destination, missing, open_directory=SPACE._open_directory)
        self.assertFalse(missing.parent.exists())

    def test_symlink_backup_and_destination_parent_refuse(self):
        alias = self.root / 'alias'
        alias.symlink_to(self.backup, target_is_directory=True)
        with self.assertRaises((OSError, ValueError)):
            self.layout.capture_layout(self.destination, alias, open_directory=SPACE._open_directory)
        parent = self.root / 'redirected'
        parent.symlink_to(self.applications, target_is_directory=True)
        with self.assertRaises((OSError, ValueError)):
            self.layout.capture_layout(parent / self.destination.name, self.backup,
                                       open_directory=SPACE._open_directory)

    def test_overlap_relative_and_non_app_destination_refuse(self):
        for destination, backup in [(self.destination, self.destination / 'backup'),
                                    (self.destination, self.applications),
                                    (Path('relative.app'), self.backup),
                                    (self.applications / 'not-app', self.backup)]:
            with self.subTest(destination=str(destination), backup=str(backup)), self.assertRaises(ValueError):
                self.layout.capture_layout(destination, backup, open_directory=SPACE._open_directory)

    def test_foreign_backup_volume_refuses(self):
        original = os.fstat
        inode = self.backup.stat().st_ino

        def foreign(descriptor):
            info = original(descriptor)
            if info.st_ino == inode:
                return SimpleNamespace(st_dev=info.st_dev + 1, st_ino=info.st_ino,
                                       st_mode=info.st_mode, st_uid=info.st_uid, st_gid=info.st_gid)
            return info

        with patch.object(self.layout.os, 'fstat', side_effect=foreign):
            with self.assertRaisesRegex(ValueError, 'cross_device'):
                self.capture()

    def test_stage_binding_requires_matching_open_descriptor(self):
        receipt = self.capture()
        self.stage.mkdir()
        with SPACE._open_directory(self.stage) as descriptor:
            staged = self.bind(receipt, descriptor)
            self.assertEqual(self.layout._identity(os.fstat(descriptor), full=True), staged['stage'])
            self.assertFalse(staged['ownershipVerified'])
            self.assertFalse(staged['enforcedByInstaller'])
        self.assertEqual(staged['phase'], 'staged')
        self.assertEqual(staged['stage']['inode'], self.stage.stat().st_ino)
        self.assertEqual(self.verify(staged), staged)
        self.assertEqual(receipt['phase'], 'before-stage')
        self.assertIsNone(receipt['stage'])

    def test_borrowed_stage_descriptor_replacement_during_observation_refuses(self):
        receipt = self.capture()
        unchanged = json.loads(json.dumps(receipt))
        self.stage.mkdir()
        original_stat = self.layout.os.stat
        for target in (self.destination, self.destination / 'keep'):
            with self.subTest(replacement=target.name):
                other = os.open(target, os.O_RDONLY)
                self.addCleanup(os.close, other)
                replaced = [False]
                with SPACE._open_directory(self.stage) as descriptor:
                    def replace(path, *args, **kwargs):
                        if (path == self.stage.name and kwargs.get('dir_fd') is not None
                                and not replaced[0]):
                            os.dup2(other, descriptor)
                            replaced[0] = True
                        return original_stat(path, *args, **kwargs)

                    with patch.object(self.layout.os, 'stat', side_effect=replace):
                        with self.assertRaisesRegex(ValueError, '^stage_identity_changed$'):
                            self.bind(receipt, descriptor)
                    self.assertTrue(replaced[0])
                    self.assertEqual(os.fstat(descriptor).st_ino, os.fstat(other).st_ino)
                    self.assertNotEqual(os.fstat(descriptor).st_ino, self.stage.stat().st_ino)
                self.assertEqual(receipt, unchanged)

    def test_borrowed_stage_descriptor_closure_during_observation_refuses(self):
        receipt = self.capture()
        unchanged = json.loads(json.dumps(receipt))
        self.stage.mkdir()
        descriptor = os.open(self.stage, os.O_RDONLY | os.O_DIRECTORY)
        original_stat = self.layout.os.stat
        closed = [False]

        def close_during_observation(path, *args, **kwargs):
            if (path == self.stage.name and kwargs.get('dir_fd') is not None
                    and not closed[0]):
                os.close(descriptor)
                closed[0] = True
            return original_stat(path, *args, **kwargs)

        try:
            with patch.object(self.layout.os, 'stat', side_effect=close_during_observation):
                with self.assertRaises(OSError) as error:
                    self.bind(receipt, descriptor)
            self.assertEqual(error.exception.errno, errno.EBADF)
            self.assertTrue(closed[0])
            with self.assertRaises(OSError) as still_closed:
                os.fstat(descriptor)
            self.assertEqual(still_closed.exception.errno, errno.EBADF)
            self.assertEqual(receipt, unchanged)
            self.assertTrue(self.stage.is_dir())
        finally:
            if not closed[0]:
                os.close(descriptor)

    def test_final_borrowed_stage_descriptor_check_obeys_deadline(self):
        receipt = self.capture()
        self.stage.mkdir()
        original_fstat = self.layout.os.fstat
        with SPACE._open_directory(self.stage) as descriptor:
            for elapsed in (1.5, 2.0, 3.0):
                current, samples = [0.0], [0]

                def delayed(borrowed):
                    info = original_fstat(borrowed)
                    if borrowed == descriptor:
                        samples[0] += 1
                        if samples[0] > 1:
                            current[0] = elapsed
                    return info

                with self.subTest(elapsed=elapsed), \
                        patch.object(self.layout.os, 'fstat', side_effect=delayed):
                    options = dict(clock=lambda: current[0], max_seconds=2.0)
                    if elapsed > 2.0:
                        with self.assertRaisesRegex(ValueError, '^layout_time_budget_exceeded$'):
                            self.bind(receipt, descriptor, **options)
                    else:
                        result = self.bind(receipt, descriptor, **options)
                        self.assertFalse(result['ownershipVerified'])
                        self.assertFalse(result['enforcedByInstaller'])
                    self.assertGreaterEqual(samples[0], 2)
                    self.assertEqual(original_fstat(descriptor).st_ino, self.stage.stat().st_ino)

    def test_wrong_directory_or_regular_file_descriptor_refuses(self):
        receipt = self.capture()
        self.stage.mkdir()
        with SPACE._open_directory(self.destination) as descriptor:
            with self.assertRaisesRegex(ValueError, 'stage_identity'):
                self.bind(receipt, descriptor)
        with (self.destination / 'keep').open('rb') as stream:
            with self.assertRaisesRegex(ValueError, 'stage_identity'):
                self.bind(receipt, stream.fileno())

    def test_stage_path_replacement_cannot_bind_an_old_descriptor(self):
        receipt = self.capture()
        self.stage.mkdir()
        with SPACE._open_directory(self.stage) as descriptor:
            self.stage.rename(self.applications / 'old-stage')
            self.stage.mkdir()
            with self.assertRaisesRegex(ValueError, 'stage_identity'):
                self.bind(receipt, descriptor)

    def test_destination_replacement_invalidates_pre_stage_receipt(self):
        receipt = self.capture()
        self.destination.rename(self.applications / 'old-app')
        self.destination.mkdir()
        self.stage.mkdir()
        with SPACE._open_directory(self.stage) as descriptor:
            with self.assertRaisesRegex(ValueError, 'layout_changed'):
                self.bind(receipt, descriptor)

    def test_record_mutation_invalidates_pre_stage_receipt(self):
        receipt = self.capture()
        self.record.write_text('{"different":"record"}')
        self.stage.mkdir()
        with SPACE._open_directory(self.stage) as descriptor:
            with self.assertRaisesRegex(ValueError, 'layout_changed'):
                self.bind(receipt, descriptor)

    def test_stage_mutation_invalidates_staged_receipt(self):
        receipt = self.capture()
        self.stage.mkdir()
        with SPACE._open_directory(self.stage) as descriptor:
            staged = self.bind(receipt, descriptor)
        (self.stage / 'changed').write_bytes(b'new-entry')
        with self.assertRaisesRegex(ValueError, 'stage_identity'):
            self.verify(staged)

    @unittest.skipUnless(sys.platform == 'darwin', 'Darwin lexical alias contract')
    def test_darwin_case_alias_cannot_hide_backup_overlap(self):
        alias = self.destination.with_name(self.destination.name.upper())
        with self.assertRaisesRegex(ValueError, 'overlapping'):
            self.layout.capture_layout(self.destination, alias / 'backup',
                                       open_directory=SPACE._open_directory)

    def test_rollback_replacement_invalidates_receipt(self):
        receipt = self.capture()
        self.rollback.rename(self.backup / 'old-rollback')
        self.rollback.mkdir()
        with self.assertRaisesRegex(ValueError, 'layout_changed'):
            self.verify(receipt)

    def test_parent_replacement_during_observation_refuses(self):
        changed = False

        @contextmanager
        def replacing(path):
            nonlocal changed
            with SPACE._open_directory(path) as descriptor:
                if Path(path) == self.backup and not changed:
                    changed = True
                    self.backup.rename(self.root / 'old-backups')
                    self.backup.mkdir()
                yield descriptor

        with self.assertRaisesRegex(ValueError, 'layout_changed'):
            self.layout.capture_layout(self.destination, self.backup, open_directory=replacing)

    def test_context_teardown_obeys_cooperative_deadline_and_exact_boundary(self):
        for elapsed in (1.5, 2.0, 3.0):
            current = [0.0]

            @contextmanager
            def delayed(path):
                with SPACE._open_directory(path) as descriptor:
                    yield descriptor
                current[0] = elapsed

            options = dict(open_directory=delayed, clock=lambda: current[0], max_seconds=2)
            if elapsed <= 2:
                result = self.layout.capture_layout(self.destination, self.backup, **options)
                self.assertEqual(result['phase'], 'before-stage')
            else:
                with self.assertRaisesRegex(ValueError, 'time_budget'):
                    self.layout.capture_layout(self.destination, self.backup, **options)

    def test_bind_and_verify_deadline_includes_descriptor_teardown(self):
        receipt = self.capture()
        self.stage.mkdir()
        with SPACE._open_directory(self.stage) as descriptor:
            staged = self.bind(receipt, descriptor)
            for operation in ('bind', 'verify'):
                current = [0.0]

                @contextmanager
                def delayed(path):
                    with SPACE._open_directory(path) as borrowed:
                        yield borrowed
                    current[0] = 3.0

                options = dict(open_directory=delayed, clock=lambda: current[0], max_seconds=2)
                with self.subTest(operation=operation), self.assertRaisesRegex(ValueError, 'time_budget'):
                    if operation == 'bind':
                        self.layout.bind_stage(receipt, descriptor, **options)
                    else:
                        self.layout.verify_layout(staged, **options)
            self.assertEqual(os.fstat(descriptor).st_ino, self.stage.stat().st_ino)

    def test_malformed_receipts_and_invalid_deadline_refuse(self):
        receipt = self.capture()
        for invalid in (None, [], {}, {**receipt, 'schemaVersion': True},
                        {**receipt, 'phase': 'approved'}, {**receipt, 'enforcedByInstaller': True}):
            with self.subTest(kind=type(invalid).__name__), self.assertRaises(ValueError):
                self.verify(invalid)
        for seconds in (0, True, float('nan'), 11):
            with self.subTest(seconds=seconds), self.assertRaises(ValueError):
                self.capture(max_seconds=seconds)

    def test_record_symlink_and_non_directory_destination_refuse(self):
        self.record.unlink()
        self.record.symlink_to(self.root / 'missing')
        with self.assertRaisesRegex(ValueError, 'entry_type'):
            self.capture()
        self.record.unlink()
        file_destination = self.applications / 'File.app'
        file_destination.write_bytes(b'not-a-directory')
        with self.assertRaisesRegex(ValueError, 'entry_type'):
            self.layout.capture_layout(file_destination, self.backup,
                                       open_directory=SPACE._open_directory)


if __name__ == '__main__':
    unittest.main()
