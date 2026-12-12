import type { Message } from '../client/types'

// Preserves the active chat, view, and composer state across transient
// unmounts caused by native WhatsApp call screens (incoming or outgoing).
// Lives at module scope because the React tree is unmounted while the native
// call UI owns the screen and remounted once the call finishes.

export type PreservedPendingFile = {
  file: File
  kind: 'image' | 'video' | 'audio' | 'document'
  asDocument?: boolean
  viewOnce?: boolean
  caption: string
}

export type PreservedMention = {
  label: string
  id: string
  bareId: string
}

export type PreservedComposerState = {
  text: string
  selectionStart: number
  selectionEnd: number
  mentions: PreservedMention[]
  pendingFiles: PreservedPendingFile[]
  activePendingIndex: number
  editRestoreDraft?: string
}

export type PreservedConversationState = {
  chatId: string
  replyTo: Message | null
  editingMessage: Message | null
}

export type PreservedAppState = {
  activeId: string | null
  view: string
  conversationOrigin: 'chat' | 'channels' | 'communities' | null
}

let callHoldActive = false
let preservedApp: PreservedAppState | null = null
let preservedConversation: PreservedConversationState | null = null
const preservedComposers = new Map<string, PreservedComposerState>()

export function setCallHoldActive(active: boolean) {
  callHoldActive = active
}

export function isCallHoldActive(): boolean {
  return callHoldActive
}

export function saveCallAppState(state: PreservedAppState) {
  preservedApp = state
}

export function consumeCallAppState(): PreservedAppState | null {
  const next = preservedApp
  preservedApp = null
  return next
}

export function saveCallConversationState(state: PreservedConversationState) {
  preservedConversation = state
}

export function consumeCallConversationState(chatId: string): PreservedConversationState | null {
  if (!preservedConversation || preservedConversation.chatId !== chatId) return null
  const next = preservedConversation
  preservedConversation = null
  return next
}

export function saveCallComposerState(chatId: string, state: PreservedComposerState) {
  preservedComposers.set(chatId, state)
}

export function consumeCallComposerState(chatId: string): PreservedComposerState | null {
  const next = preservedComposers.get(chatId) ?? null
  if (next) preservedComposers.delete(chatId)
  return next
}

export function clearCallPreservedState() {
  preservedApp = null
  preservedConversation = null
  preservedComposers.clear()
}
