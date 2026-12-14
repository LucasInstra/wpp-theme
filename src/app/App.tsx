import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type {
  CallRecord,
  Chat,
  ContactEntry,
  InteractiveButton,
  Me,
  Message,
  SendMediaOptions,
  SendTextOptions,
  StatusEntry,
  WaClient,
} from '../client/types'
import { formatClock, formatDayLabel } from '../lib/time'
import { mergeChat, messageStub, sortChats } from '../client/types'
import { consumeCallAppState, isCallHoldActive, saveCallAppState } from '../lib/callState'
import { ChatList } from './ChatList'
import type { ChatFilter } from './ChatList'
import { Conversation } from './Conversation'
import { NewChatDialog } from './NewChatDialog'
import { ParticipantInfoDialog } from './ParticipantInfoDialog'
import { Rail } from './Rail'
import type { AppView } from './Rail'
import { SettingsContent, SettingsMenu } from './SettingsView'
import type { SettingsSection } from './SettingsView'
import { MediaGallery } from './MediaGallery'
import {
  CallDetail,
  CallsList,
  ChannelPreview,
  ChannelsEmpty,
  ChannelsList,
  CommunitiesList,
  CommunityDetail,
  StatusDetail,
  StatusList,
} from './Views'
import type { NewsletterHitLike } from './Views'
import { GlassCard } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS, GLASS_POPOVER_PROPS } from '../lib/glassSurface'
import { notify as toast } from '../lib/notify'
import { useT } from '../lib/i18n'
import { NoticeHost } from './NoticeHost'
import { ForwardDialog } from './ForwardDialog'
import { Avatar } from './Avatar'
import { MENU, configureGlass, setGlassTempo } from '@/components/liquid-glass/engine'
import { CloseIcon, RefreshIcon, Ticks } from './Icons'
import { useMessages } from './useMessages'

// Liquid Glass animations run at the kit's quick tempo from the first paint.
setGlassTempo('quick')
// Restore the clean, unified pre-v3.4.6 GlassMenu grow animation (no thrown-pill
// overshoot, no 22% text zoom, subtle blur) while keeping a crisp ~280ms settle.
configureGlass({
  menu: {
    reach: MENU.open,
    reachBounce: MENU.openBounce,
    size: MENU.open,
    sizeBounce: MENU.openBounce,
    reachAcross: MENU.open,
    reachAcrossBounce: MENU.openBounce,
    sizeAcross: MENU.open,
    sizeAcrossBounce: MENU.openBounce,
    round: 0.34,
    roundFrom: 0.35,
    roundUntil: 0.8,
    contentFrom: 0.4,
    contentTo: 0.9,
    contentBlur: 2,
    contentZoom: 0,
  },
  quickMenu: {
    open: 0.44,
    close: 0.28,
  },
  cursorLight: {
    innerRadius: 40,
    falloffRange: 130,
    maxMix: 0.65,
  },
})

const DEFAULT_LIST_WIDTH = 304
const MIN_LIST_WIDTH = 240
const MAX_LIST_WIDTH = 520

// The user is looking at the page: messages in the open chat count as seen.
function isPageFocused() {
  return document.visibilityState === 'visible' && document.hasFocus()
}

// A store snapshot never knows live presence; keep what the list has.
function keepPresence(list: Chat[], fresh: Chat): Chat {
  const current = list.find((chat) => chat.id === fresh.id)
  return current ? { ...fresh, online: current.online, typing: current.typing } : fresh
}

function maxListWidth() {
  return Math.min(MAX_LIST_WIDTH, Math.round(window.innerWidth * 0.5))
}

function initialListWidth() {
  try {
    const saved = Number(window.localStorage.getItem('wui:list-width'))
    if (Number.isFinite(saved) && saved >= MIN_LIST_WIDTH) {
      return Math.min(Math.round(saved), Math.max(MIN_LIST_WIDTH, maxListWidth()))
    }
  } catch {
    /* ignore */
  }
  return Math.min(DEFAULT_LIST_WIDTH, Math.max(MIN_LIST_WIDTH, maxListWidth()))
}

type MessageInfoData = Awaited<ReturnType<WaClient['getMessageInfo']>>

// View a conversation was opened from; closing it returns there instead of
// always landing on an empty Chats panel.
type ConversationOrigin = 'chat' | 'channels' | 'communities'

function formatInfoTime(timestamp: number | null) {
  return timestamp ? `${formatDayLabel(timestamp)} · ${formatClock(timestamp)}` : '—'
}

function MessageInfoDialog({
  message,
  info,
  loading,
  failed,
  avatars,
  onRequestAvatar,
  onClose,
}: {
  message: Message
  info: MessageInfoData | null
  loading: boolean
  failed: boolean
  avatars: Record<string, string | null>
  onRequestAvatar: (id: string) => void
  onClose: () => void
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (!info?.participants) return
    for (const p of info.participants) onRequestAvatar(p.id)
  }, [info, onRequestAvatar])

  const isAudio = message.type === 'ptt' || message.type === 'audio'
  const participants = info?.participants ?? []
  const played = participants.filter((p) => p.playedAt)
  const read = participants.filter((p) => p.readAt && !p.playedAt)
  const delivered = participants.filter((p) => p.deliveredAt && !p.readAt && !p.playedAt)

  const sections: Array<{
    title: string
    ack: number
    rows: Array<{ id: string; name: string; time: number | null }>
  }> = [
    ...(played.length > 0
      ? [
          {
            title: 'Played by',
            ack: 4,
            rows: played.map((p) => ({ id: p.id, name: p.name, time: p.playedAt })),
          },
        ]
      : []),
    ...(read.length > 0
      ? [
          {
            title: 'Read by',
            ack: 3,
            rows: read.map((p) => ({ id: p.id, name: p.name, time: p.readAt })),
          },
        ]
      : []),
    ...(delivered.length > 0
      ? [
          {
            title: 'Delivered to',
            ack: 2,
            rows: delivered.map((p) => ({ id: p.id, name: p.name, time: p.deliveredAt })),
          },
        ]
      : []),
  ]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Message info"
      className="fixed inset-0 z-50 grid place-items-center p-4"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/45 backdrop-blur-xs"
      />
      <div className="relative w-full max-w-sm">
        <GlassCard {...GLASS_CARD_PROPS} className="wui-modal-in max-h-[82dvh] w-full overflow-visible! rounded-3xl ring-1 ring-black/10 dark:ring-white/15">
          <div className="relative z-10 max-h-[82dvh] overflow-y-auto p-4 text-ink">
        <div className="flex items-start gap-2.5">
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-semibold text-ink">Message info</h3>
            <p className="mt-0.5 truncate text-[12px] text-ink-2">
              {message.body || 'Message'} · {formatInfoTime(message.timestamp)}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close message info"
            onClick={onClose}
            className="grid size-8 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="mt-3.5">
          {loading ? (
            <p className="py-5 text-center text-[12.5px] text-ink-2">Loading…</p>
          ) : failed || !info ? (
            <p className="py-5 text-center text-[12.5px] text-ink-2">
              Could not load message info.
            </p>
          ) : participants.length > 0 ? (
            sections.length === 0 ? (
              <p className="py-4 text-center text-[12.5px] text-ink-2">No receipts yet.</p>
            ) : (
              <div className="flex flex-col gap-3.5">
                {sections.map((section) => (
                  <div key={section.title}>
                    <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                      <Ticks
                        ack={section.ack}
                        className={
                          section.ack >= 3
                            ? 'text-[var(--wui-read-tick)]'
                            : 'text-ink-3'
                        }
                      />
                      <span>{section.title}</span>
                    </div>
                    <div className="flex flex-col gap-1">
                      {section.rows.map((row) => (
                        <div
                          key={row.id}
                          className="flex items-center gap-2.5 rounded-xl px-1.5 py-1.5"
                        >
                          <Avatar
                            name={row.name || row.id.split('@')[0]}
                            id={row.id}
                            picture={avatars[row.id] ?? null}
                            size={32}
                          />
                          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                            {row.name || row.id.split('@')[0]}
                          </span>
                          <span className="shrink-0 text-[11.5px] text-ink-2 tabular-nums">
                            {formatInfoTime(row.time)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : (
            <div className="flex flex-col gap-1">
              {info.playedAt || isAudio ? (
                <div className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
                  <span className="flex items-center gap-2 text-ink-2">
                    <Ticks ack={4} className="text-[var(--wui-read-tick)]" />
                    Played
                  </span>
                  <span className="font-medium text-ink tabular-nums">
                    {formatInfoTime(info.playedAt)}
                  </span>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
                <span className="flex items-center gap-2 text-ink-2">
                  <Ticks ack={3} className="text-[var(--wui-read-tick)]" />
                  Read
                </span>
                <span className="font-medium text-ink tabular-nums">
                  {formatInfoTime(info.readAt)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
                <span className="flex items-center gap-2 text-ink-2">
                  <Ticks ack={2} className="text-ink-3" />
                  Delivered
                </span>
                <span className="font-medium text-ink tabular-nums">
                  {formatInfoTime(info.deliveredAt)}
                </span>
              </div>
            </div>
          )}
        </div>
          </div>
        </GlassCard>
      </div>
    </div>
  )
}

export function App({ client }: { client: WaClient }) {
  const t = useT()
  const restoredAppRef = useRef<ReturnType<typeof consumeCallAppState> | undefined>(undefined)
  if (restoredAppRef.current === undefined) {
    restoredAppRef.current = consumeCallAppState()
  }
  const restoredApp = restoredAppRef.current

  const [chats, setChats] = useState<Chat[]>([])
  const [me, setMe] = useState<Me>({ id: '', name: 'You' })
  const [mePicture, setMePicture] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(() => restoredApp?.activeId ?? null)
  const [filter, setFilter] = useState<ChatFilter>('all')
  const [loading, setLoading] = useState(true)
  const [online, setOnline] = useState(true)
  const [avatars, setAvatars] = useState<Record<string, string | null>>({})
  const [listWidth, setListWidth] = useState(initialListWidth)
  const [view, setView] = useState<AppView>(() => (restoredApp?.view as AppView) || 'chat')
  const [selectedCall, setSelectedCall] = useState<CallRecord | null>(null)
  const [selectedStatus, setSelectedStatus] = useState<StatusEntry | null>(null)
  const [statusComposing, setStatusComposing] = useState(false)
  const [selectedCommunity, setSelectedCommunity] = useState<Chat | null>(null)
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(() =>
    restoredApp?.conversationOrigin === 'channels' ? (restoredApp.activeId ?? null) : null,
  )
  const [previewHit, setPreviewHit] = useState<NewsletterHitLike | null>(null)
  const [previewFollowed, setPreviewFollowed] = useState(false)
  const [externalFollow, setExternalFollow] = useState<{
    id: string
    followed: boolean
    tick: number
  } | null>(null)
  const [conversationOrigin, setConversationOrigin] = useState<ConversationOrigin | null>(
    () => restoredApp?.conversationOrigin ?? null,
  )
  // Bumped on every @newsletter message so ChannelsList (which owns the
  // newsletter list state) can refetch preview/unread via its refreshTick prop.
  const [refreshNewsletterTick, setRefreshNewsletterTick] = useState(0)
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('profile')
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [participantInfo, setParticipantInfo] = useState<{ id: string; name: string } | null>(null)
  const [missedCalls, setMissedCalls] = useState(0)
  // Optimistic overlays over useMessages state (the hook exposes no setter):
  // messages hidden while a delete is in flight, and star toggles not yet
  // reflected in the loaded messages.
  const [hiddenMessageIds, setHiddenMessageIds] = useState<ReadonlySet<string>>(new Set())
  const [starOverrides, setStarOverrides] = useState<Record<string, boolean>>({})
  const [playedOverrides, setPlayedOverrides] = useState<Record<string, boolean>>({})
  // Latest override snapshot (read inside async star toggles) and the last
  // server-confirmed star per message, so a failed toggle rolls back to
  // confirmed state instead of whichever optimistic value preceded it.
  const starOverridesRef = useRef(starOverrides)
  starOverridesRef.current = starOverrides
  const confirmedStarRef = useRef<Record<string, boolean>>({})
  // Message-info dialog state (MessageList calls onShowInfoMsg; this layer
  // owns the fetch via client.getMessageInfo and the dialog itself).
  const [messageInfoState, setMessageInfoState] = useState<{
    message: Message
    info: MessageInfoData | null
    loading: boolean
    failed: boolean
  } | null>(null)
  const [forwardTarget, setForwardTarget] = useState<Message | null>(null)
  // "Reply privately" opens the sender's DM with this message in the reply bar.
  const [privateReply, setPrivateReply] = useState<{ chatId: string; message: Message } | null>(
    null,
  )

  const widthRef = useRef(listWidth)
  widthRef.current = listWidth
  const dragRef = useRef<{ x: number; width: number } | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem('wui:list-width', String(listWidth))
      } catch {
        /* ignore */
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [listWidth])

  function startResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault()
    dragRef.current = { x: event.clientX, width: widthRef.current }
    event.currentTarget.setPointerCapture(event.pointerId)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }

  function resize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    const max = Math.min(MAX_LIST_WIDTH, Math.round(window.innerWidth * 0.5))
    const next = dragRef.current.width + event.clientX - dragRef.current.x
    setListWidth(Math.max(MIN_LIST_WIDTH, Math.min(max, next)))
  }

  function endResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    dragRef.current = null
    try {
      event.currentTarget.releasePointerCapture(event.pointerId)
    } catch {
      /* ignore */
    }
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }

  const chatsRef = useRef<Chat[]>([])
  const activeRef = useRef<string | null>(activeId)
  const viewRef = useRef<AppView>(view)
  viewRef.current = view
  const conversationOriginRef = useRef<ConversationOrigin | null>(conversationOrigin)
  conversationOriginRef.current = conversationOrigin
  const requested = useRef(new Set<string>())
  const queue = useRef<string[]>([])
  const inFlight = useRef(0)
  const reloadingRef = useRef<Promise<void> | null>(null)

  useEffect(
    () => () => {
      if (isCallHoldActive()) {
        saveCallAppState({
          activeId: activeRef.current,
          view: viewRef.current,
          conversationOrigin: conversationOriginRef.current,
        })
      }
    },
    [],
  )

  useEffect(() => {
    chatsRef.current = chats
  }, [chats])

  useEffect(() => {
    activeRef.current = activeId
    client.setActiveChat(activeId)
    return () => client.setActiveChat(null)
  }, [activeId, client])

  useEffect(() => {
    let alive = true

    void (async () => {
      const [listResult, archivedResult, infoResult] = await Promise.allSettled([
        client.listChats(),
        client.listChats({ archived: true }),
        client.me(),
      ])
      if (!alive) return
      if (listResult.status === 'rejected') console.warn('[wui] chat list failed', listResult.reason)
      if (archivedResult.status === 'rejected') {
        console.warn('[wui] archived list failed', archivedResult.reason)
      }
      const list = listResult.status === 'fulfilled' ? listResult.value : []
      const archived = archivedResult.status === 'fulfilled' ? archivedResult.value : []
      let initial = sortChats([...list, ...archived])
      // If remounting after a call hold into a chat opened via search/new chat
      // that sits outside listChats(), fetch it so the conversation restores.
      const restoredId = activeRef.current
      if (restoredId && !initial.some((chat) => chat.id === restoredId)) {
        try {
          const restoredChat = await client.getChat(restoredId)
          if (alive && restoredChat) initial = sortChats([...initial, restoredChat])
        } catch {
          /* ignore */
        }
      }
      if (!alive) return
      setChats(initial)
      setLoading(false)
      if (infoResult.status === 'fulfilled') {
        setMe(infoResult.value)
        const picture = await client.avatar(infoResult.value.id)
        if (alive && picture) {
          setMePicture(picture)
          // Own voice notes use the same map as every other sender.
          setAvatars((previous) =>
            previous[infoResult.value.id] === picture
              ? previous
              : { ...previous, [infoResult.value.id]: picture },
          )
        }
      }
    })()

    return () => {
      alive = false
    }
  }, [client])

  const reloadChats = useCallback(() => {
    if (reloadingRef.current) return reloadingRef.current
    const task = (async () => {
      try {
        const [list, archived] = await Promise.all([
          client.listChats(),
          client.listChats({ archived: true }),
        ])
        const byId = new Map<string, Chat>()
        for (const chat of [...list, ...archived]) byId.set(chat.id, chat)
        // The store is the truth: chats deleted or left elsewhere go away.
        // Only the open chat survives (it may come from search/new chat and
        // not be in the list yet); live presence is kept.
        setChats((previous) => {
          const merged = new Map(byId)
          for (const chat of previous) {
            const fresh = merged.get(chat.id)
            if (fresh) merged.set(chat.id, { ...fresh, online: chat.online, typing: chat.typing })
            else if (chat.id === activeRef.current) merged.set(chat.id, chat)
          }
          return sortChats([...merged.values()])
        })
      } catch (error) {
        console.warn('[wui] chat reload failed', error)
      } finally {
        reloadingRef.current = null
      }
    })()
    reloadingRef.current = task
    return task
  }, [client])

  useEffect(() => {
    return client.events.message((message) => {
      if (message.chatId.endsWith('@newsletter')) {
        // Channel messages never join the chat list; signal ChannelsList to
        // refetch so its preview/unread stay current.
        setRefreshNewsletterTick((tick) => tick + 1)
        return
      }
      if (message.chatId.endsWith('@broadcast')) {
        return
      }
      const known = chatsRef.current.find((chat) => chat.id === message.chatId)

      if (!known) {
        // Ids can differ in form (@lid vs @c.us) for the same chat: ask the
        // store first and only reload the whole list for a truly new chat.
        void client.getChat(message.chatId).then((fresh) => {
          if (fresh && chatsRef.current.some((chat) => chat.id === fresh.id)) {
            setChats((previous) => mergeChat(previous, keepPresence(previous, fresh)))
          } else {
            void reloadChats()
          }
        })
        return
      }

      const open = activeRef.current === message.chatId
      // Native only reads on arrival when the conversation is actually seen.
      const seen = open && isPageFocused()
      const sender =
        known.isGroup && !message.fromMe && message.authorName ? `${message.authorName}: ` : ''
      setChats((previous) =>
        sortChats(
          previous.map((chat) =>
            chat.id === message.chatId
              ? {
                  ...chat,
                  timestamp: message.timestamp,
                  preview: `${sender}${message.body || 'Message'}`,
                  previewFromMe: message.fromMe,
                  previewAck: message.ack,
                  previewId: message.id,
                  previewType: message.type,
                  previewDuration: message.duration,
                  typing: message.fromMe ? chat.typing : false,
                  unread: seen ? 0 : chat.unread,
                }
              : chat,
          ),
        ),
      )

      if (seen && !message.fromMe) void client.markRead(message.chatId)
    })
  }, [client, reloadChats])

  // Archive, pin, mute, unread, rename and preview changes from any device
  // (phone, another tab) arrive as fresh snapshots of the chat.
  useEffect(() => {
    return client.events.chat((chatId, fresh) => {
      if (!fresh) {
        if (activeRef.current === chatId) return
        setChats((previous) =>
          previous.some((chat) => chat.id === chatId)
            ? previous.filter((chat) => chat.id !== chatId)
            : previous,
        )
        return
      }
      if (!chatsRef.current.some((chat) => chat.id === chatId)) {
        void reloadChats()
        return
      }
      const open = activeRef.current === chatId && isPageFocused()
      setChats((previous) => {
        const current = previous.find((chat) => chat.id === chatId)
        if (!current) return previous
        const next = keepPresence(previous, open ? { ...fresh, unread: 0 } : fresh)
        // A snapshot whose last message is older than what the list already
        // shows (store still catching up) must not roll the preview back.
        if (next.timestamp < current.timestamp) {
          next.timestamp = current.timestamp
          next.preview = current.preview
          next.previewFromMe = current.previewFromMe
          next.previewAck = current.previewAck
          next.previewId = current.previewId
          next.previewType = current.previewType
          next.previewDuration = current.previewDuration
        }
        return mergeChat(previous, next)
      })
    })
  }, [client, reloadChats])

  // Edits, late decrypts and deletions of the message a row is showing.
  useEffect(() => {
    const refresh = (chatId: string, messageId: string) => {
      const chat = chatsRef.current.find((item) => item.id === chatId)
      if (!chat?.previewId || messageStub(chat.previewId) !== messageStub(messageId)) return
      void client.getChat(chatId).then((fresh) => {
        if (!fresh) return
        setChats((previous) => mergeChat(previous, keepPresence(previous, fresh)))
      })
    }
    const offUpdated = client.events.updated((message) => refresh(message.chatId, message.id))
    const offDeleted = client.events.deleted((chatId, messageId) => refresh(chatId, messageId))
    return () => {
      offUpdated()
      offDeleted()
    }
  }, [client])

  // Coming back to the tab reads the open conversation, like native.
  useEffect(() => {
    const onFocus = () => {
      const id = activeRef.current
      if (!id || !isPageFocused()) return
      const chat = chatsRef.current.find((item) => item.id === id)
      if (!chat || chat.unread === 0) return
      void client.markRead(id)
      setChats((previous) =>
        previous.map((item) => (item.id === id ? { ...item, unread: 0 } : item)),
      )
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [client])

  useEffect(() => {
    return client.events.unread((chatId, count) => {
      // A message that arrives in the open, visible conversation is read on
      // arrival. -1 means "marked as unread" and is kept as is.
      const effective = activeRef.current === chatId && isPageFocused() ? 0 : count
      setChats((previous) =>
        previous.some((chat) => chat.id === chatId && chat.unread !== effective)
          ? previous.map((chat) => (chat.id === chatId ? { ...chat, unread: effective } : chat))
          : previous,
      )
    })
  }, [client])

  // Receipts only move the ticks of the message the row shows; a read
  // receipt for an older message must not turn the latest one blue.
  useEffect(() => {
    return client.events.ack((chatId, ids, ack) => {
      setChats((previous) => {
        const chat = previous.find((item) => item.id === chatId)
        if (!chat || !chat.previewFromMe) return previous
        if (chat.previewId) {
          const stub = messageStub(chat.previewId)
          if (!ids.some((id) => messageStub(id) === stub)) return previous
        }
        const next = ack < 0 ? ack : Math.max(chat.previewAck ?? 0, ack)
        if (next === chat.previewAck) return previous
        return previous.map((item) => (item.id === chatId ? { ...item, previewAck: next } : item))
      })
    })
  }, [client])

  useEffect(() => {
    return client.events.presence((chatId, isOnline, typing) => {
      setChats((previous) =>
        previous.some(
          (chat) => chat.id === chatId && (chat.online !== isOnline || chat.typing !== typing),
        )
          ? previous.map((chat) =>
              chat.id === chatId ? { ...chat, online: isOnline, typing } : chat,
            )
          : previous,
      )
    })
  }, [client])

  useEffect(() => client.events.connection(setOnline), [client])

  const pump = useCallback(() => {
    while (inFlight.current < 3 && queue.current.length > 0) {
      const id = queue.current.shift()
      if (!id) break
      inFlight.current += 1
      client
        .avatar(id)
        .then((url) => {
          if (url) {
            setAvatars((previous) =>
              previous[id] === url ? previous : { ...previous, [id]: url },
            )
          }
        })
        .finally(() => {
          inFlight.current -= 1
          pump()
        })
    }
  }, [client])

  const requestAvatar = useCallback(
    (id: string) => {
      if (!id || requested.current.has(id)) return
      requested.current.add(id)
      queue.current.push(id)
      pump()
    },
    [pump],
  )

  const select = useCallback(
    (id: string) => {
      setActiveId(id)
      setConversationOrigin('chat')
      setSelectedChannelId(null)
      void client.markRead(id)
      setChats((previous) =>
        previous.map((chat) => (chat.id === id ? { ...chat, unread: 0 } : chat)),
      )
    },
    [client],
  )

  const active = chats.find((chat) => chat.id === activeId) ?? null

  // The open chat is always in the avatar map, even when it was opened from
  // search and sits outside the first page the chat list prefetches.
  useEffect(() => {
    if (active?.id) requestAvatar(active.id)
  }, [active?.id, requestAvatar])
  const {
    messages,
    loading: loadingMessages,
    send: sendMessage,
    editMessage: editMessageHook,
    retryMessage: retryMessageHook,
    dismissFailedMessage,
    react,
    sendFile: sendFileMessage,
    sendAudio: sendAudioMessage,
    sendSticker: sendStickerMessage,
    removeMessage,
    setPinned,
    hasOlder,
    loadingOlder,
    loadOlder,
  } = useMessages(client, active?.id ?? null)

  // Star overrides and optimistic hides are per-chat snapshots; the next
  // chat load brings the server-side state with its messages.
  useEffect(() => {
    setStarOverrides({})
    setPlayedOverrides({})
    confirmedStarRef.current = {}
    setHiddenMessageIds(new Set())
  }, [activeId])

  const visibleMessages = useMemo(
    () =>
      messages
        .filter((message) => !hiddenMessageIds.has(message.id))
        .map((message) => {
          const star = starOverrides[message.id]
          const played =
            playedOverrides[message.id] ??
            message.played ??
            (message.ack >= 4 ? true : undefined)
          return {
            ...message,
            ...(star === undefined || message.star === star ? {} : { star }),
            ...(played === message.played ? {} : { played }),
          }
        }),
    [messages, hiddenMessageIds, starOverrides, playedOverrides],
  )

  const loadMedia = useCallback((id: string) => client.downloadMedia(id), [client])
  const loadStickerAudio = useCallback(
    (id: string) =>
      client.downloadStickerAudio ? client.downloadStickerAudio(id) : Promise.resolve(null),
    [client],
  )

  const getChatInfo = useCallback((id: string) => client.getChatInfo(id), [client])
  const getChatMedia = useCallback((id: string) => client.getChatMedia(id), [client])

  const showMessageInfo = useCallback(
    (message: Message) => {
      setMessageInfoState({ message, info: null, loading: true, failed: false })
      void client
        .getMessageInfo(message.id)
        .then((info) => {
          setMessageInfoState((current) =>
            current?.message.id === message.id ? { ...current, info, loading: false } : current,
          )
        })
        .catch((error) => {
          console.warn('[wui] message info failed', error)
          setMessageInfoState((current) =>
            current?.message.id === message.id
              ? { ...current, loading: false, failed: true }
              : current,
          )
        })
    },
    [client],
  )

  const reactToMessage = useCallback(
    async (messageId: string, emoji: string | false) => {
      try {
        if (emoji !== false) {
          await react(messageId, emoji)
          return
        }
        // MessageList asks for removal with `false`, but useMessages.react
        // toggles off only when handed my current emoji.
        const target = messages.find((message) => message.id === messageId)
        const mine = target?.reactions?.find((group) => group.mine)?.emoji
        if (mine) {
          await react(messageId, mine)
        } else {
          await client.sendReaction(messageId, false)
        }
      } catch (error) {
        toast.error('Could not react to the message')
        throw error
      }
    },
    [client, messages, react],
  )

  const deleteMessage = useCallback(
    async (message: Message, revoke: boolean) => {
      const chatId = activeRef.current ?? message.chatId
      const messageId = message.id
      const isActive = activeRef.current === message.chatId
      // Optimistic hide for "Delete for me": the message leaves immediately
      // while hook state stays intact so a failed delete can roll back.
      // For "Delete for everyone" (`revoke`), keep it visible so the
      // `chat.msg_revoke` listener patches it into the deleted placeholder.
      if (isActive && !revoke) {
        setHiddenMessageIds((previous) => new Set(previous).add(messageId))
      }
      try {
        await client.deleteMessage(chatId, messageId, revoke)
      } catch (error) {
        console.warn('[wui] delete message failed', error)
        // Roll back the optimistic hide; the hook state was never touched.
        if (isActive && !revoke) {
          setHiddenMessageIds((previous) => {
            if (!previous.has(messageId)) return previous
            const next = new Set(previous)
            next.delete(messageId)
            return next
          })
        }
        toast.error(
          revoke ? 'Could not delete for everyone' : 'Could not delete the message',
        )
        throw error
      }
      if (isActive && !revoke) {
        // Confirmed by the server: drop it from the hook state for good,
        // then lift the optimistic hide.
        removeMessage(messageId)
        setHiddenMessageIds((previous) => {
          if (!previous.has(messageId)) return previous
          const next = new Set(previous)
          next.delete(messageId)
          return next
        })
      }
    },
    [client, removeMessage],
  )

  const markPlayed = useCallback(
    (messageId: string) => {
      setPlayedOverrides((previous) =>
        previous[messageId] ? previous : { ...previous, [messageId]: true },
      )
      void client.markPlayed(messageId).catch((error) => {
        console.warn('[wui] mark played failed', error)
      })
    },
    [client],
  )

  const toggleStar = useCallback(
    async (message: Message) => {
      // `message` comes from visibleMessages, so its star already reflects
      // any pending optimistic override; toggling from it stays correct
      // even on a rapid second tap.
      const star = message.star !== true
      const messageId = message.id
      // First toggle for this message in this chat snapshot: with no
      // override applied yet, message.star is the server state. Later
      // toggles must not re-seed it, because their message.star already
      // reflects an unconfirmed optimistic override.
      if (
        starOverridesRef.current[messageId] === undefined &&
        confirmedStarRef.current[messageId] === undefined
      ) {
        confirmedStarRef.current[messageId] = message.star === true
      }
      setStarOverrides((previous) => ({ ...previous, [messageId]: star }))
      try {
        await client.starMessage(messageId, star)
        // Only the latest toggle may advance the confirmed state; a late
        // success from a superseded toggle must not overwrite a newer one.
        if (starOverridesRef.current[messageId] === star) {
          confirmedStarRef.current[messageId] = star
        }
      } catch (error) {
        console.warn('[wui] star message failed', error)
        // Roll back only when this operation still owns the override. If a
        // newer toggle superseded it, leave that toggle's state alone; it
        // settles on its own. Rolling back to this operation's optimistic
        // predecessor would resurrect a value the server never confirmed.
        setStarOverrides((previous) => {
          if (previous[messageId] !== star) return previous
          const confirmed = confirmedStarRef.current[messageId]
          if (confirmed === undefined) {
            const next = { ...previous }
            delete next[messageId]
            return next
          }
          return { ...previous, [messageId]: confirmed }
        })
        toast.error(
          star
            ? 'Could not star the message'
            : 'Could not unstar the message',
        )
        // Swallowed after the toast: the menu caller fires this with `void`
        // and has no rejection handler.
      }
    },
    [client],
  )

  const MISSED_SEEN_KEY = 'wui:missedSeenAt'

  const refreshMissedCalls = useCallback(async () => {
    try {
      const since = (() => {
        try {
          return Number(window.localStorage.getItem(MISSED_SEEN_KEY)) || 0
        } catch {
          return 0
        }
      })()
      const calls = await client.getCalls()
      setMissedCalls(
        calls.filter(
          (call) => call.outcome === 'Missed' && !call.fromMe && call.timestamp > since,
        ).length,
      )
    } catch {
      setMissedCalls(0)
    }
  }, [client])

  useEffect(() => {
    void refreshMissedCalls()
  }, [refreshMissedCalls])

  useEffect(() => {
    if (view !== 'calls') return
    // Opening the calls view marks current missed calls as seen: later badges
    // only count missed calls newer than this marker.
    try {
      window.localStorage.setItem(MISSED_SEEN_KEY, String(Date.now()))
    } catch {
      /* ignore */
    }
    setMissedCalls(0)
    void refreshMissedCalls()
  }, [view, refreshMissedCalls])

  // The rail badge counts chats with unread messages, not messages, and an
  // archived chat is only reported by the Archived card.
  const unreadChats = chats.filter((chat) => !chat.archived && chat.unread !== 0).length

  const send = useCallback(
    async (text: string, options?: SendTextOptions) => {
      let created: Message | null = null
      try {
        created = await sendMessage(text, options)
      } catch (error) {
        toast.error('Message not sent', {
          description: 'Tap Retry on the message to try again.',
        })
        throw error
      }

      const target = created?.chatId ?? activeRef.current
      if (!target) return
      setChats((previous) =>
        sortChats(
          previous.map((chat) =>
            chat.id === target
              ? {
                  ...chat,
                  timestamp: created?.timestamp ?? Date.now(),
                  preview: text,
                  previewFromMe: true,
                  previewAck: created?.ack ?? 1,
                  previewType: 'chat',
                  previewDuration: undefined,
                  previewId: created?.id,
                }
              : chat,
          ),
        ),
      )
    },
    [sendMessage],
  )

  const editMessage = useCallback(
    async (messageId: string, newText: string, mentions?: string[]) => {
      const target = activeRef.current
      try {
        await editMessageHook(messageId, newText, mentions)
      } catch (error) {
        toast.error('Could not edit the message')
        throw error
      }
      if (!target) return
      const stub = messageStub(messageId)
      setChats((previous) =>
        previous.map((chat) =>
          chat.id === target && chat.previewId && messageStub(chat.previewId) === stub
            ? { ...chat, preview: newText }
            : chat,
        ),
      )
    },
    [editMessageHook],
  )

  const retryFailedMessage = useCallback(
    async (message: Message) => {
      const target = activeRef.current
      try {
        const created = await retryMessageHook(message.id)
        if (!created || !target || activeRef.current !== target) return
        setChats((previous) =>
          sortChats(
            previous.map((chat) =>
              chat.id === target
                ? {
                    ...chat,
                    timestamp: created.timestamp,
                    preview: created.body || 'Message',
                    previewFromMe: true,
                    previewAck: created.ack,
                    previewType: created.type,
                    previewDuration: created.duration,
                    previewId: created.id,
                  }
                : chat,
            ),
          ),
        )
      } catch {
        toast.error('Still could not send the message')
      }
    },
    [retryMessageHook],
  )

  const dismissFailed = useCallback(
    (message: Message) => {
      dismissFailedMessage(message.id)
    },
    [dismissFailedMessage],
  )

  const sendFile = useCallback(
    async (file: File, caption?: string, options?: SendMediaOptions) => {
      let created: Message | null = null
      try {
        created = await sendFileMessage(file, caption, options)
      } catch (error) {
        toast.error('Could not send the file')
        throw error
      }
      const target = created?.chatId ?? activeRef.current
      if (!target) return
      const label = options?.asDocument
        ? 'Document'
        : file.type.startsWith('image/')
        ? 'Photo'
        : file.type.startsWith('video/')
          ? 'Video'
          : file.type.startsWith('audio/')
            ? 'Voice message'
            : 'Document'
      setChats((previous) =>
        sortChats(
          previous.map((chat) =>
            chat.id === target
              ? {
                  ...chat,
                  timestamp: created?.timestamp ?? Date.now(),
                  preview: caption?.trim() || label,
                  previewFromMe: true,
                  previewAck: created?.ack ?? 1,
                  previewType: created?.type,
                  previewDuration: undefined,
                  previewId: created?.id,
                }
              : chat,
          ),
        ),
      )
    },
    [sendFileMessage],
  )

  const sendAudio = useCallback(
    async (blob: Blob, options?: SendMediaOptions) => {
      let created: Message | null = null
      try {
        created = await sendAudioMessage(blob, options)
      } catch (error) {
        toast.error('Could not send the audio')
        throw error
      }
      const target = created?.chatId ?? activeRef.current
      if (!target) return
      setChats((previous) =>
        sortChats(
          previous.map((chat) =>
            chat.id === target
              ? {
                  ...chat,
                  timestamp: created?.timestamp ?? Date.now(),
                  preview: 'Voice message',
                  previewFromMe: true,
                  previewAck: created?.ack ?? 1,
                  previewType: 'ptt',
                  previewDuration: undefined,
                  previewId: created?.id,
                }
              : chat,
          ),
        ),
      )
    },
    [sendAudioMessage],
  )

  const sendSticker = useCallback(
    async (blob: Blob, options?: SendMediaOptions) => {
      let created: Message | null = null
      try {
        created = await sendStickerMessage(blob, options)
      } catch (error) {
        toast.error('Could not send the sticker')
        throw error
      }
      const target = created?.chatId ?? activeRef.current
      if (!target) return
      setChats((previous) =>
        sortChats(
          previous.map((chat) =>
            chat.id === target
              ? {
                  ...chat,
                  timestamp: created?.timestamp ?? Date.now(),
                  preview: 'Sticker',
                  previewFromMe: true,
                  previewAck: created?.ack ?? 1,
                  previewType: 'sticker',
                  previewDuration: undefined,
                  previewId: created?.id,
                }
              : chat,
          ),
        ),
      )
    },
    [sendStickerMessage],
  )

  const markUnread = useCallback(
    async (chat: Chat) => {
      try {
        await client.markUnread(chat.id)
        setChats((previous) =>
          previous.map((item) =>
            item.id === chat.id ? { ...item, unread: chat.unread > 0 ? chat.unread : -1 } : item,
          ),
        )
        if (activeRef.current === chat.id) setActiveId(null)
      } catch {
        toast.error('Could not mark as unread')
      }
    },
    [client],
  )

  const markAllRead = useCallback(async () => {
    const targets = chats.filter((chat) => chat.unread !== 0)
    if (targets.length === 0) return
    setChats((previous) =>
      previous.map((chat) => (chat.unread !== 0 ? { ...chat, unread: 0 } : chat)),
    )
    const results = await Promise.allSettled(targets.map((chat) => client.markRead(chat.id)))
    if (results.some((result) => result.status === 'rejected')) {
      toast.error('Could not mark some chats as read')
    } else {
      toast.success('All chats marked as read', {
        description: `${targets.length} ${targets.length === 1 ? 'chat' : 'chats'}`,
      })
    }
  }, [chats, client])

  const togglePin = useCallback(
    async (chat: Chat) => {
      const pinned = !chat.pinned
      try {
        await client.setPinned(chat.id, pinned)
        setChats((previous) =>
          sortChats(
            previous.map((item) => (item.id === chat.id ? { ...item, pinned } : item)),
          ),
        )
      } catch {
        toast.error(pinned ? 'Could not pin' : 'Could not unpin')
      }
    },
    [client],
  )

  const toggleFavorite = useCallback((chat: Chat) => {
    const favorite = !chat.favorite
    setChats((previous) =>
      previous.map((item) => (item.id === chat.id ? { ...item, favorite } : item)),
    )
    toast.success(favorite ? 'Added to favorites' : 'Removed from favorites', {
      description: chat.name,
    })
  }, [])

  const toggleMute = useCallback(
    async (chat: Chat, durationSeconds?: number | 'always') => {
      const muted = durationSeconds !== undefined ? true : !chat.muted
      try {
        await client.setMuted(chat.id, muted, durationSeconds)
        setChats((previous) =>
          previous.map((item) => (item.id === chat.id ? { ...item, muted } : item)),
        )
        const durationLabel =
          durationSeconds === 'always'
            ? 'Muted always'
            : durationSeconds === 7 * 24 * 60 * 60
              ? 'Muted for 1 week'
              : durationSeconds === 8 * 60 * 60
                ? 'Muted for 8 hours'
                : 'Chat muted'
        toast.success(muted ? durationLabel : 'Unmuted', {
          description: chat.name,
        })
      } catch {
        toast.error('Could not change sound')
      }
    },
    [client],
  )

  const toggleReadState = useCallback(
    async (chat: Chat) => {
      const currentlyUnread = chat.unread !== 0
      try {
        if (currentlyUnread) {
          await client.markRead(chat.id)
          setChats((previous) =>
            previous.map((item) => (item.id === chat.id ? { ...item, unread: 0 } : item)),
          )
        } else {
          await client.markUnread(chat.id)
          setChats((previous) =>
            previous.map((item) => (item.id === chat.id ? { ...item, unread: -1 } : item)),
          )
        }
      } catch {
        toast.error(currentlyUnread ? 'Could not mark as read' : 'Could not mark as unread')
      }
    },
    [client],
  )

  const clearChat = useCallback(
    async (chat: Chat) => {
      if (!client.clearChat) return
      try {
        await client.clearChat(chat.id, true)
        toast.success('Chat cleared', { description: chat.name })
      } catch {
        toast.error('Could not clear chat')
      }
    },
    [client],
  )

  const deleteChat = useCallback(
    async (chat: Chat) => {
      if (!client.deleteChat) return
      try {
        await client.deleteChat(chat.id)
        setChats((previous) => previous.filter((item) => item.id !== chat.id))
        if (activeRef.current === chat.id) setActiveId(null)
        toast.success('Chat deleted', { description: chat.name })
      } catch {
        toast.error('Could not delete chat')
      }
    },
    [client],
  )

  const archiveChat = useCallback(
    async (chat: Chat) => {
      const archived = !chat.archived
      try {
        await client.setArchived(chat.id, archived)
        setChats((previous) =>
          sortChats(
            previous.map((item) =>
              item.id === chat.id ? { ...item, archived } : item,
            ),
          ),
        )
        if (archived && activeRef.current === chat.id) setActiveId(null)
        toast.success(archived ? 'Chat archived' : 'Chat unarchived', {
          description: chat.name,
        })
      } catch {
        toast.error(
          archived ? 'Could not archive chat' : 'Could not unarchive chat',
        )
      }
    },
    [client],
  )

  const updateChatInfo = useCallback(
    async (chat: Chat, patch: { name?: string; description?: string }) => {
      if (!chat.isGroup && !/@(c\.us|lid)$/.test(chat.id)) {
        toast.error('This chat cannot be edited')
        throw new Error('Unsupported chat type')
      }
      try {
        if (chat.isGroup) {
          await client.setGroupInfo(chat.id, {
            ...(patch.name !== undefined ? { subject: patch.name } : {}),
            ...(patch.description !== undefined ? { description: patch.description } : {}),
          })
        } else if (patch.name !== undefined) {
          await client.setContactName(chat.id, patch.name)
        }
        setChats((previous) =>
          previous.map((item) =>
            item.id === chat.id
              ? {
                  ...item,
                  ...(patch.name !== undefined ? { name: patch.name } : {}),
                  ...(patch.description !== undefined
                    ? { description: patch.description }
                    : {}),
                }
              : item,
          ),
        )
        toast.success(chat.isGroup ? 'Group updated' : 'Contact updated')
      } catch (error) {
        toast.error(chat.isGroup ? 'Could not update the group' : 'Could not update the contact')
        throw error
      }
    },
    [client],
  )

  const changeChatPhoto = useCallback(
    async (chat: Chat, dataUrl: string) => {
      if (!chat.isGroup) return
      try {
        await client.setGroupInfo(chat.id, { picture: dataUrl })
        const url = await client.avatar(chat.id)
        setAvatars((previous) => ({ ...previous, [chat.id]: url }))
        toast.success('Group photo updated')
      } catch (error) {
        toast.error('Could not change the group photo')
        throw error
      }
    },
    [client],
  )

  const toggleBlockContact = useCallback(
    async (id: string, blocked: boolean) => {
      try {
        if (blocked) await client.blockContact(id)
        else await client.unblockContact(id)
        toast.success(blocked ? 'Contact blocked' : 'Contact unblocked')
      } catch (error) {
        toast.error(blocked ? 'Could not block contact' : 'Could not unblock contact')
        throw error
      }
    },
    [client],
  )

  const leaveGroup = useCallback(
    async (chat: Chat) => {
      try {
        await client.leaveGroup(chat.id)
        setChats((previous) =>
          previous.map((item) => (item.id === chat.id ? { ...item, readOnly: 'left' } : item)),
        )
        toast.success('Left group', { description: chat.name })
      } catch (error) {
        toast.error('Could not leave the group')
        throw error
      }
    },
    [client],
  )

  const listContacts = useCallback(() => client.listContacts(), [client])

  const addGroupParticipants = useCallback(
    async (chat: Chat, ids: string[]) => {
      try {
        await client.addGroupParticipants(chat.id, ids)
        toast.success(ids.length > 1 ? 'Participants added' : 'Participant added')
      } catch (error) {
        toast.error('Could not add participant')
        throw error
      }
    },
    [client],
  )

  const removeGroupParticipant = useCallback(
    async (chat: Chat, participantId: string) => {
      try {
        await client.removeGroupParticipants(chat.id, [participantId])
        toast.success('Participant removed')
      } catch (error) {
        toast.error('Could not remove participant')
        throw error
      }
    },
    [client],
  )

  const promoteGroupParticipant = useCallback(
    async (chat: Chat, participantId: string) => {
      try {
        await client.promoteGroupParticipants(chat.id, [participantId])
        toast.success('Promoted to group admin')
      } catch (error) {
        toast.error('Could not promote participant')
        throw error
      }
    },
    [client],
  )

  const demoteGroupParticipant = useCallback(
    async (chat: Chat, participantId: string) => {
      try {
        await client.demoteGroupParticipants(chat.id, [participantId])
        toast.success('Dismissed as group admin')
      } catch (error) {
        toast.error('Could not dismiss admin')
        throw error
      }
    },
    [client],
  )

  const setGroupProperty = useCallback(
    async (chat: Chat, property: 'announcement' | 'restrict', value: boolean) => {
      try {
        await client.setGroupProperty(chat.id, property, value)
        toast.success('Group permissions updated')
      } catch (error) {
        toast.error('Could not update group permissions')
        throw error
      }
    },
    [client],
  )

  const openChat = useCallback(
    (chat: Chat, origin: ConversationOrigin = 'chat') => {
      setChats((previous) =>
        previous.some((item) => item.id === chat.id)
          ? previous.map((item) => (item.id === chat.id ? { ...item, unread: 0 } : item))
          : sortChats([...previous, { ...chat, unread: 0 }]),
      )
      setActiveId(chat.id)
      setConversationOrigin(origin)
      if (origin === 'channels') {
        setSelectedChannelId(chat.id)
      } else if (origin === 'chat') {
        setSelectedChannelId(null)
        setView('chat')
      } else {
        // Community subgroup: selection has moved out of Channels.
        setSelectedChannelId(null)
      }
      // 'channels'/'communities' keep the current view: the conversation
      // renders in that branch's right panel, and close returns to it.
      void client.markRead(chat.id).catch(() => {})
    },
    [client],
  )

  const closeConversation = useCallback(() => {
    const origin = conversationOrigin
    setActiveId(null)
    setConversationOrigin(null)
    if (origin === 'channels') {
      setSelectedChannelId(null)
    }
    if (origin) {
      setView(origin)
    }
  }, [conversationOrigin])

  // True while something inside the open conversation owns Escape: a dialog
  // (media viewer, chat info, message info, new chat, settings pickers), an
  // open menu, the search field, the emoji/sticker panel, the attach menu, the
  // reaction picker or an in-progress recording. Escape closes that surface
  // first; the next Escape closes the chat.
  function hasOpenConversationOverlay() {
    const selectors = [
      '[role="dialog"]',
      '[role="menu"]',
      '[role="listbox"]',
      '[data-glass-popup]',
      '[data-reaction-picker]',
      '[data-reaction-details]',
      '[data-edit-banner]',
      '[aria-label="Search emoji"]',
      '[aria-label="Close emojis"]',
      '[aria-label="Close attachments"]',
      'input[aria-label="Search in conversation"]',
      '[aria-label="Discard recording"]',
    ].join(',')
    return [...document.querySelectorAll(selectors)].some((node) => {
      // The search field is mounted even while the search bar is closed (the
      // bar animates its height and keeps the input inert). Counting that
      // hidden input made Escape believe an overlay was always open, so the
      // chat could never close. Only surfaces that are actually showing own
      // the key.
      if (node.closest('[inert],[aria-hidden="true"],[hidden]')) return false
      const element = node as HTMLElement
      const style = getComputedStyle(element)
      return style.display !== 'none' && style.visibility !== 'hidden'
    })
  }

  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // Capture phase: any overlay still open at the moment of the press
      // keeps its own Escape, so one press never closes both the surface
      // and the chat.
      if (hasOpenConversationOverlay()) return
      closeConversation()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [active, closeConversation])

  const openChatById = useCallback(
    (id: string, nameHint?: string) => {
      const existing = chatsRef.current.find((item) => item.id === id)
      if (existing) {
        openChat(existing)
        return
      }
      openChat({
        id,
        name: nameHint || id.split('@')[0],
        isGroup: id.endsWith('@g.us'),
        favorite: false,
        unread: 0,
        muted: false,
        pinned: false,
        archived: false,
        timestamp: Date.now(),
        preview: '',
        previewFromMe: false,
        previewAck: 0,
        online: false,
        typing: false,
      })
    },
    [openChat],
  )

  // A click on a native desktop notification opens the chat in the hidden
  // native app; follow it here. Events right after mount are the native
  // app restoring its own state, not the user.
  useEffect(() => {
    const mountedAt = Date.now()
    return client.events.nativeOpen((chatId) => {
      if (Date.now() - mountedAt < 3000) return
      if (activeRef.current === chatId) return
      if (chatId.endsWith('@broadcast') || chatId.endsWith('@newsletter')) return
      openChatById(chatId)
      window.focus()
    })
  }, [client, openChatById])

  const showParticipant = useCallback(
    (id: string, name?: string) => {
      if (!id) return
      requestAvatar(id)
      setParticipantInfo({ id, name: name?.trim() || id.split('@')[0] })
    },
    [requestAvatar],
  )

  const pinMessage = useCallback(
    async (message: Message) => {
      const pinned = !message.pinned
      try {
        await client.pinMessage(message.id, pinned)
        setPinned(message.id, pinned)
        toast.success(pinned ? 'Message pinned' : 'Message unpinned')
      } catch {
        toast.error(pinned ? 'Could not pin the message' : 'Could not unpin the message')
      }
    },
    [client, setPinned],
  )

  const reportMessage = useCallback(
    async (message: Message) => {
      try {
        await client.reportMessage(message)
        toast.success('Message reported')
      } catch {
        toast.error('Could not report the message')
      }
    },
    [client],
  )

  const forwardMessageTo = useCallback(
    async (targets: Chat[]) => {
      const message = forwardTarget
      if (!message || targets.length === 0) return
      let succeeded = 0
      for (const target of targets) {
        try {
          await client.forwardMessage(message.id, target.id)
          succeeded += 1
        } catch (error) {
          console.warn('[wui] forward failed', target.id, error)
        }
      }
      if (succeeded === 0) {
        toast.error('Could not forward the message')
        return
      }
      setForwardTarget(null)
      if (targets.length === 1) {
        toast.success('Message forwarded', { description: targets[0].name })
      } else if (succeeded === targets.length) {
        toast.success(`Forwarded to ${succeeded} chats`)
      } else {
        toast.info(`Forwarded to ${succeeded} of ${targets.length} chats`)
      }
    },
    [client, forwardTarget],
  )

  const openMessageAuthor = useCallback(
    (message: Message, asReply: boolean) => {
      const author = message.author
      if (!author) return
      setPrivateReply(asReply ? { chatId: author, message } : null)
      openChatById(author, message.authorName || author.split('@')[0])
    },
    [openChatById],
  )

  const pickContact = useCallback(
    (contact: ContactEntry) => {
      setNewChatOpen(false)
      openChatById(contact.id, contact.name)
    },
    [openChatById],
  )

  const openMetaAi = useCallback(() => {
    void client
      .findMetaAi()
      .then((chat) => {
        if (chat) openChat(chat)
        else toast.info('Meta AI not found in contacts')
      })
      .catch(() => toast.error('Could not open Meta AI'))
  }, [client, openChat])

  const startCallFlow = useCallback(
    async (chatId: string, video: boolean) => {
      try {
        await client.startCall(chatId, video)
        // The native WhatsApp call screen lives in the hidden original UI, so
        // hand the page over to it. Reloading the tab brings this UI back.
        window.dispatchEvent(new CustomEvent('wui:unmount'))
      } catch (error) {
        console.warn('[wui] start call failed', error)
        toast.error('Could not start the call')
      }
    },
    [client],
  )

  const newChat = useCallback(() => {
    setNewChatOpen(true)
  }, [])

  const call = useCallback(() => {
    const id = activeRef.current
    if (id) void startCallFlow(id, false)
  }, [startCallFlow])

  const videoCall = useCallback(() => {
    const id = activeRef.current
    if (id) void startCallFlow(id, true)
  }, [startCallFlow])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setChats((previous) => [...previous])
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  // Prevent dropping a file slightly outside the conversation pane from
  // navigating the WhatsApp Web tab away to file:///.
  useEffect(() => {
    const preventFileNav = (event: DragEvent) => {
      const types = event.dataTransfer?.types
      if (types && Array.from(types).includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', preventFileNav)
    window.addEventListener('drop', preventFileNav)
    return () => {
      window.removeEventListener('dragover', preventFileNav)
      window.removeEventListener('drop', preventFileNav)
    }
  }, [])

  // Cursor rim light: each glass host gets the cursor position inside it plus a
  // proximity intensity, driving the moving white border in index.css.
  useEffect(() => {
    let frame = 0
    let pending: { x: number; y: number } | null = null

    const apply = () => {
      frame = 0
      if (!pending) return
      const { x, y } = pending
      for (const element of document.querySelectorAll<HTMLElement>('[data-glass-host]')) {
        const rect = element.getBoundingClientRect()
        if (rect.width === 0) continue
        const dx = Math.max(rect.left - x, 0, x - rect.right)
        const dy = Math.max(rect.top - y, 0, y - rect.bottom)
        const distance = Math.hypot(dx, dy)
        // Short reach (120px) with a smoothstep falloff, capped at half intensity:
        // the rim must stay a hint near the cursor, never a beacon, and must be
        // fully off (mx/my recentred) once the cursor is far away.
        const t = Math.max(0, Math.min(1, 1 - distance / 120))
        const glow = (t * t * (3 - 2 * t)) * 0.5
        element.style.setProperty('--wui-glow', glow.toFixed(3))
        const mx = glow > 0 ? Math.max(0, Math.min(100, ((x - rect.left) / rect.width) * 100)) : 50
        const my = glow > 0 ? Math.max(0, Math.min(100, ((y - rect.top) / rect.height) * 100)) : 50
        element.style.setProperty('--wui-mx', `${mx.toFixed(1)}%`)
        element.style.setProperty('--wui-my', `${my.toFixed(1)}%`)
      }
    }

    const onMove = (event: MouseEvent) => {
      pending = { x: event.clientX, y: event.clientY }
      if (!frame) frame = window.requestAnimationFrame(apply)
    }
    const onLeave = () => {
      pending = null
      for (const element of document.querySelectorAll<HTMLElement>('[data-glass-host]')) {
        element.style.setProperty('--wui-glow', '0')
      }
    }

    window.addEventListener('mousemove', onMove, { passive: true })
    document.documentElement.addEventListener('mouseleave', onLeave)
    return () => {
      window.removeEventListener('mousemove', onMove)
      document.documentElement.removeEventListener('mouseleave', onLeave)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [])

  const panelClassName =
    'flex min-w-0 flex-1 overflow-hidden border-l border-panel-border bg-canvas'

  // One Conversation element shared by the chat, channels and communities
  // branches; only one branch mounts at a time.
  const conversation = (
    <Conversation
      chat={active}
      picture={active ? (avatars[active.id] ?? null) : null}
      messages={visibleMessages}
      loading={loadingMessages}
      hasOlder={hasOlder}
      loadingOlder={loadingOlder}
      onLoadOlder={loadOlder}
      onSend={send}
      onEditMessage={editMessage}
      onRetryMessage={retryFailedMessage}
      onDismissFailed={dismissFailed}
      onClose={closeConversation}
      onMarkUnread={() => active && void markUnread(active)}
      onTogglePin={() => active && void togglePin(active)}
      onToggleMute={() => active && void toggleMute(active)}
      onArchive={() => active && void archiveChat(active)}
      onCall={call}
      onVideo={videoCall}
      onReact={reactToMessage}
      onDelete={deleteMessage}
      onToggleStar={toggleStar}
      onShowInfoMsg={showMessageInfo}
      onLoadMedia={loadMedia}
      onLoadStickerAudio={loadStickerAudio}
      onMarkPlayed={markPlayed}
      onSendFile={sendFile}
      onSendPoll={
        client.sendPoll
          ? async (name, options, selectableCount) => {
              if (!active) return
              try {
                await client.sendPoll!(active.id, name, options, selectableCount)
              } catch {
                toast.error('Could not create poll')
                throw new Error('Poll send failed')
              }
            }
          : undefined
      }
      onSendAudio={sendAudio}
      onSendSticker={sendSticker}
      onReplyButton={
        client.replyToButton
          ? async (message: Message, button: InteractiveButton) => {
              if (!active) return
              try {
                await client.replyToButton!(active.id, message.id, button)
              } catch {
                toast.error('Could not send button reply')
              }
            }
          : undefined
      }
      onGetChatInfo={getChatInfo}
      onLoadChatMedia={getChatMedia}
      onShowParticipant={showParticipant}
      onLoadRecentStickers={() => client.listRecentStickers()}
      onRemoveRecentSticker={
        client.removeRecentSticker ? (id) => client.removeRecentSticker!(id) : undefined
      }
      onLoadNativeFavoriteStickers={() => client.listNativeFavoriteStickers()}
      onForward={setForwardTarget}
      onPinMessage={pinMessage}
      onReport={reportMessage}
      onMessageAuthor={(message) => openMessageAuthor(message, false)}
      onReplyPrivately={(message) => openMessageAuthor(message, true)}
      initialReply={
        privateReply && active && privateReply.chatId === active.id ? privateReply.message : null
      }
      onInitialReplyConsumed={() => setPrivateReply(null)}
      selfId={me?.id}
      avatars={avatars}
      onRequestAvatar={requestAvatar}
      onUpdateChatInfo={
        active ? (patch) => updateChatInfo(active, patch) : undefined
      }
      onChangeChatPhoto={
        active ? (dataUrl) => changeChatPhoto(active, dataUrl) : undefined
      }
      onToggleBlock={
        active && !active.isGroup
          ? (blocked) => toggleBlockContact(active.id, blocked)
          : undefined
      }
      onLeaveGroup={active?.isGroup ? () => leaveGroup(active) : undefined}
      onListContacts={listContacts}
      onAddParticipants={
        active?.isGroup ? (ids) => addGroupParticipants(active, ids) : undefined
      }
      onRemoveParticipant={
        active?.isGroup ? (participantId) => removeGroupParticipant(active, participantId) : undefined
      }
      onPromoteParticipant={
        active?.isGroup
          ? (participantId) => promoteGroupParticipant(active, participantId)
          : undefined
      }
      onDemoteParticipant={
        active?.isGroup ? (participantId) => demoteGroupParticipant(active, participantId) : undefined
      }
      onSetGroupProperty={
        active?.isGroup
          ? (property, value) => setGroupProperty(active, property, value)
          : undefined
      }
      onGetGroupInviteLink={
        active?.isGroup && client.getGroupInviteLink
          ? () => client.getGroupInviteLink!(active.id)
          : undefined
      }
      onRevokeGroupInviteLink={
        active?.isGroup && client.revokeGroupInviteLink
          ? () => client.revokeGroupInviteLink!(active.id)
          : undefined
      }
      onSetDisappearing={
        active && client.setDisappearingMessages
          ? (duration) => client.setDisappearingMessages!(active.id, duration)
          : undefined
      }
    />
  )

  return (
    <div
      className="relative flex h-dvh w-full bg-window font-sans text-ink"
      onKeyDown={(event) => {
        // Escape must reach the window-level handlers (media viewer, chat info,
        // emoji/attach panels, close chat); every other key stays inside the
        // app so WhatsApp's hidden native shortcuts do not react.
        if (event.key !== 'Escape') event.stopPropagation()
      }}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <div className="flex h-full w-full overflow-hidden bg-window">
        <div className="flex min-h-0 flex-1">
          <Rail
            me={me}
            picture={mePicture}
            online={online}
            view={view}
            onNavigate={setView}
            onMetaAi={openMetaAi}
            onOpenProfile={() => {
              setView('settings')
              setSettingsSection('profile')
            }}
            unreadChats={unreadChats}
            missedCalls={missedCalls}
          />

          {view === 'chat' ? (
            <>
              <div style={{ width: listWidth }} className="shrink-0">
                <ChatList
                  chats={chats}
                  activeId={activeId}
                  avatars={avatars}
                  loading={loading}
                  filter={filter}
                  me={me}
                  mePicture={mePicture}
                  online={online}
                  onFilter={setFilter}
                  onSelect={select}
                  onRequestAvatar={requestAvatar}
                  onNewChat={newChat}
                  onOpenSettings={() => setView('settings')}
                  onMarkAllRead={() => void markAllRead()}
                  onTogglePin={(chat) => void togglePin(chat)}
                  onToggleFavorite={toggleFavorite}
                  onToggleMute={(chat, duration) => void toggleMute(chat, duration)}
                  onArchive={(chat) => void archiveChat(chat)}
                  onToggleRead={(chat) => void toggleReadState(chat)}
                  onClearChat={client.clearChat ? (chat) => void clearChat(chat) : undefined}
                  onDeleteChat={client.deleteChat ? (chat) => void deleteChat(chat) : undefined}
                  onSearchMessages={
                    client.searchMessages ? (q) => client.searchMessages!(q) : undefined
                  }
                  onListStarredMessages={
                    client.listStarredMessages ? () => client.listStarredMessages!() : undefined
                  }
                />
              </div>

              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize the chat list"
                aria-valuemin={MIN_LIST_WIDTH}
                aria-valuemax={MAX_LIST_WIDTH}
                aria-valuenow={listWidth}
                tabIndex={0}
                onPointerDown={startResize}
                onPointerMove={resize}
                onPointerUp={endResize}
                onPointerCancel={endResize}
                onLostPointerCapture={endResize}
                onDoubleClick={() => setListWidth(DEFAULT_LIST_WIDTH)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowLeft') {
                    event.preventDefault()
                    setListWidth((width) => Math.max(MIN_LIST_WIDTH, width - 16))
                  }
                  if (event.key === 'ArrowRight') {
                    event.preventDefault()
                    setListWidth((width) => Math.min(maxListWidth(), width + 16))
                  }
                }}
                className="group relative w-2 shrink-0 cursor-col-resize touch-none select-none rounded-full"
              >
                <span className="absolute inset-y-3 left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover:bg-line-strong group-focus-visible:bg-accent" />
              </div>

              <div className={panelClassName}>{conversation}</div>
            </>
          ) : null}

          {view === 'calls' ? (
            <>
              <div style={{ width: listWidth }} className="shrink-0">
                <CallsList client={client} selectedId={selectedCall?.id ?? null} onSelect={setSelectedCall} avatars={avatars} onRequestAvatar={requestAvatar} />
              </div>
              <div className={panelClassName}>
                <CallDetail
                  call={selectedCall}
                  picture={selectedCall ? (avatars[selectedCall.chatId] ?? null) : null}
                  onCallBack={(record, video) => void startCallFlow(record.chatId, video)}
                  onOpenChat={openChatById}
                />
              </div>
            </>
          ) : null}

          {view === 'status' ? (
            <>
              <div style={{ width: listWidth }} className="shrink-0">
                <StatusList
                  client={client}
                  me={me}
                  mePicture={mePicture}
                  selectedChatId={statusComposing ? 'me' : (selectedStatus?.chatId ?? null)}
                  avatars={avatars}
                  onRequestAvatar={requestAvatar}
                  onSelect={(entry) => {
                    setSelectedStatus(entry)
                    setStatusComposing(false)
                  }}
                  onCompose={() => {
                    setStatusComposing(true)
                    setSelectedStatus(null)
                  }}
                />
              </div>
              <div className={panelClassName}>
                <StatusDetail
                  client={client}
                  entry={statusComposing ? null : selectedStatus}
                  composing={statusComposing}
                  picture={selectedStatus ? (avatars[selectedStatus.chatId] ?? null) : null}
                  onCloseCompose={() => setStatusComposing(false)}
                  onPublished={() => setStatusComposing(false)}
                />
              </div>
            </>
          ) : null}

          {view === 'channels' ? (
            <>
              <div style={{ width: listWidth }} className="shrink-0">
                <ChannelsList
                  client={client}
                  onOpen={(chat) => {
                    setPreviewHit(null)
                    openChat(chat, 'channels')
                  }}
                  selectedId={selectedChannelId}
                  selectedChannelId={selectedChannelId}
                  refreshTick={refreshNewsletterTick}
                  externalFollow={externalFollow}
                  onPreview={(hit) => {
                    setPreviewHit(hit)
                    setPreviewFollowed(
                      Boolean((hit as { followed?: unknown } | null)?.followed),
                    )
                  }}
                  onFollowStateChange={(id, followed) => {
                    if (previewHit?.id === id) setPreviewFollowed(followed)
                  }}
                  avatars={avatars}
                  onRequestAvatar={requestAvatar}
                />
              </div>
              <div className={panelClassName}>
                {selectedChannelId && activeId === selectedChannelId && conversationOrigin === 'channels'
                  ? conversation
                  : previewHit ? (
                      <ChannelPreview
                        hit={previewHit}
                        followed={previewFollowed}
                        picture={avatars[previewHit.id] ?? null}
                        onFollow={async (hit) => {
                          const ok = await client.followNewsletter(hit.id)
                          if (!ok) {
                            toast.error('Could not follow channel')
                            return false
                          }
                          setRefreshNewsletterTick((tick) => tick + 1)
                          setPreviewFollowed(true)
                          setExternalFollow({ id: hit.id, followed: true, tick: Date.now() })
                          return ok
                        }}
                        onUnfollow={async (hit) => {
                          try {
                            await client.unfollowNewsletter(hit.id)
                          } catch {
                            toast.error('Could not unfollow channel')
                            return false
                          }
                          setRefreshNewsletterTick((tick) => tick + 1)
                          setPreviewFollowed(false)
                          setExternalFollow({ id: hit.id, followed: false, tick: Date.now() })
                          return true
                        }}
                        onOpen={(hit) => {
                          setPreviewHit(null)
                          openChat(
                            {
                              id: hit.id,
                              name: hit.name,
                              isGroup: false,
                              favorite: false,
                              unread: 0,
                              muted: false,
                              pinned: false,
                              archived: false,
                              timestamp: Date.now(),
                              preview: '',
                              previewFromMe: false,
                              previewAck: 0,
                              online: false,
                              typing: false,
                            },
                            'channels',
                          )
                        }}
                        onClose={() => setPreviewHit(null)}
                      />
                    )
                  : <ChannelsEmpty />}
              </div>
            </>
          ) : null}

          {view === 'communities' ? (
            <>
              <div style={{ width: listWidth }} className="shrink-0">
                <CommunitiesList
                  client={client}
                  selectedId={selectedCommunity?.id ?? null}
                  onSelect={(community) => {
                    setSelectedCommunity(community)
                    // A subgroup conversation belongs to the previous detail;
                    // back to the detail panel for the newly selected community.
                    if (conversationOrigin === 'communities') {
                      setActiveId(null)
                      setConversationOrigin(null)
                    }
                  }}
                  avatars={avatars}
                  onRequestAvatar={requestAvatar}
                />
              </div>
              <div className={panelClassName}>
                {conversationOrigin === 'communities' && activeId
                  ? conversation
                  : (
                      <CommunityDetail
                        client={client}
                        community={selectedCommunity}
                        onOpenChat={(chat) => openChat(chat, 'communities')}
                        avatars={avatars}
                        onRequestAvatar={requestAvatar}
                      />
                    )}
              </div>
            </>
          ) : null}

          {view === 'media' ? (
            <div className={panelClassName}>
              <MediaGallery
                chats={chats}
                onLoadChatMedia={getChatMedia}
                onLoadMedia={loadMedia}
              />
            </div>
          ) : null}

          {view === 'settings' ? (
            <>
              <div style={{ width: listWidth }} className="shrink-0">
                <SettingsMenu section={settingsSection} onSelect={setSettingsSection} />
              </div>
              <div className={panelClassName}>
                <SettingsContent
                  client={client}
                  me={me}
                  picture={mePicture}
                  section={settingsSection}
                  onRenamed={(name) => setMe((prev) => ({ ...prev, name }))}
                  onPictureChanged={() => {
                    void client.avatar(me.id).then((url) => {
                      if (url) setMePicture(url)
                    })
                  }}
                />
              </div>
            </>
          ) : null}
        </div>
      </div>

      {newChatOpen ? (
        <NewChatDialog
          client={client}
          onClose={() => setNewChatOpen(false)}
          onPick={pickContact}
        />
      ) : null}

      {participantInfo ? (
        <ParticipantInfoDialog
          id={participantInfo.id}
          name={participantInfo.name}
          picture={avatars[participantInfo.id] ?? null}
          onLoadInfo={getChatInfo}
          onToggleBlock={
            me.id &&
            participantInfo.id.split('@')[0].split(':')[0] === me.id.split('@')[0].split(':')[0]
              ? undefined
              : toggleBlockContact
          }
          onMessage={() => {
            const target = participantInfo
            setParticipantInfo(null)
            openChatById(target.id, target.name)
          }}
          onClose={() => setParticipantInfo(null)}
        />
      ) : null}

      {messageInfoState ? (
        <MessageInfoDialog
          message={messageInfoState.message}
          info={messageInfoState.info}
          loading={messageInfoState.loading}
          failed={messageInfoState.failed}
          avatars={avatars}
          onRequestAvatar={requestAvatar}
          onClose={() => setMessageInfoState(null)}
        />
      ) : null}

      {forwardTarget ? (
        <ForwardDialog
          message={forwardTarget}
          chats={chats}
          avatars={avatars}
          onRequestAvatar={requestAvatar}
          onForward={forwardMessageTo}
          onClose={() => setForwardTarget(null)}
        />
      ) : null}

      <NoticeHost />

      {!online ? (
        <div className="pointer-events-none absolute bottom-24 left-1/2 z-20 -translate-x-1/2">
          <GlassCard {...GLASS_POPOVER_PROPS} className="rounded-full">
            <div className="relative z-10 flex items-center gap-1.5 px-4 py-2 text-[11.5px] font-medium text-ink">
              <RefreshIcon size={12} className="animate-spin" />
              {t('Reconnecting…')}
            </div>
          </GlassCard>
        </div>
      ) : null}
    </div>
  )
}
