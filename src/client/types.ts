export type Chat = {
  id: string
  name: string
  isGroup: boolean
  favorite: boolean
  unread: number
  muted: boolean
  pinned: boolean
  // When it was pinned (ms); native orders pinned chats by this.
  pinnedAt?: number
  // Why you cannot send here; undefined when you can.
  readOnly?: 'admins' | 'left' | 'other'
  archived: boolean
  timestamp: number
  preview: string
  previewFromMe: boolean
  previewAck: number
  // Message the preview shows; receipts only move its ticks.
  previewId?: string
  previewType?: string
  previewDuration?: number
  online: boolean
  typing: boolean
  participants?: number
  isAnnouncement?: boolean
  subscribers?: number
  description?: string
  verified?: boolean
  joined?: boolean
}

export type QuotedMessage = {
  id?: string
  body: string
  authorName?: string
  fromMe: boolean
}

export type MessageReaction = {
  emoji: string
  count: number
  actors: string[]
  mine: boolean
}

export type PollOption = {
  name: string
  votes: number
  selected?: boolean
}

export type PollData = {
  name: string
  options: PollOption[]
  selectableCount?: number
}

export type LocationData = {
  lat: number
  lng: number
  name?: string
  address?: string
}

export type ContactCardData = {
  name: string
  phone?: string
  wid?: string
}

export type LinkPreviewData = {
  url: string
  title?: string
  description?: string
  thumbnail?: string
}

export type InteractiveButton = {
  id: string
  label: string
  kind: 'reply' | 'url' | 'call' | 'copy' | 'list'
  index: number
  url?: string
  phone?: string
  copyCode?: string
  source?: 'hydrated' | 'dynamic' | 'native_flow' | 'list'
}

export type InteractiveData = {
  title?: string
  subtitle?: string
  footer?: string
  buttons: InteractiveButton[]
}

export type Message = {
  id: string
  dedupeKey?: string
  chatId: string
  body: string
  timestamp: number
  fromMe: boolean
  ack: number
  author?: string
  authorName?: string
  authorIsContact?: boolean
  authorPhone?: string
  mentions?: string[]
  system: boolean
  type: string
  viewOnce?: boolean
  deleted?: boolean
  quoted?: QuotedMessage
  reactions?: MessageReaction[]
  star?: boolean
  pinned?: boolean
  played?: boolean
  mimetype?: string
  mediaHash?: string
  // Media metadata straight from the model, available before any download:
  // lets bubbles reserve their final box and show duration/size up front.
  width?: number
  height?: number
  duration?: number
  size?: number
  // Voice note waveform, 0-100 per bar (WhatsApp sends 64 samples).
  waveform?: number[]
  filename?: string
  pageCount?: number
  isGif?: boolean
  // Sticker carries an embedded sound track (WhatsApp audioStickerMessage).
  hasStickerAudio?: boolean
  edited?: boolean
  // Message the phone has not decrypted yet ("Waiting for this message").
  pending?: boolean
  // Local send failed and can be retried from the bubble.
  failed?: boolean
  retrying?: boolean
  failReason?: string
  forwarded?: boolean
  forwardedMany?: boolean
  poll?: PollData
  location?: LocationData
  contacts?: ContactCardData[]
  linkPreview?: LinkPreviewData
  interactive?: InteractiveData
}

export type Me = {
  id: string
  name: string
}

export type CallOutcome =
  | 'Missed'
  | 'Rejected'
  | 'Canceled'
  | 'Unavailable'
  | 'Completed'
  | 'AcceptedElsewhere'
  | 'Failed'

export type CallParticipant = {
  id: string
  name: string
  isAdmin: boolean
}

export type CallRecord = {
  id: string
  chatId: string
  chatName: string
  timestamp: number
  duration: number
  video: boolean
  fromMe: boolean
  outcome?: CallOutcome
  participants?: CallParticipant[]
  creatorId?: string
  creatorName?: string
  isGroup: boolean
}

export type StatusEntry = {
  chatId: string
  name: string
  timestamp: number
  unread: boolean
  total: number
}

export type StatusItem = {
  id: string
  type: string
  text: string
  url: string | null
  mediaId?: string
  timestamp: number
  mimetype?: string
  duration?: number
  textColor?: string
  backgroundColor?: string
  font?: string
}

export type NewsletterHit = {
  id: string
  name: string
  description: string
  subscribers: number
  picture: string
  verified?: boolean
  handle?: string | null
}

export type NewsletterSearchOptions = {
  categories?: string[]
  cursorToken?: string
}

export type NewsletterSearchPage = {
  hits: NewsletterHit[]
  endCursor?: string | null
  hasNextPage: boolean
}

export type ContactEntry = {
  id: string
  name: string
}

export type ProfileData = {
  name: string
  about: string
}

// Mirrors WPP.privacy.get() (wa-js privacy/functions/get.d.ts): all 8 keys,
// each optional because a missing field must surface as undefined for the
// caller to handle, never as a fabricated default.
export type PrivacyData = {
  about?: string
  callAdd?: string
  groupAdd?: string
  lastSeen?: string
  online?: string
  profilePicture?: string
  readReceipts?: string
  status?: string
}

// `url` is set when the image is already resolved; otherwise `load` resolves
// it on demand (native favorites are never downloaded all at once).
export type StickerItem = {
  id: string
  url?: string
  load?: () => Promise<string | null>
  hasAudio?: boolean
}

export type ChatInfoParticipant = {
  id: string
  name: string
  isAdmin: boolean
  isMe: boolean
}

export type ChatInfo = {
  about?: string
  description?: string
  creatorName?: string
  createdAt?: number
  // Only admins may edit group info / change its photo.
  restrict?: boolean
  // Only admins may send messages to the group.
  announce?: boolean
  isAdmin?: boolean
  // Whether this 1:1 contact is currently blocked.
  blocked?: boolean
  participants?: ChatInfoParticipant[]
}

export type SendTextOptions = {
  quotedId?: string
  mentions?: string[]
}

export type SendMediaOptions = {
  // Message being replied to.
  quotedId?: string
  // Send the file as a document (no compression), whatever its type.
  asDocument?: boolean
  // Send photo, video, or voice note as view-once.
  viewOnce?: boolean
  // Participant WIDs mentioned in a media caption.
  mentions?: string[]
  // Embedded OGG/Opus audio for native WhatsApp sound stickers.
  stickerAudio?: { blob: Blob; durationSec: number }
}

export type WaClient = {
  me(): Promise<Me>
  listChats(options?: { archived?: boolean }): Promise<Chat[]>
  getChat(chatId: string): Promise<Chat | null>
  // `beforeId` pages backwards: messages strictly older than that one.
  getMessages(chatId: string, count?: number, beforeId?: string): Promise<Message[]>
  sendText(chatId: string, text: string, options?: SendTextOptions | string): Promise<Message>
  editMessage(messageId: string, newText: string, mentions?: string[]): Promise<void>
  sendFile(chatId: string, file: File, caption?: string, options?: SendMediaOptions): Promise<Message>
  sendSticker(chatId: string, blob: Blob, options?: SendMediaOptions): Promise<Message>
  sendAudio(chatId: string, blob: Blob, options?: SendMediaOptions): Promise<Message>
  sendPoll?(
    chatId: string,
    name: string,
    options: string[],
    selectableCount?: number,
  ): Promise<Message>
  replyToButton?(chatId: string, messageId: string, button: InteractiveButton): Promise<void>
  getCalls(): Promise<CallRecord[]>
  startCall(chatId: string, video: boolean): Promise<void>
  listStatuses(): Promise<StatusEntry[]>
  getStatusDetail(chatId: string): Promise<StatusItem[] | null>
  markStatusSeen(chatId: string, itemId?: string): Promise<void>
  sendTextStatus(text: string): Promise<void>
  sendMediaStatus?(file: File, caption?: string): Promise<void>
  deleteStatus?(statusId: string): Promise<void>
  listNewsletters(): Promise<Chat[]>
  searchNewsletters(query: string, options?: NewsletterSearchOptions): Promise<NewsletterHit[]>
  searchNewslettersPage(
    query: string,
    options?: NewsletterSearchOptions,
  ): Promise<NewsletterSearchPage>
  followNewsletter(id: string): Promise<boolean>
  unfollowNewsletter(id: string): Promise<void>
  createNewsletter(input: { name: string; description?: string }): Promise<{ id: string }>
  createCommunity(input: {
    name: string
    description?: string
    subgroupIds?: string[]
  }): Promise<{ id: string }>
  listCommunities(): Promise<Chat[]>
  getCommunitySubgroups(communityId: string): Promise<Chat[]>
  getProfile(): Promise<ProfileData>
  setProfileName(name: string): Promise<void>
  setProfileAbout(text: string): Promise<void>
  setProfilePicture(dataUrl: string): Promise<void>
  getPrivacy(): Promise<PrivacyData>
  // Current exception ("my contacts except...") list for a privacy key.
  getPrivacyList(key: Exclude<keyof PrivacyData, 'callAdd'>): Promise<string[]>
  // callAdd is read-only: wa-js has no setCallAdd setter (get().callAdd only).
  setPrivacy(
    key: Exclude<keyof PrivacyData, 'callAdd'>,
    value: string,
    list?: string[],
  ): Promise<void>
  listBlocked(): Promise<{ id: string; name: string }[]>
  isBlocked(chatId: string): Promise<boolean>
  blockContact(id: string): Promise<void>
  unblockContact(id: string): Promise<void>
  leaveGroup(chatId: string): Promise<void>
  addGroupParticipants(chatId: string, participantIds: string[]): Promise<void>
  removeGroupParticipants(chatId: string, participantIds: string[]): Promise<void>
  promoteGroupParticipants(chatId: string, participantIds: string[]): Promise<void>
  demoteGroupParticipants(chatId: string, participantIds: string[]): Promise<void>
  setGroupProperty(chatId: string, property: 'announcement' | 'restrict', value: boolean): Promise<void>
  createGroup?(name: string, participantIds: string[]): Promise<{ id: string; name: string }>
  getGroupInviteLink?(chatId: string): Promise<string>
  revokeGroupInviteLink?(chatId: string): Promise<string>
  setDisappearingMessages?(chatId: string, durationSeconds: number): Promise<void>
  listContacts(): Promise<ContactEntry[]>
  listRecentStickers(): Promise<StickerItem[]>
  removeRecentSticker?(id: string): Promise<boolean>
  listNativeFavoriteStickers(): Promise<StickerItem[]>
  getChatInfo(chatId: string): Promise<ChatInfo>
  getChatMedia(chatId: string): Promise<Message[]>
  setGroupInfo(
    chatId: string,
    patch: { subject?: string; description?: string; picture?: string },
  ): Promise<void>
  setContactName(chatId: string, name: string): Promise<void>
  resolveWid(digits: string): Promise<string | null>
  findMetaAi(): Promise<Chat | null>
  markRead(chatId: string): Promise<void>
  markUnread(chatId: string): Promise<void>
  setPinned(chatId: string, pinned: boolean): Promise<void>
  setMuted(chatId: string, muted: boolean, durationSeconds?: number | 'always'): Promise<void>
  setArchived(chatId: string, archived: boolean): Promise<void>
  clearChat?(chatId: string, keepStarred?: boolean): Promise<void>
  deleteChat?(chatId: string): Promise<void>
  searchMessages?(query: string, chatId?: string): Promise<Message[]>
  listStarredMessages?(): Promise<Message[]>
  downloadMedia(messageId: string): Promise<string | null>
  downloadStickerAudio?(messageId: string): Promise<string | null>
  sendReaction(messageId: string, reaction: string | false): Promise<void>
  deleteMessage(chatId: string, messageId: string, revoke: boolean): Promise<void>
  starMessage(messageId: string, star: boolean): Promise<void>
  markPlayed(messageId: string): Promise<void>
  forwardMessage(messageId: string, toChatId: string): Promise<void>
  pinMessage(messageId: string, pinned: boolean): Promise<void>
  reportMessage(message: Message): Promise<void>
  getMessageInfo(messageId: string): Promise<{
    deliveredAt: number | null
    readAt: number | null
    playedAt: number | null
    participants: {
      id: string
      name: string
      deliveredAt: number | null
      readAt: number | null
      playedAt: number | null
    }[]
  }>
  avatar(chatId: string): Promise<string | null>
  setActiveChat(chatId: string | null): void
  isOnline(): boolean
  events: {
    message(cb: (message: Message) => void): () => void
    // Changes to an existing message (edit, decrypt). Never a new arrival.
    updated(cb: (message: Message) => void): () => void
    // The native app opened this chat (e.g. its notification was clicked).
    nativeOpen(cb: (chatId: string) => void): () => void
    // Chat-level change from any device; `chat` is null when it was removed.
    chat(cb: (chatId: string, chat: Chat | null) => void): () => void
    ack(cb: (chatId: string, ids: string[], ack: number) => void): () => void
    presence(cb: (chatId: string, online: boolean, typing: boolean) => void): () => void
    reaction(
      cb: (
        chatId: string,
        messageId: string,
        reaction: string,
        sender?: string,
        mine?: boolean,
      ) => void,
    ): () => void
    unread(cb: (chatId: string, count: number) => void): () => void
    deleted(cb: (chatId: string, messageId: string) => void): () => void
    recovered(cb: (message: Message) => void): () => void
    connection(cb: (online: boolean) => void): () => void
  }
}

export function sortChats(chats: Chat[]) {
  return [...chats].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    if (a.pinned && b.pinned && a.pinnedAt !== undefined && b.pinnedAt !== undefined) {
      return b.pinnedAt - a.pinnedAt
    }
    return b.timestamp - a.timestamp
  })
}

// Extracts the unique stub from a serialized MsgKey
// ("true_<remote>_<stub>@<sender>"), so the same message seen through different
// id formats (lid vs pn remote, send-result ids) still merges into one bubble.
export function messageStub(id: string): string {
  if (/^[A-Fa-f0-9]{16,}$/.test(id)) return id
  // Serialized MsgKey: "false_<remote>_<stub>_<participant>@lid". The
  // participant suffix can also be 16+ hex-looking digits; take the real
  // stub (third part) first or messages from the same @lid sender collide.
  const parts = id.split('_')
  if (parts.length >= 3) {
    const stub = parts[2].split('@')[0]
    if (/^[A-Fa-f0-9]{16,}$/.test(stub)) return stub
  }
  const matches = [...id.matchAll(/_([A-Fa-f0-9]{16,})(?=[_@]|$)/g)]
  if (matches.length > 0) return matches[matches.length - 1][1]
  if (parts.length >= 3) return parts[parts.length - 2].split('@')[0]
  return id
}

export function mergeMessage(list: Message[], message: Message) {
  const index = list.findIndex(
    (item) =>
      item.id === message.id ||
      (message.dedupeKey !== undefined &&
        item.dedupeKey === message.dedupeKey &&
        item.fromMe === message.fromMe),
  )
  if (index >= 0) {
    const patch = Object.fromEntries(
      Object.entries(message).filter(([, value]) => value !== undefined),
    ) as Partial<Message>
    const next = [...list]
    next[index] = { ...next[index], ...patch }
    return next.sort((a, b) => a.timestamp - b.timestamp)
  }
  return [...list, message].sort((a, b) => a.timestamp - b.timestamp)
}

export function mergeChat(list: Chat[], patch: Partial<Chat> & { id: string }) {
  return sortChats(
    list.map((chat) => (chat.id === patch.id ? { ...chat, ...patch } : chat)),
  )
}
