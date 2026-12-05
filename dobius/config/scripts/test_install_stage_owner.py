"""Transaction-created empty stages in tiny local fixtures; no installer execution."""
from contextlib import contextmanager
import copy
import errno
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SPACE = load('owner_space_fixture', ROOT / 'scripts/install-space.py')
LAYOUT = load('owner_layout_fixture', ROOT / 'scripts/install-transaction-layout.py')


@unittest.skipUnless(os.name == 'posix', 'Local descriptor fixtures only')
class StageOwnershipTests(unittest.TestCase):
    def setUp(self):
        temp = ROOT / 'out/stage-owner-fixtures'
        temp.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=temp)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.parent = self.root / 'Applications'
        self.parent.mkdir()
        self.destination = self.parent / 'Dobius+.app'
        self.destination.mkdir()
        (self.destination / 'keep').write_bytes(b'installed-fixture')
        self.backup = self.root / 'backups'
        self.backup.mkdir()
        self.rollback = self.backup / 'Dobius+.previous'
        self.rollback.mkdir()
        (self.rollback / 'keep').write_bytes(b'rollback-fixture')
        self.record = self.backup / 'INSTALL-PROVENANCE.json'
        self.record.write_bytes(b'fixture-record')
        self.stage = self.parent / 'Dobius+.new.app'
        self.before = LAYOUT.capture_layout(self.destination, self.backup,
                                            open_directory=SPACE._open_directory)
        self.module = load('stage_owner_fixture', ROOT / 'scripts/install-stage-ownership.py')

    def create(self, **options):
        owner = self.module.create_stage(self.before, open_directory=SPACE._open_directory, **options)
        self.addCleanup(owner.close)
        return owner

    def assert_protected(self):
        self.assertEqual((self.destination / 'keep').read_bytes(), b'installed-fixture')
        self.assertEqual((self.rollback / 'keep').read_bytes(), b'rollback-fixture')
        self.assertEqual(self.record.read_bytes(), b'fixture-record')

    def test_exclusive_creation_returns_only_process_local_ownership(self):
        owner = self.create()
        snapshot = owner.snapshot()
        self.assertEqual(snapshot['state'], 'preparing')
        self.assertEqual(snapshot['stage']['inode'], self.stage.stat().st_ino)
        self.assertEqual(self.stage.stat().st_mode & 0o777, 0o700)
        self.assertFalse(snapshot['enforcedByInstaller'])
        self.assert_protected()

    def test_empty_cleanup_is_idempotent_and_preserves_installed_and_rollback(self):
        owner = self.create()
        self.assertTrue(owner.cleanup_empty()['removed'])
        self.assertEqual(owner.snapshot()['state'], 'removed')
        self.assertFalse(self.stage.exists())
        self.assertEqual(owner.cleanup_empty()['reason'], 'already_removed')
        self.assert_protected()

    def test_unowned_stage_is_preserved_before_creation(self):
        self.stage.mkdir()
        (self.stage / 'only-recovery-copy').write_bytes(b'recovery')
        with self.assertRaises((OSError, ValueError)):
            self.create()
        self.assertEqual((self.stage / 'only-recovery-copy').read_bytes(), b'recovery')
        self.assert_protected()

    def test_unowned_dangling_symlink_is_preserved(self):
        self.stage.symlink_to(self.root / 'missing')
        with self.assertRaises((OSError, ValueError)):
            self.create()
        self.assertTrue(self.stage.is_symlink())

    def test_concurrent_creation_at_mkdir_cannot_be_adopted_or_removed(self):
        original = self.module.os.mkdir

        def race(path, *args, **kwargs):
            if path == self.stage.name:
                original(path, *args, **kwargs)
                (self.stage / 'foreign').write_bytes(b'unowned')
            return original(path, *args, **kwargs)

        with patch.object(self.module.os, 'mkdir', side_effect=race):
            with self.assertRaises(FileExistsError):
                self.create()
        self.assertEqual((self.stage / 'foreign').read_bytes(), b'unowned')
        self.assert_protected()

    def test_replacement_between_creation_stat_and_open_is_not_adopted(self):
        original = self.module.os.open
        old = self.parent / 'created-old'

        def replace(path, *args, **kwargs):
            if path == self.stage.name:
                self.stage.rename(old)
                self.stage.mkdir()
            return original(path, *args, **kwargs)

        with patch.object(self.module.os, 'open', side_effect=replace):
            with self.assertRaisesRegex(ValueError, 'stage_identity'):
                self.create()
        self.assertTrue(old.exists())
        self.assertTrue(self.stage.exists())
        self.assert_protected()

    def test_descriptor_rebinding_during_cleanup_refuses_and_preserves_both_directories(self):
        owner = self.create()
        other = self.root / 'unowned-directory'
        other.mkdir()
        original = self.module.os.stat
        changed = [False]
        with SPACE._open_directory(other) as descriptor:
            def rebind(path, *args, **kwargs):
                if path == self.stage.name and kwargs.get('dir_fd') is not None and not changed[0]:
                    changed[0] = True
                    os.dup2(descriptor, owner._stage_fd)
                return original(path, *args, **kwargs)

            with patch.object(self.module.os, 'stat', side_effect=rebind):
                with self.assertRaisesRegex(ValueError, 'stage_identity'):
                    owner.cleanup_empty()
            self.assertEqual(os.fstat(descriptor).st_ino, other.stat().st_ino)
        self.assertEqual(owner.snapshot()['state'], 'retired')
        self.assertTrue(other.exists())
        self.assertTrue(self.stage.exists())

    def test_populated_stage_is_preserved_without_recursive_cleanup(self):
        owner = self.create()
        (self.stage / 'payload').write_bytes(b'partial-copy')
        result = owner.cleanup_empty()
        self.assertFalse(result['removed'])
        self.assertEqual(result['reason'], 'nonempty_stage_preserved')
        self.assertEqual((self.stage / 'payload').read_bytes(), b'partial-copy')
        self.assertEqual(owner.snapshot()['state'], 'preparing')
        self.assert_protected()

    def test_nested_stage_data_never_uses_unlink_or_recursion(self):
        owner = self.create()
        (self.stage / 'nested').mkdir()
        (self.stage / 'nested' / 'payload').write_bytes(b'keep')
        with patch.object(self.module.os, 'unlink', side_effect=AssertionError('no recursive unlink')):
            self.assertEqual(owner.cleanup_empty()['reason'], 'nonempty_stage_preserved')
        self.assertEqual((self.stage / 'nested' / 'payload').read_bytes(), b'keep')

    def test_symlink_child_does_not_touch_external_fixture_data(self):
        owner = self.create()
        outside = self.root / 'outside'
        outside.write_bytes(b'untouched')
        (self.stage / 'link').symlink_to(outside)
        self.assertFalse(owner.cleanup_empty()['removed'])
        self.assertEqual(outside.read_bytes(), b'untouched')

    def test_replaced_stage_path_refuses_and_disarms_cleanup(self):
        owner = self.create()
        old = self.parent / 'owned-old'
        self.stage.rename(old)
        self.stage.mkdir()
        (self.stage / 'foreign').write_bytes(b'unowned')
        with self.assertRaises((OSError, ValueError)):
            owner.cleanup_empty()
        self.assertTrue(old.exists())
        self.assertEqual((self.stage / 'foreign').read_bytes(), b'unowned')
        self.assertEqual(owner.snapshot()['state'], 'retired')

    def test_absent_stage_is_not_recreated_or_reacquired(self):
        owner = self.create()
        self.stage.rmdir()
        with self.assertRaises((OSError, ValueError)):
            owner.cleanup_empty()
        self.assertFalse(self.stage.exists())
        self.assertEqual(owner.cleanup_empty()['reason'], 'cleanup_disarmed')

    def test_replaced_parent_is_preserved_without_mutating_either_tree(self):
        owner = self.create()
        previous = self.root / 'old-Applications'
        self.parent.rename(previous)
        self.parent.mkdir()
        self.stage.mkdir()
        (self.stage / 'foreign').write_bytes(b'unowned')
        with self.assertRaises((OSError, ValueError)):
            owner.cleanup_empty()
        self.assertTrue((previous / self.stage.name).exists())
        self.assertEqual((self.stage / 'foreign').read_bytes(), b'unowned')

    def test_changed_record_prevents_cleanup(self):
        owner = self.create()
        self.record.write_bytes(b'changed-record')
        with self.assertRaisesRegex(ValueError, 'layout_changed'):
            owner.cleanup_empty()
        self.assertTrue(self.stage.exists())

    def test_replaced_destination_prevents_cleanup(self):
        owner = self.create()
        self.destination.rename(self.parent / 'previous-app')
        self.destination.mkdir()
        with self.assertRaisesRegex(ValueError, 'layout_changed'):
            owner.cleanup_empty()
        self.assertTrue(self.stage.exists())
        self.assertEqual((self.parent / 'previous-app' / 'keep').read_bytes(), b'installed-fixture')

    def test_disarming_before_swap_can_never_remove_previous_bundle(self):
        owner = self.create()
        owner.disarm_cleanup()
        self.stage.rename(self.parent / 'new-bundle')
        self.stage.mkdir()
        (self.stage / 'previous-bundle').write_bytes(b'rollback-data')
        with patch.object(self.module.os, 'rmdir', side_effect=AssertionError('disarmed')):
            self.assertEqual(owner.cleanup_empty()['reason'], 'cleanup_disarmed')
        self.assertEqual((self.stage / 'previous-bundle').read_bytes(), b'rollback-data')
        self.assertEqual(owner.snapshot()['state'], 'retired')

    def test_context_exit_disarms_without_implicit_removal(self):
        with self.assertRaisesRegex(RuntimeError, 'fixture abort'):
            with self.create() as owner:
                raise RuntimeError('fixture abort')
        self.assertTrue(self.stage.exists())
        self.assertEqual(owner.snapshot()['state'], 'retired')

    def test_close_is_idempotent_and_closes_only_its_owned_descriptors(self):
        owner = self.create()
        descriptors = (owner._stage_fd, owner._parent_fd)
        owner.close()
        owner.close()
        self.assertTrue(self.stage.exists())
        for descriptor in descriptors:
            with self.assertRaises(OSError) as caught:
                os.fstat(descriptor)
            self.assertEqual(caught.exception.errno, errno.EBADF)

    def test_input_and_snapshot_mutation_cannot_redirect_cleanup(self):
        owner = self.create()
        self.before['paths']['stage'] = str(self.root / 'foreign')
        snapshot = owner.snapshot()
        snapshot['state'] = 'removed'
        snapshot['stage']['inode'] = 1
        self.assertTrue(owner.cleanup_empty()['removed'])
        self.assert_protected()

    def test_serialized_observation_cannot_construct_cleanup_authority(self):
        owner = self.create()
        with self.assertRaises(TypeError):
            self.module.StageOwner(owner.snapshot())
        with self.assertRaises(ValueError):
            self.module.create_stage(owner.snapshot(), open_directory=SPACE._open_directory)
        self.assertTrue(self.stage.exists())

    def test_live_owner_cannot_be_copied_into_a_second_cleanup_handle(self):
        owner = self.create()
        for copier in (copy.copy, copy.deepcopy):
            with self.subTest(copier=copier.__name__), self.assertRaises(TypeError):
                copier(owner)
        self.assertEqual(owner.snapshot()['state'], 'preparing')
        self.assertTrue(owner.cleanup_empty()['removed'])

    def test_permission_failure_creates_nothing_and_preserves_protected_data(self):
        with patch.object(self.module.os, 'mkdir', side_effect=PermissionError('fixture')):
            with self.assertRaises(PermissionError):
                self.create()
        self.assertFalse(self.stage.exists())
        self.assert_protected()

    def test_deadline_before_removal_preserves_stage(self):
        current, delayed = [0.0], [False]

        @contextmanager
        def opener(path):
            with SPACE._open_directory(path) as descriptor:
                yield descriptor
            if delayed[0]:
                current[0] = 3.0

        owner = self.module.create_stage(self.before, open_directory=opener,
                                         clock=lambda: current[0], max_seconds=2)
        self.addCleanup(owner.close)
        delayed[0] = True
        with self.assertRaisesRegex(ValueError, 'time_budget'):
            owner.cleanup_empty()
        self.assertTrue(self.stage.exists())

    def test_teardown_deadline_cannot_report_in_budget_cleanup_success(self):
        current = [0.0]
        owner = self.create(clock=lambda: current[0], max_seconds=2)
        original = owner._close

        def delayed():
            original()
            current[0] = 3.0

        with patch.object(owner, '_close', side_effect=delayed):
            with self.assertRaisesRegex(ValueError, 'time_budget'):
                owner.cleanup_empty()
        self.assertFalse(self.stage.exists())
        self.assertEqual(owner.snapshot()['state'], 'removed')
        self.assertEqual(owner.cleanup_empty()['reason'], 'already_removed')

    def test_creation_expiry_after_mkdir_leaves_uncertain_stage_for_recovery(self):
        current = [0.0]
        original = self.module.os.open

        def delayed(path, *args, **kwargs):
            descriptor = original(path, *args, **kwargs)
            if path == self.stage.name:
                current[0] = 3.0
            return descriptor

        with patch.object(self.module.os, 'open', side_effect=delayed):
            with self.assertRaisesRegex(ValueError, 'time_budget'):
                self.create(clock=lambda: current[0], max_seconds=2)
        self.assertTrue(self.stage.exists())
        self.assert_protected()


if __name__ == '__main__':
    unittest.main()
