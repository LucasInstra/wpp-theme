import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'wui:drafts'
const MAX_DRAFTS = 100

let snapshot: Map<string, string> | null = null
const listeners = new Set<() => void>()

function loadDrafts(): Map<string, string> {
  if (snapshot) return snapshot
  const map = new Map<string, string>()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string' && value.trim()) {
            map.set(key, value)
          }
        }
      }
    }
  } catch {
    /* storage unavailable or malformed */
  }
  snapshot = map
  return map
}

function persistDrafts(map: Map<string, string>) {
  try {
    const obj: Record<string, string> = {}
    for (const [key, value] of map.entries()) obj[key] = value
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj))
  } catch {
    /* ignore quota / private-mode errors */
  }
}

function emit() {
  for (const listener of listeners) listener()
}

export function getDraft(chatId: string): string {
  return loadDrafts().get(chatId) ?? ''
}

export function setDraft(chatId: string, text: string): void {
  if (!chatId) return
  const current = loadDrafts()
  const hasContent = text.trim().length > 0
  if (hasContent) {
    if (current.get(chatId) === text) return
    const next = new Map(current)
    next.delete(chatId)
    next.set(chatId, text)
    while (next.size > MAX_DRAFTS) {
      const oldest = next.keys().next().value as string | undefined
      if (!oldest) break
      next.delete(oldest)
    }
    snapshot = next
  } else {
    if (!current.has(chatId)) return
    const next = new Map(current)
    next.delete(chatId)
    snapshot = next
  }
  persistDrafts(snapshot)
  emit()
}

export function clearDraft(chatId: string): void {
  setDraft(chatId, '')
}

export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getDraftsSnapshot(): ReadonlyMap<string, string> {
  return loadDrafts()
}

export function useDrafts(): ReadonlyMap<string, string> {
  return useSyncExternalStore(subscribeDrafts, getDraftsSnapshot)
}
