"""Read-only local install-layout observations; no admission or ownership grant.

A future installer must supply a verified descriptor opener, hold its own lock,
prove stage creation/contents and bind its runtime before consuming these facts.
"""
import math
import os
from pathlib import Path
import stat
import sys
import time
import unicodedata

MAX_IDENTITY = 2**53 - 1
_KEYS = {'schemaVersion', 'phase', 'enforcedByInstaller', 'ownershipVerified',
         'paths', 'parent', 'backup', 'destination', 'stage', 'rollback',
         'currentRecord', 'rollbackRecord'}


class _Deadline:
    def __init__(self, seconds, clock):
        if type(seconds) not in (int, float) or not 0 < seconds <= 10:
            raise ValueError('invalid_layout_budget')
        self.seconds, self.clock, self.started = seconds, clock, clock()

    def check(self):
        elapsed = self.clock() - self.started
        if not math.isfinite(elapsed) or elapsed < 0 or elapsed > self.seconds:
            raise ValueError('layout_time_budget_exceeded')


def _path(value):
    if not isinstance(value, (str, Path)):
        raise ValueError('invalid_layout_path')
    path = Path(value)
    if (not path.is_absolute() or '..' in path.parts or len(path.parts) > 128
            or len(str(path)) > 4096 or str(path) != str(value)):
        raise ValueError('invalid_layout_path')
    return path


def _paths(destination, backup):
    destination, backup = _path(destination), _path(backup)
    if not destination.name.endswith('.app') or len(destination.name) <= 4:
        raise ValueError('invalid_layout_path')
    stage = destination.with_name(destination.name[:-4] + '.new.app')
    def parts(path):
        # Conservatively refuse Darwin spelling aliases even on case-sensitive volumes.
        return tuple(unicodedata.normalize('NFD', part).casefold() for part in path.parts) if (
            sys.platform == 'darwin') else path.parts
    backup_parts = parts(backup)
    for bundle in (destination, stage):
        bundle_parts = parts(bundle)
        common = min(len(backup_parts), len(bundle_parts))
        if backup_parts[:common] == bundle_parts[:common]:
            raise ValueError('overlapping_layout_paths')
    return {'destination': str(destination), 'stage': str(stage), 'backup': str(backup)}


def _identity(info, full=False):
    if any(type(value) is not int or not 0 <= value <= MAX_IDENTITY
           for value in (info.st_dev, info.st_ino, info.st_uid, info.st_gid)):
        raise ValueError('unsupported_layout_identity')
    value = {'device': info.st_dev, 'inode': info.st_ino, 'mode': info.st_mode,
             'uid': info.st_uid, 'gid': info.st_gid}
    if full:
        # Nanosecond timestamps exceed JavaScript's safe integer range.
        value.update(size=info.st_size, links=info.st_nlink,
                     mtimeNs=str(info.st_mtime_ns), ctimeNs=str(info.st_ctime_ns))
    return value


def _entry(descriptor, name, device, kind=None):
    try:
        info = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
    except FileNotFoundError:
        return None
    if info.st_dev != device:
        raise ValueError('cross_device_layout')
    if ((kind == 'directory' and not stat.S_ISDIR(info.st_mode)) or
            (kind == 'file' and not stat.S_ISREG(info.st_mode))):
        raise ValueError('unsupported_layout_entry_type')
    if kind == 'file' and not 0 <= info.st_size <= 2 * 1024**2:
        raise ValueError('layout_record_size_exceeded')
    return _identity(info, full=True)


def _entries(parent, backup, paths, device, stage_expected):
    stage = _entry(parent, Path(paths['stage']).name, device)
    if stage_expected is None:
        if stage is not None:
            raise ValueError('preexisting_stage_exists')
    elif stage != stage_expected or not stat.S_ISDIR(stage['mode']):
        raise ValueError('stage_identity_changed')
    return {'destination': _entry(parent, Path(paths['destination']).name, device, 'directory'),
            'stage': stage, 'rollback': _entry(backup, 'Dobius+.previous', device, 'directory'),
            'currentRecord': _entry(backup, 'INSTALL-PROVENANCE.json', device, 'file'),
            'rollbackRecord': _entry(backup, 'Dobius+.previous.INSTALL-PROVENANCE.json', device, 'file')}


def _observe(destination, backup, stage_expected, open_directory, deadline):
    if os.name != 'posix' or not hasattr(os, 'O_NOFOLLOW') or not hasattr(os, 'O_DIRECTORY'):
        raise ValueError('unsupported_layout_platform')
    paths = _paths(destination, backup)
    parent_path = Path(paths['destination']).parent
    deadline.check()
    with open_directory(parent_path) as parent, open_directory(Path(paths['backup'])) as backups:
        parent_identity, backup_identity = _identity(os.fstat(parent)), _identity(os.fstat(backups))
        if (not stat.S_ISDIR(parent_identity['mode']) or not stat.S_ISDIR(backup_identity['mode'])
                or parent_identity['device'] != backup_identity['device']):
            raise ValueError('cross_device_layout')
        entries = _entries(parent, backups, paths, parent_identity['device'], stage_expected)
        for other in (parent_identity, entries['destination'], entries['stage']):
            if other is not None and (other['device'], other['inode']) == (
                    backup_identity['device'], backup_identity['inode']):
                raise ValueError('overlapping_layout_identities')
        deadline.check()
        with open_directory(parent_path) as current, open_directory(Path(paths['backup'])) as current_backup:
            if (_identity(os.fstat(current)) != parent_identity
                    or _identity(os.fstat(current_backup)) != backup_identity):
                raise ValueError('layout_changed')
            if _entries(current, current_backup, paths, parent_identity['device'], stage_expected) != entries:
                raise ValueError('layout_changed')
    return {'schemaVersion': 1, 'phase': 'before-stage' if stage_expected is None else 'staged',
            'enforcedByInstaller': False, 'ownershipVerified': False, 'paths': paths,
            'parent': parent_identity, 'backup': backup_identity, **entries}


def _validate_receipt(receipt):
    if (not isinstance(receipt, dict) or set(receipt) != _KEYS
            or type(receipt['schemaVersion']) is not int or receipt['schemaVersion'] != 1
            or receipt['phase'] not in ('before-stage', 'staged')
            or receipt['enforcedByInstaller'] is not False or receipt['ownershipVerified'] is not False
            or not isinstance(receipt['paths'], dict)
            or set(receipt['paths']) != {'destination', 'stage', 'backup'}
            or (receipt['phase'] == 'staged' and not isinstance(receipt['stage'], dict))
            or (receipt['phase'] == 'before-stage' and receipt['stage'] is not None)):
        raise ValueError('invalid_layout_receipt')
    paths = receipt['paths']
    if _paths(paths['destination'], paths['backup']) != paths:
        raise ValueError('invalid_layout_receipt')


def capture_layout(destination, backup, *, open_directory, max_seconds=2.0, clock=time.monotonic):
    deadline = _Deadline(max_seconds, clock)
    result = _observe(destination, backup, None, open_directory, deadline)
    deadline.check()
    return result


def bind_stage(receipt, stage_descriptor, *, open_directory, max_seconds=2.0, clock=time.monotonic):
    deadline = _Deadline(max_seconds, clock)
    _validate_receipt(receipt)
    if receipt['phase'] != 'before-stage':
        raise ValueError('invalid_layout_phase')
    info = os.fstat(stage_descriptor)
    if not stat.S_ISDIR(info.st_mode):
        raise ValueError('stage_identity_changed')
    stage_identity = _identity(info, full=True)
    paths = receipt['paths']
    result = _observe(paths['destination'], paths['backup'], stage_identity, open_directory, deadline)
    if result != {**receipt, 'phase': 'staged', 'stage': stage_identity}:
        raise ValueError('layout_changed')
    # The caller can close or rebind its borrowed descriptor during observation.
    current = os.fstat(stage_descriptor)
    if not stat.S_ISDIR(current.st_mode) or _identity(current, full=True) != result['stage']:
        raise ValueError('stage_identity_changed')
    deadline.check()
    return result


def verify_layout(receipt, *, open_directory, max_seconds=2.0, clock=time.monotonic):
    deadline = _Deadline(max_seconds, clock)
    _validate_receipt(receipt)
    paths = receipt['paths']
    result = _observe(paths['destination'], paths['backup'], receipt['stage'], open_directory, deadline)
    if result != receipt:
        raise ValueError('layout_changed')
    deadline.check()
    return result
