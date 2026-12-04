"""Small standard-library fixtures; never invoke the installer or live services."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / 'scripts' / 'install-space.py'
SPEC = importlib.util.spec_from_file_location('install_space', SCRIPT)
SPACE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SPACE)
STATE_SPEC = importlib.util.spec_from_file_location(
    'monitor_state_fixture', ROOT / 'dobius/config/scripts/system-monitor/monitor_state.py')
STATE = importlib.util.module_from_spec(STATE_SPEC)
STATE_SPEC.loader.exec_module(STATE)
TEMP_ROOT = ROOT / 'out' / 'install-space-fixtures'


@unittest.skipUnless(os.name == 'posix', 'Descriptor capacity fixture is POSIX-only')
class InstallSpaceTests(unittest.TestCase):
    def setUp(self):
        TEMP_ROOT.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=TEMP_ROOT)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.config = self.root / 'config.json'
        self.config.write_text(json.dumps(STATE.initial_config('fixture')))
        self.config.chmod(0o600)
        self.policy = {'criticalBytes': 100, 'criticalFraction': 0.08,
                       'safetyMarginBytes': 50}

    def evaluate(self, **changes):
        values = dict(total_bytes=1000, available_bytes=170, staging_bytes=20,
                      policy=self.policy, phase='before-stage')
        return SPACE.evaluate_install_space(**{**values, **changes})

    def test_exact_boundary_admits_and_one_byte_less_refuses(self):
        self.assertTrue(self.evaluate()['allowed'])
        result = self.evaluate(available_bytes=169)
        self.assertFalse(result['allowed'])
        self.assertEqual(result['reason'], 'insufficient_space')
        self.assertEqual(result['shortfallBytes'], 1)

    def test_fractional_reserve_rounds_up_and_uses_larger_floor(self):
        result = self.evaluate(total_bytes=2001, available_bytes=1000)
        self.assertEqual(result['criticalReserveBytes'], 161)
        self.assertEqual(result['requiredBytes'], 231)

    def test_post_stage_does_not_charge_copy_twice(self):
        result = self.evaluate(phase='after-stage', available_bytes=150)
        self.assertTrue(result['allowed'])
        self.assertEqual(result['additionalBytes'], 0)
        self.assertEqual(result['requiredBytes'], 150)
        self.assertFalse(self.evaluate(phase='after-stage', available_bytes=149)['allowed'])

    def test_unknown_copy_estimate_refuses_without_inventing_a_value(self):
        result = self.evaluate(staging_bytes=None)
        self.assertFalse(result['allowed'])
        self.assertEqual(result['reason'], 'unknown_estimate')
        self.assertIsNone(result['requiredBytes'])
        self.assertEqual(result['minimumReserveAndMarginBytes'], 150)

    def test_invalid_capacity_refuses(self):
        for changes in [{'total_bytes': 0}, {'total_bytes': -1},
                        {'available_bytes': -1}, {'available_bytes': 1001},
                        {'available_bytes': True}, {'total_bytes': 2**53},
                        {'available_bytes': 1.5}]:
            with self.subTest(changes=changes):
                self.assertEqual(self.evaluate(**changes)['reason'], 'invalid_capacity')

    def test_invalid_estimates_refuse(self):
        for estimate in [-1, True, 1.5, 2**53]:
            self.assertEqual(self.evaluate(staging_bytes=estimate)['reason'], 'invalid_estimate')

    def test_invalid_policy_refuses_without_default_reserve(self):
        for policy in [None, {}, {**self.policy, 'criticalBytes': -1},
                       {**self.policy, 'criticalFraction': float('nan')},
                       {**self.policy, 'criticalFraction': float('inf')},
                       {**self.policy, 'criticalFraction': True},
                       {**self.policy, 'safetyMarginBytes': 2**53}]:
            with self.subTest(policy=policy):
                self.assertEqual(self.evaluate(policy=policy)['reason'], 'invalid_policy')

    def test_overflow_and_invalid_phase_refuse(self):
        self.assertEqual(self.evaluate(staging_bytes=2**53-1)['reason'], 'invalid_estimate')
        self.assertEqual(self.evaluate(phase='other')['reason'], 'invalid_phase')

    def test_supplied_policy_is_used_without_mutation(self):
        before = self.policy.copy()
        self.assertEqual(self.evaluate()['criticalReserveBytes'], 100)
        self.assertEqual(self.policy, before)
        other = {**self.policy, 'criticalBytes': 0, 'safetyMarginBytes': 0}
        self.assertEqual(self.evaluate(policy=other)['requiredBytes'], 100)

    def test_reads_existing_private_policy_without_writing(self):
        before = self.config.read_bytes()
        policy = SPACE.load_policy(self.config)
        self.assertEqual(policy, STATE.initial_config('fixture')['policy'])
        self.assertEqual(self.config.read_bytes(), before)

    def test_policy_unavailable_or_invalid_is_an_explicit_failure(self):
        self.config.write_text('{invalid')
        with self.assertRaises(ValueError):
            SPACE.load_policy(self.config)
        with self.assertRaises(OSError):
            SPACE.load_policy(self.root / 'missing.json')

    def test_policy_nonprivate_and_symlink_files_refuse(self):
        self.config.chmod(0o644)
        with self.assertRaises(ValueError):
            SPACE.load_policy(self.config)
        self.config.chmod(0o600)
        link = self.root / 'linked.json'
        link.symlink_to(self.config)
        with self.assertRaises((OSError, ValueError)):
            SPACE.load_policy(link)

    def test_policy_symlink_parent_and_oversized_file_refuse(self):
        link = self.root / 'redirected'
        link.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises((OSError, ValueError)):
            SPACE.load_policy(link / 'config.json')
        self.config.write_bytes(b' ' * (2 * 1024 * 1024 + 1))
        with self.assertRaises(ValueError):
            SPACE.load_policy(self.config)

    def test_fifo_policy_refuses_without_blocking(self):
        fifo = self.root / 'fifo'
        os.mkfifo(fifo, 0o600)
        with self.assertRaises(ValueError):
            SPACE.load_policy(fifo)

    def test_capacity_is_descriptor_sampled_and_read_only(self):
        before = set(self.root.iterdir())
        sample = SPACE.sample_available_space(self.root)
        self.assertGreater(sample['totalBytes'], 0)
        self.assertGreaterEqual(sample['availableBytes'], 0)
        self.assertEqual(sample['device'], self.root.stat().st_dev)
        self.assertEqual(set(self.root.iterdir()), before)

    def test_capacity_failure_and_redirected_parent_are_not_zero(self):
        link = self.root / 'redirected'
        link.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises((OSError, ValueError)):
            SPACE.sample_available_space(link)
        with patch.object(SPACE.os, 'fstatvfs', side_effect=OSError('unavailable')):
            with self.assertRaises(OSError):
                SPACE.sample_available_space(self.root)

    def test_cli_unknown_estimate_returns_structured_refusal_without_side_effects(self):
        before = set(self.root.iterdir())
        result = subprocess.run([sys.executable, '-B', str(SCRIPT),
                                 '--parent', str(self.root), '--config', str(self.config)],
                                capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 12, result.stderr)
        data = json.loads(result.stdout)
        self.assertFalse(data['allowed'])
        self.assertEqual(data['reason'], 'unknown_estimate')
        self.assertFalse(data['enforcedByInstaller'])
        self.assertEqual(data['sample']['source'], 'destination_statvfs')
        self.assertEqual(set(self.root.iterdir()), before)

    def test_cli_missing_policy_refuses_without_traceback_or_live_action(self):
        result = subprocess.run([sys.executable, '-B', str(SCRIPT),
                                 '--parent', str(self.root),
                                 '--config', str(self.root / 'missing')],
                                capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 12)
        self.assertEqual(json.loads(result.stdout)['reason'], 'policy_unavailable')
        self.assertNotIn('Traceback', result.stderr)


if __name__ == '__main__':
    unittest.main()
