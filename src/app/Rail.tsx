import type { Me } from '../client/types'
import { GlassButton } from '@/components/liquid-glass'
import { Avatar } from './Avatar'
import {
  ChatIcon,
  ImageIcon,
  MegaphoneIcon,
  PhoneIcon,
  SparklesIcon,
  StatusIcon,
  UsersIcon,
} from './Icons'

export type AppView = 'chat' | 'calls' | 'status' | 'channels' | 'communities' | 'media' | 'settings'

type Props = {
  me: Me
  picture: string | null
  online: boolean
  view: AppView
  onNavigate: (view: AppView) => void
  onMetaAi: () => void
  onOpenProfile?: () => void
  unreadChats?: number
  missedCalls?: number
}

function RailBadge({ count }: { count?: number }) {
  if (!count || count <= 0) return null

  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute -top-1 -right-1 z-10 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-500 px-1 text-[10px] font-semibold tabular-nums text-white ring-2 ring-window"
    >
      {count > 99 ? '99+' : count}
    </span>
  )
}

// Individual buttons, not a vertical group: the group's hover swell paints the
// whole column body oversized. Single buttons swell on their own.
export function Rail({
  me,
  picture,
  online,
  view,
  onNavigate,
  onMetaAi,
  onOpenProfile,
  unreadChats,
  missedCalls,
}: Props) {
  const item = (target: AppView) =>
    target === view ? 'w-10 !px-0 bg-solid text-white' : 'w-10 !px-0'

  return (
    <nav
      aria-label="App navigation"
      className="flex w-[58px] shrink-0 flex-col items-center py-3"
    >
      <div className="flex flex-col items-center gap-2">
        <div className="relative">
          <GlassButton
            aria-label={
              unreadChats && unreadChats > 0
                ? `Chats, ${unreadChats} unread ${unreadChats === 1 ? 'chat' : 'chats'}`
                : 'Chats'
            }
            aria-current={view === 'chat' ? 'page' : undefined}
            icon={<ChatIcon />}
            size="md"
            material={view === 'chat' ? 'tinted' : undefined}
            className={item('chat')}
            onClick={() => onNavigate('chat')}
          />
          <RailBadge count={unreadChats} />
        </div>
        <div className="relative">
          <GlassButton
            aria-label={
              missedCalls && missedCalls > 0
                ? `Calls, ${missedCalls} missed`
                : 'Calls'
            }
            aria-current={view === 'calls' ? 'page' : undefined}
            icon={<PhoneIcon />}
            size="md"
            material={view === 'calls' ? 'tinted' : undefined}
            className={item('calls')}
            onClick={() => onNavigate('calls')}
          />
          <RailBadge count={missedCalls} />
        </div>
        <GlassButton
          aria-label="Status"
          aria-current={view === 'status' ? 'page' : undefined}
          icon={<StatusIcon />}
          size="md"
          material={view === 'status' ? 'tinted' : undefined}
          className={item('status')}
          onClick={() => onNavigate('status')}
        />
        <GlassButton
          aria-label="Channels"
          aria-current={view === 'channels' ? 'page' : undefined}
          icon={<MegaphoneIcon />}
          size="md"
          material={view === 'channels' ? 'tinted' : undefined}
          className={item('channels')}
          onClick={() => onNavigate('channels')}
        />
        <GlassButton
          aria-label="Communities"
          aria-current={view === 'communities' ? 'page' : undefined}
          icon={<UsersIcon />}
          size="md"
          material={view === 'communities' ? 'tinted' : undefined}
          className={item('communities')}
          onClick={() => onNavigate('communities')}
        />
        <GlassButton
          aria-label="Meta AI"
          icon={<SparklesIcon />}
          size="md"

          className="w-10 !px-0 bg-pill text-ink"
          onClick={onMetaAi}
        />
      </div>

      <div className="mt-auto flex flex-col items-center gap-2.5">
        <GlassButton
          aria-label="Media"
          aria-current={view === 'media' ? 'page' : undefined}
          icon={<ImageIcon />}
          size="md"
          material={view === 'media' ? 'tinted' : undefined}
          className={item('media')}
          onClick={() => onNavigate('media')}
        />

        {onOpenProfile ? (
          <button
            type="button"
            aria-label="My profile and settings"
            title={`${me.name} settings`}
            onClick={onOpenProfile}
            className="rounded-full"
          >
            <Avatar name={me.name} id={me.id || 'me'} picture={picture} size={32} online={online} />
          </button>
        ) : (
          <div title={me.name}>
            <Avatar name={me.name} id={me.id || 'me'} picture={picture} size={32} online={online} />
          </div>
        )}
      </div>
    </nav>
  )
}