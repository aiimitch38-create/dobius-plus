"""Interrupted-copy refusal with tiny fixture data; never run an installer."""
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


SPACE = load('recovery_space_fixture', ROOT / 'scripts/install-space.py')
LAYOUT = load('recovery_layout_fixture', ROOT / 'scripts/install-transaction-layout.py')
OWNER = load('recovery_owner_fixture', ROOT / 'scripts/install-stage-ownership.py')


@unittest.skipUnless(os.name == 'posix', 'Local descriptor fixtures only')
class InterruptedStageTests(unittest.TestCase):
    def setUp(self):
        temp = ROOT / 'out/stage-recovery-fixtures'
        temp.mkdir(parents=True, exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(dir=temp)
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.parent = self.root / 'Applications'
        self.parent.mkdir()
        self.destination = self.parent / 'Dobius+.app'
        self.destination.mkdir()
        (self.destination / 'keep').write_bytes(b'installed')
        self.backup = self.root / 'backups'
        self.backup.mkdir()
        self.rollback = self.backup / 'Dobius+.previous'
        self.rollback.mkdir()
        (self.rollback / 'keep').write_bytes(b'rollback')
        self.record = self.backup / 'INSTALL-PROVENANCE.json'
        self.record.write_bytes(b'provenance')
        self.stage = self.parent / 'Dobius+.new.app'
        before = LAYOUT.capture_layout(self.destination, self.backup,
                                       open_directory=SPACE._open_directory)
        self.owner = OWNER.create_stage(before, open_directory=SPACE._open_directory)
        self.addCleanup(self.owner.close)

    def assert_protected(self):
        self.assertEqual((self.destination / 'keep').read_bytes(), b'installed')
        self.assertEqual((self.rollback / 'keep').read_bytes(), b'rollback')
        self.assertEqual(self.record.read_bytes(), b'provenance')

    def assert_refusal(self, result):
        self.assertFalse(result['removed'])
        self.assertEqual(result['reason'], 'interrupted_copy_requires_recovery')
        self.assertFalse(result['enforcedByInstaller'])
        self.assertEqual(self.owner.snapshot()['state'], 'recovery_required')
        self.assertFalse(self.owner.snapshot()['contentVerified'])
        self.assertEqual(self.owner.cleanup_empty()['reason'], 'cleanup_disarmed')

    def test_partial_file_preserves_bytes_and_closes_cleanup_handle(self):
        payload = self.stage / 'partial'
        payload.write_bytes(b'partially-copied-data')
        descriptors = (self.owner._stage_fd, self.owner._parent_fd)
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertEqual(payload.read_bytes(), b'partially-copied-data')
        for descriptor in descriptors:
            with self.assertRaises(OSError) as caught:
                os.fstat(descriptor)
            self.assertEqual(caught.exception.errno, errno.EBADF)
        self.assert_protected()

    def test_nested_and_unowned_entries_remain_byte_identical(self):
        nested = self.stage / 'Contents' / 'Resources'
        nested.mkdir(parents=True)
        (nested / 'copied').write_bytes(b'partial-copy')
        (nested / '.unowned').write_bytes(b'unowned-data')
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertEqual((nested / 'copied').read_bytes(), b'partial-copy')
        self.assertEqual((nested / '.unowned').read_bytes(), b'unowned-data')
        self.assert_protected()

    def test_hardlinked_data_and_link_count_are_unchanged(self):
        external = self.root / 'external'
        external.write_bytes(b'external-data')
        os.link(external, self.stage / 'linked')
        links = external.stat().st_nlink
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertEqual(external.stat().st_nlink, links)
        self.assertEqual((self.stage / 'linked').read_bytes(), b'external-data')

    def test_symlink_targets_and_dangling_links_are_untouched(self):
        external = self.root / 'external'
        external.write_bytes(b'external-data')
        (self.stage / 'outside').symlink_to(external)
        (self.stage / 'missing').symlink_to(self.root / 'missing')
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertEqual(os.readlink(self.stage / 'outside'), str(external))
        self.assertTrue((self.stage / 'missing').is_symlink())
        self.assertEqual(external.read_bytes(), b'external-data')

    def test_empty_interrupted_stage_also_requires_explicit_recovery(self):
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertTrue(self.stage.exists())

    def test_draining_data_after_refusal_cannot_reactivate_empty_cleanup(self):
        payload = self.stage / 'partial'
        payload.write_bytes(b'partial')
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        payload.unlink()  # The test's caller drains only its own fixture payload.
        self.assertEqual(self.owner.cleanup_empty()['reason'], 'cleanup_disarmed')
        self.assertTrue(self.stage.exists())

    def test_retired_before_swap_boundary_never_becomes_active_recovery_owner(self):
        self.owner.disarm_cleanup()
        self.stage.rename(self.parent / 'prepared-new-bundle')
        self.stage.mkdir()
        (self.stage / 'previous-bundle').write_bytes(b'rollback-data')
        result = self.owner.preserve_interrupted_copy()
        self.assertEqual(result['reason'], 'cleanup_disarmed')
        self.assertEqual(self.owner.snapshot()['state'], 'retired')
        self.assertEqual((self.stage / 'previous-bundle').read_bytes(), b'rollback-data')
        self.assert_protected()

    def test_removed_handle_cannot_reacquire_a_new_unowned_stage(self):
        self.assertTrue(self.owner.cleanup_empty()['removed'])
        self.stage.mkdir()
        (self.stage / 'unowned').write_bytes(b'keep')
        result = self.owner.preserve_interrupted_copy()
        self.assertEqual(result['reason'], 'already_removed')
        self.assertEqual(self.owner.snapshot()['state'], 'removed')
        self.assertEqual((self.stage / 'unowned').read_bytes(), b'keep')

    def test_replaced_path_preserves_both_owned_and_unowned_trees(self):
        (self.stage / 'partial').write_bytes(b'partial')
        old = self.parent / 'owned-old'
        self.stage.rename(old)
        self.stage.mkdir()
        (self.stage / 'unowned').write_bytes(b'foreign')
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertEqual((old / 'partial').read_bytes(), b'partial')
        self.assertEqual((self.stage / 'unowned').read_bytes(), b'foreign')

    def test_refusal_neither_walks_paths_nor_invokes_deletion(self):
        (self.stage / 'partial').write_bytes(b'keep')
        with patch.object(OWNER.os, 'stat', side_effect=AssertionError('no path observation')), \
                patch.object(OWNER.os, 'fstat', side_effect=AssertionError('no identity claim')), \
                patch.object(OWNER.os, 'rmdir', side_effect=AssertionError('no removal')), \
                patch.object(OWNER.os, 'unlink', side_effect=AssertionError('no unlink')), \
                patch.object(OWNER.os, 'rename', side_effect=AssertionError('no move')):
            self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertEqual((self.stage / 'partial').read_bytes(), b'keep')

    def test_refusal_does_not_depend_on_a_working_clock(self):
        def unavailable():
            raise RuntimeError('clock unavailable')
        self.owner._clock = unavailable
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertTrue(self.stage.exists())

    def test_close_error_leaves_recovery_state_and_retry_cannot_delete(self):
        (self.stage / 'partial').write_bytes(b'keep')
        original = self.owner._close

        def fail_after_release():
            original()
            raise OSError('fixture close error')

        with patch.object(self.owner, '_close', side_effect=fail_after_release):
            with self.assertRaises(OSError):
                self.owner.preserve_interrupted_copy()
        self.assertEqual(self.owner.snapshot()['state'], 'recovery_required')
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertEqual((self.stage / 'partial').read_bytes(), b'keep')

    def test_repeated_refusal_close_and_context_cannot_reactivate_cleanup(self):
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.owner.close()
        self.owner.disarm_cleanup()
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        with self.assertRaises(ValueError):
            self.owner.__enter__()
        self.assertTrue(self.stage.exists())

    def test_snapshot_is_not_recovery_or_cleanup_authority(self):
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        snapshot = self.owner.snapshot()
        snapshot['state'] = 'preparing'
        with self.assertRaises(TypeError):
            OWNER.StageOwner(snapshot)
        self.assertEqual(self.owner.snapshot()['state'], 'recovery_required')
        self.assertEqual(self.owner.cleanup_empty()['reason'], 'cleanup_disarmed')

    def test_missing_stage_is_not_recreated_or_asserted_present(self):
        self.stage.rmdir()
        self.assert_refusal(self.owner.preserve_interrupted_copy())
        self.assertFalse(self.stage.exists())


if __name__ == '__main__':
    unittest.main()
