import { useEffect } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { GlassCard } from '@/components/liquid-glass'
import { GLASS_POPOVER_PROPS } from '../lib/glassSurface'
import { cn } from '../lib/cn'

export type StickerMenuItem = {
  label: string
  icon: ReactNode
  onSelect: () => void
  destructive?: boolean
}

// Right-click menu for sticker tiles: a solid card on a portal, clamped to the
// viewport and dismissed by outside click, Escape, scroll or resize.
export function StickerContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number
  y: number
  items: StickerMenuItem[]
  onClose: () => void
}) {
  const width = 208
  const margin = 8
  const height = items.length * 40 + 16
  const left = Math.max(margin, Math.min(x, window.innerWidth - width - margin))
  const top = Math.max(margin, Math.min(y, window.innerHeight - height - margin))

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onClose, true)
    window.addEventListener('resize', onClose)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('resize', onClose)
    }
  }, [onClose])

  return createPortal(
    <div
      className="fixed inset-0 z-[2147483200] cursor-default"
      onMouseDown={onClose}
      onContextMenu={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        role="menu"
        aria-label="Sticker actions"
        style={{ position: 'fixed', left, top, width }}
        onMouseDown={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
      >
        <GlassCard {...GLASS_POPOVER_PROPS} className="w-full overflow-hidden rounded-2xl">
          <div className="p-1.5 text-ink">
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  onClose()
                  item.onSelect()
                }}
                className={cn(
                  'flex h-10 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[14px] font-medium transition-colors',
                  item.destructive ? 'text-red-500 hover:bg-red-500/10' : 'text-ink hover:bg-fill',
                )}
              >
                <span className="grid size-4 shrink-0 place-items-center">{item.icon}</span>
                <span className="min-w-0 truncate">{item.label}</span>
              </button>
            ))}
          </div>
        </GlassCard>
      </div>
    </div>,
    document.body,
  )
}
