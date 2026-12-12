import { useEffect, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { GlassCard } from '@/components/liquid-glass'
import { cn } from '../lib/cn'
import {
  dismissNotice,
  getNotices,
  subscribeNotices,
  type Notice,
  type NoticeType,
} from '../lib/notify'
import { CheckIcon, CloseIcon, InfoIcon } from './Icons'

// One glass style for every notice in the app. The card keeps the kit's glass
// but stays readable even if the engine cannot draw (the fallback tint is
// almost opaque), and the stack is a plain column: a notice never hides behind
// another one.
const TONES: Record<NoticeType, { icon: ReactNode; className: string }> = {
  success: {
    icon: <CheckIcon size={15} />,
    className: 'bg-[#0a63c4] text-white',
  },
  error: {
    icon: <AlertIcon />,
    className: 'bg-red-500 text-white',
  },
  info: {
    icon: <InfoIcon size={15} />,
    className: 'bg-[#0a63c4] text-white',
  },
  warning: {
    icon: <AlertIcon />,
    className: 'bg-amber-500 text-white',
  },
}

function AlertIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-[15px]"
      aria-hidden="true"
    >
      <path d="M12 3 2.5 20h19L12 3Z" />
      <path d="M12 9.5v4.5" />
      <path d="M12 17.5h.01" />
    </svg>
  )
}

function NoticeCard({ notice }: { notice: Notice }) {
  const tone = TONES[notice.type]
  return (
    <GlassCard
      tint={0.58}
      blur={10}
      optics={{
        borderColor: '#000000',
        borderAlpha: 0.1,
        borderWidth: 1,
        outlineColor: '#000000',
        outlineAlpha: 0.06,
        dark: { borderColor: '#ffffff', borderAlpha: 0.32, outlineAlpha: 0.14 },
      }}
      className="pointer-events-auto rounded-[18px]"
    >
      <div
        data-notice-id={notice.id}
        className="notice-in relative z-10 flex items-start gap-3 p-3"
        role={notice.type === 'error' ? 'alert' : 'status'}
      >
        <span
          className={cn(
            'mt-px grid size-7 shrink-0 place-items-center rounded-full',
            tone.className,
          )}
        >
          {tone.icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-snug font-semibold break-words text-ink">{notice.message}</p>
          {notice.description ? (
            <p className="mt-0.5 text-[12px] leading-snug break-words text-ink-2">{notice.description}</p>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Dismiss notification"
          title="Dismiss"
          onClick={() => dismissNotice(notice.id)}
          className="grid size-6 shrink-0 place-items-center rounded-full text-ink-2 transition-colors hover:bg-fill hover:text-ink"
        >
          <CloseIcon size={13} />
        </button>
      </div>
    </GlassCard>
  )
}

// Mounted once, near the root. Fixed to the top end corner, same as the
// toasts it replaces, and above every panel of the UI.
export function NoticeHost() {
  const notices = useSyncExternalStore(subscribeNotices, getNotices, getNotices)
  const [left, setLeft] = useState<number | null>(null)

  // The notice stack sits in the middle of the chat pane's top bar, not the
  // window: with the chat list open the two centres are far apart. Outside a
  // conversation there is no target, so it falls back to the window centre.
  useEffect(() => {
    const target = document.getElementById('wui-conversation')
    const update = () => {
      const rect = target?.getBoundingClientRect()
      const next = rect ? rect.left + rect.width / 2 : window.innerWidth / 2
      setLeft((current) => (current !== null && Math.abs(current - next) < 0.5 ? current : next))
    }
    update()
    window.addEventListener('resize', update)
    const observer = target ? new ResizeObserver(update) : null
    if (target && observer) observer.observe(target)
    return () => {
      window.removeEventListener('resize', update)
      observer?.disconnect()
    }
  }, [notices.length])

  if (notices.length === 0) return null
  return (
    <section
      aria-label="Notifications"
      style={{ left: left ?? '50%' }}
      className="pointer-events-none fixed top-2 z-[2147483300] flex w-[360px] max-w-[calc(100vw-3rem)] -translate-x-1/2 flex-col items-center gap-2"
    >
      {notices.map((notice) => (
        <NoticeCard key={notice.id} notice={notice} />
      ))}
    </section>
  )
}
