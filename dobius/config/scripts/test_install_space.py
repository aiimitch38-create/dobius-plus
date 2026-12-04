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


class InstallSpaceNumericTests(unittest.TestCase):
    def test_large_reserve_boundary_is_exact_in_both_phases(self):
        policy = STATE.initial_config('fixture')['policy']
        total = 9007199254740888
        reserve = 720575940379272
        for phase, staging in [('before-stage', 0), ('before-stage', 37),
                               ('after-stage', 0), ('after-stage', 37),
                               ('after-stage', None)]:
            required = reserve + policy['safetyMarginBytes']
            if phase == 'before-stage':
                required += staging
            for difference in (-1, 0):
                with self.subTest(phase=phase, staging=staging, difference=difference):
                    result = SPACE.evaluate_install_space(
                        total_bytes=total, available_bytes=required + difference,
                        staging_bytes=staging, policy=policy, phase=phase)
                    self.assertEqual(result['criticalReserveBytes'], reserve)
                    self.assertEqual(result['requiredBytes'], required)
                    self.assertEqual(result['allowed'], difference == 0)
                    self.assertEqual(result['reason'],
                                     'admitted' if difference == 0 else 'insufficient_space')
                    self.assertEqual(result['shortfallBytes'], -difference)
        self.assertEqual(policy, STATE.initial_config('fixture')['policy'])

    def test_decimal_fraction_ceilings_at_small_and_safe_integer_boundaries(self):
        for total, fraction, reserve in [
                (1000, 0.08, 80), (2000, 0.08, 160), (100, 0.07, 7),
                (1000, 0.29, 290), (100, 0.56, 56), (10, 0.1, 1), (7, 0.1, 1),
                (SPACE.MAX_INTEGER, 0, 0), (SPACE.MAX_INTEGER, 1, SPACE.MAX_INTEGER),
                (SPACE.MAX_INTEGER, 0.5, 4503599627370496),
                (SPACE.MAX_INTEGER, 0.08, 720575940379280),
                (SPACE.MAX_INTEGER, 0.9999999999999999, SPACE.MAX_INTEGER),
                (SPACE.MAX_INTEGER, 5e-324, 1)]:
            policy = {'criticalBytes': 0, 'criticalFraction': fraction, 'safetyMarginBytes': 0}
            for phase in ('before-stage', 'after-stage'):
                with self.subTest(total=total, fraction=fraction, phase=phase):
                    result = SPACE.evaluate_install_space(
                        total_bytes=total, available_bytes=reserve, staging_bytes=0,
                        policy=policy, phase=phase)
                    self.assertEqual(result['criticalReserveBytes'], reserve)
                    self.assertEqual(result['requiredBytes'], reserve)
                    self.assertTrue(result['allowed'])
                    if reserve:
                        below = SPACE.evaluate_install_space(
                            total_bytes=total, available_bytes=reserve - 1, staging_bytes=0,
                            policy=policy, phase=phase)
                        self.assertFalse(below['allowed'])
                        self.assertEqual(below['reason'], 'insufficient_space')

    def test_huge_integer_fractions_return_structured_invalid_policy(self):
        for digits in (400, 5000):
            for sign in (-1, 1):
                policy = {'criticalBytes': 100, 'criticalFraction': sign * 10**digits,
                          'safetyMarginBytes': 50}
                before = policy.copy()
                for phase in ('before-stage', 'after-stage'):
                    with self.subTest(digits=digits, sign=sign, phase=phase):
                        result = SPACE.evaluate_install_space(
                            total_bytes=1000, available_bytes=170, staging_bytes=20,
                            policy=policy, phase=phase)
                        self.assertFalse(result['allowed'])
                        self.assertEqual(result['reason'], 'invalid_policy')
                self.assertEqual(policy, before)

    def test_safe_integer_sum_boundary_and_overflow_refusals(self):
        maximum = SPACE.MAX_INTEGER
        policy = {'criticalBytes': maximum - 1, 'criticalFraction': 0,
                  'safetyMarginBytes': 1}
        for phase in ('before-stage', 'after-stage'):
            with self.subTest(phase=phase):
                result = SPACE.evaluate_install_space(
                    total_bytes=maximum, available_bytes=maximum, staging_bytes=0,
                    policy=policy, phase=phase)
                self.assertTrue(result['allowed'])
                self.assertEqual(result['requiredBytes'], maximum)
                overflow = SPACE.evaluate_install_space(
                    total_bytes=maximum, available_bytes=maximum, staging_bytes=0,
                    policy={**policy, 'criticalBytes': maximum}, phase=phase)
                self.assertEqual(overflow['reason'], 'invalid_policy')
        result = SPACE.evaluate_install_space(
            total_bytes=maximum, available_bytes=maximum, staging_bytes=1, policy=policy)
        self.assertEqual(result['reason'], 'invalid_estimate')

    def test_huge_integer_byte_fields_return_structured_refusals(self):
        policy = {'criticalBytes': 100, 'criticalFraction': 0.08, 'safetyMarginBytes': 50}
        for value in (SPACE.MAX_INTEGER + 1, 10**400, -10**400, 10**5000, -10**5000):
            for field, reason in [('total_bytes', 'invalid_capacity'),
                                  ('available_bytes', 'invalid_capacity'),
                                  ('staging_bytes', 'invalid_estimate'),
                                  ('criticalBytes', 'invalid_policy'),
                                  ('safetyMarginBytes', 'invalid_policy')]:
                with self.subTest(bits=value.bit_length(), negative=value < 0, field=field):
                    values = dict(total_bytes=1000, available_bytes=170,
                                  staging_bytes=20, policy=policy.copy())
                    if field in values:
                        values[field] = value
                    else:
                        values['policy'][field] = value
                    result = SPACE.evaluate_install_space(**values)
                    self.assertFalse(result['allowed'])
                    self.assertEqual(result['reason'], reason)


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
