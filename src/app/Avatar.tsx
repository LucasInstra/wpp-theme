import { cn } from '../lib/cn'
import { initialsOf } from '../lib/time'

function isNumericName(name: string) {
  const trimmed = name.trim()
  return /\d/.test(trimmed) && /^[+()\-.\s\d]+$/.test(trimmed)
}

type Props = {
  name: string
  id: string
  picture?: string | null
  size?: number
  online?: boolean
  group?: boolean
  onSolid?: boolean
  className?: string
}

export function Avatar({
  name,
  picture,
  size = 36,
  online = false,
  group = false,
  onSolid = false,
  className,
}: Props) {
  return (
    <div className={cn('relative shrink-0', className)} style={{ width: size, height: size }}>
      {picture ? (
        <img
          src={picture}
          alt=""
          className="size-full rounded-full object-cover"
          draggable={false}
        />
      ) : (
        <div
          className={cn(
            'grid size-full place-items-center rounded-full font-semibold ring-1',
            onSolid
              ? 'bg-white/20 text-white ring-white/25'
              : 'bg-avatar text-avatar-ink ring-line',
          )}
          style={{ fontSize: Math.round(size * 0.33) }}
          aria-hidden="true"
        >
          {isNumericName(name) ? (
            <svg
              width={Math.round(size * 0.55)}
              height={Math.round(size * 0.55)}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="8.5" r="3.5" />
              <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
            </svg>
          ) : (
            initialsOf(name)
          )}
        </div>
      )}

      {online && !group ? (
        <span
          className="absolute -right-0.5 -bottom-0.5 size-[9px] rounded-full bg-online ring-2 ring-canvas"
          aria-label="online"
        />
      ) : null}

      {group ? (
        <span className="absolute -right-0.5 -bottom-0.5 grid size-[14px] place-items-center rounded-full bg-canvas text-ink-2 ring-1 ring-line">
          <svg
            width="8"
            height="8"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <circle cx="9" cy="9" r="3" />
            <circle cx="17" cy="10" r="2.4" />
            <path d="M3 19a6 6 0 0 1 12 0" />
          </svg>
        </span>
      ) : null}
    </div>
  )
}
