import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Chat, Me, Message } from '../client/types'
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS, GLASS_POPOVER_PROPS } from '../lib/glassSurface'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu'
import { notify as toast } from '../lib/notify'
import { reloadWppUi } from '../lib/wuiToggle'
import { useT } from '../lib/i18n'
import { cn } from '../lib/cn'
import { formatListTime, normalizeText } from '../lib/time'
import { Avatar } from './Avatar'
import { EmojiSpriteProvider, EmojiText } from './EmojiText'
import { ArchiveIcon, ArrowLeftIcon, BellIcon, BellOffIcon, CheckIcon, CloseIcon, MoreIcon, PinIcon, PlusIcon, SearchIcon, StarIcon, TerminalIcon, Ticks, TrashIcon } from './Icons'

export type ChatFilter = 'all' | 'unread' | 'favorites' | 'groups' | 'archived'

type Props = {
  chats: Chat[]
  activeId: string | null
  avatars: Record<string, string | null>
  loading: boolean
  filter: ChatFilter
  me: Me
  mePicture: string | null
  online: boolean
  onFilter: (filter: ChatFilter) => void
  onSelect: (id: string) => void
  onRequestAvatar: (id: string) => void
  onNewChat: () => void
  onOpenSettings?: () => void
  onMarkAllRead?: () => void
  onTogglePin?: (chat: Chat) => void
  onToggleFavorite?: (chat: Chat) => void
  onToggleMute?: (chat: Chat, durationSeconds?: number | 'always') => void
  onArchive?: (chat: Chat) => void
  onToggleRead?: (chat: Chat) => void
  onClearChat?: (chat: Chat) => void
  onDeleteChat?: (chat: Chat) => void
  onSearchMessages?: (query: string) => Promise<Message[]>
  onListStarredMessages?: () => Promise<Message[]>
}

function matches(chat: Chat, query: string) {
  const term = normalizeText(query.trim())
  if (!term) return true
  if (normalizeText(chat.name).includes(term)) return true
  // Numbers match however they are typed: +55 (48) 9123-4567.
  const digits = term.replace(/\D/g, '')
  return digits.length >= 3 && /^[\d\s()+\-.]+$/.test(term) && chat.id.split('@')[0].includes(digits)
}

function formatAudioDuration(seconds?: number) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return ''
  const total = Math.max(0, Math.round(seconds))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

// Memoized: presence/ack events re-render the list, but only the rows whose
// chat object actually changed repaint.
const Row = memo(function Row({
  chat,
  active,
  picture,
  onSelect,
  onRequestAvatar,
  onContextMenu,
}: {
  chat: Chat
  active: boolean
  picture: string | null
  onSelect: (id: string) => void
  onRequestAvatar: (id: string) => void
  onContextMenu?: (chat: Chat, x: number, y: number) => void
}) {
  const ref = useRef<HTMLButtonElement | null>(null)
  // Avatars load for rows that come into view, wherever they sit in the
  // list (archived, groups, search results), not just the first page.
  useEffect(() => {
    if (picture) return
    const element = ref.current
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onRequestAvatar(chat.id)
          observer.disconnect()
        }
      },
      { rootMargin: '300px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [chat.id, picture, onRequestAvatar])
  // -1 is "marked as unread": a dot without a number.
  const hasUnread = chat.unread !== 0
  const audioDuration =
    chat.previewType === 'ptt' || chat.previewType === 'audio'
      ? formatAudioDuration(chat.previewDuration)
      : ''

  return (
    <button
      ref={ref}
      type="button"
      onClick={() => onSelect(chat.id)}
      onContextMenu={(event) => {
        if (!onContextMenu) return
        event.preventDefault()
        onContextMenu(chat, event.clientX, event.clientY)
      }}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'relative flex h-[72px] w-full items-center gap-3 px-3 text-left transition-colors duration-150',
        active ? 'bg-fill' : 'hover:bg-row-hover',
      )}
    >
      <Avatar name={chat.name} id={chat.id} picture={picture} size={49} group={chat.isGroup} />

      <div className="flex min-w-0 flex-1 items-start gap-2">
        <div className="min-w-0 flex-1">
          <span
            className={cn(
              'block truncate text-[17px] leading-[22px] tracking-[-0.01em] text-ink',
              hasUnread ? 'font-semibold' : 'font-medium',
            )}
          >
            {chat.name}
          </span>

          <div className="mt-1 flex items-center gap-1.5">
            <span
              className={cn(
                'truncate text-[14px] leading-5 text-ink-2',
                hasUnread && 'font-semibold',
              )}
            >
              {chat.typing ? (
                <span className="text-accent">typing…</span>
              ) : (
                <>
                  {chat.previewFromMe ? (
                    <>
                      <Ticks
                        ack={chat.previewAck}
                        className={cn(
                          'mb-px inline-block align-middle',
                          chat.previewAck >= 3 ? 'text-accent' : 'text-ink-3',
                        )}
                      />
                      {chat.isGroup ? <span className="text-ink-2">You: </span> : null}
                    </>
                  ) : null}
                  <EmojiText text={chat.preview || (chat.timestamp ? '' : 'No messages')} />
                  {audioDuration ? (
                    <span className="text-ink-3"> · {audioDuration}</span>
                  ) : null}
                </>
              )}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1">
          <span
            className={cn(
              'shrink-0 text-[12px] leading-4 tabular-nums',
              hasUnread ? 'text-accent' : 'text-ink-2',
            )}
          >
            {formatListTime(chat.timestamp)}
          </span>

          {chat.muted || chat.pinned || hasUnread ? (
            <div className="flex items-center gap-1">
              {chat.muted ? <BellOffIcon size={12} className="shrink-0 text-ink-2" /> : null}
              {chat.pinned ? <PinIcon size={12} className="shrink-0 text-ink-2" /> : null}

              {hasUnread ? (
                <span
                  className={cn(
                    'grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full px-1 text-[10px] font-semibold tabular-nums',
                    chat.muted ? 'bg-avatar text-avatar-ink' : 'bg-badge text-white',
                  )}
                >
                  {chat.unread < 0 ? '' : chat.unread > 99 ? '99+' : chat.unread}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute right-0 bottom-0 left-[73px] h-px bg-line"
      />
    </button>
  )
})

function SkeletonRow() {
  return (
    <div className="relative flex h-[72px] items-center gap-3 px-3">
      <div className="size-[49px] shrink-0 animate-pulse rounded-full bg-fill" />
      <div className="flex-1 space-y-2.5">
        <div className="h-3.5 w-1/2 animate-pulse rounded bg-fill" />
        <div className="h-3 w-4/5 animate-pulse rounded bg-fill" />
      </div>
      <span
        aria-hidden
        className="pointer-events-none absolute right-0 bottom-0 left-[73px] h-px bg-line"
      />
    </div>
  )
}

export function ChatList({
  chats,
  activeId,
  avatars,
  loading,
  filter,
  onFilter,
  onSelect,
  onRequestAvatar,
  onNewChat,
  onOpenSettings,
  onMarkAllRead,
  onTogglePin,
  onToggleFavorite,
  onToggleMute,
  onArchive,
  onToggleRead,
  onClearChat,
  onDeleteChat,
  onSearchMessages,
  onListStarredMessages,
}: Props) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [messageHits, setMessageHits] = useState<Message[]>([])
  const [starredModalOpen, setStarredModalOpen] = useState(false)
  const [starredList, setStarredList] = useState<Message[]>([])
  const [starredLoading, setStarredLoading] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    chat: Chat
    x: number
    y: number
    showMuteChoices?: boolean
  } | null>(null)
  const [confirmAction, setConfirmAction] = useState<{
    kind: 'clear' | 'delete'
    chat: Chat
  } | null>(null)

  useEffect(() => {
    if (!contextMenu) return
    const close = () => setContextMenu(null)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
    }
  }, [contextMenu])

  useEffect(() => {
    const trimmed = query.trim()
    if (!onSearchMessages || trimmed.length < 2) {
      setMessageHits([])
      return
    }
    let alive = true
    const timer = window.setTimeout(() => {
      void onSearchMessages(trimmed)
        .then((hits) => {
          if (alive) setMessageHits(hits)
        })
        .catch(() => {
          if (alive) setMessageHits([])
        })
    }, 180)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [query, onSearchMessages])

  useEffect(() => {
    if (!starredModalOpen) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setStarredModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [starredModalOpen])

  const chatNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of chats) map.set(c.id, c.name)
    return map
  }, [chats])

  useEffect(() => {
    if (!confirmAction) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setConfirmAction(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [confirmAction])

  const visible = useMemo(
    () =>
      chats.filter((chat) => {
        if (chat.id.endsWith('@newsletter')) return false
        if (filter === 'archived') return chat.archived && matches(chat, query)
        // Searching from All also finds archived chats, like native.
        if (chat.archived && !(filter === 'all' && query.trim())) return false
        if (filter === 'unread' && chat.unread === 0) return false
        if (filter === 'favorites' && !chat.favorite) return false
        if (filter === 'groups' && !chat.isGroup) return false
        return matches(chat, query)
      }),
    [chats, filter, query],
  )

  const { archivedCount, archivedUnreadCount, unreadTotal } = useMemo(() => {
    let archived = 0
    let archivedUnread = 0
    let unread = 0
    for (const chat of chats) {
      if (chat.archived) {
        archived += 1
        if (chat.unread !== 0) archivedUnread += 1
      }
      if (chat.unread !== 0) unread += 1
    }
    return { archivedCount: archived, archivedUnreadCount: archivedUnread, unreadTotal: unread }
  }, [chats])

  const previewTexts = useMemo(() => visible.map((chat) => chat.preview), [visible])


  return (
    <section className="flex h-full w-full flex-col">
      <header className="relative z-20 shrink-0 pt-2 pb-2.5">
        <div className="flex items-center justify-between gap-2 px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            {filter === 'archived' ? (
              <GlassButton
                aria-label="Back to chats"
                title="Back"
                icon={<ArrowLeftIcon />}
                size="md"
                className="w-10 !px-0"
                onClick={() => onFilter('all')}
              />
            ) : null}
            <h1 className="truncate text-[22px] font-bold tracking-[-0.03em] text-ink">
              {filter === 'archived' ? 'Archived' : 'WhatsApp'}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <GlassButton
              aria-label="Reload WPP UI"
              title="Reload WPP UI"
              icon={<TerminalIcon />}
              size="md"
              material="clear"
              className="w-10 !px-0"
              onClick={reloadWppUi}
            />
            {filter !== 'archived' ? (
              <GlassButton
                aria-label="New chat"
                title="New chat"
                icon={<PlusIcon />}
                size="md"
                material="tinted"
                className="w-10 !px-0 bg-solid text-white"
                onClick={onNewChat}
              />
            ) : null}

            <GlassDropdownMenu from="bottom">
              <GlassDropdownMenuTrigger
                aria-label="More options"
                title="More options"
                className="w-10 !px-0 !bg-pill text-ink"
              >
                <MoreIcon />
              </GlassDropdownMenuTrigger>
              <GlassDropdownMenuContent align="end">
                <GlassDropdownMenuItem onSelect={onNewChat}>{t('New chat')}</GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onFilter('archived')}>
                  {t('Archived')}
                </GlassDropdownMenuItem>
                {onListStarredMessages ? (
                  <GlassDropdownMenuItem
                    onSelect={() => {
                      setStarredModalOpen(true)
                      setStarredLoading(true)
                      void onListStarredMessages()
                        .then((items) => setStarredList(items))
                        .catch(() => setStarredList([]))
                        .finally(() => setStarredLoading(false))
                    }}
                  >
                    {t('Starred messages')}
                  </GlassDropdownMenuItem>
                ) : null}
                <GlassDropdownMenuItem
                  disabled={unreadTotal === 0 || !onMarkAllRead}
                  onSelect={() => onMarkAllRead?.()}
                >
                  {t('Mark all as read')}
                </GlassDropdownMenuItem>
                <GlassDropdownMenuSeparator />
                <GlassDropdownMenuItem
                  onSelect={() =>
                    onOpenSettings ? onOpenSettings() : toast.info(t('Settings not available yet'))
                  }
                >
                  {t('Settings')}
                </GlassDropdownMenuItem>
              </GlassDropdownMenuContent>
            </GlassDropdownMenu>
          </div>
        </div>

        <div className="mt-3 px-2">
          <GlassInput
            size="sm"
            aria-label={t('Search chats')}
            placeholder={t('Search or start a new chat')}
            value={query}
            onValueChange={(value) => setQuery(value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('')
            }}
            clearable={false}
            end={
              query ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQuery('')}
                  className="grid size-5 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-fill hover:text-ink"
                >
                  <CloseIcon size={11} />
                </button>
              ) : undefined
            }
            start={<SearchIcon />}
            className="wui-input-focus w-full"
          />
        </div>

        {filter !== 'archived' ? (
          <div className="mt-2.5 overflow-x-auto px-2 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <GlassTabs
              size="sm"
              aria-label={t('Chat filters')}
              value={filter}
              onValueChange={(value) => onFilter(value as ChatFilter)}
              options={[
                { value: 'all', label: t('All') },
                { value: 'unread', label: t('Unread') },
                { value: 'favorites', label: t('Favorites') },
                { value: 'groups', label: t('Groups') },
              ]}
            />
          </div>
        ) : null}

        {filter === 'all' && !query.trim() && archivedCount > 0 ? (
          <button
            type="button"
            onClick={() => onFilter('archived')}
            className="mt-1.5 flex h-11 w-full items-center gap-3 px-3 text-left transition-colors hover:bg-row-hover"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-chip text-ink-2 ring-1 ring-chip-border">
              <ArchiveIcon size={16} />
            </span>
            <span className="text-[13.5px] font-medium text-ink">{t('Archived')}</span>
            {archivedUnreadCount > 0 ? (
              <span className="ml-auto text-[12px] tabular-nums text-ink-3">{archivedUnreadCount}</span>
            ) : null}
          </button>
        ) : null}
      </header>

      <div className="relative z-0 flex-1 overflow-y-auto pb-2">
        {loading ? (
          <div>
            {Array.from({ length: 8 }).map((_, index) => (
              <SkeletonRow key={index} />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="px-5 py-16 text-center">
            <p className="text-[13px] font-semibold text-ink">{t('Nothing here')}</p>
            <p className="mt-1 text-[12px] leading-5 text-ink-2">
              {query
                ? t('No chats with that name.')
                : filter === 'favorites'
                  ? t('No favorite chats yet.')
                  : filter === 'archived'
                    ? t('No archived chats.')
                    : filter === 'unread'
                      ? t('No unread chats.')
                      : filter === 'groups'
                        ? t('No groups here.')
                        : t('No chats yet.')}
            </p>
          </div>
        ) : (
          <EmojiSpriteProvider texts={previewTexts}>
            <div>
              {visible.map((chat) => (
                <Row
                  key={chat.id}
                  chat={chat}
                  active={chat.id === activeId}
                  picture={avatars[chat.id] ?? null}
                  onSelect={onSelect}
                  onRequestAvatar={onRequestAvatar}
                  onContextMenu={(target, x, y) => setContextMenu({ chat: target, x, y })}
                />
              ))}
            </div>
          </EmojiSpriteProvider>
        )}

        {query.trim().length >= 2 && messageHits.length > 0 ? (
          <div className="mt-2 border-t border-line pt-2">
            <p className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-accent uppercase">
              Messages ({messageHits.length})
            </p>
            <div className="flex flex-col">
              {messageHits.map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => onSelect(msg.chatId)}
                  className="flex flex-col gap-0.5 px-3 py-2 text-left transition-colors hover:bg-row-hover"
                >
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="truncate font-semibold text-ink">
                      {chatNameById.get(msg.chatId) || msg.authorName || msg.chatId.split('@')[0]}
                    </span>
                    <span className="shrink-0 text-[11px] text-ink-3 tabular-nums">
                      {formatListTime(msg.timestamp)}
                    </span>
                  </div>
                  <p className="line-clamp-2 text-[12.5px] text-ink-2">{msg.body}</p>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {starredModalOpen
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Starred messages"
              onMouseDown={() => setStarredModalOpen(false)}
              className="fixed inset-0 z-[2147483200] grid place-items-center bg-black/35 p-4"
            >
              <div onMouseDown={(e) => e.stopPropagation()} className="w-full max-w-lg">
                <GlassCard
                  {...GLASS_CARD_PROPS}
                  className="max-h-[min(78dvh,620px)] w-full overflow-hidden rounded-[24px]"
                >
                  <div className="relative z-10 flex max-h-[min(78dvh,620px)] flex-col text-ink">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <div className="flex items-center gap-2">
                    <StarIcon size={17} className="text-amber-400" />
                    <h3 className="text-[15px] font-semibold">Starred messages</h3>
                  </div>
                  <button
                    type="button"
                    aria-label="Close starred messages"
                    onClick={() => setStarredModalOpen(false)}
                    className="grid size-8 place-items-center rounded-full text-ink-2 hover:bg-fill hover:text-ink"
                  >
                    <CloseIcon size={15} />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-3">
                  {starredLoading ? (
                    <div className="flex justify-center py-12">
                      <div className="size-5 animate-spin rounded-full border-2 border-line-strong border-t-accent" />
                    </div>
                  ) : starredList.length === 0 ? (
                    <p className="py-12 text-center text-[13px] text-ink-2">
                      No starred messages found.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {starredList.map((msg) => (
                        <button
                          key={msg.id}
                          type="button"
                          onClick={() => {
                            setStarredModalOpen(false)
                            onSelect(msg.chatId)
                          }}
                          className="flex flex-col gap-1 rounded-xl border border-line/60 bg-fill/40 px-3 py-2.5 text-left transition-colors hover:bg-fill"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11.5px] text-ink-3">
                            <span className="truncate font-semibold text-ink">
                              {chatNameById.get(msg.chatId) || msg.chatId.split('@')[0]}
                              {msg.fromMe ? ' · You' : msg.authorName ? ` · ${msg.authorName}` : ''}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {formatListTime(msg.timestamp)}
                            </span>
                          </div>
                          <p className="line-clamp-3 text-[13px] text-ink-2">{msg.body}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                  </div>
                </GlassCard>
              </div>
            </div>,
            document.body,
          )
        : null}

      {contextMenu
        ? createPortal(
            <div
              className="fixed inset-0 z-[2147483200] cursor-default"
              onMouseDown={() => setContextMenu(null)}
              onContextMenu={(e) => {
                e.preventDefault()
                setContextMenu(null)
              }}
            >
              <div
                role="menu"
                aria-label={`Actions for ${contextMenu.chat.name}`}
                style={{
                  position: 'fixed',
                  left: Math.min(contextMenu.x, Math.max(8, window.innerWidth - 236)),
                  top: Math.min(contextMenu.y, Math.max(8, window.innerHeight - 310)),
                  width: 224,
                }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <GlassCard {...GLASS_POPOVER_PROPS} className="w-full overflow-hidden rounded-2xl">
                  <div className="p-1.5 text-ink">
                {onTogglePin ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.chat
                      setContextMenu(null)
                      onTogglePin(target)
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-fill"
                  >
                    <PinIcon size={15} className="text-ink-2" />
                    <span>{contextMenu.chat.pinned ? 'Unpin chat' : 'Pin chat'}</span>
                  </button>
                ) : null}

                {onToggleFavorite ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.chat
                      setContextMenu(null)
                      onToggleFavorite(target)
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-fill"
                  >
                    <StarIcon size={15} className="text-ink-2" />
                    <span>
                      {contextMenu.chat.favorite ? 'Remove from favorites' : 'Add to favorites'}
                    </span>
                  </button>
                ) : null}

                {onToggleRead ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.chat
                      setContextMenu(null)
                      onToggleRead(target)
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-fill"
                  >
                    <CheckIcon size={15} className="text-ink-2" />
                    <span>{contextMenu.chat.unread !== 0 ? 'Mark as read' : 'Mark as unread'}</span>
                  </button>
                ) : null}

                {onToggleMute ? (
                  contextMenu.chat.muted ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const target = contextMenu.chat
                        setContextMenu(null)
                        onToggleMute(target)
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-fill"
                    >
                      <BellIcon size={15} className="text-ink-2" />
                      <span>Unmute notifications</span>
                    </button>
                  ) : contextMenu.showMuteChoices ? (
                    <div className="my-1 rounded-xl bg-fill/70 p-1">
                      <p className="px-2 py-1 text-[11px] font-semibold text-ink-3">Mute for…</p>
                      {(
                        [
                          { label: '8 hours', value: 8 * 60 * 60 },
                          { label: '1 week', value: 7 * 24 * 60 * 60 },
                          { label: 'Always', value: 'always' as const },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            const target = contextMenu.chat
                            setContextMenu(null)
                            onToggleMute(target, opt.value)
                          }}
                          className="flex w-full items-center rounded-lg px-2 py-1.5 text-left text-[12.5px] hover:bg-canvas"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        setContextMenu((prev) =>
                          prev ? { ...prev, showMuteChoices: true } : null,
                        )
                      }
                      className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-fill"
                    >
                      <BellOffIcon size={15} className="text-ink-2" />
                      <span>Mute notifications…</span>
                    </button>
                  )
                ) : null}

                {onArchive ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.chat
                      setContextMenu(null)
                      onArchive(target)
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-fill"
                  >
                    <ArchiveIcon size={15} className="text-ink-2" />
                    <span>{contextMenu.chat.archived ? 'Unarchive chat' : 'Archive chat'}</span>
                  </button>
                ) : null}

                {onClearChat || onDeleteChat ? (
                  <div className="my-1 h-px bg-line" />
                ) : null}

                {onClearChat ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.chat
                      setContextMenu(null)
                      setConfirmAction({ kind: 'clear', chat: target })
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-fill"
                  >
                    <CloseIcon size={15} className="text-ink-2" />
                    <span>Clear messages</span>
                  </button>
                ) : null}

                {onDeleteChat ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const target = contextMenu.chat
                      setContextMenu(null)
                      setConfirmAction({ kind: 'delete', chat: target })
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-red-500 hover:bg-red-500/10"
                  >
                    <TrashIcon size={15} />
                    <span>Delete chat</span>
                  </button>
                ) : null}
                  </div>
                </GlassCard>
              </div>
            </div>,
            document.body,
          )
        : null}

      {confirmAction
        ? createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={confirmAction.kind === 'delete' ? 'Delete chat' : 'Clear messages'}
              onMouseDown={() => setConfirmAction(null)}
              className="fixed inset-0 z-[2147483200] grid place-items-center bg-black/50 p-4 backdrop-blur-sm"
            >
              <div onMouseDown={(e) => e.stopPropagation()} className="w-full max-w-sm">
                <GlassCard {...GLASS_CARD_PROPS} className="w-full overflow-hidden rounded-[24px]">
                  <div className="relative z-10 p-5 text-ink">
                    <h3 className="text-[16px] font-semibold">
                      {confirmAction.kind === 'delete'
                        ? `Delete "${confirmAction.chat.name}"?`
                        : `Clear messages in "${confirmAction.chat.name}"?`}
                    </h3>
                    <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
                      {confirmAction.kind === 'delete'
                        ? 'This removes the chat from your list. Messages will no longer be visible on this device.'
                        : 'Messages will be cleared from this chat (starred messages are kept).'}
                    </p>
                    <div className="mt-5 flex justify-end gap-2">
                      <GlassButton size="sm" pull={false} onClick={() => setConfirmAction(null)}>
                        Cancel
                      </GlassButton>
                      <GlassButton
                        size="sm"
                        material="tinted"
                        onClick={() => {
                          const { kind, chat } = confirmAction
                          setConfirmAction(null)
                          if (kind === 'delete') onDeleteChat?.(chat)
                          else onClearChat?.(chat)
                        }}
                        className="bg-red-600 text-white"
                      >
                        {confirmAction.kind === 'delete' ? 'Delete' : 'Clear'}
                      </GlassButton>
                    </div>
                  </div>
                </GlassCard>
              </div>
            </div>,
            document.body,
          )
        : null}
    </section>
  )
}
