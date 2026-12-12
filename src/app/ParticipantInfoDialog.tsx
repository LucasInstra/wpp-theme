import { useEffect, useState } from 'react'
import type { ChatInfo } from '../client/types'
import { GlassCard } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS } from '../lib/glassSurface'
import { Avatar } from './Avatar'
import { BanIcon, CloseIcon } from './Icons'

function formatPhone(id: string) {
  const raw = id.split('@')[0].split(':')[0]
  if (!/^\d{8,13}$/.test(raw)) return ''
  const digits = raw.startsWith('55') && raw.length >= 12 ? raw.slice(2) : raw
  if (digits.length === 11) {
    return `+55 (${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
  }
  if (digits.length === 10) {
    return `+55 (${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`
  }
  return raw.startsWith('55') ? `+${raw}` : raw
}

export function ParticipantInfoDialog({
  id,
  name,
  picture,
  onLoadInfo,
  onMessage,
  onToggleBlock,
  onClose,
}: {
  id: string
  name: string
  picture: string | null
  onLoadInfo?: (id: string) => Promise<ChatInfo>
  onMessage?: () => void
  onToggleBlock?: (id: string, blocked: boolean) => Promise<void>
  onClose: () => void
}) {
  const [info, setInfo] = useState<ChatInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [blockBusy, setBlockBusy] = useState(false)
  const [confirmBlock, setConfirmBlock] = useState(false)

  useEffect(() => {
    setInfo(null)
    setLoading(true)
    setConfirmBlock(false)
    if (!onLoadInfo || !id) {
      setLoading(false)
      return
    }
    let alive = true
    void onLoadInfo(id)
      .then((value) => {
        if (alive) setInfo(value)
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [id, onLoadInfo])

  // Escape closes this dialog only, not the chat info card underneath.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopImmediatePropagation()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const phone = formatPhone(id)
  const isBlocked = info?.blocked === true

  async function toggleBlock() {
    if (!onToggleBlock || blockBusy) return
    const next = !isBlocked
    if (next && !confirmBlock) {
      setConfirmBlock(true)
      return
    }
    setBlockBusy(true)
    try {
      await onToggleBlock(id, next)
      setInfo((current) => ({ ...(current ?? {}), blocked: next }))
      setConfirmBlock(false)
    } catch {
      // Caller surfaces error toast.
    } finally {
      setBlockBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[90] grid place-items-center p-4">
      <button
        type="button"
        aria-label="Dismiss contact info"
        className="absolute inset-0 cursor-default bg-black/35"
        onClick={onClose}
      />
      <GlassCard
        {...GLASS_CARD_PROPS}
        className="relative z-10 w-[min(360px,100%)] overflow-hidden rounded-[24px]"
        role="dialog"
        aria-modal="true"
        aria-label={`${name} contact info`}
      >
        <div className="relative z-10 p-5">
          <div className="flex items-center justify-between">
            <p className="text-[13.5px] font-semibold text-ink">Contact info</p>
            <button
              type="button"
              aria-label="Close contact info"
              title="Close"
              onClick={onClose}
              className="grid size-8 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
            >
              <CloseIcon size={15} />
            </button>
          </div>

          <div className="mt-4 flex flex-col items-center text-center">
            <Avatar name={name} id={id} picture={picture} size={96} />
            <h3 className="mt-3 max-w-full truncate text-[18px] font-semibold tracking-[-0.01em] text-ink">
              {name}
            </h3>
            <p className="mt-0.5 text-[13px] text-ink-2">
              {phone || (loading ? 'Loading…' : '')}
            </p>
          </div>

          <div className="mt-5 border-t border-line pt-3.5">
            <p className="text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
              About
            </p>
            <p className="mt-1 text-[13px] leading-snug text-ink">
              {loading ? (
                <span className="text-ink-3">Loading…</span>
              ) : (
                info?.about || <span className="text-ink-3">No about info</span>
              )}
            </p>
          </div>

          {onToggleBlock ? (
            <div className="mt-4 border-t border-line pt-3">
              {confirmBlock ? (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-red-500/10 px-3 py-2">
                  <span className="text-[12px] font-medium text-red-500">Block this contact?</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={blockBusy}
                      onClick={() => setConfirmBlock(false)}
                      className="rounded-full px-2.5 py-1 text-[11.5px] font-semibold text-ink-2 hover:bg-fill"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={blockBusy}
                      onClick={() => void toggleBlock()}
                      className="rounded-full bg-red-500 px-3 py-1 text-[11.5px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                    >
                      {blockBusy ? 'Blocking…' : 'Block'}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={blockBusy}
                  onClick={() => void toggleBlock()}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-[13px] font-medium text-red-500 transition-colors hover:bg-red-500/10 disabled:opacity-50"
                >
                  <BanIcon size={16} />
                  <span>{isBlocked ? 'Unblock contact' : 'Block contact'}</span>
                </button>
              )}
            </div>
          ) : null}

          <div className="mt-5 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-full px-3.5 py-1.5 text-[12.5px] font-semibold text-ink-2 transition-colors hover:bg-fill hover:text-ink"
            >
              Close
            </button>
            {onMessage ? (
              <button
                type="button"
                onClick={onMessage}
                className="rounded-full bg-solid px-4 py-1.5 text-[12.5px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                Message
              </button>
            ) : null}
          </div>
        </div>
      </GlassCard>
    </div>
  )
}
