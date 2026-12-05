#!/usr/bin/env python3
"""Read-only capacity calculation; not yet wired into the gated installer.

The caller supplies an advisory estimate or requests bounded candidate metadata
measurement. Unknown input refuses without changing the enrolled policy.
"""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
from fractions import Fraction
import importlib.util
import json
import math
import os
from pathlib import Path
import stat
import sys

# Loading the existing schema validator must not write caches beside source.
sys.dont_write_bytecode = True
_STATE_PATH = (Path(__file__).resolve().parent.parent / 'dobius' / 'config' /
               'scripts' / 'system-monitor' / 'monitor_state.py')
_SPEC = importlib.util.spec_from_file_location('install_space_monitor_state', _STATE_PATH)
_STATE = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_STATE)
MAX_INTEGER = _STATE.MAX_SAFE_INTEGER
_MEASUREMENT_SPEC = importlib.util.spec_from_file_location(
    'install_candidate_measurement', Path(__file__).with_name('install-candidate-measurement.py'))
_MEASUREMENT = importlib.util.module_from_spec(_MEASUREMENT_SPEC)
_MEASUREMENT_SPEC.loader.exec_module(_MEASUREMENT)


def _integer(value, positive=False):
    return type(value) is int and (1 if positive else 0) <= value <= MAX_INTEGER


def evaluate_install_space(*, total_bytes, available_bytes, staging_bytes, policy,
                           phase='before-stage'):
    """Apply the existing critical reserve and margin without modifying policy."""
    result = {'schemaVersion': 1, 'allowed': False, 'phase': phase,
              'enforcedByInstaller': False}
    if phase not in ('before-stage', 'after-stage'):
        return {**result, 'reason': 'invalid_phase'}
    if (not _integer(total_bytes, positive=True) or not _integer(available_bytes)
            or available_bytes > total_bytes):
        return {**result, 'reason': 'invalid_capacity'}
    if not isinstance(policy, dict):
        return {**result, 'reason': 'invalid_policy'}
    fraction = policy.get('criticalFraction')
    if (not _integer(policy.get('criticalBytes'))
            or not _integer(policy.get('safetyMarginBytes'))
            or type(fraction) not in (int, float)
            or not 0 <= fraction <= 1 or not math.isfinite(fraction)):
        return {**result, 'reason': 'invalid_policy'}
    # Use the policy's decimal representation so float multiplication cannot
    # round a required fractional reserve down at large capacity boundaries.
    ratio = Fraction(str(fraction))
    fractional_reserve = (total_bytes * ratio.numerator + ratio.denominator - 1) // ratio.denominator
    reserve = max(policy['criticalBytes'], fractional_reserve)
    minimum = reserve + policy['safetyMarginBytes']
    if minimum > MAX_INTEGER:
        return {**result, 'reason': 'invalid_policy'}
    result.update(availableBytes=available_bytes, totalBytes=total_bytes,
                  criticalReserveBytes=reserve, safetyMarginBytes=policy['safetyMarginBytes'],
                  minimumReserveAndMarginBytes=minimum, requiredBytes=None)
    if staging_bytes is not None and not _integer(staging_bytes):
        return {**result, 'reason': 'invalid_estimate'}
    if phase == 'before-stage' and staging_bytes is None:
        return {**result, 'reason': 'unknown_estimate'}
    # The stage already consumes space in the second sample; charging it again
    # would incorrectly require two additional copies before requesting quit.
    additional = staging_bytes if phase == 'before-stage' else 0
    required = minimum + additional
    if required > MAX_INTEGER:
        return {**result, 'reason': 'invalid_estimate'}
    allowed = available_bytes >= required
    return {**result, 'allowed': allowed,
            'reason': 'admitted' if allowed else 'insufficient_space',
            'additionalBytes': additional, 'requiredBytes': required,
            'shortfallBytes': max(0, required - available_bytes)}


@contextmanager
def _open_directory(path):
    path = Path(path)
    if (os.name != 'posix' or not hasattr(os, 'O_NOFOLLOW')
            or not path.is_absolute() or '..' in path.parts or len(path.parts) > 128):
        raise ValueError('Unsupported directory identity')
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    descriptor = os.open(path.anchor, flags)
    try:
        for name in path.parts[1:]:
            following = os.open(name, flags, dir_fd=descriptor)
            os.close(descriptor)
            descriptor = following
        yield descriptor
    finally:
        os.close(descriptor)


def load_policy(path):
    """Validate existing private configuration; never prepare or re-enroll it."""
    path = Path(path)
    with _open_directory(path.parent) as parent:
        descriptor = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                             dir_fd=parent)
    with os.fdopen(descriptor, 'rb') as stream:
        info = os.fstat(stream.fileno())
        if (not stat.S_ISREG(info.st_mode) or info.st_size > _STATE.MAX_JSON_BYTES
                or info.st_uid != os.getuid() or info.st_mode & 0o077):
            raise ValueError('Policy requires a bounded private regular file')
        content = stream.read(_STATE.MAX_JSON_BYTES + 1)
        if len(content) > _STATE.MAX_JSON_BYTES:
            raise ValueError('Policy exceeds read budget')
    return _STATE.validate_config(json.loads(content))['policy']


def sample_available_space(path):
    """Sample an explicit local destination descriptor, not rejected enrollment."""
    with _open_directory(path) as descriptor:
        identity = os.fstat(descriptor)
        capacity = os.fstatvfs(descriptor)
        current = os.stat(path, follow_symlinks=False)
        if ((identity.st_dev, identity.st_ino) != (current.st_dev, current.st_ino)
                or not stat.S_ISDIR(current.st_mode)):
            raise ValueError('Destination identity changed during capacity sample')
        if capacity.f_frsize <= 0 or capacity.f_blocks <= 0 or capacity.f_bavail < 0:
            raise ValueError('Capacity unavailable')
        return {'source': 'destination_statvfs',
                'sampledAt': datetime.now(timezone.utc).isoformat(),
                'device': identity.st_dev, 'inode': identity.st_ino,
                'allocationUnit': max(4096, capacity.f_frsize),
                'totalBytes': capacity.f_blocks * capacity.f_frsize,
                'availableBytes': capacity.f_bavail * capacity.f_frsize}


def measure_candidate(path, **limits):
    return _MEASUREMENT.measure_candidate(path, open_directory=_open_directory, **limits)


def verify_candidate(path, receipt, **limits):
    if (not isinstance(receipt, dict) or type(receipt.get('schemaVersion')) is not int
            or receipt.get('schemaVersion') != 1
            or receipt.get('complete') is not True):
        raise ValueError('invalid_candidate_receipt')
    current = measure_candidate(path, allocation_unit=receipt.get('allocationUnit'), **limits)
    if current != receipt:
        raise ValueError('candidate_changed')
    return current


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--parent', type=Path, required=True,
                        help='Existing canonical local destination directory')
    parser.add_argument('--config', type=Path,
                        default=_STATE.default_state_dir() / 'config.json')
    estimate = parser.add_mutually_exclusive_group()
    estimate.add_argument('--staging-bytes', type=int,
                          help='Explicit advisory estimate; not an installer admission receipt')
    estimate.add_argument('--candidate', type=Path, help='Measure an absolute canonical local candidate')
    parser.add_argument('--phase', choices=['before-stage', 'after-stage'], default='before-stage')
    args = parser.parse_args()
    try:
        policy = load_policy(args.config)
    except (OSError, ValueError, OverflowError):
        result = {'schemaVersion': 1, 'allowed': False, 'enforcedByInstaller': False,
                  'reason': 'policy_unavailable'}
    else:
        try:
            sample = sample_available_space(args.parent)
        except (OSError, ValueError, OverflowError):
            result = {'schemaVersion': 1, 'allowed': False, 'enforcedByInstaller': False,
                      'reason': 'capacity_unavailable'}
        else:
            measurement = None
            try:
                if args.candidate is not None:
                    measurement = measure_candidate(args.candidate,
                                                    allocation_unit=sample['allocationUnit'])
            except (OSError, ValueError, OverflowError):
                result = {'schemaVersion': 1, 'allowed': False, 'enforcedByInstaller': False,
                          'reason': 'candidate_unmeasurable'}
            else:
                result = evaluate_install_space(
                    total_bytes=sample['totalBytes'], available_bytes=sample['availableBytes'],
                    staging_bytes=measurement['estimatedCopyBytes'] if measurement else args.staging_bytes,
                    policy=policy, phase=args.phase)
                if measurement is not None:
                    result['measurement'] = measurement
            result['sample'] = sample
    print(json.dumps(result, allow_nan=False, sort_keys=True))
    return 0 if result['allowed'] else 12


if __name__ == '__main__':
    sys.exit(main())
