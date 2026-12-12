import { getLocale, t } from './i18n'

function startOfDay(value: number | Date) {
  const date = new Date(value)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function sameDay(a: number, b: number) {
  return startOfDay(a) === startOfDay(b)
}

export function formatClock(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    // hour12:false can print "24:05" after midnight in Chromium; h23 cannot.
    hourCycle: 'h23',
  })
}

export function formatListTime(timestamp: number, now = Date.now()) {
  if (!timestamp) return ''
  if (sameDay(timestamp, now)) return formatClock(timestamp)

  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / 86_400_000)
  if (days === 1) return t('Yesterday')
  if (days > 1 && days < 7) {
    const loc = getLocale() === 'pt-BR' ? 'pt-BR' : 'en-US'
    return new Date(timestamp)
      .toLocaleDateString(loc, { weekday: 'short' })
      .replace('.', '')
  }

  // Numeric dates follow the system's day/month order, like native.
  return new Date(timestamp).toLocaleDateString(undefined, {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  })
}

export function formatDayLabel(timestamp: number, now = Date.now()) {
  if (sameDay(timestamp, now)) return t('Today')

  const days = Math.round((startOfDay(now) - startOfDay(timestamp)) / 86_400_000)
  if (days === 1) return t('Yesterday')

  const date = new Date(timestamp)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  const loc = getLocale() === 'pt-BR' ? 'pt-BR' : 'en-US'
  return date.toLocaleDateString(loc, {
    day: '2-digit',
    month: 'long',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
}

export function normalizeText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

export function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
