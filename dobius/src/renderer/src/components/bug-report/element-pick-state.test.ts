import { describe, expect, it } from 'vitest'
import { elementPickReducer, ELEMENT_PICK_IDLE, type ElementPickState } from './element-pick-state'
import { findKeybindingConflicts, keybindingMatchesAction } from '../../../../shared/keybindings'

type El = { id: string }
const a: El = { id: 'a' }
const b: El = { id: 'b' }
const picking = (hovered: El | null = null): ElementPickState<El> => ({ phase: 'picking', hovered })

describe('elementPickReducer', () => {
  it('starts picking with nothing hovered', () => {
    expect(elementPickReducer<El>(ELEMENT_PICK_IDLE, { type: 'start' })).toEqual(picking())
  })

  it('tracks the hovered element and ignores hover when not picking', () => {
    const hovered = elementPickReducer(picking(), { type: 'hover', element: a })
    expect(hovered).toEqual(picking(a))
    expect(elementPickReducer(hovered, { type: 'hover', element: a })).toBe(hovered)
    expect(elementPickReducer(hovered, { type: 'hover', element: b })).toEqual(picking(b))
    expect(elementPickReducer<El>(ELEMENT_PICK_IDLE, { type: 'hover', element: a })).toBe(
      ELEMENT_PICK_IDLE
    )
  })

  it('picks the clicked element, or the highlighted one when the click resolves to nothing', () => {
    expect(elementPickReducer(picking(a), { type: 'click', element: b })).toEqual({
      phase: 'picked',
      element: b
    })
    expect(elementPickReducer(picking(a), { type: 'click', element: null })).toEqual({
      phase: 'picked',
      element: a
    })
    expect(elementPickReducer(picking(), { type: 'click', element: null })).toEqual(picking())
  })

  it('cancels on Esc and ignores other keys', () => {
    expect(elementPickReducer(picking(a), { type: 'key', key: 'Escape' })).toBe(ELEMENT_PICK_IDLE)
    const state = picking(a)
    expect(elementPickReducer(state, { type: 'key', key: 'Enter' })).toBe(state)
  })

  it('a click after the pick does not change it', () => {
    const picked = elementPickReducer(picking(a), { type: 'click', element: a })
    expect(elementPickReducer(picked, { type: 'click', element: b })).toBe(picked)
    expect(elementPickReducer(picked, { type: 'key', key: 'Escape' })).toBe(picked)
  })
})

describe('bugReport.pickElement shortcut', () => {
  it('defaults to Cmd+Option+B on macOS and Ctrl+Alt+B elsewhere', () => {
    expect(
      keybindingMatchesAction(
        'bugReport.pickElement',
        { key: '∫', code: 'KeyB', metaKey: true, altKey: true },
        'darwin'
      )
    ).toBe(true)
    expect(
      keybindingMatchesAction(
        'bugReport.pickElement',
        { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true },
        'linux'
      )
    ).toBe(true)
    expect(
      keybindingMatchesAction(
        'bugReport.pickElement',
        { key: 'b', code: 'KeyB', metaKey: true },
        'darwin'
      )
    ).toBe(false)
  })

  it('collides with no other default shortcut on any platform', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const conflicts = findKeybindingConflicts(platform).filter((c) =>
        c.actionIds.includes('bugReport.pickElement')
      )
      expect(conflicts).toEqual([])
    }
  })
})
