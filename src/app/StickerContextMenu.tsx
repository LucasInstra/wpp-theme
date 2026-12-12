import type { ReactNode } from 'react'
import { GlassMenuItem } from '@/components/liquid-glass/glass-menu'
import { GlassContextMenu } from './GlassContextMenu'

export type StickerMenuItem = {
  label: string
  icon: ReactNode
  onSelect: () => void
  destructive?: boolean
}

// Right-click menu for sticker tiles, powered by the real GlassMenu via
// our anchorless GlassContextMenu wrapper.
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
  return (
    <GlassContextMenu open x={x} y={y} onClose={onClose} ariaLabel="Sticker actions" className="min-w-52">
      {items.map((item) => (
        <GlassMenuItem
          key={item.label}
          destructive={item.destructive}
          onSelect={() => {
            onClose()
            item.onSelect()
          }}
        >
          <span className="grid size-4 shrink-0 place-items-center">{item.icon}</span>
          <span className="min-w-0 truncate">{item.label}</span>
        </GlassMenuItem>
      ))}
    </GlassContextMenu>
  )
}
