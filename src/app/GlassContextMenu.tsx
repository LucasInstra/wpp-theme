import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuTrigger,
} from '@/components/liquid-glass/glass-menu'

// Anchorless context menu built on top of the verbatim GlassMenu component:
// mounts a 1x1 invisible fixed trigger at the pointer coordinates (x, y) and
// opens on the next animation frame so GlassPopupSurface measures the point
// and runs the native Liquid Glass grow animation & viewport edge-flipping.
export function GlassContextMenu({
  open,
  x,
  y,
  onClose,
  ariaLabel,
  className,
  children,
}: {
  open: boolean
  x: number
  y: number
  onClose: () => void
  ariaLabel?: string
  className?: string
  children: ReactNode
}) {
  const [shown, setShown] = useState(false)

  useEffect(() => {
    if (!open) {
      setShown(false)
      return
    }
    const raf = window.requestAnimationFrame(() => setShown(true))
    const onScroll = () => onClose()
    const onResize = () => onClose()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open, x, y, onClose])

  if (!open) return null

  return (
    <GlassMenu
      open={shown}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <GlassMenuTrigger
        aria-hidden
        tabIndex={-1}
        style={{ position: 'fixed', left: x, top: y }}
        className="pointer-events-none !h-1 !w-1 !min-h-0 !min-w-0 !border-0 !bg-transparent !p-0 opacity-0"
      />
      <GlassMenuContent
        side="bottom"
        align="start"
        sideOffset={4}
        aria-label={ariaLabel}
        className={className}
      >
        {children}
      </GlassMenuContent>
    </GlassMenu>
  )
}
