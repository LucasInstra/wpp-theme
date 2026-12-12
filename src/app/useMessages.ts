import { useCallback, useEffect, useRef, useState } from 'react'
import type { Message, SendMediaOptions, SendTextOptions, WaClient } from '../client/types'
import { mergeMessage, messageStub } from '../client/types'

type FailedSendPayload =
  | { kind: 'text'; chatId: string; text: string; options?: SendTextOptions }
  | { kind: 'file'; chatId: string; file: File; caption?: string; options?: SendMediaOptions }
  | { kind: 'audio'; chatId: string; blob: Blob; options?: SendMediaOptions }
  | { kind: 'sticker'; chatId: string; blob: Blob; options?: SendMediaOptions }

type FailedSendEntry = {
  message: Message
  payload: FailedSendPayload
}

// Module-level store so failed sends remain visible with their Retry button
// if the user switches chats and comes back.
const failedSendsByChat = new Map<string, Map<string, FailedSendEntry>>()
let failedSendSeq = 0

function recordFailedSend(chatId: string, message: Message, payload: FailedSendPayload) {
  let map = failedSendsByChat.get(chatId)
  if (!map) {
    map = new Map()
    failedSendsByChat.set(chatId, map)
  }
  map.set(message.id, { message, payload })
}

function getFailedMessages(chatId: string): Message[] {
  const map = failedSendsByChat.get(chatId)
  return map ? [...map.values()].map((entry) => entry.message) : []
}

function deleteFailedSend(chatId: string, messageId: string) {
  const map = failedSendsByChat.get(chatId)
  if (!map) return
  map.delete(messageId)
  if (map.size === 0) failedSendsByChat.delete(chatId)
}

function fileMessageType(file: File, options?: SendMediaOptions): string {
  if (options?.asDocument) return 'document'
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'document'
}

function fileFallbackBody(type: string, file: File): string {
  switch (type) {
    case 'image':
      return 'Photo'
    case 'video':
      return 'Video'
    case 'audio':
      return 'Voice message'
    default:
      return file.name || 'Document'
  }
}

// The send result is a stand-in built from what was sent. When the live
// store event already delivered the real message, keep that one untouched:
// the stand-in's Date.now() time, generic body and ack would overwrite it.
function addSent(list: Message[], created: Message): Message[] {
  const index = list.findIndex(
    (item) =>
      item.id === created.id ||
      (created.dedupeKey !== undefined && item.dedupeKey === created.dedupeKey && item.fromMe),
  )
  if (index >= 0) {
    if (created.hasStickerAudio && !list[index].hasStickerAudio) {
      const next = [...list]
      next[index] = { ...next[index], hasStickerAudio: true }
      return next
    }
    return list
  }
  return mergeMessage(list, created)
}

// Grouped reactions carried by a message. Declared structurally (instead of
// reading Message['reactions']) so this hook also type-checks against
// clients that still expose only the legacy single `reaction` string.
type ReactionGroup = {
  emoji: string
  count: number
  actors: string[]
  mine: boolean
}

type MessageWithReactions = Message & {
  reactions?: ReactionGroup[]
  reaction?: string
}

type ReactionHandler = (
  chatId: string,
  messageId: string,
  reaction: string,
  sender?: unknown,
  reactionsSnapshot?: unknown,
) => void

type ReactionSender = {
  id?: string
  isMine?: boolean
}

// How long an own-reaction echo without a sender is still swallowed. The
// client may rebroadcast my own sendReaction as a reaction event; matching
// one such echo keeps the optimistic counts from doubling.
const OWN_ECHO_WINDOW_MS = 10_000

// Messages per page, for the first load and every "load older" step.
const PAGE_SIZE = 50

function actorIdOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value || undefined
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    for (const key of ['_serialized', 'senderId', 'actor', 'wid', 'id'] as const) {
      const field = record[key]
      if (typeof field === 'string' && field) return field
    }
  }
  return undefined
}

function sameWid(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const userA = a.split('@')[0]
  return !!userA && userA === b.split('@')[0]
}

function normalizeReactions(raw: unknown, legacy?: string): ReactionGroup[] {
  if (!Array.isArray(raw)) {
    return legacy ? [{ emoji: legacy, count: 1, actors: [], mine: false }] : []
  }
  const groups: ReactionGroup[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const emoji = record.emoji ?? record.reactionText ?? record.text
    if (typeof emoji !== 'string' || !emoji) continue
    const actors = (Array.isArray(record.actors) ? record.actors : [])
      .map(actorIdOf)
      .filter((id): id is string => !!id)
    const rawCount = record.count
    const count =
      typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount > 0
        ? Math.floor(rawCount)
        : Math.max(actors.length, 1)
    const existing = groups.find((group) => group.emoji === emoji)
    if (existing) {
      existing.count += count
      existing.mine = existing.mine || record.mine === true
      for (const id of actors) {
        if (!existing.actors.includes(id)) existing.actors.push(id)
      }
    } else {
      groups.push({
        emoji,
        count,
        actors: [...new Set(actors)],
        mine: record.mine === true,
      })
    }
  }
  return groups
}

function getReactions(message: Message): ReactionGroup[] {
  const { reactions, reaction } = message as MessageWithReactions
  // A reactions array (even empty) is authoritative; the legacy single
  // reaction only fills in for older clients that do not send the array.
  if (Array.isArray(reactions)) return normalizeReactions(reactions)
  return normalizeReactions(undefined, reaction)
}

function withReactions(message: Message, groups: ReactionGroup[]): Message {
  const clean = groups.filter((group) => group.count > 0)
  // Keep the legacy field in sync so older renderers still show one badge.
  const reaction = clean.find((group) => group.mine)?.emoji ?? clean[0]?.emoji
  return {
    ...message,
    reactions: clean,
    reaction,
  } as unknown as MessageWithReactions
}

function removeActor(groups: ReactionGroup[], senderId: string): boolean {
  let removed = false
  for (const group of groups) {
    const before = group.actors.length
    group.actors = group.actors.filter((id) => !sameWid(id, senderId))
    const taken = before - group.actors.length
    if (taken > 0) {
      group.count = Math.max(0, group.count - taken)
      removed = true
    }
  }
  return removed
}

function removeMine(
  groups: ReactionGroup[],
  myId: string | undefined,
  legacyMineEmoji?: string,
): void {
  const anyMineFlag = groups.some((group) => group.mine)
  for (const group of groups) {
    let actorRemoved = false
    if (myId) {
      const before = group.actors.length
      group.actors = group.actors.filter((id) => !sameWid(id, myId))
      const taken = before - group.actors.length
      if (taken > 0) {
        group.count = Math.max(0, group.count - taken)
        actorRemoved = true
      }
    }
    if (actorRemoved) {
      group.mine = false
      continue
    }
    const legacyMine =
      !anyMineFlag && legacyMineEmoji !== undefined && group.emoji === legacyMineEmoji
    if (group.mine || legacyMine) {
      group.count = Math.max(0, group.count - 1)
      group.mine = false
    }
  }
}

function addToGroup(
  groups: ReactionGroup[],
  emoji: string,
  actorId: string | undefined,
  mine: boolean,
): void {
  let group = groups.find((item) => item.emoji === emoji)
  if (!group) {
    group = { emoji, count: 0, actors: [], mine: false }
    groups.push(group)
  }
  group.count += 1
  if (mine) group.mine = true
  if (actorId && !group.actors.some((id) => sameWid(id, actorId))) {
    group.actors.push(actorId)
  }
}

// A removal whose actor cannot be attributed to a group: only touch the
// counts when a single group could have lost that actor, and never erase a
// reaction that is only mine.
function decrementUnattributed(groups: ReactionGroup[]): void {
  const eligible = groups.filter((group) => group.count > 0 && !(group.mine && group.count === 1))
  if (eligible.length !== 1) return
  eligible[0].count -= 1
}

function legacyMineEmojiOf(message: Message, groups: ReactionGroup[]): string | undefined {
  if (Array.isArray((message as MessageWithReactions).reactions)) return undefined
  return groups.length === 1 ? groups[0].emoji : undefined
}

function applyMyReaction(
  message: Message,
  next: string | false,
  myId: string | undefined,
  legacyMineEmoji?: string,
): Message {
  const groups = getReactions(message)
  removeMine(groups, myId, legacyMineEmoji)
  if (next) addToGroup(groups, next, myId, true)
  return withReactions(message, groups)
}

function applyUnknownReaction(message: Message, emoji: string): Message {
  const groups = getReactions(message)
  if (emoji) {
    // Actor unknown: counts only, actors and my own entries stay untouched.
    addToGroup(groups, emoji, undefined, false)
  } else {
    decrementUnattributed(groups)
  }
  return withReactions(message, groups)
}

function applySenderReaction(
  message: Message,
  emoji: string,
  sender: ReactionSender,
  myId: string | undefined,
): Message {
  if (sender.isMine ?? sameWid(sender.id, myId)) {
    // Set semantics for me: re-applying my own (echo) event is idempotent.
    const groups = getReactions(message)
    removeMine(groups, myId, legacyMineEmojiOf(message, groups))
    if (emoji) addToGroup(groups, emoji, myId, true)
    return withReactions(message, groups)
  }
  if (sender.id) {
    const groups = getReactions(message)
    const removed = removeActor(groups, sender.id)
    if (emoji) {
      addToGroup(groups, emoji, sender.id, false)
    } else if (!removed) {
      // Sender was counted without an actors entry; attribute only when
      // a single group could have lost them.
      decrementUnattributed(groups)
    }
    return withReactions(message, groups)
  }
  return applyUnknownReaction(message, emoji)
}

function emojiOf(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    const value = record.emoji ?? record.reactionText ?? record.text
    if (typeof value === 'string') return value
  }
  return ''
}

function senderFrom(raw: unknown, allowBareId: boolean): ReactionSender | undefined {
  // A bare string only counts as a sender id when it came from the sender
  // argument itself — never when it is the reaction emoji.
  if (typeof raw === 'string') return raw && allowBareId ? { id: raw } : undefined
  if (typeof raw === 'boolean') return { isMine: raw }
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    const id =
      actorIdOf(record.sender) ??
      actorIdOf(record.senderId) ??
      actorIdOf(record.actor) ??
      actorIdOf(record.author) ??
      (allowBareId ? actorIdOf(record) : undefined)
    const isMine =
      typeof record.fromMe === 'boolean'
        ? record.fromMe
        : typeof record.mine === 'boolean'
          ? record.mine
          : undefined
    if (id || isMine !== undefined) return { id, isMine }
  }
  return undefined
}

function isRevoked(message: Message): boolean {
  return message.type === 'revoked'
}

function withoutMessage(list: Message[], incoming: Message): Message[] {
  return list.filter(
    (item) =>
      item.deleted === true ||
      !(
        item.id === incoming.id ||
        (incoming.dedupeKey !== undefined &&
          item.dedupeKey === incoming.dedupeKey &&
          item.fromMe === incoming.fromMe)
      ),
  )
}

// A revoked placeholder replaces the original bubble, but is itself a
// message: dropping it (the old behaviour) left no "This message was deleted"
// bubble after a reload. Recovered bubbles (deleted: true) are kept.
function mergeRevoked(current: Message[], incoming: Message[]) {
  let result = current
  for (const message of incoming) {
    result = isRevoked(message)
      ? mergeMessage(withoutMessage(result, message), message)
      : mergeMessage(result, message)
  }
  return result
}

type DeleteTarget = { chatId: string | null; id: string }

function parseDeleteArgs(args: unknown[]): DeleteTarget[] {
  const targets: DeleteTarget[] = []
  const push = (chatId: unknown, id: unknown) => {
    const messageId = actorIdOf(id)
    if (messageId) {
      targets.push({ chatId: typeof chatId === 'string' ? chatId : null, id: messageId })
    }
  }
  if (args.length >= 2 && typeof args[0] === 'string' && typeof args[1] === 'string') {
    push(args[0], args[1])
  } else if (args.length === 1 && typeof args[0] === 'string') {
    push(null, args[0])
  } else if (args.length >= 2 && typeof args[0] === 'string' && Array.isArray(args[1])) {
    for (const id of args[1]) push(args[0], id)
  }
  for (const arg of args) {
    if (!arg || typeof arg !== 'object' || Array.isArray(arg)) continue
    const record = arg as Record<string, unknown>
    const chatId =
      typeof record.chatId === 'string'
        ? record.chatId
        : typeof record.chat === 'string'
          ? record.chat
          : undefined
    if (Array.isArray(record.ids)) {
      for (const id of record.ids) push(chatId, id)
    } else {
      push(chatId, record.messageId ?? record.refId ?? record.id)
    }
  }
  return targets
}

// The client contract currently exposes no delete/revoke event; subscribe
// only if a client version provides one, and otherwise rely on revoked
// merges plus the optimistic removeMessage below.
function subscribeDeleteEvent(
  client: WaClient,
  onDelete: (target: DeleteTarget) => void,
): () => void {
  const events = client.events as unknown as Record<string, unknown>
  const names = ['delete', 'deleted', 'revoked', 'msgRevoke', 'messageDeleted', 'deleteMessage']
  for (const name of names) {
    const fn = events[name]
    if (typeof fn !== 'function') continue
    const off = (fn as (...args: unknown[]) => unknown).call(
      client.events,
      (...args: unknown[]) => {
        for (const target of parseDeleteArgs(args)) onDelete(target)
      },
    )
    return typeof off === 'function' ? (off as () => void) : () => {}
  }
  return () => {}
}

export function useMessages(client: WaClient, chatId: string | null) {
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(false)
  const chatRef = useRef(chatId)
  chatRef.current = chatId
  const myIdRef = useRef<string | undefined>(undefined)
  const recentOwnReactions = useRef(new Map<string, { emoji: string; at: number }>())

  useEffect(() => {
    let alive = true
    client
      .me()
      .then((me) => {
        if (alive && me?.id) myIdRef.current = me.id
      })
      .catch(() => {
        // My id only enriches reaction actors; reactions work without it.
      })
    return () => {
      alive = false
    }
  }, [client])

  const [hasOlder, setHasOlder] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const loadingOlderRef = useRef(false)
  const messagesRef = useRef(messages)
  messagesRef.current = messages

  useEffect(() => {
    if (!chatId) {
      setMessages([])
      return
    }

    let alive = true
    setLoading(true)
    setMessages([])
    setHasOlder(true)
    setLoadingOlder(false)
    loadingOlderRef.current = false

    client
      .getMessages(chatId, PAGE_SIZE)
      .then((list) => {
        if (!alive) return
        // The client filters placeholders out of a page, so a short page does
        // not prove the start of history; only an empty older page does.
        if (list.length === 0) setHasOlder(false)
        const failed = getFailedMessages(chatId)
        setMessages((current) => mergeRevoked(current, [...list, ...failed]))
      })
      .catch((error) => {
        console.warn('[wui] failed to load messages', error)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })

    return () => {
      alive = false
    }
  }, [client, chatId])

  useEffect(() => {
    if (!chatId) return

    const offMessage = client.events.message((message) => {
      if (message.chatId !== chatId) return
      // Assistant placeholders arrive as empty chat/rich_response bubbles and
      // would otherwise sit above the user's own message until a reload.
      if (!message.body && (message.type === 'chat' || message.type === 'rich_response')) return
      setMessages((current) =>
        isRevoked(message) ? mergeRevoked(current, [message]) : mergeMessage(current, message),
      )
    })

    const offAck = client.events.ack((target, ids, ack) => {
      if (target !== chatId) return
      const stubs = new Set(ids.map(messageStub))
      setMessages((current) =>
        current.map((message) =>
          ids.includes(message.id) || (message.dedupeKey !== undefined && stubs.has(message.dedupeKey))
            ? { ...message, ack }
            : message,
        ),
      )
    })

    const offReaction = (
      client as unknown as {
        events: { reaction: (cb: ReactionHandler) => () => void }
      }
    ).events.reaction((target, messageId, reaction, sender, reactionsSnapshot) => {
      if (target !== chatId) return
      const myId = myIdRef.current

      if (Array.isArray(reactionsSnapshot)) {
        const groups = normalizeReactions(reactionsSnapshot)
        setMessages((current) =>
          current.map((message) =>
            message.id === messageId ? withReactions(message, groups) : message,
          ),
        )
        return
      }
      if (Array.isArray(reaction)) {
        const groups = normalizeReactions(reaction)
        setMessages((current) =>
          current.map((message) =>
            message.id === messageId ? withReactions(message, groups) : message,
          ),
        )
        return
      }

      const emoji = emojiOf(reaction)
      const resolvedSender =
        senderFrom(sender, true) ?? senderFrom(reaction, false)
      // The client's 5th argument is an authoritative `mine` boolean (not a
      // snapshot array): it wins over wid comparison, which fails in LID
      // chats where my id is the phone WID but the sender arrives as @lid.
      const mineFlag =
        typeof reactionsSnapshot === 'boolean' ? reactionsSnapshot : undefined
      const effectiveSender =
        mineFlag === undefined
          ? resolvedSender
          : resolvedSender
            ? { ...resolvedSender, isMine: mineFlag }
            : mineFlag
              ? { id: myId, isMine: true }
              : undefined
      const senderIsMine =
        mineFlag ??
        (effectiveSender
          ? (effectiveSender.isMine ?? sameWid(effectiveSender.id, myId))
          : false)

      if (senderIsMine) {
        recentOwnReactions.current.delete(messageId)
      } else if (!effectiveSender) {
        // Unknown sender: swallow one matching echo of my own optimistic
        // reaction so its count is not applied twice.
        const recent = recentOwnReactions.current.get(messageId)
        if (recent && recent.emoji === emoji && Date.now() - recent.at < OWN_ECHO_WINDOW_MS) {
          recentOwnReactions.current.delete(messageId)
          return
        }
      }

      setMessages((current) =>
        current.map((message) => {
          if (message.id !== messageId) return message
          return effectiveSender
            ? applySenderReaction(message, emoji, effectiveSender, myId)
            : applyUnknownReaction(message, emoji)
        }),
      )
    })

    const offDelete = subscribeDeleteEvent(client, ({ chatId: targetChatId, id }) => {
      if (targetChatId && targetChatId !== chatId) return
      // Turn the existing bubble into the native "This message was deleted"
      // placeholder. The recovery events below patch this SAME bubble with the
      // original content; removing it here used to race with them and produce
      // two bubbles (original + recovered).
      setMessages((current) =>
        current.map((message) => {
          if (message.deleted === true) return message
          const stub = messageStub(id)
          const matches =
            message.id === id ||
            message.dedupeKey === id ||
            (stub && messageStub(message.id) === stub)
          if (!matches) return message
          return {
            ...message,
            body: 'This message was deleted',
            type: 'revoked',
            system: false,
            deleted: false,
          }
        }),
      )
    })

    const offRecovered = client.events.recovered((message) => {
      if (message.chatId !== chatId) return
      setMessages((current) => mergeMessage(current, message))
    })

    // Edits and decrypts patch a bubble that is already on screen; an update
    // for a message outside the loaded window is ignored, not inserted.
    const offUpdated = client.events.updated((message) => {
      if (message.chatId !== chatId) return
      setMessages((current) => {
        const present = current.some(
          (item) =>
            item.id === message.id ||
            (message.dedupeKey !== undefined &&
              item.dedupeKey === message.dedupeKey &&
              item.fromMe === message.fromMe),
        )
        if (!present) return current
        // A decrypted message drops its pending flag explicitly; mergeMessage
        // skips undefined fields and would otherwise keep it.
        const merged = mergeMessage(current, message)
        return message.pending
          ? merged
          : merged.map((item) =>
              item.id === message.id && item.pending ? { ...item, pending: false } : item,
            )
      })
    })

    return () => {
      offMessage()
      offAck()
      offReaction()
      offDelete()
      offRecovered()
      offUpdated()
    }
  }, [client, chatId])

  // Older history, one page at a time, anchored on the oldest real message.
  const loadOlder = useCallback(async () => {
    const target = chatId
    if (!target || loadingOlderRef.current || !hasOlder) return 0
    // Recovered (deleted) items are no longer in the native store, so they
    // cannot anchor the query.
    const oldest = messagesRef.current.find((message) => !message.deleted && !!message.id)
    if (!oldest) return 0
    loadingOlderRef.current = true
    setLoadingOlder(true)
    try {
      const page = await client.getMessages(target, PAGE_SIZE, oldest.id)
      if (chatRef.current !== target) return 0
      const known = new Set(messagesRef.current.map((message) => message.id))
      const fresh = page.filter((message) => !known.has(message.id))
      if (fresh.length === 0) {
        setHasOlder(false)
        return 0
      }
      setMessages((current) => mergeRevoked(current, fresh))
      return fresh.length
    } catch (error) {
      console.warn('[wui] failed to load older messages', error)
      return 0
    } finally {
      if (chatRef.current === target) {
        loadingOlderRef.current = false
        setLoadingOlder(false)
      }
    }
  }, [client, chatId, hasOlder])

  const send = useCallback(
    async (text: string, options?: SendTextOptions | string): Promise<Message | null> => {
      const target = chatId
      if (!target) return null
      const normalized: SendTextOptions | undefined =
        typeof options === 'string' ? { quotedId: options } : options
      try {
        const created = await client.sendText(target, text, normalized)
        if (chatRef.current === target) {
          setMessages((current) => addSent(current, created))
        }
        return created
      } catch (error) {
        const failedMsg: Message = {
          id: `local-failed-${Date.now()}-${++failedSendSeq}`,
          chatId: target,
          body: text,
          timestamp: Date.now(),
          fromMe: true,
          ack: -1,
          ...(normalized?.mentions?.length ? { mentions: normalized.mentions } : {}),
          system: false,
          type: 'chat',
          failed: true,
        }
        recordFailedSend(target, failedMsg, {
          kind: 'text',
          chatId: target,
          text,
          options: normalized,
        })
        if (chatRef.current === target) {
          setMessages((current) => mergeMessage(current, failedMsg))
        }
        throw error
      }
    },
    [client, chatId],
  )

  const editMessage = useCallback(
    async (messageId: string, newText: string, mentions?: string[]) => {
      const target = chatId
      if (!target) return
      const previous = messagesRef.current.find((item) => item.id === messageId)
      if (previous) {
        setMessages((current) =>
          current.map((item) =>
            item.id === messageId
              ? {
                  ...item,
                  body: newText,
                  edited: true,
                  mentions: mentions && mentions.length > 0 ? mentions : undefined,
                }
              : item,
          ),
        )
      }
      try {
        await client.editMessage(messageId, newText, mentions)
      } catch (error) {
        if (previous && chatRef.current === target) {
          setMessages((current) =>
            current.map((item) => (item.id === messageId ? previous : item)),
          )
        }
        throw error
      }
    },
    [client, chatId],
  )

  const react = useCallback(
    async (messageId: string, emoji: string) => {
      if (!chatId || !emoji) return
      const targetMessage = messages.find((message) => message.id === messageId)
      const snapshot = targetMessage ? getReactions(targetMessage) : []
      const asReactions = targetMessage as MessageWithReactions | undefined
      const legacyOnly = !!targetMessage && !Array.isArray(asReactions?.reactions)
      const currentMineEmoji =
        snapshot.find((group) => group.mine)?.emoji ??
        (legacyOnly ? asReactions?.reaction : undefined)
      const next: string | false = currentMineEmoji === emoji ? false : emoji

      const now = Date.now()
      for (const [id, recent] of recentOwnReactions.current) {
        if (now - recent.at >= OWN_ECHO_WINDOW_MS) recentOwnReactions.current.delete(id)
      }
      recentOwnReactions.current.set(messageId, {
        emoji: next === false ? '' : next,
        at: now,
      })

      if (targetMessage) {
        setMessages((current) =>
          current.map((message) =>
            message.id === messageId
              ? applyMyReaction(
                  message,
                  next,
                  myIdRef.current,
                  legacyOnly ? currentMineEmoji : undefined,
                )
              : message,
          ),
        )
      }

      try {
        await client.sendReaction(messageId, next)
      } catch (error) {
        recentOwnReactions.current.delete(messageId)
        console.warn('[wui] reaction failed', error)
        if (targetMessage) {
          setMessages((current) =>
            current.map((message) =>
              message.id === messageId
                ? withReactions(
                    message,
                    snapshot.map((group) => ({ ...group, actors: [...group.actors] })),
                  )
                : message,
            ),
          )
        }
        // The caller owns the user-facing error (toast); just propagate.
        throw error
      }
    },
    [client, chatId, messages],
  )

  const sendFile = useCallback(
    async (file: File, caption?: string, options?: SendMediaOptions): Promise<Message | null> => {
      const target = chatId
      if (!target) return null
      try {
        const created = await client.sendFile(target, file, caption, options)
        if (chatRef.current === target) {
          setMessages((current) => addSent(current, created))
        }
        return created
      } catch (error) {
        const type = fileMessageType(file, options)
        const failedMsg: Message = {
          id: `local-failed-${Date.now()}-${++failedSendSeq}`,
          chatId: target,
          body: caption?.trim() || fileFallbackBody(type, file),
          timestamp: Date.now(),
          fromMe: true,
          ack: -1,
          filename: file.name || undefined,
          size: file.size || undefined,
          mimetype: file.type || undefined,
          ...(options?.mentions?.length ? { mentions: options.mentions } : {}),
          system: false,
          type: 'chat',
          failed: true,
        }
        recordFailedSend(target, failedMsg, {
          kind: 'file',
          chatId: target,
          file,
          caption,
          options,
        })
        if (chatRef.current === target) {
          setMessages((current) => mergeMessage(current, failedMsg))
        }
        throw error
      }
    },
    [client, chatId],
  )

  const sendAudio = useCallback(
    async (blob: Blob, options?: SendMediaOptions): Promise<Message | null> => {
      const target = chatId
      if (!target) return null
      try {
        const created = await client.sendAudio(target, blob, options)
        if (chatRef.current === target) {
          setMessages((current) => addSent(current, created))
        }
        return created
      } catch (error) {
        const failedMsg: Message = {
          id: `local-failed-${Date.now()}-${++failedSendSeq}`,
          chatId: target,
          body: 'Voice message',
          timestamp: Date.now(),
          fromMe: true,
          ack: -1,
          system: false,
          type: 'chat',
          failed: true,
        }
        recordFailedSend(target, failedMsg, {
          kind: 'audio',
          chatId: target,
          blob,
          options,
        })
        if (chatRef.current === target) {
          setMessages((current) => mergeMessage(current, failedMsg))
        }
        throw error
      }
    },
    [client, chatId],
  )

  const sendSticker = useCallback(
    async (blob: Blob, options?: SendMediaOptions): Promise<Message | null> => {
      const target = chatId
      if (!target) return null
      try {
        const created = await client.sendSticker(target, blob, options)
        if (chatRef.current === target) {
          setMessages((current) => addSent(current, created))
        }
        return created
      } catch (error) {
        const failedMsg: Message = {
          id: `local-failed-${Date.now()}-${++failedSendSeq}`,
          chatId: target,
          body: 'Sticker',
          timestamp: Date.now(),
          fromMe: true,
          ack: -1,
          system: false,
          type: 'chat',
          failed: true,
        }
        recordFailedSend(target, failedMsg, {
          kind: 'sticker',
          chatId: target,
          blob,
          options,
        })
        if (chatRef.current === target) {
          setMessages((current) => mergeMessage(current, failedMsg))
        }
        throw error
      }
    },
    [client, chatId],
  )

  const retryMessage = useCallback(
    async (messageId: string): Promise<Message | null> => {
      const target = chatId
      if (!target) return null
      const entry = failedSendsByChat.get(target)?.get(messageId)
      if (!entry) return null
      setMessages((current) =>
        current.map((item) =>
          item.id === messageId ? { ...item, retrying: true } : item,
        ),
      )
      try {
        const { payload } = entry
        let created: Message
        if (payload.kind === 'text') {
          created = await client.sendText(payload.chatId, payload.text, payload.options)
        } else if (payload.kind === 'file') {
          created = await client.sendFile(
            payload.chatId,
            payload.file,
            payload.caption,
            payload.options,
          )
        } else if (payload.kind === 'audio') {
          created = await client.sendAudio(payload.chatId, payload.blob, payload.options)
        } else {
          created = await client.sendSticker(payload.chatId, payload.blob, payload.options)
        }
        deleteFailedSend(target, messageId)
        if (chatRef.current === target) {
          setMessages((current) =>
            addSent(
              current.filter((item) => item.id !== messageId),
              created,
            ),
          )
        }
        return created
      } catch (error) {
        if (chatRef.current === target) {
          setMessages((current) =>
            current.map((item) =>
              item.id === messageId ? { ...item, retrying: false } : item,
            ),
          )
        }
        throw error
      }
    },
    [client, chatId],
  )

  const dismissFailedMessage = useCallback(
    (messageId: string) => {
      if (chatId) deleteFailedSend(chatId, messageId)
      setMessages((current) => current.filter((item) => item.id !== messageId))
    },
    [chatId],
  )

  const removeMessage = useCallback(
    (messageId: string) => {
      if (chatId) deleteFailedSend(chatId, messageId)
      setMessages((current) =>
        current.filter((message) => message.id !== messageId && message.dedupeKey !== messageId),
      )
    },
    [chatId],
  )

  const setPinned = useCallback((messageId: string, pinned: boolean) => {
    setMessages((current) =>
      current.map((message) =>
        message.id === messageId || message.dedupeKey === messageId
          ? { ...message, pinned }
          : message,
      ),
    )
  }, [])

  return {
    messages,
    loading,
    send,
    editMessage,
    retryMessage,
    dismissFailedMessage,
    react,
    sendFile,
    sendAudio,
    sendSticker,
    removeMessage,
    setPinned,
    hasOlder,
    loadingOlder,
    loadOlder,
  }
}
