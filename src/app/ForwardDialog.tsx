import { useEffect, useMemo, useState } from 'react'
import type { Chat, Message } from '../client/types'
import { GlassButton, GlassCard } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS } from '../lib/glassSurface'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { cn } from '../lib/cn'
import { normalizeText } from '../lib/time'
import { Avatar } from './Avatar'
import { CheckIcon, CloseIcon, SendIcon } from './Icons'

type Props = {
  message: Message
  chats: Chat[]
  avatars: Record<string, string | null>
  onRequestAvatar: (id: string) => void
  onForward: (chats: Chat[]) => Promise<void>
  onClose: () => void
}

export function ForwardDialog({
  message,
  chats,
  avatars,
  onRequestAvatar,
  onForward,
  onClose,
}: Props) {
  const [query, setQuery] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [sending, setSending] = useState(false)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sending) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, sending])

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedChats = useMemo(
    () =>
      selectedIds
        .map((id) => chats.find((chat) => chat.id === id))
        .filter((chat): chat is Chat => !!chat),
    [chats, selectedIds],
  )

  const visible = useMemo(() => {
    const term = normalizeText(query.trim())
    return chats
      .filter((chat) => !chat.id.endsWith('@newsletter') && !chat.readOnly)
      .filter((chat) => !term || normalizeText(chat.name).includes(term))
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 80)
  }, [chats, query])

  const requestAvatars = (list: Chat[]) => {
    for (const chat of list.slice(0, 30)) onRequestAvatar(chat.id)
  }

  useEffect(() => {
    requestAvatars(visible)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  function toggleChat(chatId: string) {
    if (sending) return
    setSelectedIds((current) =>
      current.includes(chatId)
        ? current.filter((id) => id !== chatId)
        : [...current, chatId],
    )
  }

  async function submit() {
    if (sending || selectedChats.length === 0) return
    setSending(true)
    try {
      await onForward(selectedChats)
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Forward message"
      className="fixed inset-0 z-50 grid place-items-center p-4"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={() => {
          if (!sending) onClose()
        }}
        className="absolute inset-0 cursor-default bg-black/45"
      />
      <div className="relative w-full max-w-md">
        <GlassCard {...GLASS_CARD_PROPS} className="wui-modal-in w-full overflow-visible! rounded-3xl ring-1 ring-black/10 dark:ring-white/15">
          <div className="flex max-h-[85dvh] flex-col">
            <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-ink">Forward to</p>
                <p className="mt-0.5 truncate text-[11.5px] text-ink-2">
                  {message.body || 'Message'}
                </p>
              </div>
              <GlassButton
                size="sm"
                pull={false}
                aria-label="Close forward dialog"
                icon={<CloseIcon size={15} />}
                disabled={sending}
                onClick={onClose}
                className="w-8 shrink-0 !px-0"
              />
            </div>

        <div className="px-3 pt-3">
          <GlassInput
            size="sm"
            aria-label="Search chats to forward"
            placeholder="Search chat"
            value={query}
            onValueChange={setQuery}
            clearable={false}
            className="wui-input-focus w-full"
          />
        </div>

        {selectedChats.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-1.5 px-3">
            {selectedChats.map((chat) => (
              <button
                key={chat.id}
                type="button"
                disabled={sending}
                onClick={() => toggleChat(chat.id)}
                className="flex max-w-[180px] items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11.5px] font-medium text-accent transition-opacity hover:opacity-85 disabled:opacity-50"
              >
                <span className="truncate">{chat.name}</span>
                <CloseIcon size={10} className="shrink-0" />
              </button>
            ))}
          </div>
        ) : null}

        <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
          {visible.length === 0 ? (
            <p className="px-4 py-10 text-center text-[13px] text-ink-2">No chats found.</p>
          ) : (
            visible.map((chat) => {
              const selected = selectedSet.has(chat.id)
              return (
                <button
                  key={chat.id}
                  type="button"
                  role="checkbox"
                  aria-checked={selected}
                  disabled={sending}
                  onClick={() => toggleChat(chat.id)}
                  className={cn(
                    'flex h-[60px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors disabled:opacity-60',
                    selected ? 'bg-accent-soft/60' : 'hover:bg-fill',
                  )}
                >
                  <Avatar
                    name={chat.name}
                    id={chat.id}
                    picture={avatars[chat.id] ?? null}
                    size={40}
                    group={chat.isGroup}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-ink">
                      {chat.name}
                    </span>
                    <span className="block truncate text-[11.5px] text-ink-2">
                      {chat.isGroup ? 'Group' : 'Chat'}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'grid size-5 shrink-0 place-items-center rounded-full border transition-colors',
                      selected
                        ? 'border-accent bg-solid text-white'
                        : 'border-line-strong bg-transparent',
                    )}
                  >
                    {selected ? <CheckIcon size={12} /> : null}
                  </span>
                </button>
              )
            })
          )}
        </div>

        {selectedChats.length > 0 ? (
          <div className="flex items-center justify-between gap-3 border-t border-line px-3.5 py-2.5">
            <span className="min-w-0 truncate text-[12.5px] font-medium text-ink-2">
              {selectedChats.length === 1
                ? selectedChats[0].name
                : `${selectedChats.length} chats selected`}
            </span>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={sending}
              onClick={() => void submit()}
              icon={
                sending ? (
                  <span className="size-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                ) : (
                  <SendIcon size={14} />
                )
              }
              className="shrink-0 bg-solid text-white"
            >
              {sending
                ? 'Forwarding…'
                : selectedChats.length > 1
                  ? `Forward (${selectedChats.length})`
                  : 'Forward'}
            </GlassButton>
          </div>
        ) : null}
          </div>
        </GlassCard>
      </div>
    </div>
  )
}
