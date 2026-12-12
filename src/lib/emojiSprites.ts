// Native WhatsApp Web renders emoji from its own Apple sprite sheets through
// `WAWebEmoji.EmojiUtil`: `getCssClasses` returns the bucket class (`b85
// emojik apple`) and `getStyle` returns the background position inside that
// sheet. Reusing both here makes the picker show exactly the glyphs WhatsApp
// itself draws, instead of the Windows Segoe emoji font. The sprite CSS lives
// on the WhatsApp page, so the classes work as-is inside this UI.
export type EmojiSprite = {
  classes: string
  style: { backgroundPosition: string }
}

type EmojiUtil = {
  getGlyphId?: (emoji: string) => number | null
  getCssClasses?: (glyphId: number, size?: 'small' | 'large') => string
  getStyle?: (glyphId: number, size?: 'small' | 'large') => { backgroundPosition?: string }
}

export async function loadEmojiSprites(
  emojis: string[],
  size: 'small' | 'large' = 'large',
): Promise<Record<string, EmojiSprite>> {
  const loader = window.WPP?.loader
  if (!loader?.loadModule) return {}
  try {
    const module = await loader.loadModule('WAWebEmoji')
    const util: EmojiUtil | undefined = module?.EmojiUtil
    if (!util?.getGlyphId || !util?.getCssClasses || !util?.getStyle) return {}
    // Native WhatsApp configures EmojiUtil during boot. If this UI mounts
    // before that happens, run the same setup module once so the glyph ids
    // and sprite CSS exist.
    let configured = false
    try {
      configured = typeof util.getGlyphId(emojis[0] ?? '😀') === 'number'
    } catch {
      configured = false
    }
    if (!configured) {
      try {
        const setup = await loader.loadModule('WAWebEmojiSetup')
        const constants = await loader.loadModule('WAWebEmojiConst')
        await Promise.resolve(setup?.default?.(constants?.EMOJI_TYPE?.APPLE)).catch(() => {})
      } catch {
        // Keep the system fallback if the setup module is unavailable.
      }
    }
    const sprites: Record<string, EmojiSprite> = {}
    for (const emoji of emojis) {
      try {
        // getCssClasses/getStyle address the glyph by its numeric id, not by
        // the emoji string (the id also covers skin-tone variants).
        const glyphId = util.getGlyphId(emoji)
        if (typeof glyphId !== 'number') continue
        const classes = util.getCssClasses(glyphId, size)
        const backgroundPosition = util.getStyle(glyphId, size).backgroundPosition
        if (classes && backgroundPosition) {
          sprites[emoji] = { classes, style: { backgroundPosition } }
        }
      } catch {
        // An unsupported glyph simply falls back to the system emoji below.
      }
    }
    return sprites
  } catch {
    // Module not available (preview build or a changed WhatsApp bundle).
    return {}
  }
}
