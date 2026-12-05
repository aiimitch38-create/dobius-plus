"""Bounded metadata and tiny copy fixtures; never use the installed application."""
import importlib.util
from contextlib import contextmanager
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
SPEC = importlib.util.spec_from_file_location('capacity_measurement_fixture', ROOT / 'scripts/install-space.py')
SPACE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SPACE)


@unittest.skipUnless(sys.platform in ('darwin', 'linux'), 'POSIX descriptor fixtures only')
class CandidateMeasurementTests(unittest.TestCase):
    def setUp(self):
        temporary = ROOT / 'out' / 'candidate-measurement-fixtures'
        temporary.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=temporary)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.candidate = self.root / 'Candidate.app'
        self.candidate.mkdir()
        (self.candidate / 'main').write_bytes(b'fixture')

    def measure(self, **limits):
        return SPACE.measure_candidate(self.candidate, allocation_unit=4096, **limits)

    def test_regular_hardlinked_and_sparse_entries_budget_full_copy(self):
        (self.candidate / 'main').write_bytes(b'x' * 4100)
        os.link(self.candidate / 'main', self.candidate / 'hardlink')
        with (self.candidate / 'sparse').open('wb') as stream:
            stream.truncate(65536)
        result = self.measure()
        self.assertTrue(result['complete'])
        self.assertEqual(result['entryCount'], 4)
        self.assertEqual(result['logicalBytes'], 2 * 4100 + 65536)
        self.assertGreaterEqual(result['estimatedCopyBytes'], 2 * 8192 + 65536 + 4 * 4096)
        self.assertEqual(len(result['sourceDigest']), 64)
        self.assertEqual(len(result['manifestDigest']), 64)

    def test_internal_framework_link_is_preserved_without_traversing_it(self):
        (self.candidate / 'Versions' / 'A').mkdir(parents=True)
        (self.candidate / 'Versions' / 'A' / 'binary').write_bytes(b'payload')
        (self.candidate / 'Versions' / 'Current').symlink_to('A', target_is_directory=True)
        if sys.platform == 'darwin' and not hasattr(os, 'O_SYMLINK'):
            with self.assertRaisesRegex(ValueError, '^unsupported_metadata_platform$'):
                self.measure()
            return
        result = self.measure()
        self.assertEqual(result['entryCount'], 6)
        self.assertEqual(result['logicalBytes'], len(b'fixturepayload'))
        self.assertEqual(result['symlinkCount'], 1)

    def test_missing_darwin_symlink_capability_is_an_explicit_api_refusal(self):
        (self.candidate / 'link').symlink_to('main')
        with patch.object(SPACE._MEASUREMENT.sys, 'platform', 'darwin'), \
                patch.object(SPACE._MEASUREMENT, '_attribute_sizes', return_value=[]), \
                patch.dict(os.__dict__):
            os.__dict__.pop('O_SYMLINK', None)
            with self.assertRaisesRegex(ValueError, '^unsupported_metadata_platform$'):
                self.measure()

    def test_missing_darwin_symlink_capability_is_a_structured_cli_refusal(self):
        (self.candidate / 'link').symlink_to('main')
        config = SPACE._STATE.initial_config('fixture')
        config['policy'].update(criticalBytes=0, criticalFraction=0, safetyMarginBytes=0)
        policy = self.root / 'config.json'
        policy.write_text(json.dumps(config))
        policy.chmod(0o600)
        before = policy.read_bytes()
        probe = '''
import importlib.util, sys
spec = importlib.util.spec_from_file_location('capability_cli', sys.argv[1])
space = importlib.util.module_from_spec(spec)
spec.loader.exec_module(space)
space._MEASUREMENT.sys.platform = 'darwin'
space._MEASUREMENT.os.__dict__.pop('O_SYMLINK', None)
space._MEASUREMENT._attribute_sizes = lambda *args: []
sys.argv = sys.argv[1:]
raise SystemExit(space.main())
'''
        command = [sys.executable, '-B', '-c', probe, str(ROOT / 'scripts/install-space.py'),
                   '--parent', str(self.root), '--config', str(policy),
                   '--candidate', str(self.candidate)]
        result = subprocess.run(command, capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 12, result.stderr)
        value = json.loads(result.stdout)
        self.assertFalse(value['allowed'])
        self.assertEqual(value['reason'], 'candidate_unmeasurable')
        self.assertFalse(value['enforcedByInstaller'])
        for key in ('measurement', 'estimatedCopyBytes', 'sourceDigest', 'manifestDigest', 'complete'):
            self.assertNotIn(key, value)
        self.assertEqual(result.stderr, '')
        self.assertEqual(policy.read_bytes(), before)

    def test_escaping_or_absolute_symlink_refuses(self):
        for target in ('../outside', '/private', '../../etc/passwd'):
            link = self.candidate / 'link'
            link.symlink_to(target)
            with self.subTest(target=target), self.assertRaisesRegex(ValueError, 'symlink'):
                self.measure()
            link.unlink()

    def test_root_and_parent_symlinks_refuse(self):
        link = self.root / 'alias'
        link.symlink_to(self.candidate, target_is_directory=True)
        with self.assertRaises((OSError, ValueError)):
            SPACE.measure_candidate(link)
        parent = self.root / 'redirected'
        parent.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises((OSError, ValueError)):
            SPACE.measure_candidate(parent / self.candidate.name)

    def test_fifo_refuses_without_waiting(self):
        os.mkfifo(self.candidate / 'fifo', 0o600)
        with self.assertRaisesRegex(ValueError, 'special_file'):
            self.measure()

    def test_entry_depth_name_and_clock_budgets_refuse_partial_measurements(self):
        (self.candidate / 'nested').mkdir()
        (self.candidate / 'nested' / 'child').write_bytes(b'x')
        for limits, reason in [({'max_entries': 2}, 'entry_budget'),
                               ({'max_depth': 0}, 'depth_budget'),
                               ({'max_name_bytes': 1}, 'name_budget'),
                               ({'clock': iter([0, 100]).__next__}, 'time_budget')]:
            with self.subTest(reason=reason), self.assertRaisesRegex(ValueError, reason):
                self.measure(**limits)

    def test_invalid_limits_and_allocation_unit_refuse(self):
        for limits in ({'max_entries': 0}, {'max_seconds': float('nan')},
                       {'max_depth': True}, {'max_name_bytes': -1}):
            with self.subTest(limits=limits), self.assertRaises(ValueError):
                self.measure(**limits)
        for unit in (0, True, 513, 2**30):
            with self.subTest(unit=unit), self.assertRaises(ValueError):
                SPACE.measure_candidate(self.candidate, allocation_unit=unit)

    @contextmanager
    def final_operation_clock(self, operation, elapsed):
        original = SPACE._open_directory
        state = {'opens': 0, 'seconds': 0.0, 'events': []}

        @contextmanager
        def timed_open(path):
            opening = 0
            if Path(path) == self.candidate:
                state['opens'] += 1
                opening = state['opens']
            try:
                with original(path) as descriptor:
                    if opening == 2 and operation == 'reopen':
                        state['seconds'] = elapsed
                        state['events'].append(operation)
                    yield descriptor
            finally:
                if ((opening == 2 and operation == 'final-teardown') or
                        (opening == 1 and operation == 'root-teardown')):
                    state['seconds'] = elapsed
                    state['events'].append(operation)

        with patch.object(SPACE, '_open_directory', timed_open):
            yield lambda: state['seconds'], state

    def test_measurement_refuses_deadline_expiry_during_final_revalidation(self):
        for operation in ('reopen', 'final-teardown', 'root-teardown'):
            with self.subTest(operation=operation):
                with self.final_operation_clock(operation, 3.0) as (clock, state):
                    with self.assertRaisesRegex(ValueError, '^time_budget_exceeded$'):
                        self.measure(max_seconds=2.0, clock=clock)
                self.assertEqual(state['opens'], 2)
                self.assertEqual(state['events'], [operation])

    def test_verification_refuses_deadline_expiry_during_final_revalidation(self):
        receipt = self.measure()
        unchanged = receipt.copy()
        for operation in ('reopen', 'final-teardown', 'root-teardown'):
            with self.subTest(operation=operation):
                with self.final_operation_clock(operation, 3.0) as (clock, state):
                    with self.assertRaisesRegex(ValueError, '^time_budget_exceeded$'):
                        SPACE.verify_candidate(self.candidate, receipt, max_seconds=2.0, clock=clock)
                self.assertEqual(state['opens'], 2)
                self.assertEqual(state['events'], [operation])
                self.assertEqual(receipt, unchanged)

    def test_final_revalidation_completes_at_or_within_deadline(self):
        receipt = self.measure()
        for operation in ('reopen', 'final-teardown', 'root-teardown'):
            for elapsed in (1.5, 2.0):
                for verify in (False, True):
                    with self.subTest(operation=operation, elapsed=elapsed, verify=verify):
                        with self.final_operation_clock(operation, elapsed) as (clock, state):
                            if verify:
                                result = SPACE.verify_candidate(
                                    self.candidate, receipt, max_seconds=2.0, clock=clock)
                            else:
                                result = self.measure(max_seconds=2.0, clock=clock)
                        self.assertEqual(result, receipt)
                        self.assertTrue(result['complete'])
                        self.assertEqual(state['opens'], 2)
                        self.assertEqual(state['events'], [operation])

    def test_cli_final_teardown_expiry_refuses_without_partial_receipt(self):
        config = SPACE._STATE.initial_config('fixture')
        config['policy'].update(criticalBytes=0, criticalFraction=0, safetyMarginBytes=0)
        policy = self.root / 'config.json'
        policy.write_text(json.dumps(config))
        policy.chmod(0o600)
        before = policy.read_bytes()
        probe = '''
import importlib.util, sys
from contextlib import contextmanager
from pathlib import Path
spec = importlib.util.spec_from_file_location('deadline_cli', sys.argv[1])
space = importlib.util.module_from_spec(spec)
spec.loader.exec_module(space)
candidate = Path(sys.argv[-1])
original_open, original_measure = space._open_directory, space.measure_candidate
seconds = [0.0]
@contextmanager
def delayed_teardown(path):
    with original_open(path) as descriptor:
        yield descriptor
    if Path(path) == candidate:
        seconds[0] = 3.0
def timed_measure(path, **limits):
    return original_measure(path, clock=lambda: seconds[0], **limits)
space._open_directory, space.measure_candidate = delayed_teardown, timed_measure
sys.argv = sys.argv[1:]
raise SystemExit(space.main())
'''
        command = [sys.executable, '-B', '-c', probe, str(ROOT / 'scripts/install-space.py'),
                   '--parent', str(self.root), '--config', str(policy),
                   '--candidate', str(self.candidate)]
        result = subprocess.run(command, capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 12, result.stderr)
        value = json.loads(result.stdout)
        self.assertFalse(value['allowed'])
        self.assertEqual(value['reason'], 'candidate_unmeasurable')
        self.assertNotIn('measurement', value)
        self.assertNotIn('estimatedCopyBytes', value)
        self.assertNotIn('sourceDigest', value)
        self.assertFalse(value['enforcedByInstaller'])
        self.assertEqual(result.stderr, '')
        self.assertEqual(policy.read_bytes(), before)

    def test_oversized_extended_attributes_refuse_instead_of_being_omitted(self):
        with patch.object(SPACE._MEASUREMENT, '_attribute_sizes', return_value=[(b'fixture', 2**21 + 1)]):
            with self.assertRaisesRegex(ValueError, 'attribute_size_budget'):
                self.measure()

    def test_unreadable_metadata_refuses(self):
        with patch.object(SPACE._MEASUREMENT, '_attribute_sizes', side_effect=PermissionError('fixture')):
            with self.assertRaises(OSError):
                self.measure()

    def test_root_replacement_during_scan_refuses(self):
        original = SPACE._MEASUREMENT._metadata_cost
        changed = False

        def replace(*args, **kwargs):
            nonlocal changed
            if not changed:
                changed = True
                self.candidate.rename(self.root / 'old')
                self.candidate.mkdir()
            return original(*args, **kwargs)

        with patch.object(SPACE._MEASUREMENT, '_metadata_cost', side_effect=replace):
            with self.assertRaisesRegex(ValueError, 'changed'):
                self.measure()

    def test_file_mutation_during_metadata_read_refuses(self):
        original = SPACE._MEASUREMENT._metadata_cost

        def change(descriptor, *args):
            if os.fstat(descriptor).st_size == len(b'fixture'):
                (self.candidate / 'main').write_bytes(b'changed data')
            return original(descriptor, *args)

        with patch.object(SPACE._MEASUREMENT, '_metadata_cost', side_effect=change):
            with self.assertRaisesRegex(ValueError, 'changed'):
                self.measure()

    def test_source_receipt_detects_mutation_and_new_files(self):
        receipt = self.measure()
        self.assertTrue(SPACE.verify_candidate(self.candidate, receipt)['complete'])
        (self.candidate / 'added').write_bytes(b'x')
        with self.assertRaisesRegex(ValueError, 'changed'):
            SPACE.verify_candidate(self.candidate, receipt)

    def test_source_receipt_detects_same_length_content_rewrite(self):
        receipt = self.measure()
        before = (self.candidate / 'main').stat()
        (self.candidate / 'main').write_bytes(b'rewrite')
        os.utime(self.candidate / 'main', ns=(before.st_atime_ns, before.st_mtime_ns))
        with self.assertRaisesRegex(ValueError, 'changed'):
            SPACE.verify_candidate(self.candidate, receipt)

    def test_malformed_receipts_cannot_be_revalidated(self):
        valid = self.measure()
        for receipt in (None, [], {}, {**valid, 'schemaVersion': True},
                        {**valid, 'complete': False}, {**valid, 'allocationUnit': None}):
            with self.subTest(receipt_type=type(receipt).__name__), self.assertRaises(ValueError):
                SPACE.verify_candidate(self.candidate, receipt)

    def test_foreign_mount_and_estimate_overflow_refuse(self):
        original = SPACE._MEASUREMENT.os.stat

        def foreign(path, *args, **kwargs):
            info = original(path, *args, **kwargs)
            if path == 'main' and kwargs.get('dir_fd') is not None:
                return SimpleNamespace(st_dev=info.st_dev + 1)
            return info

        with patch.object(SPACE._MEASUREMENT.os, 'stat', side_effect=foreign):
            with self.assertRaisesRegex(ValueError, 'foreign_mount'):
                self.measure()
        with patch.object(SPACE._MEASUREMENT, '_metadata_cost', return_value=(SPACE.MAX_INTEGER, [])):
            with self.assertRaisesRegex(ValueError, 'overflow'):
                self.measure()

    def test_bounded_xattr_sizes_are_charged_and_affect_manifest(self):
        plain = self.measure()
        with patch.object(SPACE._MEASUREMENT, '_attribute_sizes', return_value=[(b'fixture', 8193)]):
            attributed = self.measure()
        self.assertGreater(attributed['metadataAllowanceBytes'], plain['metadataAllowanceBytes'])
        self.assertNotEqual(attributed['manifestDigest'], plain['manifestDigest'])

    def test_leaf_replaced_by_symlink_before_open_refuses(self):
        original = SPACE._MEASUREMENT.os.open
        outside = self.root / 'untouched'
        outside.write_bytes(b'protected-fixture')

        def replace(path, *args, **kwargs):
            if path == 'main' and kwargs.get('dir_fd') is not None:
                (self.candidate / 'main').unlink()
                (self.candidate / 'main').symlink_to(outside)
            return original(path, *args, **kwargs)

        with patch.object(SPACE._MEASUREMENT.os, 'open', side_effect=replace):
            with self.assertRaises(OSError):
                self.measure()
        self.assertEqual(outside.read_bytes(), b'protected-fixture')

    def test_copy_manifest_is_stable_but_source_identity_is_not(self):
        receipt = self.measure()
        stage = self.root / 'stage.app'
        shutil.copytree(self.candidate, stage, symlinks=True)
        copied = SPACE.measure_candidate(stage)
        self.assertEqual(receipt['manifestDigest'], copied['manifestDigest'])
        self.assertNotEqual(receipt['sourceDigest'], copied['sourceDigest'])

    def test_bounded_copy_two_phase_fixture_refuses_capacity_decline_before_quit(self):
        receipt = self.measure()
        policy = {'criticalBytes': 100, 'criticalFraction': 0, 'safetyMarginBytes': 50}
        before = SPACE.evaluate_install_space(total_bytes=10**9,
                                             available_bytes=receipt['estimatedCopyBytes'] + 150,
                                             staging_bytes=receipt['estimatedCopyBytes'], policy=policy)
        self.assertTrue(before['allowed'])
        stage = self.root / 'stage.app'
        shutil.copytree(self.candidate, stage, symlinks=True)
        SPACE.verify_candidate(self.candidate, receipt)
        copied = SPACE.measure_candidate(stage)
        self.assertEqual(copied['manifestDigest'], receipt['manifestDigest'])
        actions = []
        after = SPACE.evaluate_install_space(total_bytes=10**9, available_bytes=149,
                                            staging_bytes=copied['estimatedCopyBytes'],
                                            policy=policy, phase='after-stage')
        if after['allowed']:
            actions.extend(['quit', 'swap'])
        self.assertEqual(actions, [])
        self.assertEqual(after['shortfallBytes'], 1)
        self.assertTrue(self.candidate.exists())

    def test_cli_measures_candidate_and_reports_unsupported_metadata_without_traceback(self):
        config = SPACE._STATE.initial_config('fixture')
        config['policy'].update(criticalBytes=0, criticalFraction=0, safetyMarginBytes=0)
        policy = self.root / 'config.json'
        policy.write_text(json.dumps(config))
        policy.chmod(0o600)
        command = [sys.executable, '-B', str(ROOT / 'scripts/install-space.py'),
                   '--parent', str(self.root), '--config', str(policy),
                   '--candidate', str(self.candidate)]
        result = subprocess.run(command, capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 0, result.stderr)
        value = json.loads(result.stdout)
        self.assertTrue(value['measurement']['complete'])
        self.assertFalse(value['enforcedByInstaller'])
        os.mkfifo(self.candidate / 'fifo', 0o600)
        result = subprocess.run(command, capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 12, result.stderr)
        value = json.loads(result.stdout)
        self.assertEqual(value['reason'], 'candidate_unmeasurable')
        self.assertNotIn('Traceback', result.stderr)
        self.assertNotIn('measurement', value)

    @unittest.skipUnless(sys.platform == 'darwin', 'Gated installer is macOS-only')
    def test_real_installer_invalid_fixture_preserves_destination_and_rollback_before_quit(self):
        applications = self.root / 'Applications'
        applications.mkdir()
        destination = applications / 'Dobius+.app'
        destination.mkdir()
        (destination / 'keep').write_bytes(b'installed-fixture')
        backups = self.root / 'backups'
        backups.mkdir()
        rollback = backups / 'Dobius+.previous'
        rollback.mkdir()
        (rollback / 'keep').write_bytes(b'rollback-fixture')
        contents = self.candidate / 'Contents'
        (contents / 'Resources').mkdir(parents=True)
        (contents / 'MacOS').mkdir()
        (contents / 'Info.plist').write_bytes(plistlib.dumps({
            'CFBundleShortVersionString': '99.0.0', 'CFBundleExecutable': 'fixture',
            'CFBundleIdentifier': 'fixture.invalid.bundle'}))
        binary = contents / 'MacOS' / 'fixture'
        binary.write_text('#!/bin/sh\nexit 0\n')
        binary.chmod(0o700)
        (contents / 'Resources' / 'app.asar').write_bytes(b'intentionally-invalid')
        shims = self.root / 'shims'
        shims.mkdir()
        recorder = self.root / 'unexpected-actions'
        for name in ('osascript', 'pgrep', 'pkill', 'open'):
            shim = shims / name
            shim.write_text('#!/bin/sh\nprintf "unexpected\\n" >> "$FIXTURE_ACTIONS"\nexit 1\n')
            shim.chmod(0o700)
        env = {**os.environ, 'HOME': str(self.root),
               'PATH': str(shims) + os.pathsep + os.environ['PATH'],
               'DOBIUS_INSTALL_DEST': str(destination),
               'DOBIUS_INSTALL_BACKUP_DIR': str(backups),
               'DOBIUS_INSTALL_LOCK': str(self.root / 'lock'),
               'DOBIUS_INSTALL_LOCK_WAIT': '0', 'DOBIUS_INSTALL_TEST_MANAGE_APP': '1',
               'DOBIUS_INSTALL_HISTORY_LOG': str(self.root / 'history'),
               'FIXTURE_ACTIONS': str(recorder), 'PYTHONDONTWRITEBYTECODE': '1'}
        result = subprocess.run(['/bin/bash', str(ROOT / 'scripts/install-dobius-gated.sh'),
                                 str(self.candidate), '--allow-downgrade'],
                                env=env, capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 7, result.stderr)
        self.assertEqual((destination / 'keep').read_bytes(), b'installed-fixture')
        self.assertEqual((rollback / 'keep').read_bytes(), b'rollback-fixture')
        self.assertFalse(recorder.exists())
        self.assertFalse((applications / 'Dobius+.new.app').exists())
        self.assertFalse((self.root / 'lock').exists())


if __name__ == '__main__':
    unittest.main()
