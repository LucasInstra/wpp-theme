// Default Fitzpatrick Type 1-2 (lightest) skin tone modifier.
export const LIGHT_SKIN_TONE = '\u{1F3FB}'

const HAS_SKIN_TONE = /\p{Emoji_Modifier}/u
const STARTS_WITH_MODIFIER_BASE = /^(\p{Emoji_Modifier_Base})\uFE0F?/u
const ALL_MODIFIER_BASES = /\p{Emoji_Modifier_Base}/gu

// Multi-person glyphs that are single codepoints in Emoji_Modifier_Base in some
// Unicode versions or look inconsistent with a single modifier across platforms.
const SKIP_MULTI_PERSON = new Set(['👫', '👭', '👬', '💑', '💏'])

/**
 * Applies the lightest skin tone (`🏻`) to any emoji that supports a single
 * Fitzpatrick skin tone modifier (hand gestures, people, professions, etc.),
 * leaving faces, objects, symbols, and multi-person sequences untouched.
 */
export function applyLightSkinTone(emoji: string): string {
  if (!emoji || HAS_SKIN_TONE.test(emoji) || SKIP_MULTI_PERSON.has(emoji)) return emoji
  const bases = emoji.match(ALL_MODIFIER_BASES)
  // Only apply to single-person / single-hand emojis (skip couples/families).
  if (!bases || bases.length !== 1) return emoji
  if (!STARTS_WITH_MODIFIER_BASE.test(emoji)) return emoji
  return emoji.replace(STARTS_WITH_MODIFIER_BASE, `$1${LIGHT_SKIN_TONE}`)
}

export function stripSkinTone(emoji: string): string {
  return emoji.replace(/\p{Emoji_Modifier}/gu, '')
}
