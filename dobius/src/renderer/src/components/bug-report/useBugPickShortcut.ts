import { useEffect, useRef } from 'react'
import { useAppStore } from '@/store'
import { getKeybindingContext } from '@/hooks/dispatch-global-keyboard-shortcut'
import { keybindingMatchesAction } from '../../../../shared/keybindings'

const isMac = navigator.userAgent.includes('Mac')
const shortcutPlatform: NodeJS.Platform = isMac
  ? 'darwin'
  : navigator.userAgent.includes('Windows')
    ? 'win32'
    : 'linux'

/** Starts pick mode on the "Report a problem by clicking it" chord. Its own
 *  capture listener, so the chord works over terminals like other app keys. */
export function useBugPickShortcut(onStart: () => void, enabled: boolean): void {
  const keybindings = useAppStore((s) => s.keybindings)
  const terminalShortcutPolicy = useAppStore((s) => s.settings?.terminalShortcutPolicy)
  const latest = useRef({ onStart, enabled, keybindings, terminalShortcutPolicy })
  latest.current = { onStart, enabled, keybindings, terminalShortcutPolicy }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const current = latest.current
      if (!current.enabled || event.repeat || event.defaultPrevented) {
        return
      }
      const matched = keybindingMatchesAction(
        'bugReport.pickElement',
        event,
        shortcutPlatform,
        current.keybindings,
        {
          context: getKeybindingContext(event.target),
          terminalShortcutPolicy: current.terminalShortcutPolicy
        }
      )
      if (!matched) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      current.onStart()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [])
}
