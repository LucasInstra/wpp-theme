// Native WhatsApp Web favorite stickers are read (read only) through the
// loader, in src/client/real.ts. The favorites stored here are supplemental:
// they live in IndexedDB (database `wui-stickers`) on the WhatsApp origin, are
// local to this browser profile and are shown after the native ones. The app
// puts no cap on how many can be stored (the browser's storage quota still
// applies). Nothing here writes to native WhatsApp data. The same database
// keeps stickers sent through this UI (`recents`, max 24).
//
// The legacy localStorage key `wui:sticker-favorites` (data URLs, capped at 40)
// is migrated once into IndexedDB and is deliberately never deleted: it stays
// as the rollback backup.
const LEGACY_KEY = 'wui:sticker-favorites'
const DB_NAME = 'wui-stickers'
const DB_VERSION = 3
const FAVORITES_STORE = 'favorites'
const META_STORE = 'meta'
const RECENTS_STORE = 'recents'
const AUDIO_STORE = 'audio'
const AUDIO_MSG_MAP_KEY = 'wui:sticker-audio-msgs'
const MAX_AUDIO_MSG_MAP = 200
const MAX_RECENTS = 24
const MAX_BLOB_BYTES = 5 * 1024 * 1024

export const FAVORITES_CHANGED = 'wui:sticker-favorites-changed'

type StoredFavorite = {
  hash: string
  blob: Blob
  mimetype: string
  size: number
  addedAt: number
  source: 'local' | 'migrated'
}

type LegacyFavorite = {
  dataUrl: string
  addedAt: number
}

export type FavoriteSticker = { id: string; blob: Blob; addedAt: number }

function readLegacy(): LegacyFavorite[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is LegacyFavorite =>
        !!item &&
        typeof item.dataUrl === 'string' &&
        item.dataUrl.startsWith('data:image/') &&
        typeof item.addedAt === 'number',
    )
  } catch {
    return []
  }
}

// Manual decode: fetch(dataUrl) is blocked by the page CSP.
function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:(image\/[^;,]+)((?:;[^;,]+)*?);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  const binary = atob(match[3])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: match[1] })
}

async function hashBlob(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function legacyRecords(): Promise<StoredFavorite[]> {
  const byHash = new Map<string, StoredFavorite>()
  for (const item of readLegacy()) {
    let blob: Blob | null = null
    try {
      blob = dataUrlToBlob(item.dataUrl)
    } catch {
      blob = null
    }
    if (!blob) continue
    const hash = await hashBlob(blob)
    const existing = byHash.get(hash)
    if (existing && existing.addedAt >= item.addedAt) continue
    byHash.set(hash, {
      hash,
      blob,
      mimetype: blob.type,
      size: blob.size,
      addedAt: item.addedAt,
      source: 'migrated',
    })
  }
  return [...byHash.values()]
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new DOMException('Aborted', 'AbortError'))
  })
}

function openRaw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(FAVORITES_STORE)) {
        const store = db.createObjectStore(FAVORITES_STORE, { keyPath: 'hash' })
        store.createIndex('addedAt', 'addedAt')
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' })
      }
      // v2: stickers sent through this UI (the native recent store is unreliable).
      if (!db.objectStoreNames.contains(RECENTS_STORE)) {
        const store = db.createObjectStore(RECENTS_STORE, { keyPath: 'hash' })
        store.createIndex('usedAt', 'usedAt')
      }
      // v3: OGG/Opus audio sidecars for sound stickers, keyed by sticker SHA-256 hex.
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        const store = db.createObjectStore(AUDIO_STORE, { keyPath: 'hash' })
        store.createIndex('savedAt', 'savedAt')
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB open blocked'))
  })
}

async function migrateLegacy(db: IDBDatabase): Promise<void> {
  const flag = await requestResult(
    db.transaction(META_STORE, 'readonly').objectStore(META_STORE).get('legacyMigrated'),
  )
  if (flag) return
  // Decode and hash before opening the write transaction (it would auto-commit
  // across the awaits otherwise). Any failure here leaves the flag unwritten.
  const records = await legacyRecords()
  const tx = db.transaction([FAVORITES_STORE, META_STORE], 'readwrite')
  const done = transactionDone(tx)
  const store = tx.objectStore(FAVORITES_STORE)
  for (const record of records) {
    // Never overwrite a favorite the user already added locally.
    const existing = await requestResult(store.getKey(record.hash))
    if (existing === undefined) store.put(record)
  }
  tx.objectStore(META_STORE).put({
    key: 'legacyMigrated',
    value: true,
    count: records.length,
    at: Date.now(),
  })
  await done
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await openRaw()
      db.onversionchange = () => {
        db.close()
        dbPromise = null
      }
      try {
        await migrateLegacy(db)
      } catch (error) {
        // Not flagged as migrated: retry on the next load.
        console.warn('[wui] sticker favorites migration failed', error)
        db.close()
        throw error
      }
      return db
    })()
    dbPromise.catch(() => {
      dbPromise = null
    })
  }
  return dbPromise
}

export async function listFavoriteStickers(): Promise<FavoriteSticker[]> {
  let records: StoredFavorite[]
  try {
    const db = await openDb()
    records = await requestResult(
      db.transaction(FAVORITES_STORE, 'readonly').objectStore(FAVORITES_STORE).getAll(),
    )
  } catch {
    // DB unavailable: show the legacy favorites read-only.
    records = await legacyRecords()
  }
  return records
    .sort((a, b) => b.addedAt - a.addedAt)
    .map((record) => ({ id: record.hash, blob: record.blob, addedAt: record.addedAt }))
}

export type RecentSticker = { id: string; blob: Blob; usedAt: number }

// Stickers sent through this UI, newest first (max 24).
export async function listLocalRecentStickers(): Promise<RecentSticker[]> {
  const db = await openDb()
  const records: { hash: string; blob: Blob; usedAt: number }[] = await requestResult(
    db.transaction(RECENTS_STORE, 'readonly').objectStore(RECENTS_STORE).getAll(),
  )
  return records
    .sort((a, b) => b.usedAt - a.usedAt)
    .slice(0, MAX_RECENTS)
    .map((record) => ({ id: record.hash, blob: record.blob, usedAt: record.usedAt }))
}

// Upserts by hash and trims to 24. Never throws: it must not break a send.
export async function addRecentSticker(blob: Blob): Promise<boolean> {
  if (!blob.type.startsWith('image/') || blob.size === 0) return false
  try {
    const hash = await hashBlob(blob)
    const db = await openDb()
    const tx = db.transaction(RECENTS_STORE, 'readwrite')
    const done = transactionDone(tx)
    const store = tx.objectStore(RECENTS_STORE)
    store.put({ hash, blob, usedAt: Date.now() })
    // At most 25 small records: read them back and drop the oldest extras.
    const all: { hash: string; usedAt: number }[] = await requestResult(store.getAll())
    const excess = all.length - MAX_RECENTS
    if (excess > 0) {
      all.sort((a, b) => a.usedAt - b.usedAt)
      for (const record of all.slice(0, excess)) store.delete(record.hash)
    }
    await done
    return true
  } catch (error) {
    console.warn('[wui] could not record recent sticker', error)
    return false
  }
}

async function removeFrom(storeName: string, hash: string): Promise<boolean> {
  try {
    const db = await openDb()
    const tx = db.transaction(storeName, 'readwrite')
    const done = transactionDone(tx)
    tx.objectStore(storeName).delete(hash)
    await done
    return true
  } catch (error) {
    console.warn('[wui] could not remove sticker', error)
    return false
  }
}

// Local IndexedDB records only; native WhatsApp data is never written.
export function removeFavoriteSticker(hash: string): Promise<boolean> {
  return removeFrom(FAVORITES_STORE, hash)
}

export function removeRecentSticker(hash: string): Promise<boolean> {
  return removeFrom(RECENTS_STORE, hash)
}

export async function addFavoriteSticker(
  blob: Blob,
): Promise<'added' | 'exists' | 'failed' | 'quota'> {
  if (!blob.type.startsWith('image/') || blob.size === 0 || blob.size > MAX_BLOB_BYTES) {
    return 'failed'
  }
  try {
    const hash = await hashBlob(blob)
    const db = await openDb()
    const tx = db.transaction(FAVORITES_STORE, 'readwrite')
    const done = transactionDone(tx)
    const store = tx.objectStore(FAVORITES_STORE)
    const exists = (await requestResult(store.getKey(hash))) !== undefined
    if (exists) {
      await done
      return 'exists'
    }
    const record: StoredFavorite = {
      hash,
      blob,
      mimetype: blob.type,
      size: blob.size,
      addedAt: Date.now(),
      source: 'local',
    }
    store.put(record)
    await done
    return 'added'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'quota'
    console.warn('[wui] could not add sticker favorite', error)
    return 'failed'
  }
}

export type StoredStickerAudio = {
  blob: Blob
  durationSec: number
}

// Saves the OGG/Opus audio sidecar for a sound sticker keyed by the sticker's
// SHA-256 hex hash (same id used by recents, favorites, and native filehash).
export async function saveStickerAudio(
  stickerBlobOrHash: Blob | string,
  audioBlob: Blob,
  durationSec: number,
): Promise<string | null> {
  if (!audioBlob || audioBlob.size === 0) return null
  try {
    const hash =
      typeof stickerBlobOrHash === 'string'
        ? stickerBlobOrHash
        : await hashBlob(stickerBlobOrHash)
    const db = await openDb()
    const tx = db.transaction(AUDIO_STORE, 'readwrite')
    const done = transactionDone(tx)
    tx.objectStore(AUDIO_STORE).put({
      hash,
      blob: audioBlob,
      durationSec: Math.max(0.5, durationSec || 1),
      savedAt: Date.now(),
    })
    await done
    return hash
  } catch (error) {
    console.warn('[wui] could not save sticker audio', error)
    return null
  }
}

export async function getStickerAudio(hash: string): Promise<StoredStickerAudio | null> {
  if (!hash) return null
  try {
    const db = await openDb()
    const rec = await requestResult(
      db.transaction(AUDIO_STORE, 'readonly').objectStore(AUDIO_STORE).get(hash),
    )
    if (!rec || !(rec.blob instanceof Blob) || rec.blob.size === 0) return null
    return { blob: rec.blob, durationSec: Number(rec.durationSec) || 1 }
  } catch {
    return null
  }
}

export async function listStickerAudioHashes(): Promise<Set<string>> {
  try {
    const db = await openDb()
    const keys = await requestResult(
      db.transaction(AUDIO_STORE, 'readonly').objectStore(AUDIO_STORE).getAllKeys(),
    )
    return new Set(keys.map((k) => String(k)))
  } catch {
    return new Set()
  }
}

// Lightweight localStorage index mapping sent sound-sticker message stubs/ids
// to their sticker SHA-256 hash so the sound button survives page reloads even
// when WhatsApp Web's local MsgModel doesn't retain stickerAudio on self-sent msgs.
function readAudioMsgMap(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(AUDIO_MSG_MAP_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function rememberSentStickerAudioMsg(keys: Array<string | undefined>, hash: string): void {
  if (!hash) return
  try {
    const map = readAudioMsgMap()
    for (const key of keys) {
      if (key) map[key] = hash
    }
    const entries = Object.entries(map)
    const trimmed =
      entries.length > MAX_AUDIO_MSG_MAP
        ? Object.fromEntries(entries.slice(entries.length - MAX_AUDIO_MSG_MAP))
        : map
    window.localStorage.setItem(AUDIO_MSG_MAP_KEY, JSON.stringify(trimmed))
  } catch {
    /* ignore */
  }
}

export function lookupSentStickerAudioHash(
  ...keys: Array<string | undefined>
): string | null {
  try {
    const map = readAudioMsgMap()
    for (const key of keys) {
      if (key && typeof map[key] === 'string' && map[key]) return map[key]
    }
    return null
  } catch {
    return null
  }
}
