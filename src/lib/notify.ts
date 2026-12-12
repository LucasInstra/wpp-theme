// One notice queue for the whole app. Every user-facing notice goes through
// `notify` (aliased to `toast` where it is used), so they all share the same
// glass host, position, stacking and dismissal rules. The host renders the
// newest first and keeps a bounded stack, so a notice never hides behind
// another one.

export type NoticeType = 'success' | 'error' | 'info' | 'warning'

export type Notice = {
  id: string
  type: NoticeType
  message: string
  description?: string
}

type NoticeOptions = {
  description?: string
}

const MAX_NOTICES = 5
const DEFAULT_DURATION = 5000
const ERROR_DURATION = 6500

let notices: Notice[] = []
let sequence = 0
const listeners = new Set<() => void>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()

function emit() {
  for (const listener of listeners) listener()
}

function clearTimer(id: string) {
  const timer = timers.get(id)
  if (timer) {
    clearTimeout(timer)
    timers.delete(id)
  }
}

function push(type: NoticeType, message: string, options?: NoticeOptions) {
  const id = `notice-${++sequence}`
  const next: Notice = {
    id,
    type,
    message,
    description: options?.description,
  }
  const kept = [next, ...notices].slice(0, MAX_NOTICES)
  for (const dropped of notices) {
    if (!kept.includes(dropped)) clearTimer(dropped.id)
  }
  notices = kept
  emit()
  const duration = type === 'error' ? ERROR_DURATION : DEFAULT_DURATION
  timers.set(
    id,
    setTimeout(() => dismissNotice(id), duration),
  )
  return id
}

export function dismissNotice(id: string) {
  clearTimer(id)
  if (!notices.some((notice) => notice.id === id)) return
  notices = notices.filter((notice) => notice.id !== id)
  emit()
}

export function subscribeNotices(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getNotices() {
  return notices
}

export const notify = {
  success: (message: string, options?: NoticeOptions) => push('success', message, options),
  error: (message: string, options?: NoticeOptions) => push('error', message, options),
  info: (message: string, options?: NoticeOptions) => push('info', message, options),
  warning: (message: string, options?: NoticeOptions) => push('warning', message, options),
}
