import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent } from 'react'
import type {
  Chat,
  ChatInfo,
  ChatInfoParticipant,
  ContactEntry,
  InteractiveButton,
  Message,
  SendMediaOptions,
  SendTextOptions,
  StickerItem,
} from '../client/types'
import { GlassButton, GlassCard } from '@/components/liquid-glass'
import { useT } from '../lib/i18n'
import { cn } from '../lib/cn'
import { normalizeText } from '../lib/time'
import {
  consumeCallConversationState,
  isCallHoldActive,
  saveCallConversationState,
} from '../lib/callState'
import { ArrowLeftIcon, ChatIcon, CloseIcon, PaperclipIcon, SearchIcon } from './Icons'
import { Composer, type ReplyPreview } from './Composer'
import { ConversationHeader, MessageList } from './MessageList'

type Props = {
  chat: Chat | null
  picture: string | null
  messages: Message[]
  loading: boolean
  hasOlder?: boolean
  loadingOlder?: boolean
  onLoadOlder?: () => Promise<number>
  onSend: (text: string, options?: SendTextOptions) => Promise<void>
  onEditMessage?: (messageId: string, newText: string, mentions?: string[]) => Promise<void>
  onRetryMessage?: (message: Message) => Promise<void>
  onDismissFailed?: (message: Message) => void
  onClose: () => void
  onMarkUnread: () => void
  onTogglePin: () => void
  onToggleMute: () => void
  onArchive: () => void
  onCall: () => void
  onVideo: () => void
  onReact: (messageId: string, emoji: string | false) => Promise<void>
  onDelete?: (message: Message, revoke: boolean) => Promise<void>
  onToggleStar?: (message: Message) => Promise<void>
  onShowInfoMsg?: (message: Message) => void
  onLoadMedia: (messageId: string) => Promise<string | null>
  onLoadStickerAudio?: (messageId: string) => Promise<string | null>
  onMarkPlayed?: (messageId: string) => void
  onSendFile: (file: File, caption?: string, options?: SendMediaOptions) => Promise<void>
  onSendPoll?: (name: string, options: string[], selectableCount?: number) => Promise<void>
  onSendAudio: (blob: Blob, options?: SendMediaOptions) => Promise<void>
  onSendSticker: (blob: Blob, options?: SendMediaOptions) => Promise<void>
  onReplyButton?: (message: Message, button: InteractiveButton) => void | Promise<void>
  onGetChatInfo: (chatId: string) => Promise<ChatInfo>
  onLoadChatMedia?: (chatId: string) => Promise<Message[]>
  onShowParticipant?: (id: string, name?: string) => void
  onLoadRecentStickers: () => Promise<StickerItem[]>
  onRemoveRecentSticker?: (id: string) => Promise<boolean>
  onLoadNativeFavoriteStickers: () => Promise<StickerItem[]>
  onForward?: (message: Message) => void
  onPinMessage?: (message: Message) => void
  onReport?: (message: Message) => void
  onMessageAuthor?: (message: Message) => void
  onReplyPrivately?: (message: Message) => void
  initialReply?: Message | null
  onInitialReplyConsumed?: () => void
  selfId?: string
  avatars?: Record<string, string | null>
  onRequestAvatar?: (id: string) => void
  onUpdateChatInfo?: (patch: { name?: string; description?: string }) => Promise<void>
  onChangeChatPhoto?: (dataUrl: string) => Promise<void>
  onToggleBlock?: (blocked: boolean) => Promise<void>
  onLeaveGroup?: () => Promise<void>
  onListContacts?: () => Promise<ContactEntry[]>
  onAddParticipants?: (ids: string[]) => Promise<void>
  onRemoveParticipant?: (id: string) => Promise<void>
  onPromoteParticipant?: (id: string) => Promise<void>
  onDemoteParticipant?: (id: string) => Promise<void>
  onSetGroupProperty?: (property: 'announcement' | 'restrict', value: boolean) => Promise<void>
  onGetGroupInviteLink?: () => Promise<string>
  onRevokeGroupInviteLink?: () => Promise<string>
  onSetDisappearing?: (durationSeconds: number) => Promise<void>
}

const MEDIA_TYPE_LABELS: Record<string, string> = {
  image: 'Photo',
  video: 'Video',
  ptt: 'Voice message',
  audio: 'Voice message',
  document: 'Document',
  sticker: 'Sticker',
}

// Legacy Portuguese bodies are matched only (never rendered) so generic
// media bodies from older clients still resolve to the English labels above.
const LEGACY_MEDIA_TYPE_LABELS: Record<string, string> = {
  image: 'Foto',
  video: 'Vídeo',
  ptt: 'Mensagem de voz',
  audio: 'Mensagem de voz',
  document: 'Documento',
  sticker: 'Figurinha',
}

const GENERIC_MEDIA_BODIES = new Set([
  ...Object.values(MEDIA_TYPE_LABELS),
  ...Object.values(LEGACY_MEDIA_TYPE_LABELS),
])

function replyExcerpt(message: Message): string {
  const mediaLabel = MEDIA_TYPE_LABELS[message.type]
  const body = message.body.replace(/\s+/g, ' ').trim()
  const text = body && !(mediaLabel && GENERIC_MEDIA_BODIES.has(body)) ? body : ''
  const value = text || mediaLabel || 'Message'
  return value.length > 80 ? `${value.slice(0, 80)}…` : value
}

function toReplyPreview(message: Message, fallbackName: string): ReplyPreview {
  return {
    author: message.fromMe ? 'You' : message.authorName || fallbackName || 'Participant',
    excerpt: replyExcerpt(message),
    messageId: message.id,
  }
}

export function EmptyConversation() {
  const t = useT()
  return (
    <section className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
      <GlassCard className="relative rounded-full">
        <div className="grid size-20 place-items-center text-accent">
          <ChatIcon size={32} />
        </div>
      </GlassCard>
      <h2 className="mt-6 text-[17px] font-semibold tracking-[-0.02em] text-ink">
        {t('No chat selected')}
      </h2>
      <p className="mt-2 max-w-[300px] text-[12.5px] leading-5 text-ink-2">
        {t(
          'Choose a chat from the list. Messages remain end-to-end encrypted, on the same number and account.',
        )}
      </p>
    </section>
  )
}

export function Conversation({
  chat,
  picture,
  messages,
  loading,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  onSend,
  onEditMessage,
  onRetryMessage,
  onDismissFailed,
  onClose,
  onMarkUnread,
  onTogglePin,
  onToggleMute,
  onArchive,
  onCall,
  onVideo,
  onReact,
  onDelete,
  onToggleStar,
  onShowInfoMsg,
  onLoadMedia,
  onLoadStickerAudio,
  onMarkPlayed,
  onSendFile,
  onSendPoll,
  onSendAudio,
  onSendSticker,
  onReplyButton,
  onGetChatInfo,
  onLoadChatMedia,
  onShowParticipant,
  onLoadRecentStickers,
  onRemoveRecentSticker,
  onLoadNativeFavoriteStickers,
  onForward,
  onPinMessage,
  onReport,
  onMessageAuthor,
  onReplyPrivately,
  initialReply,
  onInitialReplyConsumed,
  selfId,
  avatars = {},
  onRequestAvatar,
  onUpdateChatInfo,
  onChangeChatPhoto,
  onToggleBlock,
  onLeaveGroup,
  onListContacts,
  onAddParticipants,
  onRemoveParticipant,
  onPromoteParticipant,
  onDemoteParticipant,
  onSetGroupProperty,
  onGetGroupInviteLink,
  onRevokeGroupInviteLink,
  onSetDisappearing,
}: Props) {
  const t = useT()
  const [searchOpen, setSearchOpen] = useState(false)
  const [messageQuery, setMessageQuery] = useState('')
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [editingMessage, setEditingMessage] = useState<Message | null>(null)
  const [groupParticipants, setGroupParticipants] = useState<ChatInfoParticipant[]>([])
  const [dragActive, setDragActive] = useState(false)
  const [droppedFiles, setDroppedFiles] = useState<{ files: File[]; token: number } | null>(null)
  const dragDepthRef = useRef(0)
  const dropTokenRef = useRef(0)
  const replyToRef = useRef<Message | null>(null)
  replyToRef.current = replyTo
  const editingMessageRef = useRef<Message | null>(null)
  editingMessageRef.current = editingMessage
  const [mediaRequest, setMediaRequest] = useState<string | null>(null)
  const clearMediaRequest = useCallback(() => setMediaRequest(null), [])
  const [chatMedia, setChatMedia] = useState<Message[] | null>(null)
  const [searchIndex, setSearchIndex] = useState(-1)
  const [searchJump, setSearchJump] = useState<{ id: string; token: number } | null>(null)
  const [announcementAdmin, setAnnouncementAdmin] = useState(false)
  const searchJumpTokenRef = useRef(0)
  const searchHostRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Group participants power both @mentions autocomplete and the announcement
  // admin check, in one fetch per group chat.
  useEffect(() => {
    setAnnouncementAdmin(false)
    setGroupParticipants([])
    if (!chat || (!chat.isGroup && !chat.isAnnouncement) || !onGetChatInfo) return
    let alive = true
    void onGetChatInfo(chat.id)
      .then((info) => {
        if (!alive) return
        const parts = info.participants ?? []
        setGroupParticipants(parts)
        if (chat.isAnnouncement) {
          setAnnouncementAdmin(
            parts.some((participant) => participant.isMe && participant.isAdmin),
          )
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [chat?.id, chat?.isGroup, chat?.isAnnouncement, onGetChatInfo])

  useEffect(() => {
    const id = chat?.id
    const restored = id ? consumeCallConversationState(id) : null
    setSearchOpen(false)
    setMessageQuery('')
    setReplyTo(restored?.replyTo ?? null)
    setEditingMessage(restored?.editingMessage ?? null)
    setMediaRequest(null)
    setSearchIndex(-1)
    setSearchJump(null)
    setDragActive(false)
    dragDepthRef.current = 0
    return () => {
      if (id && isCallHoldActive()) {
        saveCallConversationState({
          chatId: id,
          replyTo: replyToRef.current,
          editingMessage: editingMessageRef.current,
        })
      }
    }
  }, [chat?.id])

  // Keep the media viewer and the info card on the same native history, not
  // just the messages currently loaded in the conversation window.
  useEffect(() => {
    setChatMedia(null)
    if (!chat?.id || !onLoadChatMedia) return
    let alive = true
    void onLoadChatMedia(chat.id)
      .then((list) => {
        if (alive) setChatMedia(list)
      })
      .catch(() => {
        if (alive) setChatMedia(null)
      })
    return () => {
      alive = false
    }
  }, [chat?.id, onLoadChatMedia])

  const searchResults = useMemo(() => {
    const term = normalizeText(messageQuery.trim())
    if (!term) return []
    return messages.filter((message) => normalizeText(message.body).includes(term))
  }, [messages, messageQuery])

  // Focus after the reveal starts. The second pass covers a slow first paint
  // on the real WhatsApp page; both use preventScroll so the overlay never
  // moves the chat itself.
  useEffect(() => {
    if (!searchOpen) return
    const focus = () => {
      searchInputRef.current?.focus({ preventScroll: true })
    }
    const frame = window.requestAnimationFrame(focus)
    const timer = window.setTimeout(focus, 220)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [searchOpen])

  // Typing selects the first match; arrows and Enter move from there.
  useEffect(() => {
    if (!searchOpen) {
      setSearchIndex(-1)
      return
    }
    const term = normalizeText(messageQuery.trim())
    if (!term) {
      setSearchIndex(-1)
      return
    }
    const first = messages.find((message) => normalizeText(message.body).includes(term))
    if (!first) {
      setSearchIndex(-1)
      return
    }
    setSearchIndex(0)
    searchJumpTokenRef.current += 1
    setSearchJump({ id: first.id, token: searchJumpTokenRef.current })
    // Deliberately not keyed on `messages`: a delivery receipt must not move
    // the reader back to the first result while they are stepping.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageQuery, searchOpen])

  function stepSearch(direction: 1 | -1) {
    if (searchResults.length === 0) return
    const base = searchIndex < 0 ? 0 : searchIndex
    const next = (base + direction + searchResults.length) % searchResults.length
    setSearchIndex(next)
    searchJumpTokenRef.current += 1
    setSearchJump({ id: searchResults[next].id, token: searchJumpTokenRef.current })
  }

  // "Reply privately" opens the sender's chat with the group message already
  // in the reply bar; consume it once so it is not re-seeded on every render.
  useEffect(() => {
    if (!initialReply) return
    setReplyTo(initialReply)
    onInitialReplyConsumed?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialReply])

  async function handleSend(text: string, options?: SendTextOptions) {
    await onSend(text, options)
    // Clear only the reply that was actually sent, and only on success:
    // on failure onSend throws, so the preview stays for a retry, and a
    // newer reply picked while sending is not cleared by this send.
    const quotedId = options?.quotedId
    if (quotedId) {
      setReplyTo((current) => (current?.id === quotedId ? null : current))
    }
  }

  function startReply(message: Message) {
    setEditingMessage(null)
    setReplyTo(message)
  }

  function startEdit(message: Message) {
    setReplyTo(null)
    setEditingMessage(message)
  }

  if (!chat) return <EmptyConversation />

  const canCompose = !(chat.isAnnouncement && !announcementAdmin) && !chat.readOnly

  function hasDraggedFiles(event: ReactDragEvent): boolean {
    const types = event.dataTransfer?.types
    return !!types && Array.from(types).includes('Files')
  }

  function handleDragEnter(event: ReactDragEvent<HTMLElement>) {
    if (!canCompose || !hasDraggedFiles(event)) return
    event.preventDefault()
    dragDepthRef.current += 1
    setDragActive(true)
  }

  function handleDragOver(event: ReactDragEvent<HTMLElement>) {
    if (!canCompose || !hasDraggedFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  function handleDragLeave(event: ReactDragEvent<HTMLElement>) {
    if (!canCompose || !hasDraggedFiles(event)) return
    event.preventDefault()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) setDragActive(false)
  }

  function handleDrop(event: ReactDragEvent<HTMLElement>) {
    if (!canCompose || !hasDraggedFiles(event)) return
    event.preventDefault()
    dragDepthRef.current = 0
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length === 0) return
    dropTokenRef.current += 1
    setDroppedFiles({ files, token: dropTokenRef.current })
  }

  return (
    <section
      id="wui-conversation"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex h-full min-w-0 flex-1 flex-col"
    >
      {dragActive ? (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-3 z-50 grid place-items-center rounded-3xl border-2 border-dashed border-accent bg-canvas/80 backdrop-blur-md"
        >
          <div className="flex flex-col items-center gap-2 text-center">
            <span className="grid size-14 place-items-center rounded-full bg-accent-soft text-accent">
              <PaperclipIcon size={24} />
            </span>
            <p className="text-[15px] font-semibold text-ink">Drop files here to attach</p>
            <p className="text-[12px] text-ink-2">Photos, videos, audio or documents</p>
          </div>
        </div>
      ) : null}

      <MessageList
        messages={messages}
        loading={loading}
        hasOlder={hasOlder}
        loadingOlder={loadingOlder}
        onLoadOlder={onLoadOlder}
        typing={chat.typing}
        group={chat.isGroup}
        announcement={chat.isAnnouncement === true}
        chatName={chat.name}
        chatId={chat.id}
        selfId={selfId}
        initialUnread={chat.unread > 0 ? chat.unread : 0}
        query={messageQuery}
        onReact={onReact}
        onReply={startReply}
        onReplyButton={onReplyButton}
        onEdit={onEditMessage ? startEdit : undefined}
        onRetryMessage={onRetryMessage}
        onDismissFailed={onDismissFailed}
        onDelete={onDelete}
        onToggleStar={onToggleStar}
        onShowInfoMsg={onShowInfoMsg}
        onLoadMedia={onLoadMedia}
        onLoadStickerAudio={onLoadStickerAudio}
        onMarkPlayed={onMarkPlayed}
        onGetChatInfo={onGetChatInfo}
        onShowParticipant={onShowParticipant}
        allMedia={chatMedia}
        searchJump={searchJump}
        onForward={onForward}
        onPinMessage={onPinMessage}
        onReport={onReport}
        onMessageAuthor={onMessageAuthor}
        onReplyPrivately={onReplyPrivately}
        avatars={avatars}
        onRequestAvatar={onRequestAvatar}
        openMediaRequest={mediaRequest}
        onOpenMediaHandled={clearMediaRequest}
      />
      <ConversationHeader
        name={chat.name}
        id={chat.id}
        picture={picture}
        group={chat.isGroup}
        online={chat.online}
        typing={chat.typing}
        pinned={chat.pinned}
        muted={chat.muted}
        archived={chat.archived}
        readOnly={chat.readOnly}
        onBack={onClose}
        announcement={chat.isAnnouncement === true}
        onMarkUnread={onMarkUnread}
        onTogglePin={onTogglePin}
        onToggleMute={onToggleMute}
        onArchive={onArchive}
        onCall={onCall}
        onVideo={onVideo}
        onToggleSearch={() => {
          setSearchOpen((open) => !open)
          setMessageQuery('')
        }}
        participantsCount={chat.participants}
        messages={messages}
        onLoadMedia={onLoadMedia}
        onOpenMedia={setMediaRequest}
        onJumpToMessage={(messageId) => setSearchJump({ id: messageId, token: Date.now() })}
        onGetChatInfo={onGetChatInfo}
        onLoadChatMedia={onLoadChatMedia}
        onShowParticipant={onShowParticipant}
        avatars={avatars}
        onRequestAvatar={onRequestAvatar}
        onUpdateChatInfo={onUpdateChatInfo}
        onChangeChatPhoto={onChangeChatPhoto}
        onToggleBlock={onToggleBlock}
        onLeaveGroup={onLeaveGroup}
        onListContacts={onListContacts}
        onAddParticipants={onAddParticipants}
        onRemoveParticipant={onRemoveParticipant}
        onPromoteParticipant={onPromoteParticipant}
        onDemoteParticipant={onDemoteParticipant}
        onSetGroupProperty={onSetGroupProperty}
        onGetGroupInviteLink={onGetGroupInviteLink}
        onRevokeGroupInviteLink={onRevokeGroupInviteLink}
        onSetDisappearing={onSetDisappearing}
      />

      <div
        ref={searchHostRef}
        inert={!searchOpen ? true : undefined}
        aria-hidden={!searchOpen}
        className={cn(
          'pointer-events-none absolute inset-x-0 top-[64px] z-30 flex justify-center px-4 transition-[opacity,transform] duration-150 ease-out',
          searchOpen ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0',
        )}
      >
        <div className="pointer-events-auto flex h-10 w-full max-w-[560px] items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <div className="wui-input-focus flex h-9 w-full items-center gap-2 rounded-full border border-line-strong/60 bg-canvas/40 px-3 backdrop-blur-md transition-colors focus-within:border-accent/60">
              <SearchIcon size={14} className="shrink-0 text-ink-3" />
              <input
                ref={searchInputRef}
                type="text"
                aria-label={t('Search in conversation')}
                placeholder={t('Search in conversation')}
                value={messageQuery}
                onChange={(event) => setMessageQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setSearchOpen(false)
                    setMessageQuery('')
                  } else if (event.key === 'Enter') {
                    event.preventDefault()
                    stepSearch(event.shiftKey ? -1 : 1)
                  }
                }}
                className="min-w-0 flex-1 bg-transparent text-[13px] font-medium text-ink outline-none placeholder:text-ink-3"
              />
              {messageQuery ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  title="Clear search"
                  onClick={() => setMessageQuery('')}
                  className="grid size-5 shrink-0 place-items-center rounded-full text-ink-3 transition-colors hover:bg-fill hover:text-ink"
                >
                  <CloseIcon size={11} />
                </button>
              ) : null}
            </div>
          </div>
          <span className="w-10 shrink-0 text-center text-[11px] text-ink-2 tabular-nums">
            {messageQuery.trim()
              ? searchResults.length > 0
                ? `${Math.max(searchIndex, 0) + 1}/${searchResults.length}`
                : '0/0'
              : ''}
          </span>
          <GlassButton
            aria-label="Previous result"
            title="Previous result"
            icon={<ArrowLeftIcon size={14} />}
            size="sm"
            pull={false}
            disabled={searchResults.length === 0}
            onClick={() => stepSearch(-1)}
            className="w-8 !px-0"
          />
          <GlassButton
            aria-label="Next result"
            title="Next result"
            icon={<ArrowLeftIcon size={14} className="rotate-180" />}
            size="sm"
            pull={false}
            disabled={searchResults.length === 0}
            onClick={() => stepSearch(1)}
            className="w-8 !px-0"
          />
          <GlassButton
            aria-label="Close search"
            title="Close search"
            icon={<CloseIcon size={14} />}
            size="sm"
            pull={false}
            onClick={() => {
              setSearchOpen(false)
              setMessageQuery('')
            }}
            className="w-8 !px-0"
          />
        </div>
      </div>

      {chat.isAnnouncement && !announcementAdmin ? (
        <div className="order-last flex min-h-[62px] shrink-0 items-center justify-center border-t border-panel-border bg-canvas px-4 text-center text-[12px] text-ink-2">
          Only <span className="px-1 font-semibold text-accent">community admins</span> can send
          messages
        </div>
      ) : chat.readOnly ? (
        <div className="order-last flex min-h-[62px] shrink-0 items-center justify-center border-t border-panel-border bg-canvas px-4 text-center text-[12px] text-ink-2">
          {chat.readOnly === 'admins' ? (
            <>
              Only <span className="px-1 font-semibold text-accent">admins</span> can send messages
            </>
          ) : chat.readOnly === 'left' ? (
            "You can't send messages to this group because you're no longer a participant."
          ) : (
            "You can't send messages to this chat."
          )}
        </div>
      ) : (
        <Composer
          chatId={chat.id}
          onSend={handleSend}
          replyPreview={replyTo ? toReplyPreview(replyTo, chat.isGroup ? 'Participant' : chat.name) : null}
          onCancelReply={() => setReplyTo(null)}
          editingPreview={
            editingMessage
              ? { messageId: editingMessage.id, originalBody: editingMessage.body }
              : null
          }
          onSaveEdit={onEditMessage}
          onCancelEdit={() => setEditingMessage(null)}
          participants={chat.isGroup ? groupParticipants : undefined}
          avatars={avatars}
          onRequestAvatar={onRequestAvatar}
          droppedFiles={droppedFiles}
          onSendFile={onSendFile}
          onSendPoll={onSendPoll}
          onSendAudio={onSendAudio}
          onSendSticker={onSendSticker}
          onLoadRecentStickers={onLoadRecentStickers}
          onRemoveRecentSticker={onRemoveRecentSticker}
          onLoadNativeFavoriteStickers={onLoadNativeFavoriteStickers}
        />
      )}
    </section>
  )
}
