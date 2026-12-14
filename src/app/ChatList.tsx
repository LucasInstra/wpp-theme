import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Chat, Me, Message } from '../client/types'
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'
import { GLASS_CARD_PROPS } from '../lib/glassSurface'
import { useDrafts } from '../lib/drafts'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuItem,
  GlassMenuSeparator,
  GlassMenuSub,
  GlassMenuSubContent,
  GlassMenuSubTrigger,
  GlassMenuTrigger,
} from '@/components/liquid-glass/glass-menu'
import { GlassContextMenu } from './GlassContextMenu'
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
  draft,
  onSelect,
  onRequestAvatar,
  onContextMenu,
}: {
  chat: Chat
  active: boolean
  picture: string | null
  draft?: string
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
              ) : draft && !active ? (
                <>
                  <span className="font-medium text-accent">Draft: </span>
                  <EmojiText text={draft.replace(/\s+/g, ' ').trim()} />
                </>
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

  const drafts = useDrafts()
  const previewTexts = useMemo(
    () => visible.map((chat) => (chat.id !== activeId && drafts.get(chat.id)) || chat.preview),
    [visible, drafts, activeId],
  )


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

            <GlassMenu>
              <GlassMenuTrigger
                aria-label="More options"
                title="More options"
                className="!h-10 w-10 !px-0 !bg-pill text-ink"
              >
                <MoreIcon />
              </GlassMenuTrigger>
              <GlassMenuContent align="end">
                <GlassMenuItem onSelect={onNewChat}>{t('New chat')}</GlassMenuItem>
                <GlassMenuItem onSelect={() => onFilter('archived')}>
                  {t('Archived')}
                </GlassMenuItem>
                {onListStarredMessages ? (
                  <GlassMenuItem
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
                  </GlassMenuItem>
                ) : null}
                <GlassMenuItem
                  disabled={unreadTotal === 0 || !onMarkAllRead}
                  onSelect={() => onMarkAllRead?.()}
                >
                  {t('Mark all as read')}
                </GlassMenuItem>
                <GlassMenuSeparator />
                <GlassMenuItem
                  onSelect={() =>
                    onOpenSettings ? onOpenSettings() : toast.info(t('Settings not available yet'))
                  }
                >
                  {t('Settings')}
                </GlassMenuItem>
              </GlassMenuContent>
            </GlassMenu>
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
              ...(archivedCount > 0 || filter === 'archived'
                ? [
                    {
                      value: 'archived',
                      label:
                        archivedUnreadCount > 0
                          ? `${t('Archived')} ${archivedUnreadCount}`
                          : t('Archived'),
                    },
                  ]
                : []),
            ]}
          />
        </div>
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
                  draft={drafts.get(chat.id)}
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
                  className="wui-modal-in max-h-[min(78dvh,620px)] w-full overflow-visible! rounded-[24px] ring-1 ring-black/10 dark:ring-white/15"
                >
                  <div className="relative z-10 flex max-h-[min(78dvh,620px)] flex-col text-ink">
                <div className="flex items-center justify-between border-b border-line px-4 py-3">
                  <div className="flex items-center gap-2">
                    <StarIcon size={17} className="text-amber-400" />
                    <h3 className="text-[15px] font-semibold">Starred messages</h3>
                  </div>
                  <GlassButton
                    size="sm"
                    pull={false}
                    aria-label="Close starred messages"
                    onClick={() => setStarredModalOpen(false)}
                    icon={<CloseIcon size={14} />}
                    className="w-8 !px-0"
                  />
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

      <GlassContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        onClose={() => setContextMenu(null)}
        ariaLabel={contextMenu ? `Actions for ${contextMenu.chat.name}` : 'Chat actions'}
        className="min-w-56"
      >
        {contextMenu ? (
          <>
            {onTogglePin ? (
              <GlassMenuItem
                onSelect={() => {
                  const target = contextMenu.chat
                  setContextMenu(null)
                  onTogglePin(target)
                }}
              >
                <PinIcon size={15} />
                <span>{contextMenu.chat.pinned ? t('Unpin chat') : t('Pin chat')}</span>
              </GlassMenuItem>
            ) : null}

            {onToggleFavorite ? (
              <GlassMenuItem
                onSelect={() => {
                  const target = contextMenu.chat
                  setContextMenu(null)
                  onToggleFavorite(target)
                }}
              >
                <StarIcon size={15} />
                <span>
                  {contextMenu.chat.favorite ? t('Remove from Favorites') : t('Add to Favorites')}
                </span>
              </GlassMenuItem>
            ) : null}

            {onToggleRead ? (
              <GlassMenuItem
                onSelect={() => {
                  const target = contextMenu.chat
                  setContextMenu(null)
                  onToggleRead(target)
                }}
              >
                <CheckIcon size={15} />
                <span>
                  {contextMenu.chat.unread !== 0 ? t('Mark as read') : t('Mark as unread')}
                </span>
              </GlassMenuItem>
            ) : null}

            {onToggleMute ? (
              contextMenu.chat.muted ? (
                <GlassMenuItem
                  onSelect={() => {
                    const target = contextMenu.chat
                    setContextMenu(null)
                    onToggleMute(target)
                  }}
                >
                  <BellIcon size={15} />
                  <span>{t('Unmute notifications')}</span>
                </GlassMenuItem>
              ) : (
                <GlassMenuSub>
                  <GlassMenuSubTrigger>
                    <BellOffIcon size={15} />
                    <span>{t('Mute notifications')}</span>
                  </GlassMenuSubTrigger>
                  <GlassMenuSubContent>
                    {(
                      [
                        { label: '8 hours', value: 8 * 60 * 60 },
                        { label: '1 week', value: 7 * 24 * 60 * 60 },
                        { label: 'Always', value: 'always' as const },
                      ] as const
                    ).map((opt) => (
                      <GlassMenuItem
                        key={opt.label}
                        onSelect={() => {
                          const target = contextMenu.chat
                          setContextMenu(null)
                          onToggleMute(target, opt.value)
                        }}
                      >
                        {opt.label}
                      </GlassMenuItem>
                    ))}
                  </GlassMenuSubContent>
                </GlassMenuSub>
              )
            ) : null}

            {onArchive ? (
              <GlassMenuItem
                onSelect={() => {
                  const target = contextMenu.chat
                  setContextMenu(null)
                  onArchive(target)
                }}
              >
                <ArchiveIcon size={15} />
                <span>{contextMenu.chat.archived ? t('Unarchive chat') : t('Archive chat')}</span>
              </GlassMenuItem>
            ) : null}

            {onClearChat || onDeleteChat ? <GlassMenuSeparator /> : null}

            {onClearChat ? (
              <GlassMenuItem
                onSelect={() => {
                  const target = contextMenu.chat
                  setContextMenu(null)
                  setConfirmAction({ kind: 'clear', chat: target })
                }}
              >
                <CloseIcon size={15} />
                <span>{t('Clear chat')}</span>
              </GlassMenuItem>
            ) : null}

            {onDeleteChat ? (
              <GlassMenuItem
                destructive
                onSelect={() => {
                  const target = contextMenu.chat
                  setContextMenu(null)
                  setConfirmAction({ kind: 'delete', chat: target })
                }}
              >
                <TrashIcon size={15} />
                <span>{t('Delete chat')}</span>
              </GlassMenuItem>
            ) : null}
          </>
        ) : null}
      </GlassContextMenu>

      <GlassDialog
        alert
        open={Boolean(confirmAction)}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null)
        }}
      >
        <GlassDialogContent>
          <GlassDialogTitle>
            {confirmAction?.kind === 'delete'
              ? `Delete "${confirmAction.chat.name}"?`
              : `Clear messages in "${confirmAction?.chat.name ?? ''}"?`}
          </GlassDialogTitle>
          <GlassDialogDescription>
            {confirmAction?.kind === 'delete'
              ? 'This removes the chat from your list. Messages will no longer be visible on this device.'
              : 'Messages will be cleared from this chat (starred messages are kept).'}
          </GlassDialogDescription>
          <GlassDialogFooter stack>
            <GlassDialogClose variant="quiet" onClick={() => setConfirmAction(null)}>
              {t('Cancel')}
            </GlassDialogClose>
            <GlassDialogClose
              variant="destructive"
              onClick={() => {
                if (!confirmAction) return
                const { kind, chat } = confirmAction
                setConfirmAction(null)
                if (kind === 'delete') onDeleteChat?.(chat)
                else onClearChat?.(chat)
              }}
            >
              {confirmAction?.kind === 'delete' ? t('Delete') : 'Clear'}
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </section>
  )
}
