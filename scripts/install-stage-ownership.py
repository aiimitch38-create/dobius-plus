"""Unused local stage lifecycle: exclusive creation and empty-only cleanup.

Requires a cooperating transaction lock and exclusive handle lifetime. No receipt
grants cleanup authority, no recursive deletion exists, and no installer calls it.
"""
import copy
import errno
import importlib.util
import os
from pathlib import Path
import sys
import time

sys.dont_write_bytecode = True
_SPEC = importlib.util.spec_from_file_location(
    'stage_owner_layout', Path(__file__).with_name('install-transaction-layout.py'))
_LAYOUT = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(_LAYOUT)


class StageOwner:
    def __init__(self, *args, **kwargs):
        raise TypeError('use_create_stage_not_a_serialized_receipt')

    def __copy__(self):
        raise TypeError('stage_owner_cannot_be_copied')

    def __deepcopy__(self, memo):
        raise TypeError('stage_owner_cannot_be_copied')

    def __reduce_ex__(self, protocol):
        raise TypeError('stage_owner_cannot_be_serialized')

    def snapshot(self):
        return {'state': self._state, 'stagePath': self._before['paths']['stage'],
                'stage': dict(self._stage_identity), 'enforcedByInstaller': False,
                'contentVerified': False}

    def _close(self):
        descriptor, context = self._stage_fd, self._parent_context
        self._stage_fd = self._parent_fd = self._parent_context = None
        try:
            if descriptor is not None:
                os.close(descriptor)
        finally:
            if context is not None:
                context.__exit__(None, None, None)

    def _assert_owned(self, deadline):
        deadline.check()
        if _LAYOUT._identity(os.fstat(self._parent_fd)) != self._before['parent']:
            raise ValueError('stage_parent_changed')
        # Reuse final borrowed-descriptor revalidation; observations remain non-authoritative.
        _LAYOUT.bind_stage(self._before, self._stage_fd, open_directory=self._open_directory,
                           max_seconds=self._seconds, clock=self._clock)
        path_identity = os.stat(Path(self._before['paths']['stage']).name,
                                dir_fd=self._parent_fd, follow_symlinks=False)
        if (_LAYOUT._identity(os.fstat(self._parent_fd)) != self._before['parent']
                or _LAYOUT._identity(os.fstat(self._stage_fd)) != self._stage_identity
                or _LAYOUT._identity(path_identity) != self._stage_identity):
            raise ValueError('stage_identity_changed')
        deadline.check()

    def cleanup_empty(self):
        if self._state != 'preparing':
            return {'removed': False, 'reason': 'already_removed' if self._state == 'removed'
                    else 'cleanup_disarmed', 'enforcedByInstaller': False}
        deadline = _LAYOUT._Deadline(self._seconds, self._clock)
        try:
            self._assert_owned(deadline)
            try:
                # The kernel refuses a populated directory; never unlink its contents.
                os.rmdir(Path(self._before['paths']['stage']).name, dir_fd=self._parent_fd)
            except OSError as error:
                if error.errno not in (errno.ENOTEMPTY, errno.EEXIST):
                    raise
                deadline.check()
                return {'removed': False, 'reason': 'nonempty_stage_preserved',
                        'enforcedByInstaller': False}
        except BaseException:
            self.disarm_cleanup()
            raise
        self._state = 'removed'
        self._close()
        deadline.check()
        return {'removed': True, 'reason': 'owned_empty_stage_removed', 'enforcedByInstaller': False}

    def disarm_cleanup(self):
        # Retire before closing: errors must not make a possible swapped-out bundle disposable.
        if self._state == 'preparing':
            self._state = 'retired'
        self._close()
        return self.snapshot()

    def preserve_interrupted_copy(self):
        if self._state in ('removed', 'retired'):
            return {'removed': False, 'reason': 'already_removed' if self._state == 'removed'
                    else 'cleanup_disarmed', 'enforcedByInstaller': False}
        # Retire before release; an interruption never grants populated cleanup or a later empty retry.
        self._state = 'recovery_required'
        self._close()
        return {'removed': False, 'reason': 'interrupted_copy_requires_recovery',
                'enforcedByInstaller': False}

    def close(self):
        return self.disarm_cleanup()

    def __enter__(self):
        if self._state != 'preparing':
            raise ValueError('stage_owner_not_active')
        return self

    def __exit__(self, *error):
        self.close()


def create_stage(receipt, *, open_directory, max_seconds=2.0, clock=time.monotonic):
    deadline = _LAYOUT._Deadline(max_seconds, clock)
    before = copy.deepcopy(receipt)
    _LAYOUT.verify_layout(before, open_directory=open_directory, max_seconds=max_seconds, clock=clock)
    if before['phase'] != 'before-stage':
        raise ValueError('stage_creation_requires_before_stage')
    parent_path = Path(before['paths']['destination']).parent
    stage_name = Path(before['paths']['stage']).name
    parent_context = open_directory(parent_path)
    parent = parent_context.__enter__()
    stage = None
    try:
        if _LAYOUT._identity(os.fstat(parent)) != before['parent']:
            raise ValueError('stage_parent_changed')
        with open_directory(parent_path) as current:
            if _LAYOUT._identity(os.fstat(current)) != before['parent']:
                raise ValueError('stage_parent_changed')
        deadline.check()
        os.mkdir(stage_name, mode=0o700, dir_fd=parent)
        deadline.check()
        created = _LAYOUT._identity(os.stat(stage_name, dir_fd=parent, follow_symlinks=False), full=True)
        stage = os.open(stage_name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_NONBLOCK,
                        dir_fd=parent)
        if _LAYOUT._identity(os.fstat(stage), full=True) != created:
            raise ValueError('stage_identity_changed')
        deadline.check()
        _LAYOUT.bind_stage(before, stage, open_directory=open_directory,
                           max_seconds=max_seconds, clock=clock)
        owner = object.__new__(StageOwner)
        owner._before, owner._open_directory = before, open_directory
        owner._seconds, owner._clock = max_seconds, clock
        owner._stage_fd, owner._parent_fd, owner._parent_context = stage, parent, parent_context
        owner._stage_identity = _LAYOUT._identity(os.fstat(stage))
        owner._state = 'preparing'
        owner._assert_owned(deadline)
        return owner
    except BaseException:
        # Creation/validation uncertainty preserves the name for explicit recovery, never auto-removal.
        try:
            if stage is not None:
                os.close(stage)
        finally:
            parent_context.__exit__(None, None, None)
        raise
