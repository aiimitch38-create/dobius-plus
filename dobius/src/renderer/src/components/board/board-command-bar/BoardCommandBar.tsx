import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUp, ChevronDown, Mic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ShortcutKeyCombo } from '@/components/ShortcutKeyCombo'
import { VoiceOrb } from '@/components/dictation/VoiceOrb'
import {
  endAdamVoiceFromOrb,
  getVoiceOrbPresentation,
  startAdamVoiceTurnFromOrb,
  subscribeVoiceOrbPresentation
} from '@/components/dictation/voice-orb-live-level'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import { useAppStore } from '@/store'
import {
  BOARD_FLOATING_PANEL_CLASS,
  BOARD_ICON_BUTTON_CLASS
} from '../board-chrome/board-surface-classes'
import { BoardChipRows } from './BoardChipRows'
import { BOARD_CHIP_ROWS, type BoardChipId } from './board-command-chips'
import {
  boardCommandHistory,
  stepBoardCommandHistory,
  type BoardCommandHistoryCursor
} from './board-command-history'
import { onCommandBarPrefill } from './board-command-prefill'
import { useAdamCompacting, useAdamProgress } from '../board-planner/adam-status'
import { BoardThread, type BoardThreadMessage } from './BoardThread'
import { BoardVoiceCaption } from './BoardVoiceCaption'

export type BoardCommandBarProps = {
  messages: readonly BoardThreadMessage[]
  projectName: string
  /** Dictation language shown in the thread header, e.g. "Auto". */
  languageLabel: string
  /** Controlled so hold-Space dictation (which types into the input) can submit it. */
  draft: string
  onDraftChange: (draft: string) => void
  inputRef: React.RefObject<HTMLInputElement | null>
  onCommand: (text: string) => void
  /** `anchor` is the clicked chip, so menus (agent picker) can open from it. */
  onChip: (id: BoardChipId, anchor: DOMRect) => void
  getVoiceLevel: () => number
  listening: boolean
  onMicToggle: () => void
  /** True while the planner or ADAM is handling the last message; "@Name" orders still send. */
  busy?: boolean
}

/** What ADAM is doing, shown beside the input so it reads with the thread closed. */
export function boardCommandBarStatus(
  voiceState: ReturnType<typeof getVoiceOrbPresentation>['state'],
  busy: boolean,
  compacting = false,
  progress: string | null = null
): string | null {
  if (voiceState === 'speaking') {
    return translate('board.commandBar.statusSpeaking', 'Speaking…')
  }
  // Why before thinking: a compaction is the slow part of the turn, and says why he is quiet.
  if (compacting) {
    return translate('board.commandBar.statusCompacting', 'Tidying memory…')
  }
  if ((busy || voiceState === 'thinking') && progress) {
    return progress
  }
  if (voiceState === 'thinking') {
    return translate('board.commandBar.statusThinking', 'Thinking…')
  }
  if (busy) {
    return translate('board.commandBar.statusWorking', 'Working…')
  }
  return null
}

export function BoardCommandBar({
  messages,
  projectName,
  languageLabel,
  draft,
  onDraftChange,
  inputRef,
  onCommand,
  onChip,
  getVoiceLevel,
  listening,
  onMicToggle,
  busy = false
}: BoardCommandBarProps): React.JSX.Element {
  // Why no auto-open: ADAM replies and voice transcript rows arrive while Carson
  // works elsewhere; only the toggle or his own typed send opens the thread.
  const [collapsed, setCollapsed] = useState(true)
  const voiceState = useSyncExternalStore(
    subscribeVoiceOrbPresentation,
    () => getVoiceOrbPresentation().state
  )
  const compacting = useAdamCompacting()
  const progress = useAdamProgress()
  const status = boardCommandBarStatus(voiceState, busy, compacting, progress)
  // Why: Esc folds the thread like the other board panels, but not while a menu
  // or dialog is stacked on top (that one takes the Esc).
  useEffect(() => {
    if (collapsed) {
      return
    }
    // Why two phases: Radix closes its menu or dialog on Esc during document
    // capture, so by the bubble phase nothing is stacked here any more. The
    // capture listener notes what was on top before that; the bubble one folds
    // only if nothing was, and no other handler claimed the key meanwhile.
    let covered = false
    const onKeyCapture = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        covered =
          document.querySelector(
            '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"]'
          ) !== null
      }
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !covered && !event.defaultPrevented) {
        setCollapsed(true)
      }
    }
    window.addEventListener('keydown', onKeyCapture, { capture: true })
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKeyCapture, { capture: true })
      window.removeEventListener('keydown', onKey)
    }
  }, [collapsed])
  const isMac = navigator.userAgent.includes('Mac')
  const history = useMemo(() => boardCommandHistory(messages), [messages])
  const historyCursor = useRef<BoardCommandHistoryCursor>({ index: null, draft: '' })
  const onDraftChangeRef = useRef(onDraftChange)
  onDraftChangeRef.current = onDraftChange

  // Reply-to on a console or output viewer pre-fills "@Name " and hands over focus.
  useEffect(
    () =>
      onCommandBarPrefill((prefill) => {
        historyCursor.current = { index: null, draft: '' }
        onDraftChangeRef.current(prefill)
        requestAnimationFrame(() => {
          const input = inputRef.current
          input?.focus()
          input?.setSelectionRange(prefill.length, prefill.length)
        })
      }),
    [inputRef]
  )

  const recallHistory = (
    event: React.KeyboardEvent<HTMLInputElement>,
    direction: 'up' | 'down'
  ): void => {
    const input = event.currentTarget
    const browsing = historyCursor.current.index !== null
    // Up only recalls from the caret's start (or while already browsing), so
    // arrow keys keep their normal meaning mid-edit.
    if (
      direction === 'up' &&
      !browsing &&
      (input.selectionStart ?? 0) + (input.selectionEnd ?? 0) > 0
    ) {
      return
    }
    const step = stepBoardCommandHistory(history, historyCursor.current, direction, draft)
    if (step.text === null) {
      return
    }
    event.preventDefault()
    historyCursor.current = step.cursor
    onDraftChange(step.text)
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const mod = isMac ? event.metaKey : event.ctrlKey
      // Why: inside a terminal Mod+K is the terminal's own "clear" binding.
      const inTerminal =
        event.target instanceof Element && event.target.closest('[data-board-console], .xterm')
      if (
        mod &&
        !inTerminal &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'k'
      ) {
        event.preventDefault()
        inputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [inputRef, isMac])

  const adamAwake = useAppStore((s) => s.adamAwake)
  const text = draft.trim()
  // Why "@" passes: an order typed straight at a console never waits on ADAM.
  // While he tidies his memory a message may be sent: it waits for him (use-board-planner).
  const blocked = busy && !compacting && !text.startsWith('@')
  const submit = (): void => {
    if (!text || blocked) {
      return
    }
    onCommand(text)
    setCollapsed(false)
    historyCursor.current = { index: null, draft: '' }
    onDraftChange('')
  }

  const collapseLabel = collapsed
    ? translate('board.commandBar.expand', 'Show thread')
    : translate('board.commandBar.collapse', 'Hide thread')
  const micLabel = listening
    ? translate('board.commandBar.stopListening', 'Stop listening')
    : translate('board.commandBar.startListening', 'Speak')

  return (
    // Collapsed (default, as in the reference): chip row 1 floats 14px above a
    // standalone composer. Expanded: thread + both chip rows join the composer panel.
    <div className="pointer-events-none absolute bottom-[28px] left-1/2 flex w-[min(560px,calc(100vw-176px))] -translate-x-1/2 flex-col items-center gap-[14px]">
      {collapsed ? (
        <div className="pointer-events-auto flex w-max max-w-[calc(100vw-176px)] flex-col items-center">
          <BoardChipRows rows={BOARD_CHIP_ROWS.slice(0, 1)} onChip={onChip} />
        </div>
      ) : null}
      <div
        className={cn(
          BOARD_FLOATING_PANEL_CLASS,
          // The dark reference lifts the composer to a lighter neutral than the rails.
          'pointer-events-auto relative flex w-full flex-col rounded-[20px] bg-[var(--board-composer)]',
          // ⌘K and clicks focus the borderless input; ring the whole composer so focus is visible.
          'outline-offset-0 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-[var(--board-accent)]'
        )}
      >
        <BoardVoiceCaption draft={draft} />
        {collapsed ? null : (
          <>
            <BoardThread
              messages={messages}
              projectName={projectName}
              languageLabel={languageLabel}
            />
            <div className="flex flex-col items-center gap-4 border-t border-[var(--board-panel-border)] px-[14px] pt-3 pb-[14px]">
              <BoardChipRows rows={BOARD_CHIP_ROWS} onChip={onChip} compact />
            </div>
          </>
        )}
        <form
          className="flex h-[60px] items-center gap-[18px] pr-3 pl-[19px]"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <button
            type="button"
            aria-label={translate(
              'auto.components.board.board-command-bar.BoardCommandBar.wake-adam',
              adamAwake ? 'Call Adam back' : 'Wake Adam'
            )}
            className="flex size-[60px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full transition-transform hover:scale-105 active:scale-95"
            onClick={(event) => {
              event.stopPropagation()
              if (useAppStore.getState().adamAwake) {
                // Same orb, same slot — while Adam's out roaming this is
                // empty, and clicking it calls him back rather than
                // starting a second voice turn.
                endAdamVoiceFromOrb()
                useAppStore.getState().requestAdamDock()
                return
              }
              const rect = event.currentTarget.getBoundingClientRect()
              useAppStore
                .getState()
                .setAdamWakeOrigin({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
              useAppStore.getState().setAdamAwake(true)
              // Waking Adam must start an actual Jarvis voice turn, not
              // dictation (onMicToggle just toggles speech-to-text into
              // this input box — no spoken reply ever comes back from
              // that path). pressPtt is the real "listen, then speak"
              // trigger, same one the floating-terminal dock orb uses.
              startAdamVoiceTurnFromOrb(() => window.api.jarvis.pressPtt())
            }}
          >
            {adamAwake ? null : <VoiceOrb size={60} getLevel={getVoiceLevel} />}
          </button>
          <input
            ref={inputRef}
            value={draft}
            onChange={(event) => {
              // Editing a recalled command makes it the new draft.
              historyCursor.current = { index: null, draft: '' }
              onDraftChange(event.target.value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.currentTarget.blur()
              } else if (
                (event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
                !event.nativeEvent.isComposing &&
                !event.shiftKey &&
                !event.altKey &&
                !event.metaKey &&
                !event.ctrlKey
              ) {
                recallHistory(event, event.key === 'ArrowUp' ? 'up' : 'down')
              }
            }}
            aria-label={translate('board.commandBar.inputLabel', 'Command')}
            placeholder={translate(
              'board.commandBar.placeholderAsk',
              'Hold space to speak · ask “what can you do?”'
            )}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--board-text)] outline-none placeholder:text-[var(--board-text-muted)]"
          />
          <span
            role="status"
            aria-live="polite"
            // Why not display:none when empty: the live region must stay in the
            // accessibility tree, or the first announcement can be missed.
            className="shrink-0 text-[12px] text-[var(--board-text-muted)] empty:pointer-events-none empty:absolute empty:size-px empty:overflow-hidden"
          >
            {status}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={collapseLabel}
                aria-expanded={!collapsed}
                className={cn(
                  BOARD_ICON_BUTTON_CLASS,
                  '-ml-3 size-[30px] border border-[var(--board-panel-border)]'
                )}
                onClick={() => setCollapsed((value) => !value)}
              >
                <ChevronDown className={cn('transition-transform', collapsed && 'rotate-180')} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
              {collapseLabel}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="submit"
                size="icon"
                aria-label={translate('board.commandBar.send', 'Send')}
                disabled={!text || blocked}
                className="ml-[-5px] size-[21px] rounded-full bg-[var(--board-accent)] [&_svg]:size-3 text-[var(--board-accent-fg)] hover:bg-[var(--board-accent)] disabled:bg-[var(--board-panel-2)] disabled:text-[var(--board-text-muted)] disabled:opacity-100"
              >
                <ArrowUp />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6} className="flex items-center gap-2">
              {translate('board.commandBar.send', 'Send')}
              <ShortcutKeyCombo keys={['↵']} />
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={micLabel}
                aria-pressed={listening}
                className={cn(
                  BOARD_ICON_BUTTON_CLASS,
                  'size-[31px] bg-[var(--board-panel-2)]',
                  listening &&
                    'bg-[var(--board-accent)] text-[var(--board-accent-fg)] hover:bg-[var(--board-accent)] hover:text-[var(--board-accent-fg)]'
                )}
                onClick={onMicToggle}
              >
                <Mic />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
              {micLabel}
            </TooltipContent>
          </Tooltip>
        </form>
      </div>
    </div>
  )
}
