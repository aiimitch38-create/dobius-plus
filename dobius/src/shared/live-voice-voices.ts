// The English GPT-Live voices, from OpenAI's "Managing GPT-Live sessions"
// guide (Voice options table, read 2026-11-24). Why only English: Carson
// talks to ADAM in English; any other voice can still be typed by name.
export type LiveVoiceOption = { id: string; label: string; hint: string }

export const LIVE_VOICE_OPTIONS: readonly LiveVoiceOption[] = [
  { id: 'marin', label: 'Marin', hint: 'Feminine, OpenAI default' },
  { id: 'meridian', label: 'Meridian', hint: 'Masculine, North American' },
  { id: 'cinder', label: 'Cinder', hint: 'Masculine, Southern U.S.' },
  { id: 'vesper', label: 'Vesper', hint: 'Masculine, British' },
  { id: 'stone', label: 'Stone', hint: 'Masculine, Irish' },
  { id: 'ripple', label: 'Ripple', hint: 'Masculine, Australian' },
  { id: 'beacon', label: 'Beacon', hint: 'Masculine, Filipino' },
  { id: 'gleam', label: 'Gleam', hint: 'Feminine, North American' },
  { id: 'delta', label: 'Delta', hint: 'Feminine, Southern U.S.' },
  { id: 'halo', label: 'Halo', hint: 'Feminine, British' },
  { id: 'willow', label: 'Willow', hint: 'Feminine, Irish' },
  { id: 'pearl', label: 'Pearl', hint: 'Feminine, Australian' },
  { id: 'quartz', label: 'Quartz', hint: 'Feminine, Australian' }
]
