import { messageStub, mergeMessage, sortChats } from './types'
import { sendNativeSoundSticker } from '../lib/soundSticker'
import { t } from '../lib/i18n'
import {
  getStickerAudio,
  lookupSentStickerAudioHash,
  rememberSentStickerAudioMsg,
  saveStickerAudio,
} from '../lib/stickerFavorites'
import {
  DELETED_TTL_MS,
  MAX_CACHED_ITEMS,
  MAX_CACHED_URL_BYTES,
  deletedKey,
  loadDeletedCache,
  saveDeletedCache,
} from '../lib/deletedCache'
import type { CachedDeleted } from '../lib/deletedCache'
import type {
  CallOutcome,
  CallParticipant,
  CallRecord,
  Chat,
  ChatInfo,
  InteractiveButton,
  InteractiveData,
  Me,
  Message,
  NewsletterSearchOptions,
  NewsletterSearchPage,
  StickerItem,
  StatusEntry,
  StatusItem,
  WaClient,
} from './types'

const wpp = () => window.WPP

type Presence = { online: boolean; typing: boolean }

function serialized(value: any): string {
  try {
    if (!value) return ''
    if (typeof value === 'string') return value
    if (value._serialized) return value._serialized
    if (typeof value.toString === 'function') {
      const text = value.toString()
      if (text && text !== '[object Object]') return text
    }
  } catch {
    /* ignore */
  }
  return ''
}

function typeLabel(type?: string) {
  switch (type) {
    case 'image':
      return 'Photo'
    case 'video':
      return 'Video'
    case 'ptt':
    case 'audio':
      return 'Voice message'
    case 'document':
      return 'Document'
    case 'sticker':
      return 'Sticker'
    case 'location':
      return 'Location'
    case 'vcard':
    case 'multi_vcard':
      return 'Contact'
    case 'poll_creation':
      return 'Poll'
    case 'interactive':
    case 'buttons':
    case 'list':
    case 'template':
      return 'Interactive message'
    case 'revoked':
      return 'Deleted message'
    case 'reaction':
      return 'Reaction'
    default:
      return ''
  }
}

// WhatsApp puts media payloads in `body` and the visible text in `caption`.
// Decide by type, never by guessing whether text "looks like" base64.
const MEDIA_TYPES = new Set(['image', 'video', 'ptt', 'audio', 'document', 'sticker'])

// WhatsApp statuses live for 24h after posting; used only when no explicit
// expireTs is available to judge an item/model expired.
const STATUS_TTL_MS = 24 * 60 * 60 * 1000

function cleanBody(value: any): string {
  // Only real strings are ever text candidates: objects/arrays must never
  // coerce into "[object Object]" and win a slot.
  if (typeof value !== 'string') return ''
  const body = value.trim()
  if (!body || body.startsWith('data:')) return ''
  return body
}

function stripMarkdownLite(text: string): string {
  // Per-line cleanup first (table separator rows, blockquote/list markers,
  // table cells), then the inline markers, once over the joined text.
  const lines: string[] = []
  for (const rawLine of text.split('\n')) {
    // Table separator (`|---|---|`, `--- | :---:`) and thematic breaks
    // (`---`, `***`) carry no text: drop the line entirely.
    if (/^\s*\|?[\s|:\-]+$/.test(rawLine) && rawLine.includes('-') && rawLine.includes('|')) continue
    if (/^\s*(?:[-*_]\s*){3,}$/.test(rawLine)) continue
    let line = rawLine
      .replace(/^\s{0,3}(?:>\s?)+/, '')
      .replace(/^\s*(?:[-*+•]\s+|\d{1,3}[.)]\s+)/, '')
    if (line.includes('|')) {
      // Table row: cells joined with ' · ', outer pipes dropped.
      line = line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim())
        .join(' · ')
    }
    lines.push(line)
  }
  return lines
    .join('\n')
    // Fenced blocks first: the fence line (including any language tag) is
    // dropped, only the code itself stays as plain text.
    .replace(/```[^\n`]*\n([\s\S]*?)(?:```|$)/g, '$1')
    .replace(/~~~[^\n~]*\n([\s\S]*?)(?:~~~|$)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\b_([^_\n]+)_\b/g, '$1')
    .replace(/~~([^~\n]+)~~/g, '$1')
    .replace(/(^|\n)#{1,6}\s+/g, '$1')
    // Keep the URL visible, tolerating one level of nested parentheses in it.
    .replace(/\[([^\]]+)\]\(((?:[^()]|\([^()]*\))*)\)/g, '$1 ($2)')
    .replace(/`{1,3}([^`]*)`{1,3}/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// Meta AI answers arrive as `rich_response` models. wa-js passes the raw
// WhatsApp model through, and the visible text is not reliably in `body`:
// it can live under richResponse/payload/content fields. Single bounded
// walk over every value, in order; strings are ranked by the key they sit
// under (body/content/text/response > message > title/subtitle) and the
// result joins every deduplicated candidate of the best non-empty tier.
function richTextOf(raw: any): string {
  if (!raw || typeof raw !== 'object') return ''
  // Metadata subtrees never carry visible text: skip them entirely instead
  // of walking into them looking for a nested body/content string.
  const METADATA_KEYS = new Set(['id', 'url', 'type', 'mimetype', 'thumbnail', 'mediaKey'])
  const tierOfKey = (key: string | undefined): number => {
    if (key !== undefined && METADATA_KEYS.has(key)) return -1
    if (key === 'body' || key === 'content' || key === 'text' || key === 'response') return 0
    if (key === 'message') return 1
    if (key === 'title' || key === 'subtitle') return 2
    // A bare string hanging off a container key is a last resort candidate;
    // strings under any other key (id, type, ...) are not text at all.
    if (
      key === 'richResponse' ||
      key === 'rich_response' ||
      key === 'payload' ||
      key === 'data' ||
      key === 'value'
    ) {
      return 3
    }
    return -1
  }
  const candidates: { tier: number; text: string }[] = []
  const seen = new Set<any>()
  let budget = 500
  const walk = (value: any, depth: number, key: string | undefined) => {
    if (depth > 6 || value == null || budget-- <= 0) return
    if (typeof value === 'string') {
      const tier = tierOfKey(key)
      if (tier < 0) return
      const cleaned = cleanBody(value)
      if (cleaned.length >= 1) candidates.push({ tier, text: cleaned })
      return
    }
    if (typeof value !== 'object' || seen.has(value)) return
    seen.add(value)
    // Normalize Backbone/Wid-style models on entry so their internal
    // properties never pollute the walk; both the model and its normalized
    // form are marked seen, so a shared reference is walked only once.
    let normalized: any = value
    try {
      normalized = value.toJSON?.() ?? value.attributes ?? value
    } catch {
      normalized = value
    }
    if (typeof normalized === 'string') {
      walk(normalized, depth, key)
      return
    }
    if (normalized !== value) {
      if (!normalized || typeof normalized !== 'object' || seen.has(normalized)) return
      seen.add(normalized)
      value = normalized
    }
    if (Array.isArray(value)) {
      // Elements inherit the key the array sits under.
      for (const item of Object.values(value)) walk(item, depth + 1, key)
      return
    }
    for (const [childKey, child] of Object.entries(value)) {
      if (METADATA_KEYS.has(childKey)) continue
      walk(child, depth + 1, childKey)
    }
  }
  walk(raw, 0, undefined)
  for (let tier = 0; tier <= 3; tier += 1) {
    const texts: string[] = []
    const deduped = new Set<string>()
    for (const candidate of candidates) {
      const dedupKey = candidate.text.trim().toLowerCase()
      if (candidate.tier !== tier || deduped.has(dedupKey)) continue
      deduped.add(dedupKey)
      texts.push(candidate.text)
    }
    if (texts.length > 0) return stripMarkdownLite(texts.join('\n\n'))
  }
  return ''
}

function textOf(raw: any): string {
  if (!raw) return ''
  if (MEDIA_TYPES.has(raw.type)) return cleanBody(raw.caption)
  if (raw.type === 'rich_response' || raw.richResponse || raw.rich_response) {
    return richTextOf(raw)
  }
  const read = (key: string) => raw?.[key] ?? modelGet(raw, key)
  // Business "interactive"/template messages carry a JPEG/PNG thumbnail in
  // `body` (base64 signature /9j/ or iVBORw0KGgo) and the text in `caption`,
  // `interactiveHeader.title`, `title`, `footer`, or `list.description`.
  const body = cleanBody(read('body'))
  const thumbnail = body.length > 200 && /^(\/9j\/|iVBORw0KGgo)/.test(body) && !/\s/.test(body)
  const list = read('list')
  const header = read('interactiveHeader')
  const buttonsResponse = read('buttonsResponse')
  const listResponse = read('listResponse')
  return (
    (thumbnail ? '' : body) ||
    cleanBody(read('caption')) ||
    cleanBody(list?.description) ||
    cleanBody(list?.title) ||
    cleanBody(header?.title) ||
    cleanBody(read('title')) ||
    cleanBody(read('footer')) ||
    cleanBody(read('selectedDisplayText')) ||
    cleanBody(buttonsResponse?.selectedDisplayText) ||
    cleanBody(listResponse?.title)
  )
}

function cleanName(value: any): string {
  return (value ?? '')
    .toString()
    .replace(/[‎‏‪-‮⁦-⁩]/g, '')
    .trim()
}

// Backbone-style models expose fields both as properties and via .get().
function modelGet(model: any, key: string): any {
  if (!model || typeof model !== 'object') return undefined
  try {
    if (typeof model.get === 'function') {
      const value = model.get(key)
      if (value !== undefined) return value
    }
  } catch {
    /* ignore */
  }
  return model[key]
}

// WhatsApp collections (groups metadata participants, sticker stores, ...)
// materialize as a Backbone collection, a plain array, or a `.models` bag.
function extractModels(collection: any): any[] {
  if (!collection) return []
  try {
    if (typeof collection.getModelsArray === 'function') {
      const models = collection.getModelsArray()
      if (Array.isArray(models)) return models
    }
  } catch {
    /* ignore */
  }
  try {
    if (Array.isArray(collection)) return collection
    if (Array.isArray(collection.models)) return collection.models
    if (collection.models && typeof collection.models === 'object') {
      return Object.values(collection.models)
    }
    if (typeof collection.toArray === 'function') {
      const models = collection.toArray()
      if (Array.isArray(models)) return models
    }
    if (typeof collection.map === 'function') return collection.map((m: any) => m)
    if (typeof collection[Symbol.iterator] === 'function') return [...collection]
  } catch {
    /* ignore */
  }
  return []
}

// Metadata models may only materialize after ensureGroup/chat.get, and some
// getters throw while unloaded: every field read here is best-effort.
function metaString(source: any, keys: string[]): string | undefined {
  if (!source || typeof source !== 'object') return undefined
  for (const key of keys) {
    try {
      const text = cleanBody(modelGet(source, key))
      if (text) return text
    } catch {
      /* try the next field name */
    }
  }
  return undefined
}

function metaNumber(source: any, keys: string[]): number | undefined {
  if (!source || typeof source !== 'object') return undefined
  for (const key of keys) {
    try {
      const value = modelGet(source, key)
      if (typeof value === 'number' && Number.isFinite(value)) return value
      if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim())
    } catch {
      /* try the next field name */
    }
  }
  return undefined
}

function metaVerified(source: any): boolean | undefined {
  if (!source || typeof source !== 'object') return undefined
  for (const key of ['verified', 'isVerified', 'verification']) {
    try {
      const value = modelGet(source, key)
      if (typeof value === 'boolean') return value
      if (typeof value === 'number' && Number.isFinite(value)) return value !== 0
      if (typeof value === 'string') {
        const text = value.trim().toLowerCase()
        if (text.includes('unverif') || text === 'false') return false
        if (text.includes('verif') || text === 'true') return true
      }
    } catch {
      /* try the next field name */
    }
  }
  return undefined
}

// wa-js follow distinguishes failures by exact WPPError.code (verified in
// the bundle): newsletter_follower_limit (mex status 419),
// newsletter_closed (405) and newsletter_geosuspended (451). Everything
// else arrives as newsletter_follow_failed / newsletter_unfollow_failed
// (inner mex message embedded) or invalid_newsletter_id, and unfollow has
// no specific codes at all. Map only the exact codes - never keyword-scan
// the generic messages, which would guess reasons WhatsApp never stated -
// and let everything else surface unchanged.
function newsletterActionError(error: any, fallback: string): Error {
  const asError = (): Error => (error instanceof Error ? error : new Error(fallback))
  const byStatus = (status: number): Error | undefined => {
    switch (status) {
      case 419:
        return new Error('This channel has reached the follower limit')
      case 405:
        return new Error('This channel is closed to new followers')
      case 451:
        return new Error('This channel is not available in your country')
      default:
        return undefined
    }
  }
  const code = typeof error?.code === 'string' ? error.code : ''
  switch (code) {
    case 'newsletter_follower_limit':
      return new Error('This channel has reached the follower limit')
    case 'newsletter_closed':
      return new Error('This channel is closed to new followers')
    case 'newsletter_geosuspended':
      return new Error('This channel is not available in your country')
    case '':
      break
    default:
      // newsletter_*_failed, invalid_newsletter_id and any other coded
      // error: not distinguishable into limit/closed/geo, pass through.
      return asError()
  }
  // No code at all (unwrapped mex error): only an exact status match
  // distinguishes the reason, on the error itself or its nested cause.
  for (const candidate of [error?.status, error?.error?.status]) {
    const status =
      typeof candidate === 'number'
        ? candidate
        : typeof candidate === 'string' && /^\d+$/.test(candidate.trim())
          ? Number(candidate.trim())
          : NaN
    const mapped = Number.isInteger(status) ? byStatus(status) : undefined
    if (mapped) return mapped
  }
  return asError()
}

// Strips the `:device` suffix from the user part ("5511...:12@c.us" -> "5511...@c.us").
function normWid(value: any): string {
  const text = serialized(value)
  if (!text) return ''
  const at = text.indexOf('@')
  if (at === -1) return text.split(':')[0]
  return `${text.slice(0, at).split(':')[0]}${text.slice(at)}`
}

function isEmptyOutcome(value: any): boolean {
  // 0 (Invalid) is a real outcome here, never treat it as empty.
  return value === undefined || value === null || value === ''
}

// wa-js writes VOIP_CALL_ENUMS numbers (0 Invalid, 1 Canceled, 2 Missed,
// 3 Unavailable, 4 Rejected, 5 Connected, 6 AcceptedElsewhere, 7 Failed,
// 8 ConnectedLonely) or string forms of the same; both normalize onto the
// canonical CallOutcome union.
function normalizeCallOutcome(raw: any): CallOutcome | undefined {
  // 0 (Invalid) is a present value, never skipped by truthiness: it lands
  // here and maps to undefined on purpose (no canonical outcome for it).
  if (isEmptyOutcome(raw)) return undefined
  const byNumber: Record<number, CallOutcome> = {
    // 0 Invalid -> undefined (absent on purpose, not 'Failed').
    1: 'Canceled',
    2: 'Missed',
    3: 'Unavailable',
    4: 'Rejected',
    5: 'Completed',
    6: 'AcceptedElsewhere',
    7: 'Failed',
    8: 'Completed',
  }
  if (typeof raw === 'number') return byNumber[raw]
  if (typeof raw !== 'string') return undefined
  if (/^\d+$/.test(raw.trim())) return byNumber[Number(raw.trim())]
  const key = raw.trim().toLowerCase().replace(/[_\s-]+/g, '')
  switch (key) {
    case 'missed':
      return 'Missed'
    case 'rejected':
    case 'declined':
      return 'Rejected'
    case 'canceled':
    case 'cancelled':
      return 'Canceled'
    case 'busy':
      // No 'Busy' in the canonical union: a busy endpoint never answered,
      // so it folds into 'Unavailable' rather than an active rejection.
      return 'Unavailable'
    case 'connected':
    case 'connectedlonely':
    case 'completed':
      return 'Completed'
    case 'unavailable':
      return 'Unavailable'
    case 'failed':
      return 'Failed'
    case 'invalid':
      return undefined
    case 'acceptedelsewhere':
      return 'AcceptedElsewhere'
    default:
      return undefined
  }
}

const SYSTEM_TYPES = new Set([
  'gp2',
  'notification',
  'e2e_notification',
  'system',
  'protocol',
  'revoked',
  'call_log',
])

export function isSystemMessage(type?: string) {
  return !!type && SYSTEM_TYPES.has(type)
}

// main.tsx creates a fresh client on each mount (call screen, theme toggle).
// The window-level WA Web Plus bridge is global, so only one handler may live.
let toAngularHandler: ((event: Event) => void) | null = null

let webpPreserveHookInstalled = false
let preserveWebpStickerDepth = 0

async function isWebpBlob(blob: Blob): Promise<boolean> {
  if ((blob.type || '').toLowerCase() === 'image/webp') return true
  if (blob.size < 12) return false
  try {
    const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
    return (
      head[0] === 0x52 &&
      head[1] === 0x49 &&
      head[2] === 0x46 &&
      head[3] === 0x46 &&
      head[8] === 0x57 &&
      head[9] === 0x45 &&
      head[10] === 0x42 &&
      head[11] === 0x50
    )
  } catch {
    return false
  }
}

// WhatsApp Web's processRawSticker re-encodes static WebP stickers through a
// canvas (wa-js only preserves the original bytes for animated WebPs), giving
// every re-send a new SHA-256 filehash and duplicating it in Recent Stickers.
// Restoring res.mediaBlob for already-WebP stickers sent through sendSticker
// keeps the filehash identical so WhatsApp updates the existing recent entry.
function ensureWebpStickerPreserveHook(api: any): void {
  if (webpPreserveHookInstalled) return
  const fnRef = api?.whatsapp?.functions?.processRawSticker
  const moduleIdMap = api?.whatsapp?._moduleIdMap
  const loader = api?.loader
  let mod: any = null

  if (fnRef && moduleIdMap && typeof moduleIdMap.get === 'function') {
    const modId = moduleIdMap.get(fnRef)
    if (modId && typeof loader?.loadModule === 'function') {
      try {
        mod = loader.loadModule(modId)
      } catch {
        mod = null
      }
    }
  }

  if (!mod || typeof mod.processRawSticker !== 'function') {
    mod =
      loader?.search?.((m: any) => typeof m?.processRawSticker === 'function', false, 'processRawSticker') ??
      loader?.search?.((m: any) => typeof m?.processRawSticker === 'function', false)
  }

  if (!mod || typeof mod.processRawSticker !== 'function') return

  const original = mod.processRawSticker.bind(mod)
  const wrapped = async function (...args: any[]) {
    const res = await original(...args)
    if (preserveWebpStickerDepth > 0) {
      try {
        const input = args[0]
        const OpaqueData = api?.whatsapp?.OpaqueData
        if (
          input &&
          typeof input.type === 'function' &&
          input.type() === 'image/webp' &&
          typeof input.forceToBlob === 'function' &&
          OpaqueData &&
          typeof OpaqueData.createFromData === 'function' &&
          res &&
          typeof res === 'object'
        ) {
          const origBlob = input.forceToBlob()
          if (origBlob instanceof Blob && origBlob.size > 0) {
            res.mediaBlob = await OpaqueData.createFromData(origBlob, 'image/webp')
          }
        }
      } catch {
        /* fall back to original processRawSticker output */
      }
    }
    return res
  }

  const desc = Object.getOwnPropertyDescriptor(mod, 'processRawSticker')
  if (desc && !desc.writable && desc.configurable) {
    Object.defineProperty(mod, 'processRawSticker', {
      configurable: true,
      enumerable: desc.enumerable ?? true,
      writable: true,
      value: wrapped,
    })
  } else {
    mod.processRawSticker = wrapped
  }
  webpPreserveHookInstalled = true
}

export function createRealClient(): WaClient {
  if (toAngularHandler && typeof window !== 'undefined') {
    window.removeEventListener('toAngular', toAngularHandler)
  }
  const avatars = new Map<string, string>()
  const stickerUrls = new Map<string, string>()
  const stickerPending = new Map<string, Promise<string | null>>()
  const recentStickerModels = new Map<string, { model: any; sticker: any; store: any }>()
  const mediaUrls = new Map<string, string>()
  const mediaPending = new Map<string, Promise<string | null>>()
  const stickerAudioUrls = new Map<string, string>()
  const stickerAudioPending = new Map<string, Promise<string | null>>()
  // Deleted-message backups: data URLs recovered from the native model or
  // from WA Web Plus' saveDeletedMessage event. Kept apart from the LRU blob
  // cache because these URLs come from the page and must not be revoked.
  const recoveredMedia = new Map<string, string>()
  // Keyed by the message stub: the same deletion can arrive with different
  // id forms (lid/pn, WA Web Plus event) and must stay a single bubble.
  const recoveredMessages = new Map<string, Message>()
  const deletedCache = new Map<string, CachedDeleted>()
  const recoveredListeners = new Set<(message: Message) => void>()
  let cacheWriteTimer: number | null = null
  const chatMediaCache = new Map<string, Message[]>()
  const presence = new Map<string, Presence>()
  const presenceListeners = new Set<(chatId: string, online: boolean, typing: boolean) => void>()
  let activePresenceCleanup: (() => void) | null = null

  function notifyPresence(chatId: string, online: boolean, typing: boolean) {
    if (!chatId) return
    const targets = new Set<string>([chatId])
    try {
      const chat = chatModel(chatId)
      const canonical = serialized(chat?.id)
      if (canonical) targets.add(canonical)
      if (activeChat && normWid(activeChat) === normWid(chatId)) {
        targets.add(activeChat)
      }
    } catch {
      /* ignore alias lookup errors */
    }
    for (const id of targets) {
      presence.set(id, { online, typing })
      for (const listener of presenceListeners) listener(id, online, typing)
    }
  }

  function readPresenceModel(model: any): { chatId: string; online: boolean; typing: boolean } | null {
    if (!model || typeof model !== 'object') return null
    const chatId = serialized(model?.id ?? modelGet(model, 'id'))
    if (!chatId) return null
    const isComposing = (value: string) => value === 'composing' || value === 'recording'
    const chatstate = model?.chatstate ?? modelGet(model, 'chatstate')
    const chatstateType = String(chatstate?.type ?? modelGet(chatstate, 'type') ?? '').toLowerCase()
    const participantStates = extractModels(model?.chatstates ?? modelGet(model, 'chatstates')).map(
      (s: any) => String(s?.type ?? modelGet(s, 'type') ?? '').toLowerCase(),
    )
    const typing = isComposing(chatstateType) || participantStates.some(isComposing)
    const online = Boolean(model?.isOnline ?? modelGet(model, 'isOnline')) || typing
    return { chatId, online, typing }
  }
  // messageId -> senderId -> emoji. One entry per actor, so a reaction or
  // removal by one sender never overwrites another actor on the same message.
  const reactionCache = new Map<string, Map<string, string>>()
  // Messages already asked about via getReactions (even when the answer was
  // "no reactions"): without this marker every chat open re-asks about the
  // same newest 50 messages. Event-driven updates still land in the cache.
  const reactionSeeded = new Set<string>()
  const starred = new Map<string, boolean>()
  const names = new Map<string, string>()
  const contactFlags = new Map<string, boolean>()
  // @lid authors have no phone in their wid. The contact model carries the
  // real phone (`phoneNumber`, a `@c.us` wid); cache it so an unsaved group
  // sender can show `~Name` with the number on the right.
  const contactPhones = new Map<string, string>()
  const phonePrimed = new Set<string>()
  const knownMuted = new Map<string, boolean>()
  const tonePlayed = new Set<string>()
  // Ids last seen as ciphertext; a later decrypt counts as an arrival.
  const pendingIds = new Set<string>()
  let activeChat: string | null = null
  let localCounter = 0

  function lastOf(collection: any): any {
    if (!collection) return null
    try {
      if (typeof collection.last === 'function') return collection.last()
      if (typeof collection.at === 'function') return collection.at(collection.length - 1)
      if (typeof collection.length === 'number') return collection[collection.length - 1]
    } catch {
      /* ignore */
    }
    return null
  }

  function chatModel(chatId: string): any {
    try {
      const store = wpp()?.whatsapp?.ChatStore
      return store?.get?.(chatId) ?? null
    } catch {
      return null
    }
  }

  // contact.get is async in wa-js; names come from primeNames(), never inline.
  function contactName(wid: any): string | undefined {
    const key = serialized(wid)
    return key ? names.get(key) : undefined
  }

  async function primeNames(wids: any[]) {
    const pending = new Map<string, any>()
    for (const wid of wids) {
      const key = serialized(wid)
      if (
        key &&
        (!names.has(key) ||
          !contactFlags.has(normWid(key)) ||
          !phonePrimed.has(normWid(key))) &&
        !pending.has(key)
      ) {
        pending.set(key, wid)
      }
    }
    if (pending.size === 0) return
    await Promise.allSettled(
      [...pending.entries()].map(async ([key, wid]) => {
        try {
          const contact = await wpp()?.contact?.get?.(wid)
          const name = cleanName(contact?.name || contact?.displayName || contact?.pushname)
          if (name) names.set(key, name)
          if (contact) {
            contactFlags.set(
              normWid(key),
              contact.isMyContact === true || contact.isMyContact === 1,
            )
            phonePrimed.add(normWid(key))
            const phone =
              serialized(contact.phoneNumber) ||
              serialized(contact.pnPhoneNumber) ||
              serialized(contact.pnForLid)
            if (phone.includes('@')) contactPhones.set(normWid(key), phone)
          }
        } catch {
          /* ignore */
        }
      }),
    )
  }

  function widBase(value: string): string {
    return value.split('@')[0].split(':')[0]
  }

  function mySerializedIds(): string[] {
    const ids: string[] = []
    try {
      const api = wpp()
      for (const wid of [
        api?.conn?.getMyUserWid?.(),
        api?.conn?.getMyUserLid?.(),
        api?.conn?.getMyUserId?.(),
      ]) {
        const id = serialized(wid)
        if (id && !ids.includes(id)) ids.push(id)
      }
    } catch {
      /* ignore */
    }
    return ids
  }

  function isMineId(id: string): boolean {
    if (!id) return false
    const base = widBase(id)
    return mySerializedIds().some((mine) => widBase(mine) === base)
  }

  function setReactionEntry(messageId: string, senderId: string, emoji: string) {
    if (!messageId || !senderId) return
    let bySender = reactionCache.get(messageId)
    if (!emoji) {
      if (!bySender) return
      bySender.delete(senderId)
      if (bySender.size === 0) reactionCache.delete(messageId)
      return
    }
    if (!bySender) {
      bySender = new Map<string, string>()
      reactionCache.set(messageId, bySender)
    }
    bySender.set(senderId, emoji)
  }

  function reactionsFor(messageId: string): Message['reactions'] {
    const bySender = reactionCache.get(messageId)
    if (!bySender || bySender.size === 0) return undefined
    const myBases = new Set(mySerializedIds().map(widBase))
    const groups = new Map<string, { emoji: string; actors: string[]; mine: boolean }>()
    for (const [senderId, emoji] of bySender) {
      if (!emoji) continue
      let group = groups.get(emoji)
      if (!group) {
        group = { emoji, actors: [], mine: false }
        groups.set(emoji, group)
      }
      if (!group.actors.includes(senderId)) group.actors.push(senderId)
      if (myBases.has(widBase(senderId))) group.mine = true
    }
    if (groups.size === 0) return undefined
    return [...groups.values()].map((group) => ({
      emoji: group.emoji,
      count: group.actors.length,
      actors: group.actors,
      mine: group.mine,
    }))
  }

  function seedReactions(messageId: string, data: any) {
    if (!messageId || !data || typeof data !== 'object') return
    const senderIdOf = (sender: any): string => {
      if (!sender || typeof sender !== 'object') return serialized(sender)
      return (
        serialized(sender.senderUserJid ?? sender.sender ?? sender.author ?? sender.senderId) || ''
      )
    }
    const groups = Array.isArray(data.reactions) ? data.reactions : []
    for (const group of groups) {
      const groupEmoji = group?.aggregateEmoji || group?.reactionText || group?.emoji || ''
      const senders = Array.isArray(group?.senders) ? group.senders : []
      let sawMine = false
      for (const sender of senders) {
        const senderId = senderIdOf(sender)
        const emoji = sender?.reactionText || groupEmoji
        if (senderId && emoji) {
          setReactionEntry(messageId, senderId, emoji)
          if (isMineId(senderId)) sawMine = true
        }
      }
      if (group?.hasReactionByMe && groupEmoji && !sawMine) {
        const mineId = mySerializedIds()[0]
        if (mineId) setReactionEntry(messageId, mineId, groupEmoji)
      }
    }
    const byMe = data.reactionByMe
    if (byMe && typeof byMe === 'object') {
      const emoji = byMe.reactionText || byMe.emoji || ''
      if (emoji) {
        const senderId = senderIdOf(byMe) || mySerializedIds()[0] || ''
        if (senderId) setReactionEntry(messageId, senderId, emoji)
      }
    }
  }

  function starOf(raw: any, id: string): boolean | undefined {
    if (starred.has(id)) return starred.get(id)
    // MsgModel's canonical field is `star`; the others are defensive fallbacks.
    const value = raw?.star ?? raw?.isStarred ?? raw?.starred
    if (value === true || value === 1) return true
    if (value === false || value === 0) return false
    return undefined
  }

  // The chat list shows the last message a person would recognise; key
  // changes, protocol stubs and HD duplicates never take the preview slot.
  const PREVIEW_SKIP = new Set(['e2e_notification', 'protocol', 'notification', 'notification_template'])
  function lastPreviewable(collection: any): any {
    const models = extractModels(collection)
    for (let index = models.length - 1; index >= 0 && index >= models.length - 15; index--) {
      const model = models[index]
      if (!model || PREVIEW_SKIP.has(model.type) || hdParentKey(model)) continue
      return model
    }
    return null
  }

  function toChat(raw: any): Chat {
    const id = serialized(raw?.id)
    const fallbackLast =
      (raw?.previewMessage && typeof raw.previewMessage === 'object'
        ? raw.previewMessage
        : null) ?? raw?.lastMessage
    const last =
      lastPreviewable(raw?.msgs) ??
      (fallbackLast && !PREVIEW_SKIP.has(fallbackLast.type) ? fallbackLast : null)
    const local = presence.get(id)
    const listPreview = raw?.chatlistPreview
    const listPreviewBody =
      typeof listPreview === 'string'
        ? cleanBody(listPreview)
        : listPreview
          ? textOf(listPreview)
          : ''
    const listPreviewType = typeof listPreview === 'object' ? listPreview?.type : undefined
    const lastIsViewOnce = Boolean(last && isViewOnceMessage(last))
    const body = lastIsViewOnce ? '' : textOf(last) || listPreviewBody
    const previewAck =
      typeof last?.ack === 'number'
        ? last.ack
        : typeof listPreview?.ack === 'number'
          ? listPreview.ack
          : 0
    const lastType = last?.type ?? listPreviewType
    const lastBackupType = modelGet(last, 'backupType')
    const lastBackupText = modelGet(last, 'backupText')
    // WA Web Plus caches backup* fields on every incoming message, not just
    // deleted ones; only a revoked last message may show the recovered text.
    const recoveredPreview =
      last?.type === 'revoked' && typeof lastBackupType === 'string' && lastBackupType
        ? cleanBody(lastBackupText) || typeLabel(lastBackupType)
        : ''
    const viewOncePreview = lastIsViewOnce
      ? lastType === 'image'
        ? 'Photo (view once)'
        : lastType === 'video'
          ? 'Video (view once)'
          : lastType === 'ptt' || lastType === 'audio'
            ? 'Audio (view once)'
            : 'View once'
      : ''
    let previewText = viewOncePreview || recoveredPreview || body || typeLabel(lastType)
    if (!previewText && listPreviewType === 'reaction') {
      previewText = cleanBody(listPreview?.reactionText) || 'Reaction'
    }
    if (!previewText && lastType === 'call_log') previewText = 'Call'
    if (!previewText && lastType === 'groups_v4_invite') previewText = 'Group invite'
    // "Message" only stands in for a real message of an unknown kind; a chat
    // holding nothing but system notices keeps an empty line, like native.
    if (!previewText && last && !isSystemMessage(lastType)) previewText = 'Message'
    const rawDuration =
      (last ? (modelGet(last, 'duration') ?? last?.duration) : undefined) ??
      (typeof listPreview === 'object' ? listPreview?.duration : undefined)
    const previewDuration =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0
        ? rawDuration
        : typeof rawDuration === 'string' && Number.parseFloat(rawDuration) > 0
          ? Number.parseFloat(rawDuration)
          : undefined
    const isGroup = id.endsWith('@g.us') || !!raw?.isGroup
    let newsletterMeta: any
    let groupMeta: any
    try {
      newsletterMeta = raw?.newsletterMetadata
    } catch {
      newsletterMeta = undefined
    }
    try {
      groupMeta = raw?.groupMetadata
    } catch {
      groupMeta = undefined
    }
    const description =
      metaString(newsletterMeta, ['description', 'desc']) ??
      metaString(groupMeta, ['desc', 'description'])
    const subscribers = metaNumber(newsletterMeta, ['subscribersCount', 'subscribers'])
    const verified = metaVerified(newsletterMeta)
    const subject = metaString(groupMeta, ['subject'])
    let participants: number | undefined
    try {
      const rawParticipants = modelGet(groupMeta, 'participants') ?? groupMeta?.participants
      participants =
        typeof rawParticipants?.length === 'number'
          ? rawParticipants.length
          : extractModels(rawParticipants).length || undefined
    } catch {
      participants = undefined
    }
    const fromMe = !!last?.id?.fromMe
    // A revoked last message reads like native in the chat list, unless the
    // recovered content is already known (then the backup text wins).
    if (lastType === 'revoked' && !recoveredPreview) {
      previewText = fromMe ? 'You deleted this message' : 'This message was deleted'
    }
    const sender = isGroup && !fromMe ? last?.notifyName || contactName(last?.author) || '' : ''
    const preview = previewText
    const defaultSubgroup = groupMeta
      ? (modelGet(groupMeta, 'defaultSubgroup') ?? groupMeta?.defaultSubgroup)
      : undefined

    return {
      id,
      name:
        raw?.formattedTitle ||
        raw?.name ||
        subject ||
        raw?.contact?.name ||
        raw?.contact?.pushname ||
        id.split('@')[0],
      isGroup,
      isAnnouncement:
        raw?.isAnnouncement === true ||
        defaultSubgroup === true ||
        String(defaultSubgroup).toLowerCase() === 'true',
      favorite: raw?.isFavorite === true,
      // -1 is WhatsApp's "marked as unread" (dot, no number).
      unread: typeof raw?.unreadCount === 'number' ? raw.unreadCount : 0,
      muted: (() => {
        // -1 mutes forever; a past expiration is no longer muted.
        const expiration = Number(raw?.mute?.expiration ?? raw?.muteExpiration ?? 0)
        const muted = expiration === -1 || expiration * 1000 > Date.now()
        knownMuted.set(id, muted)
        return muted
      })(),
      pinned: !!raw?.pin,
      pinnedAt: typeof raw?.pin === 'number' ? raw.pin : undefined,
      // Native's own gate: admins-only groups, groups you left, blocked or
      // restricted chats. Undefined when it lets you send.
      readOnly: (() => {
        try {
          if (raw?.canSend !== false) return undefined
          if (raw?.isReadOnly) return 'left' as const
          if (groupMeta?.announce) return 'admins' as const
          return 'other' as const
        } catch {
          return undefined
        }
      })(),
      archived: !!raw?.archive,
      timestamp: (raw?.t ?? last?.t ?? 0) * 1000,
      preview: sender ? `${sender}: ${preview}` : preview,
      previewFromMe: fromMe,
      previewAck,
      previewId: serialized(last?.id) || undefined,
      previewType: lastType,
      previewDuration,
      online: !!local?.online,
      typing: !!local?.typing,
      participants,
      description,
      subscribers,
      verified,
    }
  }

  function toQuoted(raw: any): Message['quoted'] {
    try {
      // Reading `quotedMsg` on a message without a reply throws in WhatsApp Web.
      if (!raw?.quotedMsgId) return undefined
      const quoted = raw.quotedMsg
      if (!quoted) return undefined
      const body = textOf(quoted) || typeLabel(quoted.type)
      if (!body) return undefined
      const participant = raw.quotedParticipant || quoted.author || quoted.from
      const participantId = serialized(participant)
      const quotedIdStr = serialized(raw.quotedMsgId) || serialized(quoted.id) || undefined
      const fromMe =
        !!quoted.id?.fromMe ||
        !!quoted.fromMe ||
        !!raw.quotedMsgObj?.id?.fromMe ||
        (participantId ? isMineId(participantId) : false) ||
        (typeof quotedIdStr === 'string' && quotedIdStr.startsWith('true_'))
      return {
        id: quotedIdStr,
        body,
        authorName: fromMe
          ? undefined
          : quoted.notifyName || contactName(participant),
        fromMe,
      }
    } catch {
      return undefined
    }
  }

  // Message pins live outside the message model, in the PinInChat collection.
  // Best-effort: if the store isn't available in this WhatsApp build, the menu
  // simply shows "Pin" for every message.
  function pinnedMessageIds(chatId: string): Set<string> {
    const result = new Set<string>()
    try {
      const store: any = wpp()?.whatsapp?.PinInChatStore
      const models: any[] =
        store?.byChatId?.(chatId) ?? store?.getModelsArray?.() ?? store?.models ?? []
      for (const model of models ?? []) {
        const owner = serialized(model?.chatId)
        if (owner && owner !== chatId) continue
        const key =
          serialized(model?.parentMsgKey) || serialized(model?.msgKey) || serialized(model?.id)
        if (key) result.add(key)
      }
    } catch {
      /* ignore */
    }
    return result
  }

  // An HD photo arrives as two messages: the SD parent and an HD child tagged
  // HD_IMAGE_DUAL_UPLOAD that points back via parentMsgKey. Native shows one
  // bubble, so the child is never a message of its own.
  function hdParentKey(raw: any): string | null {
    try {
      const type = String(raw?.associationType ?? '')
      if (!/HD_(IMAGE|VIDEO)_DUAL_UPLOAD/i.test(type)) return null
      return serialized(raw?.parentMsgKey) || 'hd-child'
    } catch {
      return null
    }
  }

  // Internal protocol frames (e.g. message_edit, history sync, revoke control)
  // are never user-visible bubbles; skipping them prevents edit payloads from
  // rendering as stray gray system lines under the edited message.
  function isProtocolMessage(raw: any): boolean {
    try {
      const type = modelGet(raw, 'type') ?? raw?.type
      if (type === 'protocol') return true
      const subtype = String(modelGet(raw, 'subtype') ?? raw?.subtype ?? '').toLowerCase()
      return subtype === 'message_edit'
    } catch {
      return false
    }
  }

  // Size, duration and waveform live on the model before any download. Read
  // defensively: a getter that throws must not drop the message.
  function mediaMeta(raw: any, type: string): Partial<Message> {
    const out: Partial<Message> = {}
    const field = (key: string) => {
      try {
        return raw?.[key] ?? modelGet(raw, key)
      } catch {
        return undefined
      }
    }
    const positive = (value: any) => {
      const number = Number(value)
      return Number.isFinite(number) && number > 0 ? number : undefined
    }
    try {
      // Always explicit: mergeMessage skips undefined, so a stale `true`
      // would otherwise survive an update.
      out.edited = !!(
        field('latestEditMsgKey') || positive(field('latestEditSenderTimestampMs'))
      )
      if (!MEDIA_TYPES.has(type)) return out
      const width = positive(field('width'))
      const height = positive(field('height'))
      if (width && height) {
        out.width = width
        out.height = height
      }
      const duration = positive(field('duration'))
      if (duration) out.duration = duration
      const size = positive(field('size'))
      if (size) out.size = size
      const pageCount = positive(field('pageCount'))
      if (pageCount) out.pageCount = pageCount
      const filename = field('filename')
      if (typeof filename === 'string' && filename) out.filename = filename
      if (field('isGif') === true) out.isGif = true
      if (type === 'sticker') {
        const rawId = serialized(raw?.id)
        const rawStub = raw?.id?.id || (rawId ? messageStub(rawId) : undefined)
        if (
          Boolean(field('stickerAudio')) ||
          (rawId ? stickerAudioUrls.has(rawId) : false) ||
          (rawStub ? stickerAudioUrls.has(rawStub) : false) ||
          Boolean(lookupSentStickerAudioHash(rawId, rawStub))
        ) {
          out.hasStickerAudio = true
        }
      }
      const waveform = field('waveform')
      if (waveform && typeof waveform.length === 'number' && waveform.length > 0) {
        const bars = Array.from(waveform as ArrayLike<number>, (value) => Number(value) || 0)
        if (bars.some((value) => value > 0)) out.waveform = bars
      }
    } catch {
      /* metadata is optional */
    }
    return out
  }

  // View-once media is never downloadable on WhatsApp Web: native replaces the
  // bubble with a privacy notice. The flag lives on the message or its media
  // data depending on the WhatsApp build; the wrapper getter covers both.
  function isViewOnceMessage(raw: any): boolean {
    try {
      if (raw?.isViewOnce === true) return true
      const mediaData = modelGet(raw, 'mediaData') ?? raw?.mediaData
      if (
        mediaData &&
        (modelGet(mediaData, 'isViewOnce') === true || mediaData?.isViewOnce === true)
      ) {
        return true
      }
      const type = String(raw?.type ?? '').toLowerCase()
      if (type === 'view_once' || type === 'viewonce' || type === 'view-once') return true
      // WhatsApp delivers an already-unavailable view-once item as a
      // ciphertext envelope with a subtype such as
      // `view_once_unavailable_fanout`; there is no isViewOnce flag on it.
      const subtype = String(raw?.subtype ?? '').toLowerCase()
      if (subtype.includes('view_once') || subtype.includes('viewonce')) return true
      return !!raw?.asViewOnce && typeof raw.asViewOnce === 'object'
    } catch {
      return false
    }
  }

  // Deleted-media backups arrive either as a data URL or as raw base64. Keep
  // the URL untouched when it already is one, otherwise attach the recorded
  // mime so the existing media components can render it.
  function recoveredContentUrl(
    content: string,
    mime: string | undefined,
    type: string,
  ): string | null {
    const value = content.trim()
    if (!value) return null
    if (
      value.startsWith('data:') ||
      value.startsWith('blob:') ||
      value.startsWith('http://') ||
      value.startsWith('https://')
    ) {
      return value
    }
    const resolved =
      mime ||
      (type === 'image'
        ? 'image/jpeg'
        : type === 'video'
          ? 'video/mp4'
          : type === 'ptt' || type === 'audio'
            ? 'audio/ogg'
            : '')
    return resolved ? `data:${resolved};base64,${value}` : null
  }

  function rememberRecoveredMedia(messageId: string, url: string) {
    recoveredMedia.set(messageId, url)
    // loadMediaUrl() may be called with a different form of the same id.
    recoveredMedia.set(deletedKey(messageId), url)
    while (recoveredMedia.size > 256) {
      const oldest = recoveredMedia.keys().next().value as string | undefined
      if (!oldest) break
      recoveredMedia.delete(oldest)
    }
  }

  function scheduleCacheWrite() {
    if (cacheWriteTimer !== null) return
    cacheWriteTimer = window.setTimeout(() => {
      cacheWriteTimer = null
      saveDeletedCache(deletedCache)
    }, 500)
  }

  // Single source of truth for a deleted message: dedupes repeated WA Web
  // Plus events, keeps the richest content seen, and persists a small copy.
  function cacheRecovered(message: Message): Message {
    const key = deletedKey(message.id)
    const previous = recoveredMessages.get(key)
    // Repeated events can carry a "now" timestamp for the same deletion;
    // never let them move the bubble to the bottom of the conversation.
    const merged =
      previous && Math.abs(previous.timestamp - message.timestamp) > 60_000
        ? { ...previous, ...message, timestamp: previous.timestamp }
        : previous
          ? { ...previous, ...message }
          : message
    recoveredMessages.set(key, merged)
    const url =
      recoveredMedia.get(message.id) ?? recoveredMedia.get(key) ?? deletedCache.get(key)?.url
    deletedCache.delete(key)
    deletedCache.set(key, {
      savedAt: Date.now(),
      message: merged,
      ...(url && url.length <= MAX_CACHED_URL_BYTES ? { url } : {}),
    })
    while (deletedCache.size > MAX_CACHED_ITEMS) {
      const oldest = deletedCache.keys().next().value as string | undefined
      if (!oldest) break
      deletedCache.delete(oldest)
    }
    while (recoveredMessages.size > MAX_CACHED_ITEMS) {
      const oldest = recoveredMessages.keys().next().value as string | undefined
      if (!oldest) break
      recoveredMessages.delete(oldest)
    }
    scheduleCacheWrite()
    return merged
  }

  // Message ids are serialized keys such as false_<chatId>_<stub>.
  function chatIdFromMessageId(id: string): string | null {
    const parts = id.split('_')
    return parts.length >= 3 && parts[1].includes('@') ? parts[1] : null
  }

  function recoveredFromEvent(detail: any): Message | null {
    const id = serialized(detail?.id)
    if (!id) return null
    // Never guess the chat from the currently open conversation: a malformed
    // or foreign event would inject a "deleted" bubble into the wrong chat.
    const chatId = chatIdFromMessageId(id)
    if (!chatId) return null
    const data = detail?.message ?? {}
    const type = typeof data.type === 'string' && data.type ? data.type : 'chat'
    const text = typeof data.text === 'string' ? data.text : ''
    const mime = typeof data.mime === 'string' && data.mime ? data.mime : undefined
    const filename = typeof data.filename === 'string' ? data.filename : ''
    const content = typeof data.content === 'string' ? data.content : ''
    const url = content ? recoveredContentUrl(content, mime, type) : null
    if (url) rememberRecoveredMedia(id, url)
    let model: any = null
    try {
      model = wpp()?.whatsapp?.MsgStore?.get?.(id) ?? null
    } catch {
      model = null
    }
    const seconds = Number(model?.t)
    const authorKey = serialized(model?.author)
    const authorIsContact = authorKey ? contactFlags.get(normWid(authorKey)) : undefined
    const recorded: Message = {
      id,
      dedupeKey: messageStub(id),
      chatId,
      body: text || (type === 'document' && filename ? filename : typeLabel(type)),
      timestamp:
        (Number.isFinite(seconds) && seconds > 0 ? seconds : Math.floor(Date.now() / 1000)) * 1000,
      fromMe: id.startsWith('true_'),
      ack: 0,
      author: authorKey || undefined,
      authorName: authorKey ? contactName(authorKey) : undefined,
      authorIsContact,
      authorPhone: authorKey ? contactPhones.get(normWid(authorKey)) : undefined,
      system: false,
      type,
      mimetype: mime,
      filename: filename || undefined,
      deleted: true,
    }
    return recorded
  }

  function parseVcard(vcard: string, fallbackName?: string): { name: string; phone?: string; wid?: string } | null {
    if (!vcard && !fallbackName) return null
    const fnMatch = vcard.match(/^FN[^:]*:(.+)$/im)
    const nMatch = vcard.match(/^N[^:]*:([^;\r\n]*);([^;\r\n]*)/im)
    const name =
      fnMatch?.[1]?.trim() ||
      (nMatch ? `${nMatch[2]} ${nMatch[1]}`.trim() : '') ||
      fallbackName?.trim() ||
      'Contact'
    const waidMatch = vcard.match(/waid=(\d+)/i)
    const telMatch = vcard.match(/^TEL[^:]*:(.+)$/im)
    const phone = telMatch?.[1]?.trim() || (waidMatch ? `+${waidMatch[1]}` : undefined)
    const wid = waidMatch ? `${waidMatch[1]}@c.us` : undefined
    return { name, phone, wid }
  }

  function extractRichMessage(raw: any, type: string) {
    let poll: Message['poll']
    let location: Message['location']
    let contacts: Message['contacts']
    let linkPreview: Message['linkPreview']
    let interactive: InteractiveData | undefined
    const field = (key: string) => {
      try {
        return raw?.[key] ?? modelGet(raw, key)
      } catch {
        return undefined
      }
    }
    try {
      if (type === 'poll_creation') {
        const rawOpts = extractModels(raw?.pollOptions ?? modelGet(raw, 'pollOptions'))
        const options = rawOpts
          .map((opt: any) => ({
            name: String(opt?.name ?? opt?.localId ?? opt ?? '').trim(),
            votes: Number(opt?.votes ?? opt?.count ?? 0) || 0,
            selected: opt?.selected === true || undefined,
          }))
          .filter((o) => o.name)
        const name = String(raw?.pollName ?? modelGet(raw, 'pollName') ?? '').trim()
        if (name || options.length > 0) {
          poll = {
            name: name || 'Poll',
            options,
            selectableCount: Number(raw?.pollSelectableOptionsCount ?? 0) || undefined,
          }
        }
      } else if (type === 'location') {
        const lat = Number(raw?.lat ?? modelGet(raw, 'lat'))
        const lng = Number(raw?.lng ?? modelGet(raw, 'lng'))
        if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
          const locText = typeof raw?.loc === 'string' ? raw.loc.trim() : ''
          const [firstLine, ...rest] = locText ? locText.split('\n') : []
          location = {
            lat,
            lng,
            name: firstLine || (typeof raw?.description === 'string' ? raw.description : undefined),
            address: rest.length > 0 ? rest.join(', ') : undefined,
          }
        }
      } else if (type === 'vcard' || type === 'multi_vcard') {
        const parsed: NonNullable<Message['contacts']> = []
        if (type === 'multi_vcard' && Array.isArray(raw?.vcardList)) {
          for (const entry of raw.vcardList) {
            const card = parseVcard(String(entry?.vcard ?? ''), entry?.displayName)
            if (card) parsed.push(card)
          }
        } else {
          const card = parseVcard(
            typeof raw?.body === 'string' ? raw.body : '',
            raw?.vcardFormattedName,
          )
          if (card) parsed.push(card)
        }
        if (parsed.length > 0) contacts = parsed
      } else if (type === 'chat') {
        const url =
          (typeof raw?.canonicalUrl === 'string' && raw.canonicalUrl.trim()) ||
          (typeof raw?.matchedText === 'string' && raw.matchedText.trim()) ||
          ''
        const title = typeof raw?.title === 'string' ? raw.title.trim() : ''
        const description = typeof raw?.description === 'string' ? raw.description.trim() : ''
        if (url && (title || description)) {
          const thumbRaw = typeof raw?.thumbnail === 'string' ? raw.thumbnail.trim() : ''
          const thumbnail =
            thumbRaw.length > 40
              ? thumbRaw.startsWith('data:')
                ? thumbRaw
                : `data:image/jpeg;base64,${thumbRaw}`
              : undefined
          linkPreview = {
            url: /^https?:\/\//i.test(url) ? url : `https://${url}`,
            title: title || undefined,
            description: description || undefined,
            thumbnail,
          }
        }
      }

      const buttons: InteractiveButton[] = []
      const seenButtons = new Set<string>()
      const pushButton = (btn: InteractiveButton) => {
        const label = btn.label.trim()
        if (!label) return
        const key = `${btn.kind}:${btn.id}:${label}`
        if (seenButtons.has(key)) return
        seenButtons.add(key)
        buttons.push({ ...btn, label })
      }

      const hydrated = field('hydratedButtons')
      if (Array.isArray(hydrated)) {
        hydrated.forEach((entry: any, idx: number) => {
          const index = typeof entry?.index === 'number' ? entry.index : idx
          if (entry?.quickReplyButton) {
            pushButton({
              id: String(entry.quickReplyButton.id ?? index),
              label: String(entry.quickReplyButton.displayText ?? ''),
              kind: 'reply',
              index,
              source: 'hydrated',
            })
          } else if (entry?.urlButton) {
            pushButton({
              id: String(index),
              label: String(entry.urlButton.displayText ?? ''),
              kind: 'url',
              index,
              url: typeof entry.urlButton.url === 'string' ? entry.urlButton.url : undefined,
              source: 'hydrated',
            })
          } else if (entry?.callButton) {
            pushButton({
              id: String(index),
              label: String(entry.callButton.displayText ?? ''),
              kind: 'call',
              index,
              phone:
                typeof entry.callButton.phoneNumber === 'string'
                  ? entry.callButton.phoneNumber
                  : undefined,
              source: 'hydrated',
            })
          }
        })
      }

      if (buttons.length === 0) {
        const tplButtons = extractModels(field('buttons'))
        tplButtons.forEach((entry: any, idx: number) => {
          const label = String(entry?.displayText ?? entry?.text ?? modelGet(entry, 'displayText') ?? '')
          const subtype = String(entry?.subtype ?? entry?.type ?? modelGet(entry, 'subtype') ?? '').toLowerCase()
          const url = entry?.url ?? modelGet(entry, 'url')
          const phone = entry?.phoneNumber ?? modelGet(entry, 'phoneNumber')
          const kind: InteractiveButton['kind'] =
            subtype === 'url' || url
              ? 'url'
              : subtype === 'call' || phone
                ? 'call'
                : 'reply'
          pushButton({
            id: String(entry?.id ?? modelGet(entry, 'id') ?? idx),
            label,
            kind,
            index: idx,
            ...(typeof url === 'string' && url ? { url } : {}),
            ...(typeof phone === 'string' && phone ? { phone } : {}),
            source: 'hydrated',
          })
        })
      }

      if (buttons.length === 0) {
        const dynButtons = field('dynamicReplyButtons')
        if (Array.isArray(dynButtons)) {
          dynButtons.forEach((entry: any, idx: number) => {
            pushButton({
              id: String(entry?.buttonId ?? idx),
              label: String(entry?.buttonText?.displayText ?? ''),
              kind: 'reply',
              index: idx,
              source: 'dynamic',
            })
          })
        }
      }

      if (buttons.length === 0) {
        const repButtons = extractModels(field('replyButtons'))
        repButtons.forEach((entry: any, idx: number) => {
          pushButton({
            id: String(entry?.id ?? modelGet(entry, 'id') ?? idx),
            label: String(entry?.displayText ?? entry?.text ?? modelGet(entry, 'displayText') ?? ''),
            kind: 'reply',
            index: idx,
            source: 'dynamic',
          })
        })
      }

      if (buttons.length === 0) {
        const payload = field('interactivePayload')
        const nfButtons = payload?.buttons
        if (Array.isArray(nfButtons)) {
          nfButtons.forEach((entry: any, idx: number) => {
            const name = String(entry?.name ?? '')
            let params: any = {}
            if (typeof entry?.buttonParamsJson === 'string' && entry.buttonParamsJson) {
              try {
                params = JSON.parse(entry.buttonParamsJson)
              } catch {
                params = {}
              }
            }
            if (name === 'quick_reply') {
              pushButton({
                id: String(params?.id ?? idx),
                label: String(params?.display_text ?? ''),
                kind: 'reply',
                index: idx,
                source: 'native_flow',
              })
            } else if (name === 'cta_url') {
              pushButton({
                id: String(params?.id ?? idx),
                label: String(params?.display_text ?? ''),
                kind: 'url',
                index: idx,
                url: params?.url || params?.merchant_url || undefined,
                source: 'native_flow',
              })
            } else if (name === 'cta_call') {
              pushButton({
                id: String(params?.id ?? idx),
                label: String(params?.display_text ?? ''),
                kind: 'call',
                index: idx,
                phone: params?.phone_number || undefined,
                source: 'native_flow',
              })
            } else if (name === 'cta_copy') {
              pushButton({
                id: String(params?.id ?? idx),
                label: String(params?.display_text ?? ''),
                kind: 'copy',
                index: idx,
                copyCode: params?.copy_code || undefined,
                source: 'native_flow',
              })
            } else if (name === 'single_select') {
              const sections = Array.isArray(params?.sections) ? params.sections : []
              let addedRow = false
              for (const section of sections) {
                const rows = Array.isArray(section?.rows) ? section.rows : []
                for (const row of rows) {
                  pushButton({
                    id: String(row?.id ?? row?.rowId ?? buttons.length),
                    label: String(row?.title ?? ''),
                    kind: 'reply',
                    index: buttons.length,
                    source: 'list',
                  })
                  addedRow = true
                }
              }
              if (!addedRow && params?.title) {
                pushButton({
                  id: String(idx),
                  label: String(params.title),
                  kind: 'list',
                  index: idx,
                  source: 'list',
                })
              }
            }
          })
        }
      }

      const listObj = field('list')
      if (buttons.length === 0 && listObj && typeof listObj === 'object') {
        const sections = Array.isArray(listObj.sections) ? listObj.sections : []
        let addedRow = false
        for (const section of sections) {
          const rows = Array.isArray(section?.rows) ? section.rows : []
          for (const row of rows) {
            pushButton({
              id: String(row?.rowId ?? row?.id ?? buttons.length),
              label: String(row?.title ?? ''),
              kind: 'reply',
              index: buttons.length,
              source: 'list',
            })
            addedRow = true
          }
        }
        if (!addedRow && typeof listObj.buttonText === 'string' && listObj.buttonText.trim()) {
          pushButton({
            id: '0',
            label: listObj.buttonText,
            kind: 'list',
            index: 0,
            source: 'list',
          })
        }
      }

      const isInteractiveType =
        type === 'interactive' ||
        type === 'buttons' ||
        type === 'list' ||
        type === 'template' ||
        Boolean(
          field('isDynamicReplyButtonsMsg') ||
            field('hasTemplateButtons') ||
            field('nativeFlowInteractiveMsg') ||
            field('interactivePayload') ||
            field('interactiveHeader'),
        )
      const header = field('interactiveHeader')
      const title =
        cleanBody(header?.title) ||
        cleanBody(listObj?.title) ||
        (isInteractiveType || buttons.length > 0 ? cleanBody(field('title')) : '')
      const subtitle = cleanBody(header?.subtitle)
      const footer = cleanBody(field('footer')) || cleanBody(listObj?.footerText)
      if (buttons.length > 0 || (isInteractiveType && (title || subtitle || footer))) {
        interactive = {
          ...(title ? { title } : {}),
          ...(subtitle ? { subtitle } : {}),
          ...(footer ? { footer } : {}),
          buttons,
        }
      }
    } catch {
      /* ignore malformed rich fields */
    }
    return { poll, location, contacts, linkPreview, interactive }
  }

  function toMessage(raw: any, chatId: string): Message {
    const rawType = raw?.type ?? 'chat'
    const id = serialized(raw?.id)
    const fromMe = !!raw?.id?.fromMe
    const viewOnce = isViewOnceMessage(raw)
    // Short-circuit before any media/quote getter: view-once models are the
    // ones most likely to throw on download-only fields, and an exception here
    // used to drop the whole message from the list.
    if (viewOnce) {
      const voAuthor = serialized(raw?.author) || undefined
      const voAuthorName =
        (voAuthor ? contactName(voAuthor) : undefined) || raw?.notifyName || undefined
      const voAuthorContact =
        voAuthor !== undefined ? contactFlags.get(normWid(voAuthor)) : undefined
      return {
        id,
        dedupeKey: raw?.id?.id || messageStub(id),
        chatId,
        body: fromMe
          ? t("You sent a view once message. It can only be opened on the recipient's phone.")
          : t('You received a view once message. For added privacy, you can only open it on your phone.'),
        timestamp: (raw?.t ?? 0) * 1000,
        fromMe,
        ack: raw?.ack ?? 0,
        author: voAuthor,
        authorName: voAuthorName,
        authorIsContact: voAuthorContact,
        authorPhone: voAuthor ? contactPhones.get(normWid(voAuthor)) : undefined,
        system: true,
        type: rawType,
        viewOnce: true,
      }
    }
    const body = textOf(raw)
    // A rich response with extracted text renders as a normal text bubble;
    // an empty one is filtered by the callers.
    const type = rawType === 'rich_response' && body ? 'chat' : rawType
    const authorKey = serialized(raw?.author) || undefined
    const authorContact =
      authorKey !== undefined ? contactFlags.get(normWid(authorKey)) : undefined
    const mentionedRaw =
      raw?.mentionedJidList ??
      modelGet(raw, 'mentionedJidList') ??
      raw?.mentionedJids ??
      modelGet(raw, 'mentionedJids')
    const mentionedList =
      typeof mentionedRaw === 'string' ? [mentionedRaw] : extractModels(mentionedRaw)
    const mentions = [...new Set(mentionedList.map(serialized).filter(Boolean))]
    const mediaHash = (() => {
      try {
        const direct = modelGet(raw, 'filehash') ?? raw?.filehash
        if (typeof direct === 'string' && direct) return direct
        const mediaData = modelGet(raw, 'mediaData') ?? raw?.mediaData
        const nested = mediaData
          ? (modelGet(mediaData, 'filehash') ?? mediaData?.filehash)
          : undefined
        return typeof nested === 'string' && nested ? nested : undefined
      } catch {
        return undefined
      }
    })()

    // WhatsApp keeps a backup of a message that was deleted for everyone in
    // these fields. WA Web Plus writes the SAME fields to every incoming
    // message as a cache (backupType = original type), so only a model that
    // is actually revoked may take this path; otherwise ordinary messages
    // show up with the "Deleted" label.
    const revokedModel = rawType === 'revoked' || raw?.isRevoked === true
    const backupTypeRaw = raw?.backupType ?? modelGet(raw, 'backupType')
    const backupType =
      revokedModel && typeof backupTypeRaw === 'string' && backupTypeRaw ? backupTypeRaw : ''
    if (backupType) {
      const backupTextRaw = raw?.backupText ?? modelGet(raw, 'backupText')
      const backupMimeRaw = raw?.backupMime ?? modelGet(raw, 'backupMime')
      const backupContentRaw = raw?.backupContent ?? modelGet(raw, 'backupContent')
      const backupFileNameRaw = raw?.backupFileName ?? modelGet(raw, 'backupFileName')
      const backupText = typeof backupTextRaw === 'string' ? backupTextRaw : ''
      const backupMime = typeof backupMimeRaw === 'string' ? backupMimeRaw : undefined
      const backupFileName =
        typeof backupFileNameRaw === 'string' ? backupFileNameRaw : ''
      const backupContent = typeof backupContentRaw === 'string' ? backupContentRaw : ''
      const recoveredUrl = backupContent
        ? recoveredContentUrl(backupContent, backupMime, backupType)
        : null
      if (recoveredUrl) rememberRecoveredMedia(id, recoveredUrl)
      const mediaType = MEDIA_TYPES.has(backupType)
      const recovered: Message = {
        id,
        dedupeKey: raw?.id?.id || messageStub(id),
        chatId,
        body:
          backupText ||
          (backupType === 'document' && backupFileName
            ? backupFileName
            : mediaType && !recoveredUrl
              ? `Deleted ${typeLabel(backupType).toLowerCase()}`
              : typeLabel(backupType)),
        timestamp: (raw?.t ?? 0) * 1000,
        fromMe,
        ack: raw?.ack ?? 0,
        author: authorKey,
        authorName:
          (authorKey ? contactName(authorKey) : undefined) ||
          raw?.notifyName ||
          (raw?.author ? contactName(raw.author) : undefined),
        authorIsContact: authorContact,
        authorPhone: authorKey ? contactPhones.get(normWid(authorKey)) : undefined,
        mentions: mentions.length > 0 ? mentions : undefined,
        system: false,
        type: mediaType && recoveredUrl ? backupType : mediaType ? 'chat' : backupType,
        deleted: true,
        quoted: toQuoted(raw),
        reactions: reactionsFor(id),
        star: starOf(raw, id),
        mimetype: backupMime,
        filename: backupFileName || undefined,
      }
      return cacheRecovered(recovered)
    }

    // A revoked message with no backup left. Native shows a small bubble
    // saying so, not a centred system line.
    if (revokedModel) {
      return {
        id,
        dedupeKey: raw?.id?.id || messageStub(id),
        chatId,
        body: 'This message was deleted',
        timestamp: (raw?.t ?? 0) * 1000,
        fromMe,
        ack: raw?.ack ?? 0,
        author: authorKey,
        authorName:
          (authorKey ? contactName(authorKey) : undefined) || raw?.notifyName || undefined,
        authorIsContact: authorContact,
        authorPhone: authorKey ? contactPhones.get(normWid(authorKey)) : undefined,
        system: false,
        type: 'revoked',
      }
    }

    // Undecrypted message: native shows "Waiting for this message" and swaps
    // in the real content once the phone delivers the keys.
    if (rawType === 'ciphertext') {
      if (id) pendingIds.add(id)
      return {
        id,
        dedupeKey: raw?.id?.id || messageStub(id),
        chatId,
        body: 'Waiting for this message. This may take a while.',
        timestamp: (raw?.t ?? 0) * 1000,
        fromMe,
        ack: raw?.ack ?? 0,
        author: authorKey,
        authorName:
          (authorKey ? contactName(authorKey) : undefined) ||
          raw?.notifyName ||
          (raw?.author ? contactName(raw.author) : undefined),
        authorIsContact: authorContact,
        authorPhone: authorKey ? contactPhones.get(normWid(authorKey)) : undefined,
        system: false,
        type: 'ciphertext',
        pending: true,
      }
    }

    const rich = extractRichMessage(raw, type)

    return {
      id,
      dedupeKey: raw?.id?.id || messageStub(id),
      chatId,
      body:
        body ||
        rich.interactive?.title ||
        rich.interactive?.footer ||
        rich.interactive?.buttons[0]?.label ||
        typeLabel(type),
      ...mediaMeta(raw, type),
      timestamp: (raw?.t ?? 0) * 1000,
      fromMe,
      ack: raw?.ack ?? 0,
      author: authorKey,
      authorName:
        (authorKey ? contactName(authorKey) : undefined) ||
        raw?.notifyName ||
        (raw?.author ? contactName(raw.author) : undefined),
      authorIsContact: authorContact,
      authorPhone: authorKey ? contactPhones.get(normWid(authorKey)) : undefined,
      mentions: mentions.length > 0 ? mentions : undefined,
      system: isSystemMessage(type),
      type,
      quoted: toQuoted(raw),
      reactions: reactionsFor(id),
      star: starOf(raw, id),
      played:
        Number(raw?.ack) >= 4 || raw?.played === true || raw?.isPlayed === true || undefined,
      mimetype: typeof raw?.mimetype === 'string' ? raw.mimetype : undefined,
      mediaHash,
      forwarded:
        raw?.isForwarded === true || Number(raw?.forwardingScore) > 0 ? true : undefined,
      forwardedMany: Number(raw?.forwardingScore) >= 5 ? true : undefined,
      ...rich,
    }
  }

  // Native WhatsApp Web suppresses its notification tone while the document
  // is focused, which is always true while this UI is in use. Play the tone
  // ourselves for foreground messages (and while the tab is in the
  // background, where the native app may not be visible either). Only a muted
  // chat is skipped; the native tone is the sound WhatsApp itself uses.
  function chatIsMuted(chatId: string): boolean {
    // The live model wins: a mute done on the phone is seen right away.
    const model = chatModel(chatId)
    if (model) {
      try {
        const live = model.mute?.isMuted
        if (typeof live === 'boolean') return live
        const expiration = Number(model.muteExpiration ?? 0)
        return expiration === -1 || expiration * 1000 > Date.now()
      } catch {
        /* fall through */
      }
    }
    return knownMuted.get(chatId) === true
  }

  async function playIncomingTone(chatId: string, messageId: string, timestamp?: number) {
    try {
      // Status updates and channel posts never ring, like native.
      if (chatId.endsWith('@broadcast') || chatId.endsWith('@newsletter')) return
      if (tonePlayed.has(messageId)) return
      tonePlayed.add(messageId)
      while (tonePlayed.size > 200) {
        const first = tonePlayed.values().next().value as string | undefined
        if (!first) break
        tonePlayed.delete(first)
      }
      // Backlog delivered after a reconnect is not a new arrival.
      if (timestamp && Date.now() - timestamp > 2 * 60 * 1000) return
      if (chatIsMuted(chatId)) return
      const loader = wpp()?.loader
      if (!loader?.loadModule) return
      const tone = await loader.loadModule('WAWebNotificationTone')
      if (typeof tone?.playNotification === 'function') {
        tone.playNotification()
        return
      }
      playFallbackTone()
    } catch {
      playFallbackTone()
    }
  }

  let toneContext: AudioContext | null = null
  function playFallbackTone() {
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      toneContext ??= new Ctor()
      const context = toneContext
      if (context.state === 'suspended') void context.resume()
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      const now = context.currentTime
      oscillator.type = 'sine'
      oscillator.frequency.setValueAtTime(880, now)
      oscillator.frequency.setValueAtTime(1174.66, now + 0.08)
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.01)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32)
      oscillator.connect(gain)
      gain.connect(context.destination)
      oscillator.start(now)
      oscillator.stop(now + 0.34)
    } catch {
      /* Audio can be blocked; message delivery must not fail. */
    }
  }

  async function avatar(chatId: string) {
    if (!chatId) return null
    const cached = avatars.get(chatId)
    if (cached) return cached
    try {
      const url = await wpp()?.contact?.getProfilePictureUrl?.(chatId)
      if (url) avatars.set(chatId, url)
      return url ?? null
    } catch {
      return null
    }
  }

  // Sticker filehash is the base64 SHA-256 of the media; the hex form is the
  // id shared with the local favorites/recents (same SHA-256 hex).
  function stickerHashId(sticker: any): string | null {
    const raw = modelGet(sticker, 'filehash')
    if (typeof raw !== 'string' || !raw) return null
    try {
      const binary = atob(raw)
      let hex = ''
      for (let i = 0; i < binary.length; i += 1) {
        hex += binary.charCodeAt(i).toString(16).padStart(2, '0')
      }
      return hex || raw
    } catch {
      return raw
    }
  }

  // Bounded LRU of app-owned sticker object URLs (evicted entries are revoked).
  function touchSticker(key: string, url: string) {
    stickerUrls.delete(key)
    stickerUrls.set(key, url)
  }
  function rememberSticker(key: string, url: string) {
    touchSticker(key, url)
    while (stickerUrls.size > 48) {
      const oldest = stickerUrls.keys().next().value as string | undefined
      if (!oldest) break
      const evicted = stickerUrls.get(oldest)
      stickerUrls.delete(oldest)
      if (evicted) URL.revokeObjectURL(evicted)
    }
  }

  const isBlobLike = (value: any): boolean =>
    !!value &&
    ((typeof Blob !== 'undefined' && value instanceof Blob) ||
      (typeof value === 'object' && typeof value.size === 'number'))

  // Native media pipeline: WAWebMediaStickers downloads into MediaBlobCache,
  // keyed by filehash. sticker.downloadMedia() is unusable for these.
  async function nativeStickerBlob(sticker: any, filehash: string): Promise<Blob | null> {
    const api: any = wpp()
    const cache = api?.whatsapp?.MediaBlobCache
    if (!cache || typeof cache.get !== 'function') return null
    const read = async (): Promise<Blob | null> => {
      try {
        const value = await cache.get(filehash)
        return isBlobLike(value) ? value : null
      } catch {
        return null
      }
    }
    const existing = await read()
    if (existing) return existing
    const download = api?.loader?.loadModule?.('WAWebMediaStickers')
      ?.downloadStickerOrStickerPackIcon
    if (typeof download !== 'function') return null
    await download({ shouldThrow: true, sticker, type: 'STICKER' })
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const blob = await read()
      if (blob) return blob
      await new Promise<void>((resolve) => window.setTimeout(resolve, 100))
    }
    return null
  }

  // Direct URL candidates, then directPath through the model's downloadMedia().
  async function legacyStickerUrl(model: any): Promise<string | null> {
    const candidates = [
      modelGet(model, 'deprecatedMms3Url'),
      modelGet(model, 'url'),
      modelGet(model, 'downloadUrl'),
    ]
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || !candidate) continue
      if (candidate.startsWith('http')) return candidate
      if (candidate.startsWith('/')) return `https://mmg.whatsapp.net${candidate}`
    }
    const directPath = modelGet(model, 'directPath')
    if (typeof directPath !== 'string' || !directPath) return null
    const cacheKey = serialized(modelGet(model, 'id')) || directPath
    const cached = stickerUrls.get(cacheKey)
    if (cached) {
      touchSticker(cacheKey, cached)
      return cached
    }
    const pending = stickerPending.get(cacheKey)
    if (pending) return pending
    const task = (async (): Promise<string | null> => {
      try {
        if (typeof model.downloadMedia !== 'function') return null
        const blob: any = await model.downloadMedia()
        if (!isBlobLike(blob)) return null
        const url = URL.createObjectURL(blob)
        rememberSticker(cacheKey, url)
        return url
      } catch {
        return null
      } finally {
        stickerPending.delete(cacheKey)
      }
    })()
    stickerPending.set(cacheKey, task)
    return task
  }

  // Shared resolver for native favorites and recents.
  async function resolveStickerUrl(model: any): Promise<string | null> {
    if (!model) return null
    if (typeof model === 'string') {
      if (model.startsWith('http')) return model
      if (model.startsWith('/')) return `https://mmg.whatsapp.net${model}`
      return null
    }
    const rawHash = modelGet(model, 'filehash')
    const hashId = stickerHashId(model)
    if (typeof rawHash !== 'string' || !hashId) return legacyStickerUrl(model)
    const cacheKey = `native:${hashId}`
    const cached = stickerUrls.get(cacheKey)
    if (cached) {
      touchSticker(cacheKey, cached)
      return cached
    }
    const pending = stickerPending.get(cacheKey)
    if (pending) return pending
    const task = (async (): Promise<string | null> => {
      let url: string | null = null
      try {
        const blob = await nativeStickerBlob(model, rawHash)
        if (blob) {
          url = URL.createObjectURL(blob)
          rememberSticker(cacheKey, url)
        }
      } catch {
        url = null
      } finally {
        stickerPending.delete(cacheKey)
      }
      // Native path unavailable: fall back to direct URL / directPath.
      return url ?? (await legacyStickerUrl(model))
    })()
    stickerPending.set(cacheKey, task)
    return task
  }

  // Bounded media cache. Revoking a URL that an <img>/<video>/<audio> still
  // shows breaks it on the next re-render (and the gallery's hash fetch), so
  // entries still referenced by the page are kept and only idle ones go.
  function mediaUrlInUse(url: string): boolean {
    try {
      return !!document.querySelector(`[src="${CSS.escape(url)}"]`)
    } catch {
      return true
    }
  }
  function evictMediaUrls(keep: string) {
    const limit = 128
    if (mediaUrls.size <= limit) return
    for (const [key, url] of [...mediaUrls]) {
      if (mediaUrls.size <= limit) break
      // The entry just created is not on the page yet but is about to be.
      if (key === keep || mediaUrlInUse(url)) continue
      mediaUrls.delete(key)
      URL.revokeObjectURL(url)
    }
  }

  function createNoopQpl(): any {
    const fn: any = () => proxy
    const proxy: any = new Proxy(fn, {
      get(_target, prop) {
        if (prop === 'then' || prop === Symbol.toPrimitive) return undefined
        return proxy
      },
      apply() {
        return proxy
      },
    })
    return proxy
  }

  function decodeMediaKeyBytes(mediaKey: unknown): Uint8Array<ArrayBuffer> | null {
    if (!mediaKey) return null
    if (mediaKey instanceof ArrayBuffer) {
      if (mediaKey.byteLength === 0) return null
      const out = new Uint8Array(new ArrayBuffer(mediaKey.byteLength))
      out.set(new Uint8Array(mediaKey))
      return out
    }
    if (ArrayBuffer.isView(mediaKey)) {
      if (mediaKey.byteLength === 0) return null
      const out = new Uint8Array(new ArrayBuffer(mediaKey.byteLength))
      out.set(new Uint8Array(mediaKey.buffer, mediaKey.byteOffset, mediaKey.byteLength))
      return out
    }
    if (typeof mediaKey === 'string') {
      const normalized = mediaKey.trim().replace(/-/g, '+').replace(/_/g, '/')
      if (!normalized) return null
      try {
        const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
        const bin = atob(padded)
        if (!bin.length) return null
        const out = new Uint8Array(new ArrayBuffer(bin.length))
        for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
        return out
      } catch {
        return null
      }
    }
    return null
  }

  async function decryptWhatsAppAudioBlob(
    urls: string[],
    mediaKey: unknown,
    mime: string,
  ): Promise<Blob | null> {
    if (!urls.length || typeof crypto === 'undefined' || !crypto.subtle) return null
    const keyBytes = decodeMediaKeyBytes(mediaKey)
    if (!keyBytes || keyBytes.byteLength === 0) return null

    let encBuf: ArrayBuffer | null = null
    for (const url of urls) {
      try {
        const res = await fetch(url)
        if (!res.ok) continue
        const buf = await res.arrayBuffer()
        if (buf.byteLength > 10) {
          encBuf = buf
          break
        }
      } catch {
        /* try next candidate URL */
      }
    }
    if (!encBuf) return null

    const ciphertext = new Uint8Array(new ArrayBuffer(encBuf.byteLength - 10))
    ciphertext.set(new Uint8Array(encBuf, 0, encBuf.byteLength - 10))

    const hkdfKey = await crypto.subtle.importKey('raw', keyBytes, 'HKDF', false, ['deriveBits'])
    const salt = new Uint8Array(new ArrayBuffer(32))
    const encoder = new TextEncoder()

    for (const infoStr of ['WhatsApp Audio Keys', 'WhatsApp Image Keys']) {
      try {
        const infoEncoded = encoder.encode(infoStr)
        const info = new Uint8Array(new ArrayBuffer(infoEncoded.byteLength))
        info.set(infoEncoded)
        const expandedBits = await crypto.subtle.deriveBits(
          { name: 'HKDF', hash: 'SHA-256', salt, info },
          hkdfKey,
          112 * 8,
        )
        const iv = new Uint8Array(new ArrayBuffer(16))
        iv.set(new Uint8Array(expandedBits, 0, 16))
        const cipherKeyBytes = new Uint8Array(new ArrayBuffer(32))
        cipherKeyBytes.set(new Uint8Array(expandedBits, 16, 32))
        const aesKey = await crypto.subtle.importKey(
          'raw',
          cipherKeyBytes,
          { name: 'AES-CBC' },
          false,
          ['decrypt'],
        )
        const plaintext = await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, aesKey, ciphertext)
        if (plaintext.byteLength > 0) {
          return new Blob([plaintext], { type: mime })
        }
      } catch {
        /* try next HKDF info label */
      }
    }
    return null
  }

  async function loadStickerAudioUrl(messageId: string): Promise<string | null> {
    if (!messageId) return null
    const stub = messageStub(messageId)
    const cached = stickerAudioUrls.get(messageId) ?? (stub ? stickerAudioUrls.get(stub) : undefined)
    if (cached) return cached
    const pending = stickerAudioPending.get(messageId)
    if (pending) return pending

    const task = (async (): Promise<string | null> => {
      try {
        // 0. Local IndexedDB audio sidecar for sound stickers sent from this browser
        const localHash = lookupSentStickerAudioHash(messageId, stub)
        if (localHash) {
          const stored = await getStickerAudio(localHash)
          if (stored) {
            const url = URL.createObjectURL(stored.blob)
            stickerAudioUrls.set(messageId, url)
            if (stub) stickerAudioUrls.set(stub, url)
            return url
          }
        }

        const api: any = wpp()
        const model: any = await api?.chat?.getMessageById?.(messageId)
        const sa = modelGet(model, 'stickerAudio')
        if (!sa || typeof sa !== 'object') return null

        const saGet = (key: string) =>
          modelGet(sa, key) ?? (sa.mediaData ? modelGet(sa.mediaData, key) : undefined)
        const mime =
          (typeof saGet('mimetype') === 'string' && saGet('mimetype')) || 'audio/ogg; codecs=opus'

        const toNonEmptyBlob = (val: unknown): Blob | null => {
          if (!val) return null
          if (isBlobLike(val)) {
            const b = val as Blob
            return b.size > 0 ? b : null
          }
          if (val instanceof ArrayBuffer) {
            return val.byteLength > 0 ? new Blob([val], { type: mime }) : null
          }
          if (ArrayBuffer.isView(val)) {
            if (val.byteLength <= 0) return null
            const copy = new Uint8Array(val.byteLength)
            copy.set(new Uint8Array(val.buffer, val.byteOffset, val.byteLength))
            return new Blob([copy], { type: mime })
          }
          if (typeof val === 'object') {
            const obj = val as Record<string, unknown>
            return (
              toNonEmptyBlob(obj.decryptedMedia) ??
              toNonEmptyBlob(obj.mediaBlob) ??
              toNonEmptyBlob(obj.data) ??
              toNonEmptyBlob(obj.buffer)
            )
          }
          return null
        }

        let blob: Blob | null = null

        // 1. Already-materialized blob on the stickerAudio object
        const mediaBlob = saGet('mediaBlob')
        if (mediaBlob && typeof mediaBlob.forceToBlob === 'function') {
          blob = toNonEmptyBlob(mediaBlob.forceToBlob())
        }

        // 2. WhatsApp Web's local media caches (keyed by filehash)
        const filehash = saGet('filehash')
        if (!blob && typeof filehash === 'string' && filehash) {
          const lru = api?.whatsapp?.LruMediaStore
          if (lru && typeof lru.get === 'function') {
            const raw = await lru.get(filehash).catch(() => null)
            blob = toNonEmptyBlob(raw)
          }
          const cache = api?.whatsapp?.MediaBlobCache
          if (!blob && cache && typeof cache.get === 'function') {
            const val = await Promise.resolve(cache.get(filehash)).catch(() => null)
            blob = toNonEmptyBlob(val)
          }
        }

        // 3. Direct downloadMedia() if present on stickerAudio
        if (!blob && typeof sa.downloadMedia === 'function') {
          try {
            const b = await sa.downloadMedia({
              downloadEvenIfExpensive: true,
              isUserInitiated: true,
            })
            blob = toNonEmptyBlob(b)
          } catch {
            /* fall through to downloadManager */
          }
        }

        // 4. Decrypt & download via WhatsApp Web's native DownloadManager
        const directPath = saGet('directPath')
        const encFilehash = saGet('encFilehash')
        const mediaKey = saGet('mediaKey')
        const mediaKeyTimestamp = saGet('mediaKeyTimestamp')
        if (!blob && directPath && mediaKey) {
          const dmMod =
            api?.loader?.search?.(
              (m: any) => typeof m?.downloadManager?.downloadAndMaybeDecrypt === 'function',
              false,
              'DownloadManager',
            ) ??
            api?.loader?.search?.(
              (m: any) => typeof m?.downloadManager?.downloadAndMaybeDecrypt === 'function',
              false,
            )
          const dm = dmMod?.downloadManager
          if (dm && typeof dm.downloadAndMaybeDecrypt === 'function') {
            try {
              const noopQpl = createNoopQpl()
              const decrypted = await dm.downloadAndMaybeDecrypt({
                directPath,
                encFilehash,
                filehash,
                mediaKey,
                mediaKeyTimestamp,
                type: 'audio',
                mode: 'full',
                rmrReason: 1,
                isUserInitiated: true,
                downloadEvenIfExpensive: true,
                qplEvent: noopQpl,
                downloadQplEvent: noopQpl,
                qpl: noopQpl,
                signal: new AbortController().signal,
              })
              blob = toNonEmptyBlob(decrypted)
            } catch {
              /* fall through to direct WebCrypto decryption */
            }
          }
        }

        // 5. Direct WebCrypto HKDF-SHA256 + AES-256-CBC fallback (immune to WA Web QPL changes)
        if (!blob && mediaKey) {
          const rawCandidates = [saGet('deprecatedMms3Url'), saGet('url'), directPath]
          const candidateUrls: string[] = []
          for (const raw of rawCandidates) {
            if (typeof raw !== 'string' || !raw) continue
            const normalized = raw.startsWith('http')
              ? raw
              : raw.startsWith('/')
                ? `https://mmg.whatsapp.net${raw}`
                : ''
            if (normalized && !candidateUrls.includes(normalized)) {
              candidateUrls.push(normalized)
            }
          }
          if (candidateUrls.length > 0) {
            blob = await decryptWhatsAppAudioBlob(candidateUrls, mediaKey, mime)
          }
        }

        if (!blob || blob.size === 0) {
          console.warn('[wui] stickerAudio download returned empty', {
            keys: Object.keys(sa),
            hasDirectPath: Boolean(directPath),
            hasMediaKey: Boolean(mediaKey),
            hasEncFilehash: Boolean(encFilehash),
          })
          return null
        }
        const url = URL.createObjectURL(blob)
        stickerAudioUrls.set(messageId, url)
        if (stub) stickerAudioUrls.set(stub, url)
        return url
      } catch (err) {
        console.warn('[wui] failed to download sticker audio', err)
        return null
      } finally {
        stickerAudioPending.delete(messageId)
      }
    })()

    stickerAudioPending.set(messageId, task)
    return task
  }

  async function loadMediaUrl(messageId: string): Promise<string | null> {
    if (!messageId) return null
    const recovered =
      recoveredMedia.get(messageId) ?? recoveredMedia.get(deletedKey(messageId))
    if (recovered) return recovered
    const cached = mediaUrls.get(messageId)
    if (cached) return cached
    const pending = mediaPending.get(messageId)
    if (pending) return pending

    const task = (async () => {
      try {
        const api = wpp()
        let blob: any = null
        try {
          blob = await api?.chat?.downloadMedia?.(messageId)
        } catch {
          blob = null
        }
        if (!blob) {
          // Forwarded stickers and media still settling in the store can miss
          // the chat helper; the message model can download the same media.
          try {
            const model: any = await api?.chat?.getMessageById?.(messageId)
            if (model && typeof model.downloadMedia === 'function') {
              blob = await model.downloadMedia()
            }
          } catch {
            blob = null
          }
        }
        if (!blob) return null
        const url = URL.createObjectURL(blob)
        mediaUrls.set(messageId, url)
        evictMediaUrls(messageId)
        return url
      } catch {
        return null
      } finally {
        mediaPending.delete(messageId)
      }
    })()

    mediaPending.set(messageId, task)
    return task
  }

  // Every status item in chronological order. `getAllMsgs()` is the model's
  // own merge of its collections; the `msgs` collection and the single
  // `lastStatus` item are the fallbacks when it is missing or empty.
  function rawStatusItems(status: any): any[] {
    if (!status) return []
    let items: any[] = []
    try {
      if (typeof status.getAllMsgs === 'function') {
        items = extractModels(status.getAllMsgs())
      }
    } catch {
      items = []
    }
    if (items.length === 0) {
      items = extractModels(modelGet(status, 'msgs') ?? status?.msgs)
    }
    if (items.length === 0) {
      const last = modelGet(status, 'lastStatus') ?? status?.lastStatus
      if (last) items = [last]
    }
    const statusSeconds = statusSecondsOf(status)
    return [...items].sort(
      (a, b) => statusItemSeconds(a, statusSeconds) - statusItemSeconds(b, statusSeconds),
    )
  }

  function statusSecondsOf(value: any): number {
    const seconds = modelGet(value, 't') ?? value?.t
    return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  }

  // Per-item post time in seconds; the model timestamp is the fallback when
  // an item carries no `t` of its own.
  function statusItemSeconds(item: any, fallbackSeconds: number): number {
    const seconds = statusSecondsOf(item)
    return seconds > 0 ? seconds : fallbackSeconds
  }

  function statusItemType(item: any): string {
    const type = modelGet(item, 'type') ?? item?.type
    return typeof type === 'string' && type ? type : 'chat'
  }

  // Ciphertext and revoked items never render; a system item renders only
  // when it carries visible text.
  function isUsableStatusItem(item: any): boolean {
    const type = statusItemType(item)
    if (type === 'ciphertext' || type === 'revoked') return false
    if (isSystemMessage(type) && !textOf(item)) return false
    return true
  }

  // expireTs arrives in seconds or milliseconds depending on the model;
  // normalize onto epoch ms (anything else counts as "not available").
  function statusExpireMs(value: any): number | null {
    if (value instanceof Date) return value.getTime() || null
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
    return value < 1e11 ? value * 1000 : value
  }

  function isExpiredStatusItem(item: any, modelExpireMs: number | null, now: number): boolean {
    const itemExpireMs = statusExpireMs(modelGet(item, 'expireTs') ?? item?.expireTs)
    if (itemExpireMs !== null) return itemExpireMs <= now
    if (modelExpireMs !== null) return modelExpireMs <= now
    const seconds = statusSecondsOf(item)
    if (seconds > 0) return seconds * 1000 + STATUS_TTL_MS <= now
    return false
  }

  // Author is the item author, then the model id. The item msg id is never
  // used here: its `remote` is the status broadcast list, not the author.
  function statusAuthorOf(model: any, items: any[]): string {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const author = normWid(serialized(modelGet(items[index], 'author') ?? items[index]?.author))
      if (author) return author
    }
    return normWid(serialized(modelGet(model, 'id') ?? model?.id))
  }

  function statusEntryOf(model: any, nameHint?: string): StatusEntry | null {
    const now = Date.now()
    const modelExpireMs = statusExpireMs(modelGet(model, 'expireTs') ?? model?.expireTs)
    const validItems = rawStatusItems(model).filter(
      (item) => isUsableStatusItem(item) && !isExpiredStatusItem(item, modelExpireMs, now),
    )
    if (validItems.length === 0) return null
    const chatId = statusAuthorOf(model, validItems)
    if (!chatId) return null
    const statusSeconds = statusSecondsOf(model)
    let lastSeconds = 0
    for (const item of validItems) {
      lastSeconds = Math.max(lastSeconds, statusItemSeconds(item, statusSeconds))
    }
    const unreadCount = modelGet(model, 'unreadCount') ?? model?.unreadCount ?? 0
    return {
      chatId,
      name: nameHint || '',
      timestamp: Math.max(statusSeconds, lastSeconds) * 1000,
      unread: unreadCount > 0,
      total: validItems.length,
    }
  }

  function stubChat(id: string, name: string, isGroup = false): Chat {
    return {
      id,
      name,
      isGroup,
      favorite: false,
      unread: 0,
      muted: false,
      pinned: false,
      archived: false,
      timestamp: 0,
      preview: '',
      previewFromMe: false,
      previewAck: 0,
      online: false,
      typing: false,
    }
  }

  async function fetchNewsletterPage(
    query: string,
    options?: NewsletterSearchOptions,
  ): Promise<NewsletterSearchPage> {
    const empty: NewsletterSearchPage = { hits: [], endCursor: null, hasNextPage: false }
    if (!query?.trim()) return empty
    const api = wpp()
    if (typeof api?.newsletter?.search !== 'function') return empty
    const searchOptions: any = { limit: 20 }
    if (options?.categories?.length) searchOptions.categories = options.categories
    if (options?.cursorToken) searchOptions.cursorToken = options.cursorToken
    const result: any = await api.newsletter.search(query, searchOptions)
    const rawHits: any[] = result?.newsletters ?? []
    const hits = rawHits.flatMap((item: any) => {
      try {
        const id = item?.idJid || item?.id || ''
        if (!id || !id.endsWith('@newsletter')) return []
        const pictureRaw = typeof item.picture === 'string' ? item.picture : ''
        const picture = pictureRaw.startsWith('/')
          ? `https://mmg.whatsapp.net${pictureRaw}`
          : pictureRaw
        const verification = item.verification ?? item.verified
        const verified =
          typeof verification === 'boolean'
            ? verification
            : typeof verification === 'string'
              ? /verif/i.test(verification) && !/unverif/i.test(verification)
              : Boolean(verification)
        return [
          {
            id,
            name: item.name || id,
            description: item.description ?? item.desc ?? '',
            subscribers: item.subscribersCount ?? item.subscribers ?? 0,
            picture,
            verified,
            handle: item.handle ?? null,
          },
        ]
      } catch {
        return []
      }
    })
    return {
      hits,
      endCursor: result?.pageInfo?.endCursor ?? null,
      hasNextPage: Boolean(result?.pageInfo?.hasNextPage),
    }
  }

  function subscribe<T>(event: string, handler: (payload: T) => void) {
    const api = wpp()
    if (!api?.on) return () => {}
    api.on(event, handler)
    return () => {
      try {
        api.off?.(event, handler)
      } catch {
        /* ignore */
      }
    }
  }

  // wa-js names the four disallowed-list groups differently from our keys.
  // 'about' and 'status' share WhatsApp's "status" list.
  function privacyListType(key: string): string | null {
    switch (key) {
      case 'lastSeen':
        return 'last'
      case 'profilePicture':
        return 'profile'
      case 'about':
      case 'status':
        return 'status'
      case 'groupAdd':
        return 'groupadd'
      default:
        return null
    }
  }

  async function readPrivacyList(key: string): Promise<string[]> {
    const fn = wpp()?.privacy?.getDisallowedList
    const type = privacyListType(key)
    if (typeof fn !== 'function' || !type) return []
    try {
      const raw: any = await fn(type)
      return Array.isArray(raw) ? raw.map(serialized).filter(Boolean) : []
    } catch {
      return []
    }
  }

  // Listens on a native collection (MsgStore, ChatStore). Those stores can
  // still be missing right after the loader reports ready (slow start), so
  // attach as soon as the store shows up instead of silently doing nothing.
  function onNativeStore(
    name: 'MsgStore' | 'ChatStore',
    bindings: [events: string, handler: (model: any) => void][],
  ): () => void {
    let store: any = null
    let timer: number | null = null
    let stopped = false
    const attach = (): boolean => {
      const candidate: any = (wpp()?.whatsapp as any)?.[name]
      if (!candidate || typeof candidate.on !== 'function') return false
      try {
        for (const [events, handler] of bindings) candidate.on(events, handler)
        store = candidate
      } catch {
        /* retried below */
      }
      return !!store
    }
    if (!attach()) {
      timer = window.setInterval(() => {
        if (stopped || attach()) {
          if (timer !== null) window.clearInterval(timer)
          timer = null
        }
      }, 1000)
    }
    return () => {
      stopped = true
      if (timer !== null) window.clearInterval(timer)
      if (!store) return
      try {
        for (const [events, handler] of bindings) store.off(events, handler)
      } catch {
        /* ignore */
      }
    }
  }

  // Restore deletions saved before the last reload (TTL enforced on load).
  for (const entry of loadDeletedCache()) {
    if (Date.now() - entry.savedAt >= DELETED_TTL_MS) continue
    const key = deletedKey(entry.message.id)
    deletedCache.set(key, entry)
    recoveredMessages.set(key, entry.message)
    if (entry.url) rememberRecoveredMedia(entry.message.id, entry.url)
  }

  // WA Web Plus saves deleted messages from the native model and dispatches
  // this event in the same page. Capture it so a deletion that happens while
  // the chat is open is restored even if its native backup fields are gone.
  if (typeof window !== 'undefined') {
    toAngularHandler = (event) => {
      try {
        const detail = (event as CustomEvent).detail
        if (!detail || detail.action !== 'saveDeletedMessage') return
        const recovered = recoveredFromEvent(detail)
        if (!recovered) return
        const merged = cacheRecovered(recovered)
        for (const listener of recoveredListeners) listener(merged)
      } catch {
        /* a malformed third-party event must never break the chat */
      }
    }
    window.addEventListener('toAngular', toAngularHandler)
  }

  return {
    async me(): Promise<Me> {
      try {
        const api = wpp()
        const wid = api?.conn?.getMyUserWid?.() ?? api?.conn?.getMyUserId?.()
        const id = serialized(wid)
        let name = 'You'
        try {
          const contact = await api?.contact?.get?.(wid)
          name = contact?.name || contact?.pushname || name
        } catch {
          /* ignore */
        }
        return { id, name }
      } catch {
        return { id: '', name: 'You' }
      }
    },

    async listChats(options) {
      const api = wpp()
      if (!api?.chat?.list) throw new Error('WPP.chat.list unavailable')
      const archived = !!options?.archived
      const raw: any[] = await api.chat.list({ count: 500, onlyArchived: archived })
      const nameWids: any[] = []
      for (const item of raw ?? []) {
        const lastMsg = lastOf(item?.msgs)
        if (lastMsg?.author) nameWids.push(lastMsg.author)
        const preview = item?.previewMessage
        if (preview && typeof preview === 'object' && preview.author) nameWids.push(preview.author)
        if (item?.contact?.id) nameWids.push(item.contact.id)
      }
      await primeNames(nameWids)
      return sortChats(
        (raw ?? [])
          .flatMap((item) => {
            try {
              return [toChat(item)]
            } catch {
              return []
            }
          })
          .filter(
            (chat) =>
              chat.id &&
              !chat.id.endsWith('@broadcast') &&
              !chat.id.endsWith('@newsletter') &&
              (archived ? chat.archived : !chat.archived),
          ),
      )
    },

    // Fresh snapshot of one chat from the native store: the source of truth
    // for its preview after edits, deletes and late decrypts.
    async getChat(chatId) {
      const model = chatModel(chatId)
      if (!model) return null
      const last = lastPreviewable(model?.msgs)
      if (last?.author) await primeNames([last.author])
      try {
        const chat = toChat(model)
        return chat.id ? chat : null
      } catch {
        return null
      }
    },

    async getMessages(chatId, count = 50, beforeId) {
      const api = wpp()
      if (!api?.chat?.getMessages) return []
      // Paging uses the native msgFindQuery anchor, which also pulls older
      // history from the phone when it is not in the local store yet.
      const raw: any[] = await api.chat.getMessages(
        chatId,
        beforeId ? { count, id: beforeId, direction: 'before' } : { count },
      )
      const pinnedIds = pinnedMessageIds(chatId)
      const nameWids: any[] = []
      for (const item of raw ?? []) {
        if (item?.author) nameWids.push(item.author)
        try {
          if (item?.quotedParticipant) nameWids.push(item.quotedParticipant)
        } catch {
          /* ignore */
        }
      }
      await primeNames(nameWids)
      const seen = new Set<string>()
      let list: Message[] = []

      for (const item of raw ?? []) {
        if (hdParentKey(item) || isProtocolMessage(item)) continue
        let message: Message
        try {
          message = toMessage(item, chatId)
        } catch {
          continue
        }
        if (message.id && pinnedIds.has(message.id)) message.pinned = true
        const seenKey = message.dedupeKey ?? message.id
        if (!message.id || seen.has(seenKey)) continue
        // Empty placeholders (Meta AI prompts/echoes, empty rich responses)
        // are not messages the UI can render.
        if (!message.body && !message.interactive) continue
        seen.add(seenKey)
        list.push(message)
      }

      // Recovered deletions (live WA Web Plus events and the small cache that
      // survives reloads). Merge by stub so a native revoked placeholder and
      // its recovered content never become two bubbles.
      for (const original of recoveredMessages.values()) {
        if (original.chatId !== chatId) continue
        // The native placeholder owns the position: WA Web Plus events can
        // carry a "now" timestamp when the model was already gone, which
        // would otherwise move an old deletion to the bottom of the chat.
        const native = list.find(
          (message) =>
            message.id === original.id ||
            (original.dedupeKey !== undefined && message.dedupeKey === original.dedupeKey) ||
            deletedKey(message.id) === deletedKey(original.id),
        )
        const recovered = native
          ? { ...original, timestamp: native.timestamp, fromMe: native.fromMe }
          : original
        list = mergeMessage(list, recovered)
      }

      // Seed historical reactions for the newest messages only: getReactions
      // is one call per message, so bound the N+1 to the last 50 and skip
      // messages already in the cache. Failures stay silent per item.
      if (typeof api?.chat?.getReactions === 'function') {
        const targets = [...list]
          .sort((a, b) => a.timestamp - b.timestamp)
          .slice(-50)
          .filter(
            (message) =>
              message.id && !reactionCache.has(message.id) && !reactionSeeded.has(message.id),
          )
        await Promise.allSettled(
          targets.map(async (message) => {
            try {
              const data = await api.chat.getReactions(message.id)
              seedReactions(message.id, data)
              reactionSeeded.add(message.id)
            } catch {
              /* ignore */
            }
          }),
        )
        for (const message of list) {
          const seeded = reactionsFor(message.id)
          if (seeded) message.reactions = seeded
        }
      }

      return list.sort((a, b) => a.timestamp - b.timestamp)
    },

    async sendText(chatId, text, options) {
      const api = wpp()
      const quotedId = typeof options === 'string' ? options : options?.quotedId
      const mentions = typeof options === 'string' ? undefined : options?.mentions
      // No waitForAck: the message is in the store (clock tick) right away
      // and ack events move it on; blocking here froze the composer offline.
      const result = await api.chat.sendTextMessage(chatId, text, {
        waitForAck: false,
        delay: 0,
        ...(quotedId ? { quotedMsg: quotedId } : {}),
        ...(mentions && mentions.length > 0
          ? { mentionedList: mentions, detectMentioned: true }
          : chatId.endsWith('@g.us')
            ? { detectMentioned: true }
            : {}),
      })
      const sentId = serialized(result?.id)
      return {
        id: sentId || `local-${Date.now()}-${++localCounter}`,
        dedupeKey: sentId ? messageStub(sentId) : undefined,
        chatId,
        body: text,
        timestamp: Date.now(),
        fromMe: true,
        ack: result?.ack ?? 1,
        ...(mentions && mentions.length > 0 ? { mentions } : {}),
        system: false,
        type: 'chat',
      }
    },

    async editMessage(messageId, newText, mentions) {
      const fn = wpp()?.chat?.editMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.editMessage unavailable')
      await fn(messageId, newText, {
        ...(mentions && mentions.length > 0
          ? { mentionedList: mentions, detectMentioned: true }
          : {}),
      })
    },

    async markRead(chatId) {
      try {
        await wpp()?.chat?.markIsRead?.(chatId)
      } catch {
        /* ignore */
      }
    },

    async markUnread(chatId) {
      const fn = wpp()?.chat?.markIsUnread
      if (typeof fn !== 'function') throw new Error('WPP.chat.markIsUnread unavailable')
      await fn(chatId)
    },

    async setPinned(chatId, pinned) {
      const fn = wpp()?.chat?.pin
      if (typeof fn !== 'function') throw new Error('WPP.chat.pin unavailable')
      await fn(chatId, pinned)
    },

    async setMuted(chatId, muted, durationSeconds) {
      const api = wpp()
      if (muted) {
        const fn = api?.chat?.mute
        if (typeof fn !== 'function') throw new Error('WPP.chat.mute unavailable')
        if (durationSeconds === 'always') {
          await fn(chatId, { expiration: -1 })
        } else {
          const duration =
            typeof durationSeconds === 'number' && durationSeconds > 0
              ? durationSeconds
              : 8 * 60 * 60
          await fn(chatId, { duration })
        }
      } else {
        const fn = api?.chat?.unmute
        if (typeof fn !== 'function') throw new Error('WPP.chat.unmute unavailable')
        await fn(chatId)
      }
      knownMuted.set(chatId, muted)
    },

    async setArchived(chatId, archived) {
      const fn = wpp()?.chat?.archive
      if (typeof fn !== 'function') throw new Error('WPP.chat.archive unavailable')
      await fn(chatId, archived)
    },

    async clearChat(chatId, keepStarred = true) {
      const fn = wpp()?.chat?.clear
      if (typeof fn !== 'function') throw new Error('WPP.chat.clear unavailable')
      await fn(chatId, keepStarred)
      chatMediaCache.delete(chatId)
    },

    async deleteChat(chatId) {
      const fn = wpp()?.chat?.delete
      if (typeof fn !== 'function') throw new Error('WPP.chat.delete unavailable')
      await fn(chatId)
      chatMediaCache.delete(chatId)
    },

    async searchMessages(query, chatId) {
      const term = query.trim().toLowerCase()
      if (!term) return []
      const store: any = wpp()?.whatsapp?.MsgStore
      const rawModels: any[] = store?.getModelsArray?.() ?? store?.models ?? []
      const matches: Message[] = []
      for (const raw of rawModels) {
        try {
          const cid = serialized(raw?.id?.remote ?? raw?.from ?? raw?.to)
          if (!cid || cid.endsWith('@broadcast') || cid.endsWith('@newsletter')) continue
          if (chatId && cid !== chatId) continue
          const text = textOf(raw)
          if (!text || !text.toLowerCase().includes(term)) continue
          const msg = toMessage(raw, cid)
          if (msg.system || msg.deleted || msg.type === 'revoked') continue
          matches.push(msg)
        } catch {
          /* skip malformed */
        }
      }
      matches.sort((a, b) => b.timestamp - a.timestamp)
      return matches.slice(0, 50)
    },

    async listStarredMessages() {
      const api: any = wpp()
      const starredCol = api?.whatsapp?.StarredMsgCollection
      const msgStore = api?.whatsapp?.MsgStore
      const rawModels: any[] =
        (starredCol?.getModelsArray?.() ?? starredCol?.models ?? []).length > 0
          ? (starredCol?.getModelsArray?.() ?? starredCol?.models ?? [])
          : (msgStore?.getModelsArray?.() ?? msgStore?.models ?? []).filter(
              (m: any) => m?.star === true || m?.isStarred === true,
            )
      const list: Message[] = []
      const seen = new Set<string>()
      for (const raw of rawModels) {
        try {
          const cid = serialized(raw?.id?.remote ?? raw?.from ?? raw?.to)
          if (!cid) continue
          const msg = toMessage(raw, cid)
          if (seen.has(msg.id) || msg.system || msg.deleted || msg.type === 'revoked') continue
          seen.add(msg.id)
          list.push({ ...msg, star: true })
        } catch {
          /* skip malformed */
        }
      }
      list.sort((a, b) => b.timestamp - a.timestamp)
      return list.slice(0, 100)
    },

    async downloadMedia(messageId) {
      return loadMediaUrl(messageId)
    },

    async downloadStickerAudio(messageId) {
      return loadStickerAudioUrl(messageId)
    },

    async sendReaction(messageId, reaction) {
      const fn = wpp()?.chat?.sendReactionToMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.sendReactionToMessage unavailable')
      await fn(messageId, reaction)
      const mineId = mySerializedIds()[0] || 'me@c.us'
      setReactionEntry(messageId, mineId, reaction || '')
    },

    async deleteMessage(chatId, messageId, revoke) {
      const fn = wpp()?.chat?.deleteMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.deleteMessage unavailable')
      // wa-js signature: deleteMessage(chatId, ids, deleteMediaInDevice?, revoke?)
      const result = await fn(chatId, messageId, false, revoke)
      // A refused revoke resolves instead of throwing; never let the UI
      // drop a message that still exists for everyone.
      const outcome = Array.isArray(result) ? result[0] : result
      if (revoke && outcome && outcome.isRevoked === false) {
        throw new Error('WhatsApp did not delete this message for everyone')
      }
      if (!revoke && outcome && outcome.isDeleted === false) {
        throw new Error('WhatsApp did not delete this message')
      }
      reactionCache.delete(messageId)
      reactionSeeded.delete(messageId)
      starred.delete(messageId)
      chatMediaCache.delete(chatId)
    },

    async starMessage(messageId, star) {
      const fn = wpp()?.chat?.starMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.starMessage unavailable')
      await fn(messageId, star)
      starred.set(messageId, star)
    },

    async markPlayed(messageId) {
      const fn = wpp()?.chat?.markPlayed
      if (typeof fn !== 'function') throw new Error('WPP.chat.markPlayed unavailable')
      await fn(messageId)
    },

    async forwardMessage(messageId, toChatId) {
      const fn = wpp()?.chat?.forwardMessages
      if (typeof fn !== 'function') throw new Error('WPP.chat.forwardMessages unavailable')
      const failed = await fn(toChatId, [messageId])
      if (Array.isArray(failed) && failed.length > 0) {
        throw new Error('WhatsApp could not forward this message')
      }
    },

    async pinMessage(messageId, pinned) {
      const api = wpp()
      const fn = pinned ? api?.chat?.pinMsg : api?.chat?.unpinMsg
      if (typeof fn !== 'function') throw new Error('WPP.chat.pinMsg unavailable')
      const outcome = await fn(messageId)
      // A refusal (e.g. admins-only pinning) resolves with a non-OK result.
      const result = outcome?.result
      if (typeof result === 'string' && result.toUpperCase() !== 'OK') {
        throw new Error(`WhatsApp refused the pin (${result})`)
      }
    },

    async reportMessage(message) {
      const api = wpp()
      const report = api?.contact?.reportContact
      if (typeof report !== 'function') throw new Error('WPP.contact.reportContact unavailable')
      const raw = await api?.chat?.getMessageById?.(message.id)
      // In a group the report goes to the sender; in a 1:1 chat to the chat.
      const target = message.author || message.chatId
      const result = await report(target, 'MessageMenu', raw)
      if (result?.errorText) throw new Error(result.errorText)
    },

    async getMessageInfo(messageId) {
      const fn = wpp()?.chat?.getMessageACK
      if (typeof fn !== 'function') throw new Error('WPP.chat.getMessageACK unavailable')
      const data: any = await fn(messageId)
      const toEpochMs = (value: any): number | null => {
        if (value instanceof Date) return value.getTime() || null
        if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
        // wa-js ACK timestamps arrive in seconds; client timestamps are ms.
        return value < 1e11 ? value * 1000 : value
      }
      const rawParticipants = Array.isArray(data?.participants) ? data.participants : []
      const idOf = (participant: any): string =>
        normWid(
          serialized(participant?.wid) ||
            (typeof participant?.id === 'string' ? participant.id : serialized(participant?.id)) ||
            '',
        )
      await primeNames(rawParticipants.map(idOf).filter(Boolean))
      const seenIds = new Set<string>()
      const participants: {
        id: string
        name: string
        deliveredAt: number | null
        readAt: number | null
        playedAt: number | null
      }[] = rawParticipants.flatMap((participant: any) => {
        const id = idOf(participant)
        if (!id || seenIds.has(id)) return []
        seenIds.add(id)
        return [
          {
            id,
            name: contactName(id) || id.split('@')[0],
            deliveredAt: toEpochMs(participant?.deliveredAt),
            readAt: toEpochMs(participant?.readAt),
            playedAt: toEpochMs(participant?.playedAt),
          },
        ]
      })
      const earliest = (key: 'deliveredAt' | 'readAt' | 'playedAt') => {
        const values = participants
          .map((participant) => participant[key])
          .filter((value): value is number => value !== null)
        return values.length > 0 ? Math.min(...values) : null
      }
      return {
        deliveredAt: earliest('deliveredAt'),
        readAt: earliest('readAt'),
        playedAt: earliest('playedAt'),
        participants,
      }
    },

    async sendFile(chatId, file, caption, options) {
      const fn = wpp()?.chat?.sendFileMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.sendFileMessage unavailable')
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
      const result = await fn(chatId, file, {
        type: options?.asDocument ? 'document' : 'auto-detect',
        filename: file.name || undefined,
        caption: caption?.trim() || undefined,
        ...(viewOnce ? { isViewOnce: true } : {}),
        ...(options?.quotedId ? { quotedMsg: options.quotedId } : {}),
        ...(options?.mentions && options.mentions.length > 0
          ? { mentionedList: options.mentions, detectMentioned: true }
          : {}),
      })
      const sentId = serialized(result?.id)
      return {
        id: sentId || `local-${Date.now()}-${++localCounter}`,
        dedupeKey: sentId ? messageStub(sentId) : undefined,
        chatId,
        body: viewOnce
          ? "You sent a view once message. It can only be opened on the recipient's phone."
          : caption?.trim() || typeLabel(type),
        timestamp: Date.now(),
        fromMe: true,
        ack: result?.ack ?? 1,
        system: viewOnce,
        type,
        ...(viewOnce ? { viewOnce: true } : {}),
      }
    },

    async sendSticker(chatId, blob, options) {
      const api = wpp()
      const fn = api?.chat?.sendFileMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.sendFileMessage unavailable')
      const webp = await isWebpBlob(blob)
      const sendBlob =
        webp && (blob.type || '').toLowerCase() !== 'image/webp'
          ? new Blob([blob], { type: 'image/webp' })
          : blob
      if (webp) {
        ensureWebpStickerPreserveHook(api)
        preserveWebpStickerDepth += 1
      }
      let result: any
      try {
        result = options?.stickerAudio
          ? await sendNativeSoundSticker(
              api,
              chatId,
              sendBlob,
              options.stickerAudio.blob,
              options.stickerAudio.durationSec,
              options.quotedId,
            )
          : await fn(chatId, sendBlob, {
              type: 'sticker',
              ...(options?.quotedId ? { quotedMsg: options.quotedId } : {}),
            })
      } finally {
        if (webp) preserveWebpStickerDepth -= 1
      }
      const sentId = serialized(result?.id)
      const finalId = sentId || `local-${Date.now()}-${++localCounter}`
      const stub = sentId ? messageStub(sentId) : undefined
      if (options?.stickerAudio) {
        const audioUrl = URL.createObjectURL(options.stickerAudio.blob)
        stickerAudioUrls.set(finalId, audioUrl)
        if (stub) stickerAudioUrls.set(stub, audioUrl)
        void saveStickerAudio(
          blob,
          options.stickerAudio.blob,
          options.stickerAudio.durationSec,
        ).then((hash) => {
          if (hash) rememberSentStickerAudioMsg([finalId, stub], hash)
        })
      }
      return {
        id: finalId,
        dedupeKey: stub,
        chatId,
        body: typeLabel('sticker'),
        timestamp: Date.now(),
        fromMe: true,
        ack: result?.ack ?? 1,
        system: false,
        type: 'sticker',
        mimetype: blob.type || 'image/webp',
        ...(options?.stickerAudio ? { hasStickerAudio: true } : {}),
      }
    },

    async sendAudio(chatId, blob, options) {
      const fn = wpp()?.chat?.sendFileMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.sendFileMessage unavailable')
      const isOgg = (blob.type || '').toLowerCase().includes('ogg')
      const viewOnce = !!options?.viewOnce
      const result = await fn(chatId, blob, {
        type: 'audio',
        isPtt: true,
        waveform: true,
        ...(viewOnce ? { isViewOnce: true } : {}),
        ...(isOgg ? { mimetype: 'audio/ogg; codecs=opus', filename: 'voice-note.ogg' } : {}),
        ...(options?.quotedId ? { quotedMsg: options.quotedId } : {}),
      })
      const sentId = serialized(result?.id)
      return {
        id: sentId || `local-${Date.now()}-${++localCounter}`,
        dedupeKey: sentId ? messageStub(sentId) : undefined,
        chatId,
        body: viewOnce
          ? "You sent a view once message. It can only be opened on the recipient's phone."
          : typeLabel('ptt'),
        timestamp: Date.now(),
        fromMe: true,
        ack: result?.ack ?? 1,
        system: viewOnce,
        type: 'ptt',
        ...(viewOnce ? { viewOnce: true } : {}),
      }
    },

    async sendPoll(chatId, name, options, selectableCount = 1) {
      const fn = wpp()?.chat?.sendCreatePollMessage
      if (typeof fn !== 'function') throw new Error('WPP.chat.sendCreatePollMessage unavailable')
      const cleanOpts = options.map((o) => o.trim()).filter(Boolean)
      const result = await fn(chatId, name.trim(), cleanOpts, {
        selectableCount,
      })
      const sentId = serialized(result?.id)
      return {
        id: sentId || `local-${Date.now()}-${++localCounter}`,
        dedupeKey: sentId ? messageStub(sentId) : undefined,
        chatId,
        body: name.trim(),
        timestamp: Date.now(),
        fromMe: true,
        ack: result?.ack ?? 1,
        system: false,
        type: 'poll_creation',
        poll: {
          name: name.trim(),
          options: cleanOpts.map((opt) => ({ name: opt, votes: 0 })),
          selectableCount,
        },
      }
    },

    async replyToButton(chatId, messageId, button) {
      const api: any = wpp()
      if (button.source === 'hydrated' && typeof api?.chat?.replyToButtonMessage === 'function') {
        try {
          await api.chat.replyToButtonMessage(chatId, messageId, { buttonIndex: button.index })
          return
        } catch {
          /* fall through to direct sendTextMsgToChat / sendTextMessage */
        }
      }
      const chat = api?.whatsapp?.ChatStore?.get?.(chatId)
      const quotedMsg = api?.whatsapp?.MsgStore?.get?.(messageId)
      const sendToChat = api?.whatsapp?.functions?.sendTextMsgToChat
      if (chat && typeof sendToChat === 'function') {
        try {
          await sendToChat(chat, button.label, {
            ...(quotedMsg ? { quotedMsg } : {}),
            selectedButtonId: button.id,
            selectedId: button.id,
            selectedIndex: button.index,
          })
          return
        } catch {
          /* fall through to sendTextMessage */
        }
      }
      const sendText = api?.chat?.sendTextMessage
      if (typeof sendText !== 'function') throw new Error('WPP.chat.sendTextMessage unavailable')
      await sendText(chatId, button.label, { quotedMsg: messageId })
    },

    async getCalls() {
      const api = wpp()
      if (!api?.chat?.list || !api?.chat?.getMessages) return []
      const chats: any[] = await api.chat.list({ count: 30 })
      const byId = new Map<string, Chat>()
      for (const raw of chats ?? []) {
        try {
          const chat = toChat(raw)
          byId.set(chat.id, chat)
        } catch {
          /* ignore this chat */
        }
      }

      const baseOf = (id: string) => id.split('@')[0].split(':')[0]
      const myBases = new Set<string>()
      try {
        for (const wid of [api?.conn?.getMyUserLid?.(), api?.conn?.getMyUserWid?.()]) {
          const serializedWid = serialized(wid)
          if (serializedWid) myBases.add(baseOf(serializedWid))
        }
      } catch {
        /* ignore */
      }
      const isMe = (id: string) => !!id && myBases.has(baseOf(id))

      // WhatsApp replicates one call log into many chats. Collect every copy,
      // then resolve the person from participants/creator, not from whichever
      // copy happened to be scanned first. Revisiting a copy merges best-of:
      // longest numeric duration, a non-empty final outcome, and whichever
      // copy carries creator/participants.
      type Copy = {
        sources: Chat[]
        remote: string
        timestamp: number
        duration: number
        video: boolean
        fromMe: boolean
        outcomeRaw: any
        outcomeIsFinal: boolean
        creator: string
        participants: any[]
      }
      const copies = new Map<string, Copy>()

      const outcomeOf = (item: any) => {
        if (!isEmptyOutcome(item?.finalCallOutcome)) {
          return { raw: item.finalCallOutcome, isFinal: true }
        }
        if (!isEmptyOutcome(item?.callOutcome)) {
          return { raw: item.callOutcome, isFinal: false }
        }
        return null
      }
      const participantsOf = (item: any): any[] => {
        try {
          return Array.isArray(item?.callParticipants) ? item.callParticipants : []
        } catch {
          return []
        }
      }
      const durationOf = (item: any): number =>
        typeof item?.callDuration === 'number' && item.callDuration > 0 ? item.callDuration : 0

      for (const sourceChat of byId.values()) {
        let msgs: any[] = []
        try {
          msgs = await api.chat.getMessages(sourceChat.id, {
            count: 30,
            includeCallMessages: true,
          })
        } catch {
          continue
        }
        for (const item of msgs ?? []) {
          if (item?.type !== 'call_log') continue
          // Dedupe by stub: the same call replicated across chats differs in
          // remote/lid form but shares the MsgKey stub.
          const key = item?.id?.id || messageStub(serialized(item?.id))
          if (!key) continue
          const outcome = outcomeOf(item)
          const parts = participantsOf(item)
          const remote = serialized(item?.id?.remote)
          const existing = copies.get(key)
          if (!existing) {
            copies.set(key, {
              sources: [sourceChat],
              remote,
              timestamp: (item.t ?? 0) * 1000,
              duration: durationOf(item),
              video: !!item.isVideoCall,
              fromMe: !!item?.id?.fromMe,
              outcomeRaw: outcome?.raw,
              outcomeIsFinal: !!outcome?.isFinal,
              creator: normWid(item?.callCreator),
              participants: parts,
            })
          } else {
            if (!existing.sources.some((source) => source.id === sourceChat.id)) {
              existing.sources.push(sourceChat)
            }
            const duration = durationOf(item)
            if (duration > existing.duration) existing.duration = duration
            if (typeof item.t === 'number' && item.t * 1000 > existing.timestamp) {
              existing.timestamp = item.t * 1000
            }
            if (!existing.video && item.isVideoCall) existing.video = true
            // fromMe consolidado: any copy saying "mine" wins, the same
            // best-of rule as duration/outcome/creator/participants.
            if (item?.id?.fromMe) existing.fromMe = true
            if (!existing.remote && remote) existing.remote = remote
            if (
              outcome &&
              (isEmptyOutcome(existing.outcomeRaw) ||
                (outcome.isFinal && !existing.outcomeIsFinal))
            ) {
              existing.outcomeRaw = outcome.raw
              existing.outcomeIsFinal = outcome.isFinal
            }
            if (!existing.creator) {
              const creator = normWid(item?.callCreator)
              if (creator) existing.creator = creator
            }
            if (parts.length > 0) {
              // Union across copies (deduped canonically by normWid when
              // the pending records are built below), so a partial copy
              // never hides participants a later copy carries.
              existing.participants =
                existing.participants.length === 0
                  ? parts
                  : [...existing.participants, ...parts]
            }
          }
        }
      }

      type PendingCall = Omit<
        CallRecord,
        'chatName' | 'chatId' | 'participants' | 'creatorName'
      > & {
        personId: string
        groupId?: string
        participantEntries: { id: string; isAdmin: boolean }[]
        creatorId?: string
      }
      const pending: PendingCall[] = []
      const nameWids: string[] = []

      for (const [key, copy] of copies) {
        const { sources } = copy
        const entryById = new Map<string, { id: string; isAdmin: boolean }>()
        for (const part of copy.participants) {
          try {
            const pid = normWid(
              part?.participant ?? part?.id ?? part?.wid ?? part?.jid ?? part,
            )
            if (!pid) continue
            const isAdmin = !!(part?.isAdmin || part?.isSuperAdmin)
            const previous = entryById.get(pid)
            if (previous) previous.isAdmin = previous.isAdmin || isAdmin
            else entryById.set(pid, { id: pid, isAdmin })
          } catch {
            /* ignore this participant */
          }
        }
        const participantEntries = [...entryById.values()]
        const participantIds = participantEntries.map((entry) => entry.id)
        const creator = copy.creator
        for (const id of participantIds) nameWids.push(id)
        if (creator) nameWids.push(creator)
        const others = participantIds.filter((id) => !isMe(id))

        // Identity fallback: item.id.remote when available, sources[0] only
        // as the last resort.
        const remote = copy.remote
        const fallbackId = remote || sources[0]?.id || ''
        const isGroupCall =
          others.length > 1 ||
          remote.endsWith('@g.us') ||
          sources.some((source) => source.id.endsWith('@g.us'))

        let personId: string
        let groupId: string | undefined
        if (others.length > 1) {
          const groupSource = sources.find((source) => source.isGroup)
          const chosenId =
            (remote.endsWith('@g.us') ? remote : undefined) ?? groupSource?.id ?? fallbackId
          personId = chosenId
          groupId = chosenId
        } else if (others.length === 1) {
          personId = others[0]
        } else if (creator && !isMe(creator)) {
          personId = creator
        } else {
          personId = fallbackId
        }

        pending.push({
          id: key,
          personId,
          groupId,
          isGroup: isGroupCall || personId.endsWith('@g.us'),
          timestamp: copy.timestamp,
          duration: copy.duration,
          video: copy.video,
          fromMe: creator ? isMe(creator) : copy.fromMe,
          outcome: normalizeCallOutcome(copy.outcomeRaw),
          participantEntries,
          creatorId: creator || undefined,
        })
      }

      await primeNames(nameWids)

      const records: CallRecord[] = pending.map((record) => {
        const known =
          byId.get(record.personId) ??
          [...byId.values()].find((chat) => baseOf(chat.id) === baseOf(record.personId))
        return {
          id: record.id,
          chatId: known?.id ?? record.personId,
          chatName:
            known?.name ??
            contactName(record.personId) ??
            record.personId.split('@')[0],
          timestamp: record.timestamp,
          duration: record.duration,
          video: record.video,
          fromMe: record.fromMe,
          outcome: record.outcome,
          participants:
            record.participantEntries.length > 0
              ? record.participantEntries.map(
                  (entry): CallParticipant => ({
                    id: entry.id,
                    name: contactName(entry.id) || entry.id.split('@')[0],
                    isAdmin: entry.isAdmin,
                  }),
                )
              : undefined,
          creatorId: record.creatorId,
          creatorName: record.creatorId ? contactName(record.creatorId) : undefined,
          isGroup: record.isGroup,
        }
      })

      return records.sort((a, b) => b.timestamp - a.timestamp).slice(0, 50)
    },

    async startCall(chatId, video) {
      const api = wpp()
      if (!api?.call?.offer) throw new Error('WPP.call.offer unavailable')
      try {
        await api.call.enableCallInterface?.()
      } catch {
        /* the offer below surfaces real failures */
      }
      await api.call.offer(chatId, { isVideo: video })
    },

    async listStatuses() {
      const api: any = wpp()
      // Primary source: the StatusV3 store, which already holds one model
      // per author with every unexpired item. `getUnexpired` wins when
      // present; the raw model array is the next best enumeration.
      const store =
        api?.whatsapp?.StatusV3Store ?? api?._?.StatusV3Store ?? api?.stores?.StatusV3Store
      let storeModels: any[] | null = null
      if (store) {
        try {
          const rawModels = store.getUnexpired?.() ?? store.getModelsArray?.()
          if (rawModels != null) storeModels = extractModels(rawModels)
        } catch {
          storeModels = null
        }
      }
      if (storeModels) {
        const entries = storeModels.flatMap((model) => {
          try {
            const entry = statusEntryOf(model)
            return entry ? [entry] : []
          } catch {
            return []
          }
        })
        await primeNames(entries.map((entry) => entry.chatId))
        for (const entry of entries) {
          if (!entry.name) {
            entry.name = contactName(entry.chatId) || entry.chatId.split('@')[0].split(':')[0]
          }
        }
        return entries.sort((a, b) => b.timestamp - a.timestamp)
      }

      // Fallback when the store is unavailable: scan the recent user chats
      // and ask each one for its status model, as before.
      if (!api?.chat?.list || !api?.status?.get) return []
      const chats: any[] = await api.chat.list({ count: 60, onlyUsers: true })
      const entries: StatusEntry[] = []
      const started = Date.now()
      for (const raw of chats ?? []) {
        if (Date.now() - started > 8000) break
        try {
          const status = api.status.get(raw.id)
          if (!status) continue
          const entry = statusEntryOf(status, toChat(raw).name)
          if (entry) entries.push(entry)
        } catch {
          /* ignore this contact */
        }
      }
      await primeNames(entries.map((entry) => entry.chatId))
      for (const entry of entries) {
        if (!entry.name) {
          entry.name = contactName(entry.chatId) || entry.chatId.split('@')[0].split(':')[0]
        }
      }
      return entries.sort((a, b) => b.timestamp - a.timestamp)
    },

    async getStatusDetail(chatId) {
      const api = wpp()
      const status = api?.status?.get?.(chatId)
      if (!status) return null
      const statusSeconds = statusSecondsOf(status)
      const modelExpireMs = statusExpireMs(modelGet(status, 'expireTs') ?? status?.expireTs)
      const now = Date.now()
      const items = rawStatusItems(status).filter(
        (item) => isUsableStatusItem(item) && !isExpiredStatusItem(item, modelExpireMs, now),
      )
      const detail: StatusItem[] = []
      for (const item of items) {
        const id = serialized(modelGet(item, 'id') ?? item?.id)
        if (!id) continue
        const type = statusItemType(item)
        // Only images/stickers download eagerly; every other item keeps its
        // id in `mediaId` so the caller can fetch the media on demand.
        // Only the first segment is awaited so the viewer opens at once; the
        // rest load per segment (the viewer downloads by mediaId).
        const eager = detail.length === 0 && (type === 'image' || type === 'sticker')
        const url = eager ? await loadMediaUrl(id) : null
        const mimetype = modelGet(item, 'mimetype') ?? item?.mimetype
        const duration = modelGet(item, 'duration') ?? item?.duration
        const colorOf = (value: unknown): string | undefined => {
          if (typeof value === 'string' && value) return value
          if (typeof value === 'number' && Number.isFinite(value)) {
            return `#${(value & 0xffffff).toString(16).padStart(6, '0')}`
          }
          return undefined
        }
        const textColor = colorOf(modelGet(item, 'textColor') ?? item?.textColor)
        const backgroundColor = colorOf(
          modelGet(item, 'backgroundColor') ?? item?.backgroundColor,
        )
        const fontRaw = modelGet(item, 'font') ?? item?.font
        const font = typeof fontRaw === 'string' && fontRaw ? fontRaw : undefined
        detail.push({
          id,
          type,
          text: textOf(item) || typeLabel(type),
          url,
          mediaId: id,
          timestamp: statusItemSeconds(item, statusSeconds) * 1000,
          ...(typeof mimetype === 'string' && mimetype ? { mimetype } : {}),
          ...(typeof duration === 'number' && Number.isFinite(duration) ? { duration } : {}),
          ...(textColor ? { textColor } : {}),
          ...(backgroundColor ? { backgroundColor } : {}),
          ...(font ? { font } : {}),
        })
      }
      return detail.length > 0 ? detail : null
    },

    async markStatusSeen(chatId, itemId?) {
      const api = wpp()
      const sendReadStatus = api?.status?.sendReadStatus
      if (typeof sendReadStatus !== 'function') {
        throw new Error('WPP.status.sendReadStatus unavailable')
      }
      if (itemId !== undefined) {
        if (!itemId) throw new Error('WPP.status.sendReadStatus item id unavailable')
        // sendReadStatus resolves with [] when the id is not in the status
        // store (lid vs phone form); the read did not happen.
        const outcome = await sendReadStatus(chatId, itemId)
        if (Array.isArray(outcome) && outcome.length === 0) {
          throw new Error('WPP.status.sendReadStatus found no status item')
        }
        return
      }
      const status = api?.status?.get?.(chatId)
      const ids = [...new Set(
        rawStatusItems(status)
          .filter(isUsableStatusItem)
          .map((item) => serialized(modelGet(item, 'id') ?? item?.id))
          .filter(Boolean),
      )]
      if (ids.length === 0) throw new Error('WPP.status.get unavailable for status items')
      for (const id of ids) {
        await sendReadStatus(chatId, id)
      }
    },

    async sendTextStatus(text) {
      const api = wpp()
      if (typeof api?.status?.sendTextStatus !== 'function') {
        throw new Error('WPP.status.sendTextStatus unavailable')
      }
      await api.status.sendTextStatus(text)
    },

    async sendMediaStatus(file, caption) {
      const api = wpp()
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ''))
        reader.onerror = () => reject(new Error('Could not read file'))
        reader.readAsDataURL(file)
      })
      const opts = caption?.trim() ? { caption: caption.trim() } : {}
      if (file.type.startsWith('video/')) {
        if (typeof api?.status?.sendVideoStatus !== 'function') {
          throw new Error('WPP.status.sendVideoStatus unavailable')
        }
        await api.status.sendVideoStatus(dataUrl, opts)
      } else {
        if (typeof api?.status?.sendImageStatus !== 'function') {
          throw new Error('WPP.status.sendImageStatus unavailable')
        }
        await api.status.sendImageStatus(dataUrl, opts)
      }
    },

    async deleteStatus(statusId) {
      const fn = wpp()?.status?.remove
      if (typeof fn !== 'function') throw new Error('WPP.status.remove unavailable')
      await fn(statusId)
    },

    async listNewsletters() {
      const api = wpp()
      if (!api?.chat?.list) return []
      const toChats = (raw: any[]) =>
        (raw ?? []).flatMap((item) => {
          try {
            return [toChat(item)]
          } catch {
            return []
          }
        })
      // No `count` here: with onlyNewsletter the store returns every followed
      // channel; the old count-200 merge below was a dead fallback.
      const raw: any[] = await api.chat
        .list({ onlyNewsletter: true })
        .catch(() => [] as any[])
      const byId = new Map<string, Chat>()
      for (const chat of toChats(raw)) {
        if (chat.id.endsWith('@newsletter')) byId.set(chat.id, chat)
      }
      return [...byId.values()].sort((a, b) => b.timestamp - a.timestamp)
    },

    async searchNewslettersPage(query, options) {
      return fetchNewsletterPage(query, options)
    },

    async searchNewsletters(query, options) {
      return (await fetchNewsletterPage(query, options)).hits
    },

    async followNewsletter(id) {
      const api = wpp()
      if (typeof api?.newsletter?.follow !== 'function') return false
      try {
        return Boolean(await api.newsletter.follow(id))
      } catch (error) {
        throw newsletterActionError(error, 'Could not follow channel')
      }
    },

    async unfollowNewsletter(id) {
      const fn = wpp()?.newsletter?.unfollow
      if (typeof fn !== 'function') throw new Error('WPP.newsletter.unfollow unavailable')
      try {
        const ok = await fn(id)
        if (ok === false) throw new Error('Could not unfollow channel')
      } catch (error) {
        throw newsletterActionError(error, 'Could not unfollow channel')
      }
    },

    async createNewsletter(input) {
      const fn = wpp()?.newsletter?.create
      if (typeof fn !== 'function') throw new Error('WPP.newsletter.create unavailable')
      const name = input?.name?.trim() ?? ''
      if (!name) throw new Error('WPP.newsletter.create requires a name')
      // wa-js signature: create(name, { description?, picture? })
      const result: any = await fn(name, input.description ? { description: input.description } : {})
      const id = result?.idJid || serialized(result?.id) || serialized(result)
      if (!id) throw new Error('WPP.newsletter.create failed to return an id')
      return { id }
    },

    async createCommunity(input) {
      const fn = wpp()?.community?.create
      if (typeof fn !== 'function') throw new Error('WPP.community.create unavailable')
      const name = input?.name?.trim() ?? ''
      if (!name) throw new Error('WPP.community.create requires a name')
      // wa-js signature: create(name, desc, subGroupsIds)
      const result: any = await fn(name, input.description ?? '', input.subgroupIds ?? [])
      const id =
        (typeof result === 'string' ? result : '') ||
        result?.idJid ||
        serialized(result?.id) ||
        serialized(result?.groupId) ||
        serialized(result?.wid) ||
        serialized(result)
      if (!id) throw new Error('WPP.community.create failed to return an id')
      return { id }
    },

    async listCommunities() {
      const api = wpp()
      if (!api?.chat?.list) return []
      const toChats = (raw: any[]) =>
        (raw ?? []).flatMap((item) => {
          try {
            return [toChat(item)]
          } catch {
            return []
          }
        })
      const [only, all] = await Promise.all([
        api.chat
          .list({ count: 100, onlyCommunities: true })
          .catch(() => [] as any[]),
        api.chat.list({ count: 200 }).catch(() => [] as any[]),
      ])
      const byId = new Map<string, Chat>()
      for (const chat of toChats(only)) byId.set(chat.id, chat)
      // The onlyCommunities filter returns nothing on this WhatsApp version;
      // parent groups are the communities.
      const allRaw = all ?? []
      for (let i = 0; i < allRaw.length; i += 1) {
        try {
          if (allRaw[i]?.isParentGroup) {
            const chat = toChats([allRaw[i]])[0]
            if (chat) byId.set(chat.id, chat)
          }
        } catch {
          /* ignore */
        }
      }
      return [...byId.values()].sort((a, b) => b.timestamp - a.timestamp)
    },

    async getCommunitySubgroups(communityId) {
      const api = wpp()
      if (!api?.community?.getSubgroups) return []

      // Load metadata first (ensureGroup, falling back to chat.get) so the
      // community's unjoined subgroups resolve and toChat never throws on
      // lazy/lazily-loaded group metadata.
      const loadModel = async (wid: any): Promise<any> => {
        try {
          if (typeof api?.group?.ensureGroup === 'function') {
            const ensured = await api.group.ensureGroup(wid)
            if (ensured) return ensured
          }
        } catch {
          /* fall back to chat.get below */
        }
        try {
          return api?.chat?.get?.(wid)
        } catch {
          return undefined
        }
      }

      const communityModel = await loadModel(communityId)

      let announcementId = ''
      try {
        if (typeof api?.community?.getAnnouncementGroup === 'function') {
          const announcement = await api.community.getAnnouncementGroup(communityId)
          announcementId = normWid(serialized(announcement))
        }
      } catch {
        announcementId = ''
      }

      let wids: any[] = []
      try {
        wids = (await api.community.getSubgroups(communityId)) ?? []
      } catch {
        wids = []
      }

      const joinedChats = (
        await Promise.all(
          (wids ?? []).map(async (wid): Promise<Chat | null> => {
            const id = serialized(wid)
            if (!id) return null
            const model = await loadModel(wid)
            let chat: Chat
            try {
              chat = model ? toChat(model) : stubChat(id, id.split('@')[0], true)
            } catch {
              chat = stubChat(id, id.split('@')[0], true)
            }
            // Some WhatsApp builds leave getAnnouncementGroup empty; the
            // default announcement subgroup still carries defaultSubgroup=true
            // on its own metadata.
            let isDefault = false
            try {
              const meta = model
                ? (modelGet(model, 'groupMetadata') ?? model.groupMetadata)
                : undefined
              const value = meta
                ? (modelGet(meta, 'defaultSubgroup') ?? meta.defaultSubgroup)
                : model
                  ? (modelGet(model, 'defaultSubgroup') ?? model.defaultSubgroup)
                  : undefined
              isDefault = value === true || value === 1 || String(value).toLowerCase() === 'true'
            } catch {
              /* ignore */
            }
            return {
              ...chat,
              joined: true,
              isAnnouncement:
                (!!announcementId && normWid(chat.id) === announcementId) || isDefault,
            }
          }),
        )
      ).filter((chat): chat is Chat => chat !== null)

      // Subgroups the user has not joined live on the parent group's
      // metadata (unjoinedSubgroups); they are listed, never joined.
      const unjoinedChats: Chat[] = []
      try {
        let parentMeta: any
        try {
          parentMeta = communityModel
            ? (modelGet(communityModel, 'groupMetadata') ?? communityModel.groupMetadata)
            : undefined
        } catch {
          parentMeta = undefined
        }
        let rawUnjoined: any
        try {
          rawUnjoined = parentMeta
            ? (modelGet(parentMeta, 'unjoinedSubgroups') ?? parentMeta.unjoinedSubgroups)
            : undefined
        } catch {
          rawUnjoined = undefined
        }
        if ((!rawUnjoined || (Array.isArray(rawUnjoined) && rawUnjoined.length === 0)) && communityModel) {
          try {
            rawUnjoined = modelGet(communityModel, 'unjoinedSubgroups') ?? communityModel.unjoinedSubgroups
          } catch {
            /* keep the metadata value */
          }
        }
        const seen = new Set(joinedChats.map((chat) => normWid(chat.id)))
        for (const entry of extractModels(rawUnjoined)) {
          const rawId = entry?.id ?? entry?.wid ?? entry
          const id = serialized(rawId)
          if (!id || seen.has(normWid(id))) continue
          seen.add(normWid(id))
          const hint =
            entry && typeof entry === 'object'
              ? cleanName(entry.subject || entry.name || '')
              : ''
          let chat: Chat
          try {
            const model = api?.chat?.get?.(rawId)
            chat = model ? toChat(model) : stubChat(id, hint || id.split('@')[0], true)
          } catch {
            chat = stubChat(id, hint || id.split('@')[0], true)
          }
          unjoinedChats.push({
            ...chat,
            joined: false,
            isAnnouncement:
              (!!announcementId && normWid(chat.id) === announcementId) ||
              (() => {
                try {
                  const meta = modelGet(entry, 'groupMetadata') ?? entry?.groupMetadata
                  const value = meta
                    ? (modelGet(meta, 'defaultSubgroup') ?? meta.defaultSubgroup)
                    : (modelGet(entry, 'defaultSubgroup') ?? entry?.defaultSubgroup)
                  return value === true || value === 1 || String(value).toLowerCase() === 'true'
                } catch {
                  return false
                }
              })(),
          })
        }
      } catch {
        /* unjoined subgroups are best-effort */
      }

      return [...joinedChats, ...unjoinedChats]
    },

    async getProfile() {
      const api = wpp()
      // getMyStatus is async in wa-js; without the await cleanName renders
      // the Promise as "[object Promise]".
      const about = await api?.profile?.getMyStatus?.()
      return {
        name: cleanName(api?.profile?.getMyProfileName?.() ?? ''),
        about: cleanName(about ?? ''),
      }
    },

    async setProfileName(name) {
      const fn = wpp()?.profile?.setMyProfileName
      if (typeof fn !== 'function') throw new Error('WPP.profile.setMyProfileName unavailable')
      await fn(name)
    },

    async setProfileAbout(text) {
      const fn = wpp()?.profile?.setMyStatus
      if (typeof fn !== 'function') throw new Error('WPP.profile.setMyStatus unavailable')
      const ok = await fn(text)
      if (ok === false) throw new Error('WPP.profile.setMyStatus failed')
    },

    async setProfilePicture(dataUrl) {
      const fn = wpp()?.profile?.setMyProfilePicture
      if (typeof fn !== 'function') throw new Error('WPP.profile.setMyProfilePicture unavailable')
      const result: any = await fn(dataUrl)
      const status = typeof result === 'number' ? result : result?.status
      if (status !== 200) {
        throw new Error(`WPP.profile.setMyProfilePicture failed with status ${status}`)
      }
      try {
        const myId = serialized(wpp()?.conn?.getMyUserWid?.() ?? wpp()?.conn?.getMyUserId?.())
        if (myId) avatars.delete(myId)
      } catch {
        /* ignore */
      }
    },

    async getPrivacy() {
      const api = wpp()
      const fn = api?.privacy?.get
      if (typeof fn !== 'function') throw new Error('WPP.privacy.get unavailable')
      // Propagate API failures and leave missing fields undefined: fabricating
      // defaults here would show a value WhatsApp never returned. The caller
      // handles undefined per field.
      const data: any = await fn()
      const text = (value: any): string | undefined =>
        typeof value === 'string' ? value : undefined
      return {
        about: text(data?.about),
        callAdd: text(data?.callAdd),
        groupAdd: text(data?.groupAdd),
        lastSeen: text(data?.lastSeen),
        online: text(data?.online),
        profilePicture: text(data?.profilePicture),
        readReceipts: text(data?.readReceipts),
        status: text(data?.status),
      }
    },

    async getPrivacyList(key) {
      return readPrivacyList(key)
    },

    async setPrivacy(key, value, list) {
      const api = wpp()
      // about/lastSeen/profilePicture/groupAdd setters take the
      // prepareDisallowedList format ({id, action:'add'|'remove'} entries);
      // status takes the raw string id list (setStatus(value, list)). Without
      // a list, call the setter with the value only.
      const hasList = list !== undefined
      const current =
        hasList && key !== 'status' && privacyListType(key) ? await readPrivacyList(key) : []
      // Unticking a contact must send a 'remove'; sending only 'add' entries
      // silently kept every old exception.
      const disallowed = hasList
        ? [
            ...list
              .filter((id) => !current.includes(id))
              .map((id) => ({ id, action: 'add' as const })),
            ...current
              .filter((id) => !list.includes(id))
              .map((id) => ({ id, action: 'remove' as const })),
          ]
        : undefined
      switch (key) {
        case 'lastSeen': {
          const fn = api?.privacy?.setLastSeen
          if (typeof fn !== 'function') throw new Error('WPP.privacy.setLastSeen unavailable')
          await (hasList ? (fn as any)(value, disallowed) : (fn as any)(value))
          return
        }
        case 'profilePicture': {
          const fn = api?.privacy?.setProfilePic
          if (typeof fn !== 'function') throw new Error('WPP.privacy.setProfilePic unavailable')
          await (hasList ? (fn as any)(value, disallowed) : (fn as any)(value))
          return
        }
        case 'about': {
          const fn = api?.privacy?.setAbout
          if (typeof fn !== 'function') throw new Error('WPP.privacy.setAbout unavailable')
          await (hasList ? (fn as any)(value, disallowed) : (fn as any)(value))
          return
        }
        case 'groupAdd': {
          const fn = api?.privacy?.setAddGroup
          if (typeof fn !== 'function') throw new Error('WPP.privacy.setAddGroup unavailable')
          await (hasList ? (fn as any)(value, disallowed) : (fn as any)(value))
          return
        }
        case 'status': {
          const fn = api?.privacy?.setStatus
          if (typeof fn !== 'function') throw new Error('WPP.privacy.setStatus unavailable')
          await (hasList ? (fn as any)(value, list) : (fn as any)(value))
          return
        }
        case 'online': {
          const fn = api?.privacy?.setOnline
          if (typeof fn !== 'function') throw new Error('WPP.privacy.setOnline unavailable')
          await (fn as any)(value)
          return
        }
        case 'readReceipts': {
          const fn = api?.privacy?.setReadReceipts
          if (typeof fn !== 'function') throw new Error('WPP.privacy.setReadReceipts unavailable')
          await (fn as any)(value)
          return
        }
        default:
          throw new Error(`WPP.privacy for ${String(key)} unavailable`)
      }
    },

    async listBlocked() {
      const fn = wpp()?.blocklist?.all
      if (typeof fn !== 'function') return []
      const raw: any[] = (await fn()) ?? []
      const ids: string[] = []
      const seenIds = new Set<string>()
      for (const item of raw ?? []) {
        const id = normWid(serialized((item as any)?.wid ?? item))
        if (!id || seenIds.has(id)) continue
        seenIds.add(id)
        ids.push(id)
      }
      await primeNames(ids)
      return ids.map((id) => ({
        id,
        name: contactName(id) || id.split('@')[0].split(':')[0],
      }))
    },

    async isBlocked(chatId) {
      const api = wpp()
      try {
        if (typeof api?.blocklist?.isBlocked === 'function') {
          return Boolean(api.blocklist.isBlocked(chatId))
        }
        const all = await this.listBlocked()
        const targetBase = widBase(chatId)
        return all.some((entry) => entry.id === chatId || widBase(entry.id) === targetBase)
      } catch {
        return false
      }
    },

    async blockContact(id) {
      const fn = wpp()?.blocklist?.blockContact
      if (typeof fn !== 'function') throw new Error('WPP.blocklist.blockContact unavailable')
      await fn(id)
    },

    async unblockContact(id) {
      const fn = wpp()?.blocklist?.unblockContact
      if (typeof fn !== 'function') throw new Error('WPP.blocklist.unblockContact unavailable')
      await fn(id)
    },

    async leaveGroup(chatId) {
      const fn = wpp()?.group?.leave
      if (typeof fn !== 'function') throw new Error('WPP.group.leave unavailable')
      await fn(chatId)
    },

    async addGroupParticipants(chatId, participantIds) {
      const fn = wpp()?.group?.addParticipants
      if (typeof fn !== 'function') throw new Error('WPP.group.addParticipants unavailable')
      if (participantIds.length === 0) return
      const result: any = await fn(chatId, participantIds)
      if (result && typeof result === 'object') {
        const entries = Object.values(result) as Array<{ code?: number; message?: string }>
        const failed = entries.filter(
          (entry) => typeof entry?.code === 'number' && entry.code >= 400,
        )
        if (failed.length > 0 && failed.length === entries.length) {
          throw new Error(failed[0]?.message || 'Could not add participant')
        }
      }
    },

    async removeGroupParticipants(chatId, participantIds) {
      const fn = wpp()?.group?.removeParticipants
      if (typeof fn !== 'function') throw new Error('WPP.group.removeParticipants unavailable')
      if (participantIds.length === 0) return
      await fn(chatId, participantIds)
    },

    async promoteGroupParticipants(chatId, participantIds) {
      const fn = wpp()?.group?.promoteParticipants
      if (typeof fn !== 'function') throw new Error('WPP.group.promoteParticipants unavailable')
      if (participantIds.length === 0) return
      await fn(chatId, participantIds)
    },

    async demoteGroupParticipants(chatId, participantIds) {
      const fn = wpp()?.group?.demoteParticipants
      if (typeof fn !== 'function') throw new Error('WPP.group.demoteParticipants unavailable')
      if (participantIds.length === 0) return
      await fn(chatId, participantIds)
    },

    async setGroupProperty(chatId, property, value) {
      const fn = wpp()?.group?.setProperty
      if (typeof fn !== 'function') throw new Error('WPP.group.setProperty unavailable')
      const ok = await fn(chatId, property, value)
      if (ok === false) throw new Error(`WPP.group.setProperty(${property}) failed`)
    },

    async createGroup(name, participantIds) {
      const fn = wpp()?.group?.create
      if (typeof fn !== 'function') throw new Error('WPP.group.create unavailable')
      const result: any = await fn(name.trim(), participantIds)
      const gid = serialized(result?.gid ?? result?.id ?? result)
      if (!gid) throw new Error('Group was created without an id')
      return { id: gid, name: name.trim() }
    },

    async getGroupInviteLink(chatId) {
      const fn = wpp()?.group?.getInviteCode
      if (typeof fn !== 'function') throw new Error('WPP.group.getInviteCode unavailable')
      const code = await fn(chatId)
      if (!code) throw new Error('Invite code unavailable')
      return String(code).startsWith('http') ? String(code) : `https://chat.whatsapp.com/${code}`
    },

    async revokeGroupInviteLink(chatId) {
      const fn = wpp()?.group?.revokeInviteCode
      if (typeof fn !== 'function') throw new Error('WPP.group.revokeInviteCode unavailable')
      const code = await fn(chatId)
      if (!code) throw new Error('Invite code unavailable')
      return String(code).startsWith('http') ? String(code) : `https://chat.whatsapp.com/${code}`
    },

    async setDisappearingMessages(chatId, durationSeconds) {
      const api: any = wpp()
      const fn =
        api?.chat?.setEphemeral ??
        api?.whatsapp?.functions?.setChatEphemeral ??
        api?.whatsapp?.functions?.changeEphemeralDuration
      if (typeof fn !== 'function') {
        throw new Error('Disappearing messages API unavailable in this WhatsApp build')
      }
      const chat = api?.whatsapp?.ChatStore?.get?.(chatId) ?? chatId
      await fn(chat, durationSeconds)
    },

    async listContacts() {
      const api = wpp()
      if (!api?.contact?.list) return []
      const contacts: any[] = await api.contact.list({ onlyMyContacts: true })
      return (contacts ?? [])
        .flatMap((contact) => {
          try {
            const id = serialized(contact.id)
            if (!id) return []
            const name =
              cleanName(contact.name || contact.displayName || contact.pushname) ||
              id.split('@')[0]
            return [{ id, name }]
          } catch {
            return []
          }
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    },

    async resolveWid(digits) {
      const cleaned = digits.replace(/\D/g, '')
      if (cleaned.length < 8) return null
      // National numbers (10-11 digits) need the Brazilian country code
      // before the existence query, which expects a full wid.
      const withCountry =
        cleaned.length === 10 || cleaned.length === 11 ? `55${cleaned}` : cleaned
      try {
        const result: any = await wpp()?.contact?.queryWidExists?.(`${withCountry}@c.us`)
        // A null result means the number does not exist on WhatsApp; never
        // guess a conventional "@c.us" wid for an unconfirmed number.
        if (!result) return null
        return serialized(result?.wid ?? result?.jid ?? result?.id) || null
      } catch (error) {
        console.warn('[wui] resolveWid: queryWidExists failed', error)
        return null
      }
    },

    async findMetaAi() {
      const META_BASE = '13135550002'
      const META_ID = `${META_BASE}@c.us`
      // The chat list is authoritative for the id form (c.us vs lid). Matching
      // only through contacts could yield an @lid id whose history is empty,
      // because the messages live under the @c.us chat.
      try {
        const raw: any[] = (await wpp()?.chat?.list?.({ count: 200 })) ?? []
        const byId = raw.find((item) => serialized(item.id) === META_ID)
        if (byId) return toChat(byId)
        const byBase = raw.find((item) => serialized(item.id).split('@')[0] === META_BASE)
        if (byBase) return toChat(byBase)
        const byName = raw.find((item) =>
          /meta ai/i.test(item?.formattedTitle || item?.name || item?.contact?.name || ''),
        )
        if (byName) return toChat(byName)
      } catch {
        /* fall through to the unconditional stub below */
      }
      try {
        const contacts = await this.listContacts()
        const hit = contacts.find(
          (contact) =>
            /meta ai/i.test(contact.name) || contact.id.split('@')[0] === META_BASE,
        )
        if (hit) return stubChat(META_ID, hit.name || 'Meta AI')
      } catch {
        /* ignore */
      }
      // Meta AI may simply be outside the top-200 chat list; the canonical
      // id still opens the conversation.
      return stubChat(META_ID, 'Meta AI')
    },

    async getChatInfo(chatId) {
      const api: any = wpp()
      const info: ChatInfo = {}
      const baseOf = (value: string) => value.split('@')[0].split(':')[0]
      try {
        if (chatId.endsWith('@g.us')) {
          let meta: any = null
          try {
            meta = (await api?.chat?.get?.(chatId))?.groupMetadata ?? null
          } catch {
            /* ignore */
          }
          if (!meta) {
            try {
              meta =
                (await api?.group?.getGroupMetadata?.(chatId)) ??
                (await api?.group?.getGroupInfo?.(chatId)) ??
                null
            } catch {
              /* ignore */
            }
          }
          // Participants arrive as a Backbone collection, not a plain array:
          // extractModels handles getModelsArray/toArray/models collections.
          let parts: any[] = meta ? extractModels(meta.participants) : []
          if (!meta || parts.length === 0) {
            // Primary fallback when groupMetadata is absent (or carries no
            // participants): getParticipants returns an array of models.
            try {
              const got = extractModels(await api?.group?.getParticipants?.(chatId))
              if (got.length > 0) parts = got
            } catch {
              /* ignore */
            }
          }
          if (!meta || parts.length === 0) {
            try {
              const ensured: any = await api?.group?.ensureGroup?.(chatId)
              const ensuredMeta = modelGet(ensured, 'groupMetadata') ?? ensured?.groupMetadata
              if (!meta && ensuredMeta) meta = ensuredMeta
              if (parts.length === 0) {
                const ensuredParts = extractModels(
                  ensuredMeta?.participants ?? modelGet(ensured, 'participants'),
                )
                if (ensuredParts.length > 0) parts = ensuredParts
              }
            } catch {
              /* ignore */
            }
          }
          if (meta) {
            info.description = cleanBody(meta.desc || meta.description) || undefined
            if (typeof meta.creation === 'number') info.createdAt = meta.creation * 1000
            // "Only admins can edit group info" (WhatsApp's `restrict`) and
            // "Only admins can send messages" (`announce`).
            info.restrict = !!(modelGet(meta, 'restrict') ?? meta.restrict)
            info.announce = !!(modelGet(meta, 'announce') ?? meta.announce)
          }
          if (meta || parts.length > 0) {
            // normWid strips the `:device` suffix before priming/lookup, so
            // "5511...:12@c.us" and "5511...@c.us" share one names entry.
            const pidOf = (part: any) =>
              normWid(modelGet(part, 'id') ?? modelGet(part, 'wid') ?? part)
            // A pn/lid wid shown as a name is just its device-stripped digits.
            const displayFrom = (raw: any): string => {
              if (raw == null) return ''
              let text = ''
              if (typeof raw === 'string') {
                text = raw
              } else if (typeof raw === 'object') {
                const rawId = raw.id ?? raw.user
                const server = raw.server
                text =
                  serialized(raw) ||
                  (rawId && server ? `${serialized(rawId) || rawId}@${server}` : '')
              } else {
                text = serialized(raw)
              }
              const cleaned = cleanName(text)
              if (!cleaned) return ''
              return cleaned.includes('@') ? normWid(cleaned).split('@')[0] : cleaned
            }
            const pnDisplayOf = (part: any): string => {
              const contact = modelGet(part, 'contact')
              return (
                displayFrom(modelGet(part, 'displayNameOrPnForLid')) ||
                displayFrom(modelGet(part, 'pnForLid')) ||
                displayFrom(modelGet(contact, 'displayNameOrPnForLid')) ||
                displayFrom(modelGet(contact, 'pnForLid'))
              )
            }
            const wids = parts.map(pidOf).filter(Boolean)
            // The group creator lives in `owner`, not `creator`.
            const creator = meta ? normWid(meta.owner) : ''
            if (creator) wids.push(creator)
            await primeNames(wids)
            // @lid participants carry no phone number: resolve name/phone via
            // getPnLidEntry and cache the result under the lid key.
            const lidDisplay = new Map<string, string>()
            const lidPids = [...new Set(wids.filter((id: string) => id.endsWith('@lid')))]
            if (lidPids.length > 0 && typeof api?.contact?.getPnLidEntry === 'function') {
              await Promise.allSettled(
                lidPids.map(async (pid) => {
                  try {
                    const entry: any = await api.contact.getPnLidEntry(pid)
                    const entryContact: any = entry?.contact
                    const candidate =
                      cleanName(
                        entryContact?.name ||
                          entryContact?.verifiedName ||
                          entryContact?.pushname ||
                          entryContact?.shortName ||
                          entryContact?.displayName,
                      ) ||
                      displayFrom(modelGet(entryContact, 'displayNameOrPnForLid')) ||
                      displayFrom(modelGet(entryContact, 'pnForLid')) ||
                      displayFrom(entry?.displayNameOrPnForLid) ||
                      displayFrom(entry?.pnForLid) ||
                      displayFrom(entry?.phoneNumber) ||
                      displayFrom(modelGet(entryContact, 'phoneNumber'))
                    if (candidate) {
                      lidDisplay.set(pid, candidate)
                      if (!names.has(pid)) names.set(pid, candidate)
                    }
                  } catch {
                    /* ignore this lid */
                  }
                }),
              )
            }
            const myBases = new Set<string>()
            try {
              for (const wid of [api?.conn?.getMyUserLid?.(), api?.conn?.getMyUserWid?.()]) {
                const serializedWid = serialized(wid)
                if (serializedWid) myBases.add(baseOf(serializedWid))
              }
            } catch {
              /* ignore */
            }
            const isMe = (id: string) => !!id && myBases.has(baseOf(id))
            info.participants = parts
              .map((part) => {
                const pid = pidOf(part)
                return {
                  id: pid,
                  name:
                    contactName(pid) ||
                    lidDisplay.get(pid) ||
                    (pid.endsWith('@lid') ? pnDisplayOf(part) : '') ||
                    pid.split('@')[0].split(':')[0],
                  isAdmin: !!(modelGet(part, 'isAdmin') || modelGet(part, 'isSuperAdmin')),
                  isMe: isMe(pid),
                }
              })
              .filter((part) => part.id)
            info.isAdmin = !!info.participants?.find((part) => part.isMe)?.isAdmin
            if (creator) {
              info.creatorName =
                contactName(creator) || lidDisplay.get(creator) || creator.split('@')[0]
            }
          }
        } else {
          // getStatus is authoritative for `about`; contact.status is only
          // a last resort when getStatus is unavailable (missing or throws).
          // An answered-but-empty getStatus means the user has no about, so
          // a stale contact.status must not resurrect one.
          let aboutResolved = false
          if (typeof api?.contact?.getStatus === 'function') {
            try {
              info.about = cleanBody(await api.contact.getStatus(chatId)) || undefined
              aboutResolved = true
            } catch {
              /* fall through to contact.status */
            }
          }
          if (!aboutResolved) {
            try {
              const contact = await api?.contact?.get?.(chatId)
              info.about = cleanBody(contact?.status) || undefined
            } catch {
              /* ignore */
            }
          }
          try {
            if (typeof api?.blocklist?.isBlocked === 'function') {
              info.blocked = Boolean(api.blocklist.isBlocked(chatId))
            }
          } catch {
            /* ignore */
          }
        }
      } catch {
        /* ignore */
      }
      return info
    },

    async getChatMedia(chatId) {
      const cached = chatMediaCache.get(chatId)
      if (cached) {
        // Refresh LRU position: a re-opened gallery keeps its newest chats.
        chatMediaCache.delete(chatId)
        chatMediaCache.set(chatId, cached)
        return cached
      }
      const api: any = wpp()
      if (typeof api?.chat?.getMessages !== 'function') return []
      try {
        const raw = await api.chat.getMessages(chatId, { count: 400 })
        const mediaTypes = new Set(['image', 'video', 'ptt', 'audio', 'document'])
        const items: any[] = Array.isArray(raw) ? raw : []
        // HD dual uploads: keep the HD child and drop its SD parent, so the
        // gallery shows one tile at the best resolution.
        const hdParents = new Set<string>()
        for (const item of items) {
          const parent = hdParentKey(item)
          if (parent) hdParents.add(parent)
        }
        const list: Message[] = []
        for (const item of items) {
          if (hdParents.has(serialized(item?.id) ?? '')) continue
          try {
            const message = toMessage(item, chatId)
            if (!message.system && !message.deleted && mediaTypes.has(message.type)) {
              list.push(message)
            }
          } catch {
            /* skip malformed message instead of blanking the gallery */
          }
        }
        chatMediaCache.set(chatId, list)
        // Bound the per-chat media history: the gallery can walk many chats,
        // but keeping every 400-message list alive is what spikes the tab.
        while (chatMediaCache.size > 24) {
          const oldest = chatMediaCache.keys().next().value as string | undefined
          if (!oldest) break
          chatMediaCache.delete(oldest)
        }
        return list
      } catch {
        return []
      }
    },

    async setGroupInfo(chatId, patch) {
      const api: any = wpp()
      if (patch.subject !== undefined) {
        const fn = api?.group?.setSubject
        if (typeof fn !== 'function') throw new Error('WPP.group.setSubject unavailable')
        const ok = await fn(chatId, patch.subject)
        if (ok === false) throw new Error('WPP.group.setSubject failed')
      }
      if (patch.description !== undefined) {
        const fn = api?.group?.setDescription
        if (typeof fn !== 'function') throw new Error('WPP.group.setDescription unavailable')
        const ok = await fn(chatId, patch.description)
        if (ok === false) throw new Error('WPP.group.setDescription failed')
      }
      if (patch.picture) {
        const fn = api?.group?.setIcon
        if (typeof fn !== 'function') throw new Error('WPP.group.setIcon unavailable')
        const result: any = await fn(chatId, patch.picture)
        const status = typeof result === 'number' ? result : result?.status
        if (status !== 200) {
          throw new Error(`WPP.group.setIcon failed with status ${status}`)
        }
        avatars.delete(chatId)
      }
    },

    async setContactName(chatId, name) {
      const fn = wpp()?.contact?.save
      if (typeof fn !== 'function') throw new Error('WPP.contact.save unavailable')
      const clean = cleanName(name)
      if (!clean) throw new Error('Empty contact name')
      const [first, ...rest] = clean.split(/\s+/)
      await fn(chatId, first, { lastName: rest.join(' '), syncAddressBook: true })
      const key = serialized(chatId)
      if (key) names.set(key, clean)
    },

    async listRecentStickers() {
      const api: any = wpp()

      // Await a collection fetch without ever wedging the panel: sync
      // throws, rejections and slow fetches all settle as "no data".
      const settleFetch = async (start: () => any): Promise<void> => {
        let timer: number | undefined
        try {
          const pending = start()
          if (!pending || typeof pending.then !== 'function') return
          await Promise.race([
            Promise.resolve(pending).catch(() => {}),
            new Promise<void>((resolve) => {
              timer = window.setTimeout(resolve, 5000)
            }),
          ])
        } catch {
          /* ignore */
        } finally {
          if (timer !== undefined) window.clearTimeout(timer)
        }
      }

      let recentStore: any
      try {
        recentStore = api?.loader?.loadModule?.('WAWebRecentStickerCollectionMd')
          ?.RecentStickerCollectionMd
      } catch {
        recentStore = undefined
      }
      if (!recentStore) {
        try {
          recentStore = api?.loader?.loadModule?.('WAWebRecentStickerCollection')
            ?.RecentStickerCollection
        } catch {
          recentStore = undefined
        }
      }
      if (!recentStore) {
        recentStore =
          api?.whatsapp?.RecentStickerStore ??
          api?.RecentStickerStore ??
          api?._?.RecentStickerStore ??
          api?.stores?.RecentStickerStore
      }
      if (!recentStore) return []

      // Feature-detected sync only; never enqueue or touch checksums.
      try {
        if (
          typeof recentStore.isSynced === 'function' &&
          recentStore.isSynced() === false &&
          typeof recentStore.sync === 'function'
        ) {
          await settleFetch(() => recentStore.sync())
        }
      } catch {
        /* ignore */
      }

      const rawModels: any[] = Array.isArray(recentStore._models)
        ? recentStore._models
        : extractModels(recentStore)
      const field = (model: any, key: string) => modelGet(model, key) ?? model?.[`__x_${key}`]

      const entries = rawModels
        .map((model: any, order: number) => ({
          order,
          model,
          sticker: field(model, 'sticker') ?? model,
          ts: Number(field(model, 'timestamp')),
          rawId: field(model, 'id'),
          msgId: field(model, 'msgId'),
        }))
        .filter(
          (entry) =>
            entry.sticker &&
            typeof entry.sticker === 'object' &&
            !(entry.msgId && entry.msgId.fromMe === false),
        )
      entries.sort((a, b) => {
        if (Number.isFinite(a.ts) && Number.isFinite(b.ts) && a.ts !== b.ts) return b.ts - a.ts
        return a.order - b.order
      })

      const out: StickerItem[] = []
      const seen = new Set<string>()
      recentStickerModels.clear()
      for (const entry of entries) {
        const id =
          stickerHashId(entry.sticker) ||
          serialized(entry.rawId) ||
          serialized(modelGet(entry.sticker, 'id'))
        const itemId = id || `native-recent-${entry.order}`
        if (seen.has(itemId)) continue
        seen.add(itemId)
        const sticker = entry.sticker
        recentStickerModels.set(itemId, { model: entry.model, sticker, store: recentStore })
        // Lazy like native favorites: each tile resolves only when it scrolls in.
        const hasAudio = Boolean(
          field(sticker, 'stickerAudio') ?? field(sticker, 'hasAudio'),
        )
        out.push({
          id: itemId,
          load: () => resolveStickerUrl(sticker),
          ...(hasAudio ? { hasAudio: true } : {}),
        })
      }
      return out
    },

    async removeRecentSticker(id: string) {
      const api: any = wpp()
      const field = (model: any, key: string) => modelGet(model, key) ?? model?.[`__x_${key}`]
      let entry = recentStickerModels.get(id)

      if (!entry) {
        const stores: any[] = []
        try {
          const md = api?.loader?.loadModule?.('WAWebRecentStickerCollectionMd')
            ?.RecentStickerCollectionMd
          if (md) stores.push(md)
        } catch {
          /* ignore */
        }
        try {
          const legacy = api?.loader?.loadModule?.('WAWebRecentStickerCollection')
            ?.RecentStickerCollection
          if (legacy) stores.push(legacy)
        } catch {
          /* ignore */
        }
        for (const store of stores) {
          const models: any[] = Array.isArray(store._models)
            ? store._models
            : extractModels(store)
          for (const model of models) {
            const sticker = field(model, 'sticker') ?? model
            const candidate =
              stickerHashId(sticker) ||
              serialized(field(model, 'id')) ||
              serialized(modelGet(sticker, 'id'))
            if (candidate === id) {
              entry = { model, sticker, store }
              break
            }
          }
          if (entry) break
        }
      }
      if (!entry) return false

      const stillInStore = () =>
        Array.isArray(entry!.store?._models) && entry!.store._models.includes(entry!.model)

      let action: any
      try {
        action = api?.loader?.loadModule?.('WAWebRecentStickerAction')
      } catch {
        action = undefined
      }

      if (typeof action?.removeStickerFromRecent === 'function') {
        try {
          await action.removeStickerFromRecent(entry.sticker)
        } catch {
          /* try model below */
        }
        if (stillInStore() && entry.model !== entry.sticker) {
          try {
            await action.removeStickerFromRecent(entry.model)
          } catch {
            /* fall back to direct store removal */
          }
        }
      }

      if (stillInStore()) {
        try {
          entry.store?.remove?.(entry.model)
        } catch {
          /* ignore */
        }
        try {
          const schema = api?.loader?.loadModule?.('WAWebSchemaRecentStickers')
          const table = schema?.getRecentStickersTable?.()
          const modelId = field(entry.model, 'id') ?? entry.model?.id
          if (modelId !== undefined && typeof table?.remove === 'function') {
            await table.remove(modelId)
          }
        } catch {
          /* ignore */
        }
      }

      const removed = !stillInStore()
      if (removed) recentStickerModels.delete(id)
      return removed
    },

    // WhatsApp Web's native favorite stickers, read through the loader. Read
    // only: images resolve lazily through each item's load().
    async listNativeFavoriteStickers() {
      const api: any = wpp()
      let collection: any
      try {
        collection = api?.loader?.loadModule?.('WAWebFavoriteStickerCollection')
          ?.FavoriteStickerCollection
      } catch {
        return []
      }
      if (!collection) return []
      const models: any[] = Array.isArray(collection._models)
        ? collection._models
        : extractModels(collection)
      const field = (model: any, key: string) => modelGet(model, key) ?? model?.[`__x_${key}`]

      const entries = models
        .map((model: any, order: number) => ({
          order,
          sticker: field(model, 'sticker') ?? model,
          ts: Number(field(model, 'timestamp')),
          rawId: field(model, 'id'),
        }))
        .filter((entry) => entry.sticker && typeof entry.sticker === 'object')
      entries.sort((a, b) => {
        if (Number.isFinite(a.ts) && Number.isFinite(b.ts) && a.ts !== b.ts) return b.ts - a.ts
        return a.order - b.order
      })

      const out: StickerItem[] = []
      const seen = new Set<string>()
      for (const entry of entries) {
        const id =
          stickerHashId(entry.sticker) ||
          serialized(entry.rawId) ||
          serialized(modelGet(entry.sticker, 'id')) ||
          `native-fav-${entry.order}`
        if (seen.has(id)) continue
        seen.add(id)
        const sticker = entry.sticker
        const hasAudio = Boolean(
          modelGet(sticker, 'stickerAudio') ?? modelGet(sticker, 'hasAudio'),
        )
        out.push({
          id,
          load: () => resolveStickerUrl(sticker),
          ...(hasAudio ? { hasAudio: true } : {}),
        })
      }
      return out
    },

    avatar,

    setActiveChat(chatId) {
      const api: any = wpp()
      if (activeChat === chatId) return
      if (activePresenceCleanup) {
        try {
          activePresenceCleanup()
        } catch {
          /* ignore */
        }
        activePresenceCleanup = null
      }
      if (activeChat) {
        const previous = activeChat
        presence.delete(previous)
        for (const listener of presenceListeners) listener(previous, false, false)
      }
      activeChat = chatId
      if (chatId) {
        try {
          const subscribePresence =
            api?.contact?.subscribePresence ?? api?.contact?.subscribeUserPresence
          void Promise.resolve(subscribePresence?.(chatId)).catch(() => {})
          const chat = chatModel(chatId)
          const chatPresence =
            chat?.presence ??
            api?.whatsapp?.PresenceStore?.get?.(chatId) ??
            null
          void Promise.resolve(chatPresence?.subscribe?.()).catch(() => {})
          if (chatPresence && typeof chatPresence === 'object') {
            const emit = () => {
              const state = readPresenceModel(chatPresence)
              if (state) notifyPresence(chatId, state.online, state.typing)
            }
            emit()
            const offs: Array<() => void> = []
            const bind = (target: any, events: string) => {
              if (!target || typeof target.on !== 'function' || typeof target.off !== 'function') {
                return
              }
              target.on(events, emit)
              offs.push(() => target.off(events, emit))
            }
            bind(chatPresence, 'change change:isOnline change:chatstate change:chatstate.type')
            bind(chatPresence.chatstate, 'change change:type')
            bind(chatPresence.chatstates, 'add remove change change:type')
            activePresenceCleanup = () => {
              for (const off of offs) {
                try {
                  off()
                } catch {
                  /* ignore */
                }
              }
            }
          }
        } catch {
          /* ignore */
        }
      }
    },

    isOnline() {
      try {
        return !!wpp()?.conn?.isOnline?.()
      } catch {
        return true
      }
    },

    events: {
      message(cb) {
        return subscribe<any>('chat.new_message', (raw) => {
          if (hdParentKey(raw) || isProtocolMessage(raw)) return
          const chatId =
            serialized(raw?.id?.remote) || serialized(raw?.to) || serialized(raw?.from)
          if (!chatId) return
          void (async () => {
            // The tilde and phone number for unsaved group senders depend on
            // the contact model; prime it before mapping the live message so
            // the bubble is correct on first paint, not only after a reload.
            const author = serialized(raw?.author)
            if (author) await primeNames([author])
            const message = toMessage(raw, chatId)
            if (!message.id) return
            if (['image', 'video', 'ptt', 'audio', 'document'].includes(message.type)) {
              chatMediaCache.delete(chatId)
            }
            // Meta AI and other assistants emit empty placeholders before the
            // real rich response (and outbound echoes can arrive with an empty
            // body). They have nothing to render; keeping them produces a blank
            // bubble above the user's own message until the chat is reloaded.
            if (!message.body && !message.interactive) return
            if (message.system && !message.viewOnce && !textOf(raw)) return
            cb(message)
            if (!message.fromMe && !message.pending) {
              void playIncomingTone(chatId, message.id, message.timestamp)
            }
          })()
        })
      },

      // In-place changes to messages already in the store: an edit, a
      // "Waiting for this message" that finally decrypts, a caption fix.
      // wa-js has no event for these, so listen on the native collection.
      updated(cb) {
        const queued = new Map<string, any>()
        let scheduled = false
        const flush = () => {
          scheduled = false
          const models = [...queued.values()]
          queued.clear()
          for (const model of models) {
            try {
              if (hdParentKey(model) || isProtocolMessage(model)) continue
              const chatId = serialized(model?.id?.remote)
              if (!chatId) continue
              const wasPending = model?.type !== 'ciphertext' && pendingIds.has(serialized(model?.id))
              const message = toMessage(model, chatId)
              if (!message.id || (!message.body && !message.interactive)) continue
              if (message.pending) pendingIds.add(message.id)
              else pendingIds.delete(message.id)
              cb(message)
              // A message that just decrypted is, for the user, a new arrival.
              if (wasPending && !message.fromMe) void playIncomingTone(chatId, message.id)
            } catch {
              /* one bad model must not stop the batch */
            }
          }
        }
        const handler = (model: any) => {
          const id = serialized(model?.id)
          if (!id) return
          queued.set(id, model)
          if (!scheduled) {
            scheduled = true
            queueMicrotask(flush)
          }
        }
        return onNativeStore('MsgStore', [
          ['change:type change:body change:caption change:latestEditMsgKey', handler],
        ])
      },

      // The hidden native app opened a chat: a click on one of its desktop
      // notifications. The UI follows so the click lands somewhere visible.
      nativeOpen(cb) {
        return subscribe<any>('chat.active_chat', (chat) => {
          const chatId = serialized(chat?.id)
          if (chatId) cb(chatId)
        })
      },

      // Chat-level changes from any device: archive, pin, mute, unread,
      // rename, new preview, chat removed. Emits a fresh snapshot (null when
      // the chat left the store). Batched per microtask.
      chat(cb) {
        const queued = new Map<string, any>()
        const removed = new Set<string>()
        let scheduled = false
        const flush = () => {
          scheduled = false
          const models = [...queued.values()]
          const gone = [...removed]
          queued.clear()
          removed.clear()
          for (const chatId of gone) cb(chatId, null)
          for (const model of models) {
            try {
              const chat = toChat(model)
              if (!chat.id || chat.id.endsWith('@broadcast') || chat.id.endsWith('@newsletter')) {
                continue
              }
              cb(chat.id, chat)
            } catch (error) {
              // One bad model must not stop the batch.
              console.warn('[wui] chat snapshot failed', error)
            }
          }
        }
        const schedule = () => {
          if (scheduled) return
          scheduled = true
          queueMicrotask(flush)
        }
        const onChange = (model: any) => {
          const id = serialized(model?.id)
          if (!id) return
          removed.delete(id)
          queued.set(id, model)
          schedule()
        }
        const onRemove = (model: any) => {
          const id = serialized(model?.id)
          if (!id) return
          queued.delete(id)
          removed.add(id)
          schedule()
        }
        return onNativeStore('ChatStore', [
          [
            'change:archive change:pin change:muteExpiration change:unreadCount change:formattedTitle change:chatlistPreview change:isFavorite change:canSend change:isReadOnly change:msgsLength',
            onChange,
          ],
          ['remove', onRemove],
        ])
      },

      ack(cb) {
        // In groups, wa-js's chat.msg_ack_change fires per participant receipt
        // (turning ticks blue as soon as one member reads). Listen to MsgStore's
        // aggregate change:ack for the true group-wide ack, and only use
        // chat.msg_ack_change for 1-on-1 chats.
        const offStore = onNativeStore('MsgStore', [
          [
            'change:ack',
            (model: any) => {
              const chatId = serialized(model?.id?.remote) || serialized(model?.to)
              const id = serialized(model?.id)
              const ack = model?.ack
              if (!chatId || !id || typeof ack !== 'number') return
              cb(chatId, [id], ack)
            },
          ],
        ])
        const offEvent = subscribe<any>('chat.msg_ack_change', (payload) => {
          const chatId = serialized(payload?.chat)
          if (!chatId || chatId.endsWith('@g.us') || payload?.sender) return
          const ids = (payload?.ids ?? []).map(serialized).filter(Boolean)
          if (ids.length === 0) return
          cb(chatId, ids, payload?.ack ?? 0)
        })
        return () => {
          offStore()
          offEvent()
        }
      },

      presence(cb) {
        presenceListeners.add(cb)
        const off = subscribe<any>('chat.presence_change', (payload) => {
          const chatId = serialized(payload?.id)
          if (!chatId) return
          const read = (value: any) => String(value ?? '').toLowerCase()
          const composing = (value: any) =>
            read(value) === 'composing' || read(value) === 'recording'
          const participants = Array.isArray(payload?.participants)
            ? (payload.participants as any[])
            : []
          // Groups report typing per participant; user chats report it in
          // `state`. Either way the conversation shows its typing bubble.
          const typing =
            composing(payload?.state) || participants.some((item) => composing(item?.state))
          const online = !!payload?.isOnline || typing
          notifyPresence(chatId, online, typing)
        })
        const store = wpp()?.whatsapp?.PresenceStore
        const onStoreChange = (model: any) => {
          const state = readPresenceModel(model)
          if (state) notifyPresence(state.chatId, state.online, state.typing)
        }
        const storeEvents = 'change change:isOnline change:chatstate change:chatstate.type add'
        if (store && typeof store.on === 'function' && typeof store.off === 'function') {
          store.on(storeEvents, onStoreChange)
        }
        return () => {
          presenceListeners.delete(cb)
          off()
          if (store && typeof store.off === 'function') {
            try {
              store.off(storeEvents, onStoreChange)
            } catch {
              /* ignore */
            }
          }
        }
      },

      reaction(cb) {
        return subscribe<any>('chat.new_reaction', (payload) => {
          const messageId = serialized(payload?.msgId)
          const remote = serialized(payload?.msgId?.remote)
          if (!messageId || !remote) return
          const reaction = payload?.reactionText ?? ''
          const sender = serialized(payload?.sender)
          // Cache by sender so one actor's reaction/removal never overwrites
          // the other actors on the same message.
          setReactionEntry(messageId, sender || '__unknown__', reaction)
          if (sender) void primeNames([payload.sender])
          cb(remote, messageId, reaction, sender || undefined, sender ? isMineId(sender) : undefined)
        })
      },

      deleted(cb) {
        return subscribe<any>('chat.msg_revoke', (payload) => {
          const chatId = serialized(payload?.to ?? payload?.from)
          const messageId = serialized(payload?.refId ?? payload?.id)
          if (!chatId || !messageId) return
          chatMediaCache.delete(chatId)
          cb(chatId, messageId)
        })
      },

      recovered(cb) {
        recoveredListeners.add(cb)
        return () => {
          recoveredListeners.delete(cb)
        }
      },

      unread(cb) {
        return subscribe<any>('chat.unread_count_changed', (payload) => {
          const chatId = serialized(payload?.chat?.id ?? payload?.chat)
          if (!chatId) return
          cb(chatId, payload?.unreadCount ?? 0)
        })
      },

      connection(cb) {
        let last = true
        const tick = () => {
          let current = true
          try {
            const api = wpp()
            current = !!api?.conn?.isAuthenticated?.() && !!api?.conn?.isOnline?.()
          } catch {
            current = true
          }
          if (current !== last) {
            last = current
            cb(current)
          }
        }
        const timer = window.setInterval(tick, 4000)
        tick()
        return () => window.clearInterval(timer)
      },
    },
  }
}
