import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { loadEmojiSprites, type EmojiSprite } from '../lib/emojiSprites'

// WhatsApp draws emoji as Apple sprite sheets, both in its picker and in the
// message text. Chat bubbles used to fall back to the Windows system font,
// which looks nothing like the picker. These sprites keep the conversation
// visually identical to native WhatsApp.
const TRANSPARENT_GIF =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

const EMOJI_RE =
  /(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic}(?:[\u{1F3FB}-\u{1F3FF}])?)*)/gu

const EmojiSpritesContext = createContext<Record<string, EmojiSprite>>({})

function emojisIn(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(EMOJI_RE)) {
    if (match[0]) found.add(match[0])
  }
  return [...found]
}

/** Loads the native sprites for the glyphs already on screen. */
export function EmojiSpriteProvider({
  texts,
  children,
}: {
  texts: string[]
  children: ReactNode
}) {
  const emojis = useMemo(() => [...new Set(texts.flatMap((text) => emojisIn(text)))], [texts])
  const key = emojis.join('')
  const [sprites, setSprites] = useState<Record<string, EmojiSprite>>({})

  useEffect(() => {
    if (emojis.length === 0) return
    let alive = true
    void loadEmojiSprites(emojis, 'small').then((loaded) => {
      if (!alive || Object.keys(loaded).length === 0) return
      setSprites((current) => ({ ...current, ...loaded }))
    })
    return () => {
      alive = false
    }
    // The joined glyph list is the stable identity of this request; the array
    // itself is rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return <EmojiSpritesContext.Provider value={sprites}>{children}</EmojiSpritesContext.Provider>
}

/**
 * Renders text with native sprites for emoji glyphs that have one, and the
 * original text otherwise (preview builds and unsupported sequences).
 */
export function EmojiText({ text, inline = false }: { text: string; inline?: boolean }) {
  const sprites = useContext(EmojiSpritesContext)
  if (!text) return null
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(EMOJI_RE)) {
    const start = match.index ?? 0
    if (start > last) parts.push(text.slice(last, start))
    const glyph = match[0]
    const sprite = sprites[glyph]
    if (sprite) {
      if (inline) {
        // The composer's textarea keeps the real glyph in its value, so the
        // transparent glyph below preserves its exact advance width and line
        // box. The native sprite is painted over it, absolute, and never
        // changes the caret position or the wrap.
        parts.push(
          <span
            key={`${start}-${glyph}`}
            aria-hidden="true"
            style={{
              position: 'relative',
              display: 'inline',
              color: 'transparent',
            }}
          >
            {glyph}
            <img
              src={TRANSPARENT_GIF}
              alt=""
              draggable={false}
              className={sprite.classes}
              style={{
                ...sprite.style,
                position: 'absolute',
                left: '50%',
                top: '50%',
                width: '20px',
                height: '20px',
                display: 'block',
                pointerEvents: 'none',
                transform: 'translate(-50%, -50%) scale(0.72)',
              }}
            />
          </span>,
        )
      } else {
        parts.push(
          <img
            key={`${start}-${glyph}`}
            src={TRANSPARENT_GIF}
            alt={glyph}
            draggable={false}
            className={sprite.classes}
            style={{ ...sprite.style, display: 'inline-block', verticalAlign: '-0.22em' }}
          />,
        )
      }
    } else {
      parts.push(glyph)
    }
    last = start + glyph.length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <>{parts}</>
}
