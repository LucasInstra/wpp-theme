import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { ContactEntry, WaClient } from '../client/types'
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS } from '../lib/glassSurface'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { notify as toast } from '../lib/notify'
import { cn } from '../lib/cn'
import { normalizeText } from '../lib/time'
import { Avatar } from './Avatar'
import { CheckIcon, CloseIcon, SearchIcon } from './Icons'

type Props = {
  client: WaClient
  onClose: () => void
  onPick: (contact: ContactEntry) => void
}

function formatNumber(id: string) {
  const digits = id.split('@')[0]
  if (!/^\d+$/.test(digits)) return ''
  if (digits.length === 13 && digits.startsWith('55')) {
    return `+55 (${digits.slice(2, 4)}) ${digits.slice(4, 9)}-${digits.slice(9)}`
  }
  return digits
}

/**
 * Single predicate shared by the list filter and the "send to number" row
 * suppression, so the row only appears when no contact matches the query.
 * Numeric matching requires a non-empty digit term: a name-only query
 * (digitsTerm === '') must not fall through to `includes('') === true`.
 */
function contactMatches(contact: ContactEntry, term: string, digitsTerm: string) {
  if (!term) return false
  if (normalizeText(contact.name).includes(term)) return true
  return digitsTerm.length > 0 && contact.id.split('@')[0].includes(digitsTerm)
}

export function NewChatDialog({ client, onClose, onPick }: Props) {
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<'chat' | 'group'>('chat')
  const [groupName, setGroupName] = useState('')
  const [selectedMembers, setSelectedMembers] = useState<ContactEntry[]>([])
  const [creatingGroup, setCreatingGroup] = useState(false)
  const [contacts, setContacts] = useState<ContactEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [resolving, setResolving] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  // Guards async work (pickNumber) against firing after the dialog unmounts.
  const aliveRef = useRef(true)
  // Synchronous re-entry guard for pickNumber (state updates are async).
  const resolvingRef = useRef(false)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  useEffect(() => {
    let alive = true
    client
      .listContacts()
      .then((list) => {
        if (alive) setContacts(list)
      })
      .catch((error) => {
        console.warn('[wui] contacts load failed', error)
        if (alive) toast.error('Could not load contacts')
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [client])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const term = normalizeText(query.trim())
  const digits = query.replace(/\D/g, '')

  const filtered = useMemo(() => {
    if (!term) return contacts.slice(0, 40)
    return contacts.filter((contact) => contactMatches(contact, term, digits)).slice(0, 40)
  }, [contacts, term, digits])

  // Same predicate as the filter (over all contacts, not the sliced list):
  // suppress the row whenever a matching contact already exists.
  const showNumberRow =
    digits.length >= 8 && !contacts.some((contact) => contactMatches(contact, term, digits))

  async function pickNumber() {
    if (resolvingRef.current) return
    resolvingRef.current = true
    setResolving(true)
    try {
      const wid = await client.resolveWid(digits)
      if (!aliveRef.current) return
      if (!wid) {
        toast.error('Number not found on WhatsApp')
        return
      }
      onPick({ id: wid, name: formatNumber(wid) || wid })
    } catch {
      if (!aliveRef.current) return
      toast.error('Could not open the chat')
    } finally {
      resolvingRef.current = false
      if (aliveRef.current) setResolving(false)
    }
  }

  // Capture phase on the panel: runs before the App root's bubble-phase
  // stopPropagation can swallow the event (which also blocks the window
  // bubble listener below, kept as a fallback for focus outside the App root).
  function onPanelKeyDownCapture(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key !== 'Enter') return
    const target = event.target as HTMLElement | null
    // Focused buttons (contact rows, close, clear) activate natively on
    // Enter; intercepting here would open a second conversation.
    if (target?.closest('button')) return
    event.preventDefault()
    if (resolving) return
    if (showNumberRow) {
      void pickNumber()
      return
    }
    const first = filtered[0]
    if (first) onPick(first)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-20 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      role="presentation"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="New chat"
        onKeyDownCapture={onPanelKeyDownCapture}
        className="w-[430px] max-w-[92vw]"
      >
        <GlassCard {...GLASS_CARD_PROPS} className="wui-modal-in w-full overflow-visible! rounded-3xl ring-1 ring-black/10 dark:ring-white/15">
          <div className="flex max-h-[70vh] flex-col">
            <div className="flex items-center gap-2 px-4 pt-4 pb-2">
              {client.createGroup ? (
                <GlassTabs
                  size="sm"
                  aria-label="Chat or group"
                  value={mode}
                  onValueChange={(v) => {
                    const next = v === 'group' ? 'group' : 'chat'
                    setMode(next)
                    setSelectedMembers([])
                    setGroupName('')
                  }}
                  options={[
                    { value: 'chat', label: 'New chat' },
                    { value: 'group', label: 'New group' },
                  ]}
                />
              ) : (
                <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-ink">
                  New chat
                </h2>
              )}
              <GlassButton
                aria-label="Close"
                icon={<CloseIcon />}
                size="sm"
                pull={false}
                className="ml-auto w-8 !px-0"
                onClick={onClose}
              />
            </div>

        {mode === 'group' ? (
          <div className="px-4 pb-2">
            <GlassInput
              size="md"
              aria-label="Group name"
              placeholder="Group subject…"
              value={groupName}
              onValueChange={setGroupName}
              className="wui-input-focus w-full"
            />
            {selectedMembers.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedMembers.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    onClick={() =>
                      setSelectedMembers((prev) => prev.filter((item) => item.id !== member.id))
                    }
                    className="flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-0.5 text-[11.5px] font-medium text-accent hover:bg-accent/25"
                  >
                    <span className="max-w-[120px] truncate">{member.name}</span>
                    <CloseIcon size={10} />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="px-4 pb-2">
          <GlassInput
            size="md"
            aria-label="Search contact or number"
            placeholder="Name or number"
            value={query}
            onValueChange={setQuery}
            autoFocus
            start={<SearchIcon />}
            className="wui-input-focus w-full"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {showNumberRow ? (
            <button
              type="button"
              disabled={resolving}
              onClick={() => void pickNumber()}
              className="flex h-14 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover disabled:opacity-50"
            >
              <Avatar name={digits} id={digits} size={38} />
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-semibold text-ink">
                  {resolving ? 'Checking number…' : `Send to ${formatNumber(`${digits}@c.us`)}`}
                </span>
                <span className="block text-[11.5px] text-ink-2">New contact</span>
              </span>
            </button>
          ) : null}

          {loading ? (
            <div className="space-y-1 px-2 py-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="flex h-14 items-center gap-3">
                  <div className="size-[38px] animate-pulse rounded-full bg-fill" />
                  <div className="h-3 w-2/5 animate-pulse rounded bg-fill" />
                </div>
              ))}
            </div>
          ) : filtered.length === 0 && !showNumberRow ? (
            <p className="px-3 py-10 text-center text-[12.5px] text-ink-2">
              No contacts found.
            </p>
          ) : (
            filtered.map((contact) => {
              const isSelected =
                mode === 'group' && selectedMembers.some((item) => item.id === contact.id)
              return (
                <button
                  key={contact.id}
                  type="button"
                  disabled={resolving || creatingGroup}
                  onClick={() => {
                    if (mode === 'group') {
                      setSelectedMembers((prev) =>
                        prev.some((item) => item.id === contact.id)
                          ? prev.filter((item) => item.id !== contact.id)
                          : [...prev, contact],
                      )
                    } else {
                      onPick(contact)
                    }
                  }}
                  className={cn(
                    'flex h-14 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors',
                    isSelected ? 'bg-accent/12' : 'hover:bg-row-hover',
                    'disabled:opacity-50',
                  )}
                >
                  <Avatar name={contact.name} id={contact.id} size={38} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold text-ink">
                      {contact.name}
                    </span>
                    <span className="block truncate text-[11.5px] text-ink-2">
                      {formatNumber(contact.id)}
                    </span>
                  </span>
                  {mode === 'group' ? (
                    <span
                      className={cn(
                        'grid size-5 shrink-0 place-items-center rounded-full border',
                        isSelected
                          ? 'border-accent bg-accent text-white'
                          : 'border-line-strong text-transparent',
                      )}
                    >
                      <CheckIcon size={12} />
                    </span>
                  ) : null}
                </button>
              )
            })
          )}
        </div>

        {mode === 'group' && client.createGroup ? (
          <div className="flex items-center justify-between border-t border-line px-4 py-3">
            <span className="text-[12px] text-ink-2 tabular-nums">
              {selectedMembers.length} selected
            </span>
            <GlassButton
              material="tinted"
              className="bg-solid text-white"
              disabled={creatingGroup || !groupName.trim() || selectedMembers.length === 0}
              onClick={async () => {
                if (!client.createGroup || !groupName.trim() || selectedMembers.length === 0) return
                setCreatingGroup(true)
                try {
                  const created = await client.createGroup(
                    groupName.trim(),
                    selectedMembers.map((m) => m.id),
                  )
                  toast.success('Group created', { description: created.name })
                  onPick({ id: created.id, name: created.name })
                } catch {
                  toast.error('Could not create group')
                } finally {
                  setCreatingGroup(false)
                }
              }}
            >
              {creatingGroup ? 'Creating…' : 'Create group'}
            </GlassButton>
          </div>
        ) : null}
          </div>
        </GlassCard>
      </div>
    </div>
  )
}
