import { describe, expect, it } from 'vitest'
import { normalizeOpenAiLiveVoice } from './live-voice-settings'
import { LIVE_VOICE_OPTIONS } from './live-voice-voices'

describe('live voice options', () => {
  it('are unique, saveable names with the OpenAI default first', () => {
    const ids = LIVE_VOICE_OPTIONS.map((option) => option.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids[0]).toBe('marin')
    for (const id of ids) {
      expect(normalizeOpenAiLiveVoice(id)).toBe(id)
    }
  })

  it('offer masculine voices', () => {
    expect(
      LIVE_VOICE_OPTIONS.filter((option) => option.hint.startsWith('Masculine')).length
    ).toBeGreaterThan(3)
  })
})
