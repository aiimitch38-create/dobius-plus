import React, { useCallback } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'

const RemoveFolderDialog = React.memo(function RemoveFolderDialog() {
  const activeModal = useAppStore((s) => s.activeModal)
  const modalData = useAppStore((s) => s.modalData)
  const closeModal = useAppStore((s) => s.closeModal)
  const removeProject = useAppStore((s) => s.removeProject)

  const isOpen = activeModal === 'confirm-remove-folder'
  const repoId = typeof modalData.repoId === 'string' ? modalData.repoId : ''
  const displayName = typeof modalData.displayName === 'string' ? modalData.displayName : ''
  const fromMainCheckout = modalData.fromMainCheckout === true

  const handleConfirm = useCallback(() => {
    if (repoId) {
      void removeProject(repoId)
    }
    closeModal()
  }, [closeModal, removeProject, repoId])

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        closeModal()
      }
    },
    [closeModal]
  )

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-sm sm:max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="text-sm">
            {translate('auto.components.sidebar.RemoveFolderDialog.b79b39d865', 'Remove Project')}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {/* Why (2026-11-25): deleting the main chip removed the whole project by surprise. */}
            {fromMainCheckout
              ? `${translate(
                  'sidebar.removeFolder.mainCheckout',
                  'This is the project’s main folder, not a separate workspace. Removing it removes the whole project and all of its workspaces from Dobius+.'
                )} `
              : null}
            {translate(
              'auto.components.sidebar.RemoveFolderDialog.e62415c3d0',
              'This only removes'
            )}{' '}
            <span className="break-all font-medium text-foreground">{displayName}</span>{' '}
            {translate(
              'auto.components.sidebar.RemoveFolderDialog.8c097ef04e',
              'from Dobius+. It is still on your disk.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {translate('auto.components.sidebar.RemoveFolderDialog.d36883e046', 'Cancel')}
          </Button>
          <Button variant="destructive" onClick={handleConfirm}>
            {translate('auto.components.sidebar.RemoveFolderDialog.4dc5b5065b', 'Remove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
})

export default RemoveFolderDialog
