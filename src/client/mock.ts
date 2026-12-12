import { sortChats } from './types'
import type {
  Chat,
  Me,
  Message,
  NewsletterHit,
  NewsletterSearchOptions,
  NewsletterSearchPage,
  PrivacyData,
  StatusItem,
  WaClient,
} from './types'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

function silentWavDataUri() {
  const sampleRate = 8000
  const samples = sampleRate
  const buffer = new ArrayBuffer(44 + samples * 2)
  const view = new DataView(buffer)
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
  }
  writeText(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, 'data')
  view.setUint32(40, samples * 2, true)
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return `data:audio/wav;base64,${btoa(binary)}`
}

type Handler<T> = (payload: T) => void

function bus<T>() {
  const handlers = new Set<Handler<T>>()
  return {
    on(handler: Handler<T>) {
      handlers.add(handler)
      return () => {
        handlers.delete(handler)
      }
    },
    emit(payload: T) {
      for (const handler of handlers) handler(payload)
    },
  }
}

function chat(partial: Partial<Chat> & Pick<Chat, 'id' | 'name'>): Chat {
  return {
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
    ...partial,
  }
}

function message(partial: Partial<Message> & Pick<Message, 'chatId' | 'body'>): Message {
  return {
    id: `m-${Math.random().toString(36).slice(2, 10)}`,
    timestamp: Date.now(),
    fromMe: false,
    ack: 0,
    system: false,
    type: 'chat',
    ...partial,
  }
}

export function createMockClient(): WaClient {
  const now = Date.now()
  const pictures = new Map<string, string>()

  const chats: Chat[] = [
    chat({
      id: '5511998877665@c.us',
      name: 'Camila Duarte',
      favorite: true,
      unread: 2,
      timestamp: now - 4 * MINUTE,
      preview: 'Consegui sim! Te mando o print agora',
      online: true,
    }),
    chat({
      id: '120363024567890123@g.us',
      name: 'Família Silva',
      isGroup: true,
      participants: 12,
      pinned: true,
      unread: 5,
      timestamp: now - 26 * MINUTE,
      preview: 'Mãe: quem chegar primeiro vai ajudando',
    }),
    chat({
      id: '5511987654321@c.us',
      name: 'Bruno Lima',
      timestamp: now - 1 * HOUR - 20 * MINUTE,
      preview: 'fechado, amanhã eu levo',
      muted: true,
    }),
    chat({
      id: '120363041234567890@g.us',
      name: 'Produto · Sprint',
      isGroup: true,
      participants: 8,
      timestamp: now - 2 * HOUR - 5 * MINUTE,
      preview: 'subi o fix do composer',
      previewFromMe: true,
      previewAck: 2,
    }),
    chat({
      id: '5511976543210@c.us',
      name: 'Ana Beatriz',
      timestamp: now - DAY - 2 * HOUR,
      preview: 'obrigada pela ajuda de ontem',
      unread: 1,
    }),
    chat({
      id: '5511965432109@c.us',
      name: 'Pizzaria do Zé',
      timestamp: now - DAY - 3 * HOUR,
      preview: 'Seu pedido saiu para entrega',
    }),
    chat({
      id: '5511954321098@c.us',
      name: 'Lucas Moraes',
      timestamp: now - 3 * DAY,
      preview: 'depois te mando o link',
      previewFromMe: true,
      previewAck: 3,
    }),
    chat({
      id: '120363039876543210@g.us',
      name: 'Condomínio Jardim',
      isGroup: true,
      participants: 34,
      timestamp: now - 4 * DAY,
      preview: 'Síndico: manutenção da água na quinta',
    }),
    chat({
      id: '5511943210987@c.us',
      name: 'Mariana Alves',
      timestamp: now - 5 * DAY,
      preview: 'Voice message',
      previewType: 'ptt',
      previewDuration: 7,
      muted: true,
    }),
    chat({
      id: '5511932109876@c.us',
      name: 'Diego Ramos',
      timestamp: now - 6 * DAY,
      preview: 'Sticker',
    }),
    chat({
      id: '5511921098765@c.us',
      name: 'Arquivo antigo',
      archived: true,
      timestamp: now - 12 * DAY,
      preview: 'Archived chat',
    }),
  ]

  const messages = new Map<string, Message[]>()

  messages.set('5511998877665@c.us', [
    message({
      chatId: '5511998877665@c.us',
      body: 'oi! conseguiu olhar aquilo do projeto?',
      timestamp: now - DAY - 4 * HOUR,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'consegui sim, o problema era no cache do build',
      timestamp: now - DAY - 4 * HOUR + 2 * MINUTE,
      fromMe: true,
      ack: 3,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'ahh faz sentido',
      timestamp: now - DAY - 4 * HOUR + 3 * MINUTE,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'deixei um fix no branch, testa quando puder',
      timestamp: now - DAY - 4 * HOUR + 5 * MINUTE,
      fromMe: true,
      ack: 3,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'bom dia ☀️',
      timestamp: now - 38 * MINUTE,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'bom dia! novidades do teste?',
      timestamp: now - 32 * MINUTE,
      fromMe: true,
      ack: 3,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'olha esse link https://example.com/teste?x=1.',
      timestamp: now - 8 * MINUTE,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'funcionou perfeitamente',
      timestamp: now - 7 * MINUTE,
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'foto do print',
      timestamp: now - 6 * MINUTE,
      type: 'image',
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'Mensagem de voz',
      timestamp: now - 5 * MINUTE + 30_000,
      type: 'ptt',
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'era esse o erro, valeu!',
      timestamp: now - 5 * MINUTE,
      fromMe: true,
      ack: 3,
      quoted: { body: 'deixei um fix no branch, testa quando puder', fromMe: true },
    }),
    message({
      chatId: '5511998877665@c.us',
      body: 'Consegui sim! Te mando o print agora',
      timestamp: now - 4 * MINUTE,
    }),
  ])

  messages.set('120363024567890123@g.us', [
    message({
      chatId: '120363024567890123@g.us',
      body: 'Bom dia, gente! Quem vem almoçar domingo?',
      timestamp: now - 3 * HOUR,
      author: '5511911111111@c.us',
      authorName: 'Pai',
      authorIsContact: false,
    }),
    message({
      chatId: '120363024567890123@g.us',
      body: 'Eu vou! Levo a sobremesa',
      timestamp: now - 2 * HOUR,
      fromMe: true,
      ack: 3,
      authorName: 'Lucas',
    }),
    message({
      chatId: '120363024567890123@g.us',
      body: 'o almoço tá pronto às 13h',
      timestamp: now - 2 * HOUR - 10 * MINUTE,
      author: '5511922222222@c.us',
      authorName: 'Mãe',
    }),
    message({
      chatId: '120363024567890123@g.us',
      body: 'quem chegar primeiro vai ajudando',
      timestamp: now - 26 * MINUTE,
      author: '5511922222222@c.us',
      authorName: 'Mãe',
    }),
    message({
      chatId: '120363024567890123@g.us',
      body: 'Bom dia @5511998877665, confirma o almoço?',
      timestamp: now - 25 * MINUTE,
      author: '5511922222222@c.us',
      authorName: 'Mãe',
      mentions: ['5511998877665@c.us'],
    }),
  ])

  messages.set('120363041234567890@g.us', [
    message({
      chatId: '120363041234567890@g.us',
      body: 'subi o fix do composer, podem testar',
      timestamp: now - 2 * HOUR - 5 * MINUTE,
      fromMe: true,
      ack: 2,
      authorName: 'Lucas',
    }),
  ])

  messages.set('5511987654321@c.us', [
    message({
      chatId: '5511987654321@c.us',
      body: 'consegue me passar aquela planilha?',
      timestamp: now - 2 * HOUR,
    }),
    message({
      chatId: '5511987654321@c.us',
      body: 'fechado, amanhã eu levo',
      timestamp: now - 1 * HOUR - 20 * MINUTE,
      fromMe: true,
      ack: 2,
    }),
  ])

  function findMessage(messageId: string) {
    for (const [chatId, list] of messages) {
      const found = list.find((item) => item.id === messageId)
      if (found) return { chatId, found }
    }
    return null
  }

  const emittedMessage = bus<Message>()
  const emittedUpdated = bus<Message>()
  const emittedAck = bus<{ chatId: string; ids: string[]; ack: number }>()
  const emittedPresence = bus<{ chatId: string; online: boolean; typing: boolean }>()
  const emittedReaction = bus<{
    chatId: string
    messageId: string
    reaction: string
    sender?: string
    mine?: boolean
  }>()
  const emittedUnread = bus<{ chatId: string; count: number }>()

  const mockImageSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#6366f1"/><stop offset="0.55" stop-color="#22d3ee"/>' +
    '<stop offset="1" stop-color="#f59e0b"/></linearGradient></defs>' +
    '<rect width="640" height="420" fill="url(#g)"/>' +
    '<circle cx="470" cy="110" r="58" fill="rgba(255,255,255,0.55)"/>' +
    '<rect x="60" y="270" width="520" height="90" rx="18" fill="rgba(0,0,0,0.35)"/></svg>'
  const mockImage = `data:image/svg+xml;utf8,${encodeURIComponent(mockImageSvg)}`
  const mockRecent: { id: string; url: string }[] = Array.from({ length: 8 }, (_, i) => ({
    id: `mock-recent-${i}`,
    url: mockImage,
  }))

  const mockStatuses = [
    {
      chatId: '5511998877665@c.us',
      name: 'Camila Duarte',
      timestamp: now - 30 * MINUTE,
      unread: true,
      total: 3,
    },
    {
      chatId: '5511987654321@c.us',
      name: 'Bruno Lima',
      timestamp: now - 5 * HOUR,
      unread: false,
      total: 3,
    },
  ]

  // Every status entry above carries its items here, in posting order:
  // an image (eager url), a text item and a voice message (mediaId only,
  // fetched on demand), matching the real client's StatusItem contract.
  const mockStatusItems = new Map<string, StatusItem[]>([
    [
      '5511998877665@c.us',
      [
        {
          id: 'mock-status-camila-1',
          type: 'image',
          text: 'foto do status',
          url: mockImage,
          timestamp: now - 32 * MINUTE,
        },
        {
          id: 'mock-status-camila-2',
          type: 'chat',
          text: 'bom dia ☀️',
          url: null,
          mediaId: 'mock-status-camila-2',
          timestamp: now - 31 * MINUTE,
        },
        {
          id: 'mock-status-camila-3',
          type: 'ptt',
          text: 'Voice message',
          url: null,
          mediaId: 'mock-status-camila-3',
          timestamp: now - 30 * MINUTE,
          mimetype: 'audio/ogg; codecs=opus',
          duration: 18,
        },
      ],
    ],
    [
      '5511987654321@c.us',
      [
        {
          id: 'mock-status-bruno-1',
          type: 'chat',
          text: 'fechado, amanhã eu levo',
          url: null,
          mediaId: 'mock-status-bruno-1',
          timestamp: now - 5 * HOUR - 2 * MINUTE,
        },
        {
          id: 'mock-status-bruno-2',
          type: 'image',
          text: 'planilha do projeto',
          url: mockImage,
          timestamp: now - 5 * HOUR - 1 * MINUTE,
        },
        {
          id: 'mock-status-bruno-3',
          type: 'ptt',
          text: 'Voice message',
          url: null,
          mediaId: 'mock-status-bruno-3',
          timestamp: now - 5 * HOUR,
          mimetype: 'audio/ogg; codecs=opus',
          duration: 42,
        },
      ],
    ],
  ])
  const seenStatusItems = new Set<string>()
  let lastTextStatus = ''
  let lastTextStatusAt = 0

  function ownStatusItems(): StatusItem[] {
    return lastTextStatus
      ? [
          {
            id: 'mock-me-text-status',
            type: 'chat',
            text: lastTextStatus,
            url: null,
            mediaId: 'mock-me-text-status',
            timestamp: lastTextStatusAt,
          },
        ]
      : []
  }
  const blockedIds = new Set<string>()
  const groupProperties = new Map<string, { restrict: boolean; announce: boolean }>()
  const groupParticipants = new Map<
    string,
    Array<{ id: string; name: string; isAdmin: boolean; isMe: boolean }>
  >()
  const getMockParticipants = (chatId: string) => {
    let list = groupParticipants.get(chatId)
    if (!list) {
      list = [
        { id: '5511998877665@c.us', name: 'Camila Duarte', isAdmin: true, isMe: false },
        { id: '5511911112222@c.us', name: 'Bruno Lima', isAdmin: false, isMe: false },
        { id: '5511933334444@c.us', name: 'Você', isAdmin: true, isMe: true },
      ]
      groupParticipants.set(chatId, list)
    }
    return list
  }
  const mockProfile = { name: 'Lucas', about: 'Disponível no WhatsApp' }
  const mockPrivacy: PrivacyData & Record<string, string> = {
    about: 'all',
    callAdd: 'all',
    groupAdd: 'all',
    lastSeen: 'all',
    online: 'all',
    profilePicture: 'all',
    readReceipts: 'all',
    status: 'contact',
  }

  // Followed newsletters and communities are mutable lists: unfollow
  // removes, create adds, and both surface in the list* calls right away.
  const mockNewsletters: Chat[] = [
    chat({
      id: '120363111222333@newsletter',
      name: 'Canal Tech',
      timestamp: now - HOUR,
      preview: 'As novidades da semana em tecnologia',
      description: 'Tecnologia diária',
      subscribers: 152000,
      verified: true,
    }),
    chat({
      id: '120363444555666@newsletter',
      name: 'Canal Receitas',
      timestamp: now - 3 * HOUR,
      preview: 'Bolo de cenoura em 20 minutos',
      description: 'Receitas rápidas',
      subscribers: 48000,
      verified: false,
    }),
  ]

  const mockNewsletterHits: NewsletterHit[] = [
    { id: '120363777888999@newsletter', name: 'Canal Tech', description: 'Tecnologia diária', subscribers: 152000, picture: '', verified: true, handle: 'canaltech' },
    { id: '120363000111222@newsletter', name: 'Canal Receitas', description: 'Receitas rápidas', subscribers: 48000, picture: '', verified: false, handle: null },
    { id: '120363333444555@newsletter', name: 'Canal Esporte', description: 'Futebol e mais', subscribers: 210000, picture: '', verified: true, handle: 'canalesporte' },
  ]

  const mockCommunities: Chat[] = [
    chat({
      id: '120363999888777@g.us',
      name: 'Comunidade Casa',
      isGroup: true,
      participants: 18,
      timestamp: now - DAY,
      preview: 'Bem-vindos à comunidade',
      description: 'Bem-vindos à comunidade',
    }),
  ]

  // Subgroups recorded at createCommunity time, keyed by community id.
  // Communities without an entry keep the legacy preview behaviour below.
  const mockCommunitySubgroups = new Map<string, Chat[]>()
  let createdCounter = 0
  const freshId = (suffix: '@newsletter' | '@g.us') =>
    `120363${String(++createdCounter).padStart(12, '0')}${suffix}`

  function mockNewsletterPage(
    query: string,
    options?: NewsletterSearchOptions,
  ): NewsletterSearchPage {
    // Mirrors the real client: a blank term searches nothing. Categories
    // are accepted for parity but mock hits carry none, so they do not
    // filter the pool. The cursor token is the next offset, as a string.
    const term = (query ?? '').trim().toLowerCase()
    const all = term
      ? mockNewsletterHits.filter(
          (hit) =>
            hit.name.toLowerCase().includes(term) ||
            hit.description.toLowerCase().includes(term),
        )
      : []
    const offsetRaw = Number(options?.cursorToken)
    const offset = Number.isInteger(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0
    const pageSize = 20
    const hits = all.slice(offset, offset + pageSize).map((hit) => ({ ...hit }))
    const hasNextPage = offset + pageSize < all.length
    return {
      hits,
      endCursor: hasNextPage ? String(offset + pageSize) : null,
      hasNextPage,
    }
  }

  return {
    async me(): Promise<Me> {
      return { id: 'me@c.us', name: 'Lucas' }
    },

    async listChats(options) {
      return sortChats(chats.filter((chat) => (options?.archived ? chat.archived : !chat.archived)))
    },

    async getChat(chatId) {
      return chats.find((chat) => chat.id === chatId) ?? null
    },

    async getMessages(chatId, count = 50, beforeId) {
      let sorted = [...(messages.get(chatId) ?? [])].sort((a, b) => a.timestamp - b.timestamp)
      if (beforeId) {
        const index = sorted.findIndex((item) => item.id === beforeId)
        sorted = index > 0 ? sorted.slice(0, index) : []
      }
      return count > 0 ? sorted.slice(-count) : sorted
    },

    async sendText(chatId, text, options) {
      const quotedId = typeof options === 'string' ? options : options?.quotedId
      const mentions = typeof options === 'string' ? undefined : options?.mentions
      const quotedTarget = quotedId
        ? (messages.get(chatId) ?? []).find((item) => item.id === quotedId) ??
          findMessage(quotedId)?.found
        : undefined
      const created = message({
        chatId,
        body: text,
        timestamp: Date.now(),
        fromMe: true,
        ack: 2,
        ...(mentions && mentions.length > 0 ? { mentions } : {}),
        ...(quotedTarget
          ? {
              quoted: {
                id: quotedTarget.id,
                body: quotedTarget.body,
                authorName: quotedTarget.authorName,
                fromMe: quotedTarget.fromMe,
              },
            }
          : {}),
      })
      const list = messages.get(chatId) ?? []
      messages.set(chatId, [...list, created])
      emittedMessage.emit(created)
      // Simulate the server's read receipt so the preview ticks in the list
      // exercise the same ack path as the real client.
      window.setTimeout(() => {
        emittedAck.emit({ chatId, ids: [created.id], ack: 3 })
      }, 1200)
      return created
    },

    async editMessage(messageId, newText, mentions) {
      const hit = findMessage(messageId)
      if (!hit) throw new Error('Message not found')
      hit.found.body = newText
      hit.found.edited = true
      if (mentions && mentions.length > 0) hit.found.mentions = mentions
      emittedUpdated.emit({ ...hit.found })
    },

    async markRead(chatId) {
      const target = chats.find((item) => item.id === chatId)
      if (target) target.unread = 0
      emittedUnread.emit({ chatId, count: 0 })
    },

    async markUnread(chatId) {
      const target = chats.find((item) => item.id === chatId)
      if (target) target.unread = 1
      emittedUnread.emit({ chatId, count: 1 })
    },

    async setPinned(chatId, pinned) {
      const target = chats.find((item) => item.id === chatId)
      if (target) target.pinned = pinned
    },

    async setMuted(chatId, muted) {
      const target = chats.find((item) => item.id === chatId)
      if (target) target.muted = muted
    },

    async setArchived(chatId, archived) {
      const target = chats.find((item) => item.id === chatId)
      if (target) target.archived = archived
    },

    async clearChat(chatId, keepStarred = true) {
      const list = messages.get(chatId) ?? []
      messages.set(chatId, keepStarred ? list.filter((m) => m.star) : [])
    },

    async deleteChat(chatId) {
      const idx = chats.findIndex((item) => item.id === chatId)
      if (idx >= 0) chats.splice(idx, 1)
      messages.delete(chatId)
    },

    async searchMessages(query, chatId) {
      const term = query.trim().toLowerCase()
      if (!term) return []
      const results: Message[] = []
      for (const [cid, list] of messages.entries()) {
        if (chatId && cid !== chatId) continue
        for (const msg of list) {
          if (!msg.system && !msg.deleted && msg.body.toLowerCase().includes(term)) {
            results.push(msg)
          }
        }
      }
      results.sort((a, b) => b.timestamp - a.timestamp)
      return results.slice(0, 50)
    },

    async listStarredMessages() {
      const results: Message[] = []
      for (const list of messages.values()) {
        for (const msg of list) {
          if (msg.star && !msg.system && !msg.deleted) results.push(msg)
        }
      }
      results.sort((a, b) => b.timestamp - a.timestamp)
      return results.slice(0, 100)
    },

    async downloadMedia(messageId) {
      for (const list of messages.values()) {
        const found = list.find((item) => item.id === messageId)
        if (found && (found.type === 'ptt' || found.type === 'audio')) {
          return silentWavDataUri()
        }
      }
      return mockImage
    },

    async sendReaction(messageId, reaction) {
      const hit = findMessage(messageId)
      if (!hit) return
      const mineId = 'me@c.us'
      const text = reaction || ''
      // My reaction is one actor entry: switching/removing it never touches
      // the other actors grouped on the same message.
      const groups = (hit.found.reactions ?? []).map((group) => ({
        emoji: group.emoji,
        count: group.count,
        actors: group.actors.filter((actor) => actor !== mineId),
        mine: false,
      }))
      if (text) {
        const own = groups.find((group) => group.emoji === text)
        if (own) own.actors.push(mineId)
        else groups.push({ emoji: text, count: 1, actors: [mineId], mine: true })
      }
      hit.found.reactions = groups
        .filter((group) => group.actors.length > 0)
        .map((group) => ({
          emoji: group.emoji,
          count: group.actors.length,
          actors: group.actors,
          mine: group.actors.includes(mineId),
        }))
      if (hit.found.reactions.length === 0) hit.found.reactions = undefined
      emittedReaction.emit({
        chatId: hit.chatId,
        messageId,
        reaction: text,
        sender: mineId,
        mine: true,
      })
    },

    async deleteMessage(chatId, messageId, _revoke: boolean) {
      // revoke is ignored locally: the mock drops the message either way.
      const hit = findMessage(messageId)
      const targetChatId = hit?.chatId ?? chatId
      const list = messages.get(targetChatId)
      if (list) messages.set(targetChatId, list.filter((item) => item.id !== messageId))
    },

    async starMessage(messageId, star) {
      const hit = findMessage(messageId)
      if (hit) hit.found.star = star
    },

    async markPlayed(messageId) {
      const hit = findMessage(messageId)
      if (hit) hit.found.played = true
    },

    async forwardMessage(messageId, toChatId) {
      const hit = findMessage(messageId)
      if (!hit) throw new Error('Message not found')
      const target = messages.get(toChatId) ?? []
      messages.set(toChatId, [
        ...target,
        {
          ...hit.found,
          id: `mock-forward-${Date.now()}`,
          chatId: toChatId,
          timestamp: Date.now(),
          fromMe: true,
          author: undefined,
          authorName: undefined,
          quoted: undefined,
          reactions: undefined,
          star: undefined,
          pinned: undefined,
        },
      ])
    },

    async pinMessage(messageId, pinned) {
      const hit = findMessage(messageId)
      if (hit) hit.found.pinned = pinned
    },

    async reportMessage() {
      /* mock: reports are accepted without side effects */
    },

    async getMessageInfo(messageId) {
      const hit = findMessage(messageId)
      if (!hit) {
        return { deliveredAt: null, readAt: null, playedAt: null, participants: [] }
      }
      const { found } = hit
      const isGroupChat = found.chatId.endsWith('@g.us')
      const participantId = isGroupChat ? (found.author ?? found.chatId) : found.chatId
      const participantName =
        (!isGroupChat ? chats.find((item) => item.id === found.chatId)?.name : undefined) ??
        found.authorName ??
        participantId.split('@')[0]
      const participant = {
        id: participantId,
        name: participantName,
        deliveredAt: Math.min(found.timestamp + 1000, Date.now()),
        readAt: Math.min(found.timestamp + 5000, Date.now()),
        playedAt:
          found.type === 'ptt' || found.type === 'audio'
            ? Math.min(found.timestamp + 65_000, Date.now())
            : null,
      }
      return {
        deliveredAt: participant.deliveredAt,
        readAt: participant.readAt,
        playedAt: participant.playedAt,
        participants: [participant],
      }
    },

    async listBlocked() {
      return [...blockedIds].map((id) => ({
        id,
        name: chats.find((item) => item.id === id)?.name ?? id.split('@')[0],
      }))
    },

    async isBlocked(chatId) {
      return blockedIds.has(chatId)
    },

    async blockContact(id) {
      blockedIds.add(id)
    },

    async unblockContact(id) {
      blockedIds.delete(id)
    },

    async leaveGroup(chatId) {
      const target = chats.find((item) => item.id === chatId)
      if (target) target.readOnly = 'left'
    },

    async addGroupParticipants(chatId, participantIds) {
      const list = getMockParticipants(chatId)
      for (const id of participantIds) {
        if (list.some((part) => part.id === id)) continue
        const found = chats.find((c) => c.id === id)
        list.push({ id, name: found?.name ?? id.split('@')[0], isAdmin: false, isMe: false })
      }
    },

    async removeGroupParticipants(chatId, participantIds) {
      const remove = new Set(participantIds)
      groupParticipants.set(
        chatId,
        getMockParticipants(chatId).filter((part) => !remove.has(part.id)),
      )
    },

    async promoteGroupParticipants(chatId, participantIds) {
      const targets = new Set(participantIds)
      for (const part of getMockParticipants(chatId)) {
        if (targets.has(part.id)) part.isAdmin = true
      }
    },

    async demoteGroupParticipants(chatId, participantIds) {
      const targets = new Set(participantIds)
      for (const part of getMockParticipants(chatId)) {
        if (targets.has(part.id)) part.isAdmin = false
      }
    },

    async setGroupProperty(chatId, property, value) {
      const current = groupProperties.get(chatId) ?? { restrict: false, announce: false }
      current[property === 'announcement' ? 'announce' : 'restrict'] = value
      groupProperties.set(chatId, current)
    },

    async createGroup(name, participantIds) {
      const id = `mock-group-${Date.now()}@g.us`
      chats.unshift(
        chat({
          id,
          name: name.trim(),
          isGroup: true,
          participants: participantIds.length + 1,
          timestamp: Date.now(),
          preview: 'Group created',
        }),
      )
      return { id, name: name.trim() }
    },

    async getGroupInviteLink(chatId) {
      return `https://chat.whatsapp.com/mock-${chatId.split('@')[0]}`
    },

    async revokeGroupInviteLink(chatId) {
      return `https://chat.whatsapp.com/mock-new-${chatId.split('@')[0]}-${Date.now().toString(36)}`
    },

    async setDisappearingMessages() {
      /* mock no-op */
    },

    async sendFile(chatId, file, caption, options) {
      const type = options?.asDocument
        ? 'document'
        : file.type.startsWith('image/')
          ? 'image'
          : file.type.startsWith('video/')
            ? 'video'
            : file.type.startsWith('audio/')
              ? 'audio'
              : 'document'
      const viewOnce = !!options?.viewOnce && (type === 'image' || type === 'video')
      const created = message({
        chatId,
        body: viewOnce
          ? "You sent a view once message. It can only be opened on the recipient's phone."
          : caption?.trim() || (type === 'image' ? 'Photo' : type === 'video' ? 'Video' : 'Document'),
        timestamp: Date.now(),
        fromMe: true,
        ack: 2,
        system: viewOnce,
        type,
        ...(viewOnce ? { viewOnce: true } : {}),
      })
      const list = messages.get(chatId) ?? []
      messages.set(chatId, [...list, created])
      emittedMessage.emit(created)
      return created
    },

    async sendSticker(chatId, blob) {
      // Sent stickers are tracked as local recents by the Composer.
      const created = message({
        chatId,
        body: 'Sticker',
        timestamp: Date.now(),
        fromMe: true,
        ack: 2,
        type: 'sticker',
        mimetype: blob.type || 'image/webp',
      })
      const list = messages.get(chatId) ?? []
      messages.set(chatId, [...list, created])
      emittedMessage.emit(created)
      return created
    },

    async sendAudio(chatId, _blob, options) {
      const viewOnce = !!options?.viewOnce
      const created = message({
        chatId,
        body: viewOnce
          ? "You sent a view once message. It can only be opened on the recipient's phone."
          : 'Voice message',
        timestamp: Date.now(),
        fromMe: true,
        ack: 2,
        system: viewOnce,
        type: 'ptt',
        ...(viewOnce ? { viewOnce: true } : {}),
      })
      const list = messages.get(chatId) ?? []
      messages.set(chatId, [...list, created])
      emittedMessage.emit(created)
      return created
    },

    async sendPoll(chatId, name, options, selectableCount = 1) {
      const created = message({
        chatId,
        body: name,
        timestamp: Date.now(),
        fromMe: true,
        ack: 2,
        type: 'poll_creation',
        poll: {
          name,
          options: options.map((opt) => ({ name: opt, votes: 0 })),
          selectableCount,
        },
      })
      const list = messages.get(chatId) ?? []
      messages.set(chatId, [...list, created])
      emittedMessage.emit(created)
      return created
    },

    async getCalls() {
      return [
        {
          id: 'call-1',
          chatId: '5511998877665@c.us',
          chatName: 'Camila Duarte',
          timestamp: now - 2 * HOUR,
          duration: 754,
          video: true,
          fromMe: true,
          outcome: 'Completed',
          participants: [
            { id: '5511933334444@c.us', name: 'Você', isAdmin: false },
            { id: '5511998877665@c.us', name: 'Camila Duarte', isAdmin: false },
          ],
          creatorId: '5511933334444@c.us',
          creatorName: 'Você',
          isGroup: false,
        },
        {
          id: 'call-2',
          chatId: '5511987654321@c.us',
          chatName: 'Bruno Lima',
          timestamp: now - DAY,
          duration: 320,
          video: false,
          fromMe: false,
          outcome: 'Completed',
          participants: [{ id: '5511987654321@c.us', name: 'Bruno Lima', isAdmin: false }],
          creatorId: '5511987654321@c.us',
          creatorName: 'Bruno Lima',
          isGroup: false,
        },
        {
          id: 'call-3',
          chatId: '5511976543210@c.us',
          chatName: 'Ana Beatriz',
          timestamp: now - 2 * DAY,
          duration: 0,
          video: false,
          fromMe: false,
          outcome: 'Missed',
          participants: [{ id: '5511976543210@c.us', name: 'Ana Beatriz', isAdmin: false }],
          creatorId: '5511976543210@c.us',
          creatorName: 'Ana Beatriz',
          isGroup: false,
        },
      ]
    },

    async startCall() {
      /* mock: resolves without calling */
    },

    async listStatuses() {
      return [...mockStatuses].sort((a, b) => b.timestamp - a.timestamp)
    },

    async getStatusDetail(chatId) {
      if (chatId === 'me') {
        const own = ownStatusItems()
        return own.length > 0 ? own.map((item) => ({ ...item })) : null
      }
      const items = mockStatusItems.get(chatId)
      return items ? items.map((item) => ({ ...item })) : null
    },

    async markStatusSeen(chatId, itemId?) {
      const items =
        chatId === 'me' ? ownStatusItems() : (mockStatusItems.get(chatId) ?? [])
      if (itemId !== undefined) {
        if (!itemId || !items.some((item) => item.id === itemId)) {
          throw new Error(`unknown status item ${itemId}`)
        }
        seenStatusItems.add(itemId)
      } else {
        if (items.length === 0) {
          throw new Error(`no seen status items for ${chatId}`)
        }
        for (const item of items) seenStatusItems.add(item.id)
      }
      const entry = mockStatuses.find((item) => item.chatId === chatId)
      if (entry && items.length > 0 && items.every((item) => seenStatusItems.has(item.id))) {
        entry.unread = false
      }
    },

    async sendTextStatus(text) {
      lastTextStatus = text
      lastTextStatusAt = Date.now()
    },

    async sendMediaStatus(_file, caption) {
      lastTextStatus = caption?.trim() || 'Media status'
      lastTextStatusAt = Date.now()
    },

    async deleteStatus() {
      lastTextStatus = ''
    },

    async listNewsletters() {
      return [...mockNewsletters].sort((a, b) => b.timestamp - a.timestamp)
    },

    async searchNewslettersPage(query, options) {
      return mockNewsletterPage(query, options)
    },

    async searchNewsletters(query, options) {
      return mockNewsletterPage(query, options).hits
    },

    async followNewsletter(id) {
      if (!mockNewsletters.some((item) => item.id === id)) {
        const hit = mockNewsletterHits.find((item) => item.id === id)
        mockNewsletters.push(
          hit
            ? chat({
                id: hit.id,
                name: hit.name,
                timestamp: Date.now(),
                preview: hit.description,
                description: hit.description,
                subscribers: hit.subscribers,
                verified: hit.verified,
              })
            : chat({ id, name: id.split('@')[0], timestamp: Date.now() }),
        )
      }
      return true
    },

    async unfollowNewsletter(id) {
      const index = mockNewsletters.findIndex((item) => item.id === id)
      if (index >= 0) mockNewsletters.splice(index, 1)
    },

    async createNewsletter(input) {
      const name = input?.name?.trim() ?? ''
      if (!name) throw new Error('WPP.newsletter.create requires a name')
      const description = input.description ?? ''
      const id = freshId('@newsletter')
      mockNewsletters.push(
        chat({
          id,
          name,
          timestamp: Date.now(),
          preview: description,
          description,
          subscribers: 0,
          verified: false,
        }),
      )
      mockNewsletterHits.push({
        id,
        name,
        description,
        subscribers: 0,
        picture: '',
        verified: false,
        handle: null,
      })
      return { id }
    },

    async createCommunity(input) {
      const name = input?.name?.trim() ?? ''
      if (!name) throw new Error('WPP.community.create requires a name')
      const description = input.description ?? ''
      const id = freshId('@g.us')
      mockCommunities.push(
        chat({
          id,
          name,
          isGroup: true,
          timestamp: Date.now(),
          preview: description,
          description,
        }),
      )
      const seenSubgroups = new Set<string>()
      const subgroups: Chat[] = []
      for (const subgroupId of input.subgroupIds ?? []) {
        if (!subgroupId || seenSubgroups.has(subgroupId)) continue
        seenSubgroups.add(subgroupId)
        const existing = chats.find((item) => item.id === subgroupId)
        subgroups.push(
          existing
            ? { ...existing, joined: true }
            : chat({
                id: subgroupId,
                name: subgroupId.split('@')[0],
                isGroup: true,
                joined: true,
              }),
        )
      }
      mockCommunitySubgroups.set(id, subgroups)
      return { id }
    },

    async listCommunities() {
      return [...mockCommunities].sort((a, b) => b.timestamp - a.timestamp)
    },

    async getCommunitySubgroups(communityId) {
      const recorded = communityId ? mockCommunitySubgroups.get(communityId) : undefined
      if (recorded) return recorded.map((item) => ({ ...item }))
      return chats
        .filter((item) => item.isGroup)
        .map((item) => ({ ...item, joined: true }))
    },

    async getProfile() {
      return { ...mockProfile }
    },

    async setProfileName(name) {
      mockProfile.name = name
    },

    async setProfileAbout(text) {
      mockProfile.about = text
    },

    async setProfilePicture() {
      /* mock: resolves without storing */
    },

    async getPrivacyList() {
      return []
    },

    async getPrivacy() {
      return { ...mockPrivacy }
    },

    async setPrivacy(key, value, _list?: string[]) {
      // The mock has no exception-list getter in the WaClient contract, so the
      // list is accepted (and ignored) while the value itself is stored.
      void _list
      mockPrivacy[key] = value
    },

    async listContacts() {
      const fromChats = chats.map((item) => ({ id: item.id, name: item.name }))
      const extras = [
        { id: '13135550002@c.us', name: 'Meta AI' },
        { id: '5511912345678@c.us', name: 'Rafael Souza' },
      ]
      const byId = new Map<string, { id: string; name: string }>()
      for (const contact of [...fromChats, ...extras]) byId.set(contact.id, contact)
      return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    },

    async resolveWid(digits) {
      const cleaned = digits.replace(/\D/g, '')
      if (cleaned.length < 10) return null
      const withCountry =
        cleaned.length === 10 || cleaned.length === 11 ? `55${cleaned}` : cleaned
      return `${withCountry}@c.us`
    },

    async findMetaAi() {
      return chat({ id: '13135550002@c.us', name: 'Meta AI' })
    },

    async listNativeFavoriteStickers() {
      // The preview has no native favorites; local IndexedDB ones still show.
      return []
    },

    async listRecentStickers() {
      return mockRecent.map((item) => ({ ...item }))
    },

    async removeRecentSticker(id: string) {
      const index = mockRecent.findIndex((item) => item.id === id)
      if (index < 0) return false
      mockRecent.splice(index, 1)
      return true
    },

    async getChatInfo(chatId) {
      const found = chats.find((item) => item.id === chatId)
      if (found?.isGroup) {
        const props = groupProperties.get(chatId) ?? { restrict: false, announce: false }
        const parts = getMockParticipants(chatId).map((p) => ({ ...p }))
        return {
          description: found.description || 'Grupo de conversa do preview',
          creatorName: 'Camila Duarte',
          createdAt: Date.now() - 200 * DAY,
          restrict: props.restrict,
          announce: props.announce,
          isAdmin: parts.some((p) => p.isMe && p.isAdmin),
          participants: parts,
        }
      }
      return { about: 'Disponível no preview', blocked: blockedIds.has(chatId) }
    },

    async getChatMedia(chatId) {
      const mediaTypes = new Set(['image', 'video', 'ptt', 'audio', 'document'])
      return (messages.get(chatId) ?? []).filter((message) => mediaTypes.has(message.type))
    },

    async setGroupInfo(chatId, patch) {
      const target = chats.find((item) => item.id === chatId)
      if (!target) throw new Error('Chat not found')
      if (patch.subject !== undefined) target.name = patch.subject
      if (patch.description !== undefined) target.description = patch.description
      if (patch.picture) pictures.set(chatId, patch.picture)
    },

    async setContactName(chatId, name) {
      const target = chats.find((item) => item.id === chatId)
      if (!target) throw new Error('Chat not found')
      target.name = name.trim()
    },

    async avatar(chatId) {
      const custom = pictures.get(chatId)
      if (custom) return custom
      const found = chats.find((item) => item.id === chatId)
      let label = found?.name ?? ''
      if (!label) {
        for (const list of messages.values()) {
          const author = list.find((item) => item.author === chatId && item.authorName)
          if (author?.authorName) {
            label = author.authorName
            break
          }
        }
      }
      // Unknown ids keep the initials fallback of the Avatar component.
      if (!label) return null
      const parts = label.trim().split(/\s+/).filter(Boolean)
      const initials =
        parts.length > 1
          ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
          : label.slice(0, 2).toUpperCase()
      let hash = 0
      for (let i = 0; i < chatId.length; i += 1) hash = (hash * 31 + chatId.charCodeAt(i)) >>> 0
      const colors = ['#6366f1', '#0ea5e9', '#f59e0b', '#ec4899', '#10b981', '#8b5cf6']
      const color = colors[hash % colors.length]
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">` +
        `<rect width="96" height="96" fill="${color}"/>` +
        `<text x="48" y="60" font-family="sans-serif" font-size="34" font-weight="600" fill="rgba(255,255,255,0.92)" text-anchor="middle">${initials}</text></svg>`
      return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
    },

    setActiveChat() {
      /* noop */
    },

    isOnline() {
      return true
    },

    events: {
      message(handler) {
        return emittedMessage.on(handler)
      },
      ack(handler) {
        return emittedAck.on(({ chatId, ids, ack }) => handler(chatId, ids, ack))
      },
      presence(handler) {
        return emittedPresence.on(({ chatId, online, typing }) =>
          handler(chatId, online, typing),
        )
      },
      reaction(handler) {
        return emittedReaction.on(({ chatId, messageId, reaction, sender, mine }) =>
          handler(chatId, messageId, reaction, sender, mine),
        )
      },
      unread(handler) {
        return emittedUnread.on(({ chatId, count }) => handler(chatId, count))
      },
      deleted() {
        return () => {}
      },
      recovered() {
        return () => {}
      },
      updated(handler) {
        return emittedUpdated.on(handler)
      },
      chat() {
        return () => {}
      },
      nativeOpen() {
        return () => {}
      },
      connection(handler) {
        handler(true)
        return () => {}
      },
    },
  }
}
