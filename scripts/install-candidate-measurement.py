"""Bounded, descriptor-relative metadata estimate for a normal recursive copy.

Attribute names and sizes are bounded; attribute/file values are never read.
This is a conservative estimate, not an immutable copy or capacity reservation.
"""
import ctypes
import hashlib
import json
import math
import os
from pathlib import Path
import posixpath
import stat
import sys
import time

MAX_INTEGER = 2**53 - 1


def _signature(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_size, info.st_nlink,
            info.st_blocks, info.st_mtime_ns, info.st_ctime_ns, getattr(info, 'st_flags', 0))


def _attribute_sizes(descriptor, name=None):
    darwin = sys.platform == 'darwin'
    native = ctypes.CDLL(None, use_errno=True)
    prefix = '/dev/fd' if darwin else '/proc/self/fd'
    source = descriptor if name is None else os.fsencode(f'{prefix}/{descriptor}/{name}')
    source_type = ctypes.c_int if name is None else ctypes.c_char_p
    try:
        listing = getattr(native, 'flistxattr' if name is None else 'listxattr' if darwin else 'llistxattr')
        getter = getattr(native, 'fgetxattr' if name is None else 'getxattr' if darwin else 'lgetxattr')
    except AttributeError as error:
        raise ValueError('unsupported_metadata_platform') from error
    listing.argtypes = [source_type, ctypes.c_void_p, ctypes.c_size_t] + ([ctypes.c_int] if darwin else [])
    listing.restype = getter.restype = ctypes.c_ssize_t
    getter.argtypes = [source_type, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_size_t] + (
        [ctypes.c_uint32, ctypes.c_int] if darwin else [])
    options = [1 if name is not None else 0] if darwin else []
    size = listing(source, None, 0, *options)
    if size < 0:
        raise OSError(ctypes.get_errno(), 'candidate_metadata_unavailable')
    if size > 8192:
        raise ValueError('attribute_name_budget_exceeded')
    if not size:
        return []
    names = ctypes.create_string_buffer(size)
    if listing(source, names, size, *options) != size:
        raise ValueError('candidate_changed')
    encoded = names.raw
    keys = encoded[:-1].split(b'\0')
    if encoded[-1:] != b'\0' or len(keys) > 128 or not all(keys):
        raise ValueError('attribute_name_budget_exceeded')
    result = []
    for key in sorted(keys):
        length = getter(source, key, None, 0, *([0, *options] if darwin else []))
        if length < 0:
            raise OSError(ctypes.get_errno(), 'candidate_metadata_unavailable')
        result.append((key, length))
    return result


def _metadata_cost(descriptor, unit, name=None):
    attributes = _attribute_sizes(descriptor, name)
    if sum(size for _, size in attributes) > 2 * 1024**2:
        raise ValueError('attribute_size_budget_exceeded')
    cost = unit + sum(((size + len(key) + unit - 1) // unit + 1) * unit for key, size in attributes)
    return cost, [(key.hex(), size) for key, size in attributes]


class _Scan:
    def __init__(self, unit, max_entries, max_depth, max_name_bytes, max_seconds, clock):
        self.unit, self.max_entries, self.max_depth = unit, max_entries, max_depth
        self.max_name_bytes, self.max_seconds, self.clock = max_name_bytes, max_seconds, clock
        self.started = clock()
        self.entries = self.names = self.logical = self.allocated = self.estimate = 0
        self.symlinks = self.metadata = 0
        self.source, self.manifest = hashlib.sha256(), hashlib.sha256()

    def check(self):
        elapsed = self.clock() - self.started
        if not math.isfinite(elapsed) or elapsed < 0 or elapsed > self.max_seconds:
            raise ValueError('time_budget_exceeded')

    def record(self, relative, info, kind, metadata, target=None):
        self.check()
        self.entries += 1
        if self.entries > self.max_entries:
            raise ValueError('entry_budget_exceeded')
        allocated = info.st_blocks * 512
        if info.st_size < 0 or allocated < 0:
            raise ValueError('invalid_size')
        content = info.st_size if kind == 'file' else len(os.fsencode(target)) if target is not None else 0
        self.logical += info.st_size if kind == 'file' else 0
        self.allocated += allocated
        allowance, attribute_shape = metadata
        self.metadata += allowance
        # Charge hardlinks independently, and do not credit sparse/clone savings.
        body = max(content, allocated)
        self.estimate += ((body + self.unit - 1) // self.unit) * self.unit + allowance
        if max(self.logical, self.allocated, self.estimate) > MAX_INTEGER:
            raise ValueError('size_overflow')
        row = (relative, kind, stat.S_IMODE(info.st_mode), content, target, attribute_shape)
        for digest, value in [(self.manifest, row), (self.source, (row, _signature(info)))]:
            digest.update(json.dumps(value, ensure_ascii=True, separators=(',', ':')).encode() + b'\n')

    def directory(self, descriptor, relative, device, depth):
        self.check()
        if depth > self.max_depth:
            raise ValueError('depth_budget_exceeded')
        before = os.fstat(descriptor)
        if before.st_dev != device:
            raise ValueError('foreign_mount')
        self.record(relative, before, 'directory', _metadata_cost(descriptor, self.unit))
        names = []
        with os.scandir(descriptor) as entries:
            for entry in entries:
                self.check()
                self.names += len(os.fsencode(entry.name))
                if self.names > self.max_name_bytes:
                    raise ValueError('name_budget_exceeded')
                if self.entries + len(names) + 1 > self.max_entries:
                    raise ValueError('entry_budget_exceeded')
                names.append(entry.name)
        for name in sorted(names):
            self.check()
            child = relative + '/' + name if relative else name
            info = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
            if info.st_dev != device:
                raise ValueError('foreign_mount')
            if stat.S_ISLNK(info.st_mode):
                target = os.readlink(name, dir_fd=descriptor)
                normalized = posixpath.normpath(posixpath.join(posixpath.dirname(child), target))
                if posixpath.isabs(target) or normalized == '..' or normalized.startswith('../'):
                    raise ValueError('unsupported_symlink')
                if sys.platform == 'darwin':
                    # O_SYMLINK opens the link itself; O_NOFOLLOW would reject it on Darwin.
                    if not hasattr(os, 'O_SYMLINK'):
                        raise ValueError('unsupported_metadata_platform')
                    link = os.open(name, os.O_RDONLY | os.O_SYMLINK,
                                   dir_fd=descriptor)
                    try:
                        if _signature(info) != _signature(os.fstat(link)):
                            raise ValueError('candidate_changed')
                        metadata = _metadata_cost(link, self.unit)
                    finally:
                        os.close(link)
                else:
                    metadata = _metadata_cost(descriptor, self.unit, name)
                if _signature(info) != _signature(os.stat(name, dir_fd=descriptor, follow_symlinks=False)):
                    raise ValueError('candidate_changed')
                self.symlinks += 1
                self.record(child, info, 'symlink', metadata, target)
                continue
            directory = stat.S_ISDIR(info.st_mode)
            if not directory and not stat.S_ISREG(info.st_mode):
                raise ValueError('unsupported_special_file')
            flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
            if directory:
                flags |= os.O_DIRECTORY
            opened = os.open(name, flags, dir_fd=descriptor)
            try:
                if _signature(info) != _signature(os.fstat(opened)):
                    raise ValueError('candidate_changed')
                if directory:
                    self.directory(opened, child, device, depth + 1)
                else:
                    metadata = _metadata_cost(opened, self.unit)
                    if _signature(info) != _signature(os.fstat(opened)):
                        raise ValueError('candidate_changed')
                    self.record(child, info, 'file', metadata)
                if _signature(info) != _signature(os.stat(name, dir_fd=descriptor, follow_symlinks=False)):
                    raise ValueError('candidate_changed')
            finally:
                os.close(opened)
        if _signature(before) != _signature(os.fstat(descriptor)):
            raise ValueError('candidate_changed')
        self.check()


def measure_candidate(path, *, open_directory, allocation_unit=4096, max_entries=50000,
                      max_depth=64, max_name_bytes=2*1024**2, max_seconds=2.0,
                      clock=time.monotonic):
    integers = [(allocation_unit, 512, 1024**2), (max_entries, 1, 100000),
                (max_depth, 0, 128), (max_name_bytes, 1, 2*1024**2)]
    if (sys.platform not in ('darwin', 'linux') or
            any(type(value) is not int or not low <= value <= high for value, low, high in integers)
            or allocation_unit & (allocation_unit - 1)
            or type(max_seconds) not in (int, float) or not 0 < max_seconds <= 10):
        raise ValueError('invalid_measurement_budget')
    path = Path(path)
    scan = _Scan(allocation_unit, max_entries, max_depth, max_name_bytes, max_seconds, clock)
    with open_directory(path) as descriptor:
        identity = os.fstat(descriptor)
        scan.directory(descriptor, '', identity.st_dev, 0)
        with open_directory(path) as current:
            if _signature(identity) != _signature(os.fstat(current)):
                raise ValueError('candidate_changed')
    # Final path revalidation and descriptor teardown must fit the same budget.
    scan.check()
    return {'schemaVersion': 1, 'complete': True, 'contentVerified': False,
            'estimateKind': 'metadata_planning', 'allocationUnit': allocation_unit,
            'entryCount': scan.entries, 'symlinkCount': scan.symlinks,
            'logicalBytes': scan.logical, 'observedAllocatedBytes': scan.allocated,
            'metadataAllowanceBytes': scan.metadata, 'estimatedCopyBytes': scan.estimate,
            'device': identity.st_dev, 'inode': identity.st_ino,
            'sourceDigest': scan.source.hexdigest(), 'manifestDigest': scan.manifest.hexdigest()}
