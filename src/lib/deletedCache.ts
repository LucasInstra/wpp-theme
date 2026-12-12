import { messageStub } from '../client/types'
import type { Message } from '../client/types'

// Deleted messages live only in memory in WhatsApp Web: a page reload loses
// both the "This message was deleted" recovery and its media. Keep a small,
// time-limited copy in this origin's localStorage so the theme can restore
// them (and their image/audio) for a while.
const CACHE_KEY = 'wui:deleted-cache'
export const DELETED_TTL_MS = 7 * 24 * 60 * 60 * 1000
export const MAX_CACHED_ITEMS = 200
export const MAX_CACHED_URL_BYTES = 700_000
// localStorage quotas count UTF-16 units, so this is ~3 MB on disk.
const MAX_CACHE_BYTES = 1_500_000

export type CachedDeleted = {
  savedAt: number
  message: Message
  // data: URL of the recovered media, when small enough to persist.
  url?: string
}

export function deletedKey(id: string): string {
  return messageStub(id)
}

export function loadDeletedCache(): CachedDeleted[] {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const now = Date.now()
    return parsed.filter((entry): entry is CachedDeleted => {
      if (!entry || typeof entry !== 'object') return false
      const value = entry as CachedDeleted
      return (
        typeof value.savedAt === 'number' &&
        Number.isFinite(value.savedAt) &&
        now - value.savedAt < DELETED_TTL_MS &&
        !!value.message &&
        typeof value.message.id === 'string' &&
        typeof value.message.chatId === 'string'
      )
    })
  } catch {
    return []
  }
}

export function saveDeletedCache(entries: Map<string, CachedDeleted>) {
  try {
    // Newest first; drop the media of the oldest items before dropping the
    // items themselves, so the text of a deleted message survives longest.
    const list = [...entries.values()]
      .sort((a, b) => b.savedAt - a.savedAt)
      .map((entry) => ({ ...entry, message: { ...entry.message }, url: entry.url }))
    const bytes = (entry: CachedDeleted) => JSON.stringify(entry).length
    let total = list.reduce((sum, entry) => sum + bytes(entry), 0) + 2
    // Oldest first when cutting: keep the newest recoveries.
    while (list.length > MAX_CACHED_ITEMS || total > MAX_CACHE_BYTES) {
      const withUrl = [...list].reverse().find((entry) => entry.url)
      if (withUrl) {
        total -= withUrl.url!.length
        delete withUrl.url
        continue
      }
      if (list.length <= 1) return
      total -= bytes(list[list.length - 1]) + 1
      list.pop()
    }
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(list))
  } catch {
    // Quota or private mode: the in-memory recovery still works this session.
  }
}
