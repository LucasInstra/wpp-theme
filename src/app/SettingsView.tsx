import { useEffect, useMemo, useRef, useState } from 'react'
import type { ContactEntry, Me, WaClient } from '../client/types'
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
import { GLASS_CARD_PROPS } from '../lib/glassSurface'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { notify as toast } from '../lib/notify'
import { cn } from '../lib/cn'
import { normalizeText } from '../lib/time'
import { disableWui } from '../lib/wuiToggle'
import { useLocale, useT } from '../lib/i18n'
import type { Locale } from '../lib/i18n'
import { Avatar } from './Avatar'
import { ListHeader } from './Views'
import {
  CheckIcon,
  CloseIcon,
  LockIcon,
  MoonIcon,
  SearchIcon,
  SunIcon,
  UserCircleIcon,
} from './Icons'

export type SettingsSection = 'profile' | 'privacy' | 'appearance'

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: typeof UserCircleIcon; hint: string }> = [
  { id: 'profile', label: 'Profile', icon: UserCircleIcon, hint: 'Name, about and photo' },
  { id: 'privacy', label: 'Privacy', icon: LockIcon, hint: 'Last seen, photo and status' },
  { id: 'appearance', label: 'Appearance', icon: SunIcon, hint: 'Light or dark theme' },
]

export function SettingsMenu({
  section,
  onSelect,
}: {
  section: SettingsSection
  onSelect: (section: SettingsSection) => void
}) {
  const t = useT()
  return (
    <section className="flex h-full w-full flex-col">
      <ListHeader title={t('Settings')} />
      <div className="px-2 pb-2">
        {SECTIONS.map((item) => {
          const Icon = item.icon
          const active = section === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'flex h-14 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover',
                active && 'bg-fill',
              )}
            >
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-chip text-ink-2 ring-1 ring-chip-border">
                <Icon size={17} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-semibold text-ink">{t(item.label)}</span>
                <span className="block truncate text-[11.5px] text-ink-2">{t(item.hint)}</span>
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-2 uppercase">
      {children}
    </p>
  )
}

function formatNumber(id: string) {
  const digits = id.split('@')[0].split(':')[0]
  if (!/^\d+$/.test(digits)) return ''
  if (digits.length === 13 && digits.startsWith('55')) {
    return `+55 (${digits.slice(2, 4)}) ${digits.slice(4, 9)}-${digits.slice(9)}`
  }
  return digits
}

// ---------------------------------------------------------------------------
// Profile. The draft lives in SettingsContent (parent) so it is not destroyed when
// switching sections: name/about/saved* are controlled state via props.
// ---------------------------------------------------------------------------

type ProfileStatus = 'loading' | 'ready' | 'error'

const NAME_MAX = 25
const ABOUT_MAX = 139

function ProfileSettings({
  me,
  picture,
  name,
  about,
  savedName,
  savedAbout,
  status,
  busyName,
  busyAbout,
  busyPicture,
  onNameChange,
  onAboutChange,
  onSaveName,
  onSaveAbout,
  onPicture,
  onRetry,
}: {
  me: Me
  picture: string | null
  name: string
  about: string
  savedName: string
  savedAbout: string
  status: ProfileStatus
  busyName: boolean
  busyAbout: boolean
  busyPicture: boolean
  onNameChange: (value: string) => void
  onAboutChange: (value: string) => void
  onSaveName: () => void
  onSaveAbout: () => void
  onPicture: (file: File | undefined) => void
  onRetry: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const nameDirty = name.trim() !== savedName
  const aboutDirty = about.trim() !== savedAbout
  const canSaveName = status === 'ready' && nameDirty && name.trim().length > 0 && !busyName
  const canSaveAbout = status === 'ready' && aboutDirty && !busyAbout

  if (status === 'error') {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-3 py-14 text-center">
        <p className="text-[13px] text-ink-2">Could not load your profile.</p>
        <GlassButton
          size="md"
          material="tinted"
          className="bg-solid text-white"
          onClick={onRetry}
        >
          Try again
        </GlassButton>
      </div>
    )
  }

  if (status === 'loading') {
    return <p className="py-14 text-center text-[12.5px] text-ink-2">Loading profile…</p>
  }

  return (
    <div className="mx-auto w-full max-w-lg">
      <div className="flex flex-col items-center text-center">
        <Avatar name={me.name} id={me.id} picture={picture} size={92} />
        <button
          type="button"
          disabled={busyPicture}
          onClick={() => fileRef.current?.click()}
          className="mt-3 text-[12.5px] font-semibold text-accent hover:underline disabled:opacity-50"
        >
          Change picture
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            onPicture(file)
          }}
        />
      </div>

      <div
        className="mt-8"
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          if ((event.target as HTMLElement | null)?.closest('button')) return
          event.preventDefault()
          if (canSaveName) onSaveName()
        }}
      >
        <div className="flex items-baseline justify-between">
          <FieldLabel>Name</FieldLabel>
          <span className="text-[11px] text-ink-2">
            {name.length}/{NAME_MAX}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <GlassInput
            size="md"
            aria-label="Name"
            value={name}
            maxLength={NAME_MAX}
            onValueChange={(value) => onNameChange(value.slice(0, NAME_MAX))}
            className="wui-input-focus min-w-0 flex-1"
          />
          <GlassButton
            size="md"
            material="tinted"
            className="bg-solid text-white"
            disabled={!canSaveName}
            onClick={onSaveName}
          >
            Save
          </GlassButton>
        </div>
      </div>

      <div
        className="mt-5"
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          if ((event.target as HTMLElement | null)?.closest('button')) return
          event.preventDefault()
          if (canSaveAbout) onSaveAbout()
        }}
      >
        <div className="flex items-baseline justify-between">
          <FieldLabel>About</FieldLabel>
          <span className="text-[11px] text-ink-2">
            {about.length}/{ABOUT_MAX}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <GlassInput
            size="md"
            aria-label="About"
            placeholder="Available"
            value={about}
            maxLength={ABOUT_MAX}
            onValueChange={(value) => onAboutChange(value.slice(0, ABOUT_MAX))}
            className="wui-input-focus min-w-0 flex-1"
          />
          <GlassButton
            size="md"
            material="tinted"
            className="bg-solid text-white"
            disabled={!canSaveAbout}
            onClick={onSaveAbout}
          >
            Save
          </GlassButton>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Privacy. The client's parallel contract exposes about/online/groupAdd
// (and read-only callAdd) in PrivacyData, setPrivacy(key, value, list?)
// and listBlocked/blockContact/unblockContact; while the types do not reflect
// them yet, we access those exact names via defensive casts.
// ---------------------------------------------------------------------------

type PrivacyKey =
  | 'lastSeen'
  | 'profilePicture'
  | 'about'
  | 'status'
  | 'groupAdd'
  | 'online'
  | 'readReceipts'

type PrivacyView = Record<PrivacyKey, string | undefined> & { callAdd?: string }

type PrivacyLists = Partial<Record<PrivacyKey, string[]>>

const LIST_CAPABLE_KEYS: PrivacyKey[] = ['lastSeen', 'profilePicture', 'about', 'status', 'groupAdd']

const LIST_VALUES: Record<PrivacyKey, string[]> = {
  lastSeen: ['contact_blacklist'],
  profilePicture: ['contact_blacklist'],
  about: ['contact_blacklist'],
  status: ['deny-list', 'allow-list'],
  groupAdd: ['contact_blacklist'],
  online: [],
  readReceipts: [],
}

function isListValue(key: PrivacyKey, value: string | undefined): boolean {
  return !!value && LIST_VALUES[key].includes(value)
}

function unknownValueLabel(value: string): string {
  if (value === 'contacts' || value === 'contact') return 'My contacts'
  return value
}

function baseOptions(key: PrivacyKey): Array<{ value: string; label: string }> {
  switch (key) {
    case 'lastSeen':
    case 'profilePicture':
    case 'about':
      return [
        { value: 'all', label: 'Everyone' },
        { value: 'contacts', label: 'My contacts' },
        { value: 'contact_blacklist', label: 'My contacts except…' },
        { value: 'none', label: 'Nobody' },
      ]
    case 'groupAdd':
      return [
        { value: 'all', label: 'Everyone' },
        { value: 'contacts', label: 'My contacts' },
        { value: 'contact_blacklist', label: 'My contacts except…' },
      ]
    case 'status':
      return [
        { value: 'contact', label: 'My contacts' },
        { value: 'deny-list', label: 'Contacts except…' },
        { value: 'allow-list', label: 'Only selected' },
      ]
    case 'online':
      return [
        { value: 'all', label: 'Everyone' },
        { value: 'match_last_seen', label: 'Same as last seen' },
      ]
    case 'readReceipts':
      return [
        { value: 'all', label: 'All' },
        { value: 'none', label: 'None' },
      ]
  }
}

// Ensures a value coming from the API always has a tab selected (never
// blank/null): values outside the expected set become an extra option.
function optionsFor(key: PrivacyKey, current: string | undefined) {
  const options = baseOptions(key)
  if (current && !options.some((option) => option.value === current)) {
    return [...options, { value: current, label: unknownValueLabel(current) }]
  }
  return options
}

function widBase(id: string) {
  return id.split('@')[0].split(':')[0]
}

function asId(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  for (const field of ['_serialized', 'id', 'wid', 'jid']) {
    const raw = record[field]
    if (typeof raw === 'string' && raw.trim()) return raw.trim()
  }
  try {
    const text = String(value)
    if (text && text !== '[object Object]') return text.trim()
  } catch {
    /* ignore */
  }
  return ''
}

function asIdList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const ids = raw.map(asId).filter(Boolean)
  return ids
}

// Current lists may come embedded in the getPrivacy return under names like
// `<key>List`/`<key>Contacts` or nested in lists/exceptions.
function extractLists(data: unknown): PrivacyLists {
  const lists: PrivacyLists = {}
  if (!data || typeof data !== 'object') return lists
  const record = data as Record<string, unknown>
  const nested = [record.lists, record.exceptions, record.disallowedLists, record.privacyLists]
  for (const key of LIST_CAPABLE_KEYS) {
    let found: string[] | undefined
    for (const candidate of [record[`${key}List`], record[`${key}Contacts`]]) {
      found = asIdList(candidate)
      if (found) break
    }
    if (!found) {
      for (const bag of nested) {
        if (bag && typeof bag === 'object') {
          found = asIdList((bag as Record<string, unknown>)[key])
          if (found) break
        }
      }
    }
    if (found) lists[key] = found
  }
  return lists
}

type PrivacySetFn = (key: string, value: string, list?: string[]) => Promise<void>

async function callSetPrivacy(client: WaClient, key: PrivacyKey, value: string, list?: string[]) {
  const fn = (client as unknown as { setPrivacy: PrivacySetFn }).setPrivacy
  if (typeof fn !== 'function') throw new Error('setPrivacy unavailable')
  await fn.call(client, key, value, list)
}

async function callListBlocked(client: WaClient): Promise<ContactEntry[]> {
  const ext = client as unknown as { listBlocked?: () => Promise<unknown> }
  if (typeof ext.listBlocked !== 'function') throw new Error('listBlocked unavailable')
  const raw = await ext.listBlocked.call(client)
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry) => {
    const id = asId(entry)
    if (!id) return []
    let name = ''
    if (entry && typeof entry === 'object') {
      const record = entry as Record<string, unknown>
      for (const field of ['name', 'displayName', 'pushname']) {
        const candidate = record[field]
        if (typeof candidate === 'string' && candidate.trim()) {
          name = candidate.trim()
          break
        }
      }
    }
    return [{ id, name: name || formatNumber(id) || widBase(id) }]
  })
}

async function callUnblock(client: WaClient, id: string) {
  const ext = client as unknown as { unblockContact?: (id: string) => Promise<void> }
  if (typeof ext.unblockContact !== 'function') throw new Error('unblockContact unavailable')
  await ext.unblockContact.call(client, id)
}

// If the client exposes reading the exception list by key, pre-fill the
// picker; names are probed defensively, any failure is ignored.
async function probeList(client: WaClient, key: PrivacyKey): Promise<string[] | undefined> {
  const ext = client as unknown as Record<string, unknown>
  for (const name of ['getPrivacyList', 'getDisallowedList', 'listPrivacyExceptions', 'getPrivacyExceptions']) {
    const fn = ext[name]
    if (typeof fn !== 'function') continue
    try {
      const raw = await (fn as (key: string) => unknown).call(client, key)
      const list = asIdList(raw)
      if (list) return list
    } catch {
      /* tries the next name */
    }
  }
  return undefined
}

function pickerText(key: PrivacyKey, value: string): { title: string; instruction: string } {
  const titles: Record<PrivacyKey, string> = {
    lastSeen: 'Last seen',
    profilePicture: 'Profile picture',
    about: 'About',
    status: 'Status',
    groupAdd: 'Groups',
    online: 'Online',
    readReceipts: 'Read receipts',
  }
  let instruction = 'Choose contacts.'
  if (value === 'allow-list') {
    instruction = 'Choose who can see your status.'
  } else if (value === 'deny-list') {
    instruction = 'Choose who will NOT see your status.'
  } else if (key === 'groupAdd') {
    instruction = 'Choose who cannot add you to groups.'
  } else if (value === 'contact_blacklist') {
    instruction = 'Choose who cannot see this.'
  }
  return { title: titles[key], instruction }
}

function ContactListPicker({
  client,
  title,
  instruction,
  initialSelected,
  onCancel,
  onConfirm,
}: {
  client: WaClient
  title: string
  instruction: string
  initialSelected: string[]
  onCancel: () => void
  onConfirm: (list: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const [contacts, setContacts] = useState<ContactEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [selected, setSelected] = useState<string[]>(initialSelected)
  const loadSeq = useRef(0)

  function loadContacts() {
    const seq = ++loadSeq.current
    client
      .listContacts()
      .then((list) => {
        if (loadSeq.current !== seq) return
        setLoadError(false)
        setContacts(list)
        setLoading(false)
      })
      .catch(() => {
        if (loadSeq.current !== seq) return
        setLoadError(true)
        setLoading(false)
      })
  }

  useEffect(() => {
    loadContacts()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const term = normalizeText(query.trim())
  const digits = query.replace(/\D/g, '')
  const filtered = useMemo(() => {
    if (!term) return contacts
    return contacts.filter(
      (contact) =>
        normalizeText(contact.name).includes(term) ||
        (digits.length > 0 && contact.id.split('@')[0].includes(digits)),
    )
  }, [contacts, term, digits])

  const isSelected = (id: string) =>
    selected.some((candidate) => candidate === id || widBase(candidate) === widBase(id))

  function toggle(id: string) {
    setSelected((prev) =>
      prev.some((candidate) => widBase(candidate) === widBase(id))
        ? prev.filter((candidate) => widBase(candidate) !== widBase(id))
        : [...prev, id],
    )
  }

  // Ids already selected from the API that are not in listContacts also
  // appear checked, so they never disappear from the picker.
  const extraSelected = selected.filter(
    (id) => !contacts.some((contact) => widBase(contact.id) === widBase(id)),
  )

  function contactRow(id: string, name: string, sub?: string, key?: string) {
    const checked = isSelected(id)
    return (
      <button
        key={key ?? id}
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={() => toggle(id)}
        className="flex h-14 w-full items-center gap-3 rounded-xl px-2.5 text-left transition-colors hover:bg-row-hover"
      >
        <Avatar name={name} id={id} size={38} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold text-ink">{name}</span>
          {sub ? <span className="block truncate text-[11.5px] text-ink-2">{sub}</span> : null}
        </span>
        <span
          aria-hidden
          className={cn(
            'grid size-6 shrink-0 place-items-center rounded-full ring-1 transition-colors',
            checked ? 'bg-badge text-white ring-accent' : 'text-transparent ring-line',
          )}
        >
          <CheckIcon size={14} />
        </span>
      </button>
    )
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-20 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel()
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-[430px] max-w-[92vw]"
      >
        <GlassCard {...GLASS_CARD_PROPS} className="w-full overflow-hidden rounded-3xl">
          <div className="flex max-h-[70vh] flex-col">
            <div className="flex items-center gap-2 px-4 pt-4 pb-1">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
          <GlassButton
            aria-label="Close"
            icon={<CloseIcon />}
            size="sm"
            pull={false}
            className="ml-auto w-8 !px-0"
            onClick={onCancel}
          />
        </div>
        <p className="px-4 pb-2 text-[12px] text-ink-2">{instruction}</p>

        <div className="px-4 pb-2">
          <GlassInput
            size="md"
            aria-label="Search contact"
            placeholder="Search contact"
            value={query}
            onValueChange={setQuery}
            autoFocus
            start={<SearchIcon />}
            className="wui-input-focus w-full"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {extraSelected.map((id) =>
            contactRow(id, formatNumber(id) || widBase(id), formatNumber(id) || undefined, `extra-${id}`),
          )}
          {loading ? (
            <div className="space-y-1 px-2 py-3">
              {Array.from({ length: 5 }).map((_, index) => (
                <div key={index} className="flex h-14 items-center gap-3">
                  <div className="size-[38px] animate-pulse rounded-full bg-fill" />
                  <div className="h-3 w-2/5 animate-pulse rounded bg-fill" />
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-3 px-3 py-10 text-center">
              <p className="text-[12.5px] text-ink-2">Could not load contacts.</p>
              <GlassButton
                size="sm"
                onClick={() => {
                  setLoading(true)
                  loadContacts()
                }}
              >
                Try again
              </GlassButton>
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-10 text-center text-[12.5px] text-ink-2">
              No contacts found.
            </p>
          ) : (
            filtered.map((contact) =>
              contactRow(contact.id, contact.name, formatNumber(contact.id) || undefined),
            )
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-line px-4 py-3">
          <span className="text-[12px] text-ink-2">
            {selected.length} selected
          </span>
          <span className="flex-1" />
          <GlassButton size="md" onClick={onCancel}>
            Cancel
          </GlassButton>
          <GlassButton
            size="md"
            material="tinted"
            className="bg-solid text-white"
            disabled={loading}
            onClick={() => onConfirm([...selected])}
          >
            Save
          </GlassButton>
        </div>
          </div>
        </GlassCard>
      </div>
    </div>
  )
}

function BlockedContacts({ client }: { client: WaClient }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [items, setItems] = useState<ContactEntry[]>([])
  const [unblockingId, setUnblockingId] = useState<string | null>(null)
  const loadSeq = useRef(0)

  function load() {
    const seq = ++loadSeq.current
    callListBlocked(client)
      .then((list) => {
        if (loadSeq.current !== seq) return
        setItems(list)
        setStatus('ready')
      })
      .catch(() => {
        if (loadSeq.current !== seq) return
        setStatus('error')
      })
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client])

  async function unblock(contact: ContactEntry) {
    if (unblockingId) return
    setUnblockingId(contact.id)
    try {
      await callUnblock(client, contact.id)
      setItems((prev) => prev.filter((item) => item.id !== contact.id))
      toast.success('Contact unblocked')
    } catch {
      toast.error('Could not unblock contact')
    } finally {
      setUnblockingId(null)
    }
  }

  return (
    <div className="pt-5">
      <p className="pb-1 text-[13.5px] font-medium text-ink">Blocked contacts</p>
      {status === 'loading' ? (
        <p className="py-6 text-center text-[12.5px] text-ink-2">
          Loading blocked contacts…
        </p>
      ) : status === 'error' ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <p className="text-[12.5px] text-ink-2">Could not load blocked contacts.</p>
          <GlassButton
            size="sm"
            onClick={() => {
              setStatus('loading')
              load()
            }}
          >
            Try again
          </GlassButton>
        </div>
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-[12.5px] text-ink-2">No blocked contacts.</p>
      ) : (
        <div>
          {items.map((contact) => (
            <div key={contact.id} className="flex h-14 items-center gap-3 px-2.5">
              <Avatar name={contact.name} id={contact.id} size={38} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-semibold text-ink">
                  {contact.name}
                </span>
                {formatNumber(contact.id) ? (
                  <span className="block truncate text-[11.5px] text-ink-2">
                    {formatNumber(contact.id)}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                disabled={unblockingId === contact.id}
                onClick={() => void unblock(contact)}
                className="shrink-0 text-[12.5px] font-semibold text-accent hover:underline disabled:opacity-50"
              >
                {unblockingId === contact.id ? 'Unblocking…' : 'Unblock'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function PrivacySettings({ client }: { client: WaClient }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [privacy, setPrivacy] = useState<PrivacyView | null>(null)
  const [lists, setLists] = useState<PrivacyLists>({})
  const [savingKeys, setSavingKeys] = useState<string[]>([])
  const [picker, setPicker] = useState<{ key: PrivacyKey; value: string } | null>(null)
  const [confirmSwitch, setConfirmSwitch] = useState<{ key: PrivacyKey; value: string } | null>(null)
  const loadSeq = useRef(0)

  function load() {
    const seq = ++loadSeq.current
    client
      .getPrivacy()
      .then(async (data) => {
        if (loadSeq.current !== seq) return
        const record = data as unknown as Record<string, unknown>
        const text = (field: string) => {
          const value = record[field]
          return typeof value === 'string' ? value : undefined
        }
        const view: PrivacyView = {
          lastSeen: text('lastSeen'),
          profilePicture: text('profilePicture'),
          about: text('about'),
          status: text('status'),
          groupAdd: text('groupAdd'),
          online: text('online'),
          readReceipts: text('readReceipts'),
          callAdd: text('callAdd'),
        }
        const found = extractLists(data)
        setPrivacy(view)
        setLists(found)
        setStatus('ready')
        // Pre-fills still-unknown lists for keys currently in list mode.
        const missing = LIST_CAPABLE_KEYS.filter(
          (key) => isListValue(key, view[key]) && found[key] === undefined,
        )
        if (missing.length > 0) {
          const probed = await Promise.all(
            missing.map(async (key) => ({ key, list: await probeList(client, key) })),
          )
          if (loadSeq.current !== seq) return
          setLists((prev) => {
            const next = { ...prev }
            for (const { key, list } of probed) {
              if (list && next[key] === undefined) next[key] = list
            }
            return next
          })
        }
      })
      .catch(() => {
        if (loadSeq.current !== seq) return
        setStatus('error')
      })
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client])

  async function doSave(key: PrivacyKey, value: string, list?: string[]) {
    if (!privacy || savingKeys.includes(key)) return
    if (list === undefined && privacy[key] === value) return
    const previousPrivacy = privacy
    const previousLists = lists
    setPrivacy({ ...privacy, [key]: value })
    if (list !== undefined) setLists({ ...lists, [key]: list })
    setSavingKeys((prev) => [...prev, key])
    try {
      // When switching to a listless mode, the known current list is passed
      // along so the client preserves it when it supports that.
      await callSetPrivacy(client, key, value, list ?? lists[key])
    } catch {
      setPrivacy(previousPrivacy)
      setLists(previousLists)
      toast.error('Could not save privacy settings')
    } finally {
      setSavingKeys((prev) => prev.filter((item) => item !== key))
    }
  }

  function changeValue(key: PrivacyKey, value: string) {
    if (!privacy || savingKeys.includes(key)) return
    if (privacy[key] === value) return
    // Exception modes only save when the contact picker is confirmed.
    if (isListValue(key, value)) {
      setPicker({ key, value })
      return
    }
    // Leaving a list mode may discard saved exceptions: confirm first
    // (and pass the current list along on save) instead of erasing silently.
    if (isListValue(key, privacy[key])) {
      const known = lists[key]
      if (known === undefined || known.length > 0) {
        setConfirmSwitch({ key, value })
        return
      }
    }
    void doSave(key, value, lists[key])
  }

  function handleRow(key: PrivacyKey, label: string, helper?: React.ReactNode) {
    if (!privacy) return null
    const current = privacy[key]
    const options = optionsFor(key, current)
    const known = !!current && options.some((option) => option.value === current)
    const editingList = isListValue(key, current)
    return (
      <div className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <p className="text-[13.5px] font-medium text-ink">{label}</p>
            {editingList ? (
              <button
                type="button"
                disabled={savingKeys.includes(key)}
                onClick={() => current && setPicker({ key, value: current })}
                className="text-[12px] font-semibold text-accent hover:underline disabled:opacity-50"
              >
                Edit list
              </button>
            ) : null}
          </div>
          <GlassTabs
            aria-label={label}
            size="sm"
            value={known ? (current as string) : null}
            onValueChange={(value) => changeValue(key, value)}
            options={options}
          />
        </div>
        {helper}
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-3 py-14 text-center">
        <p className="text-[13px] text-ink-2">Could not load privacy settings.</p>
        <GlassButton
          size="md"
          material="tinted"
          className="bg-solid text-white"
          onClick={() => {
            setStatus('loading')
            load()
          }}
        >
          Try again
        </GlassButton>
      </div>
    )
  }

  if (status === 'loading' || !privacy) {
    return <p className="py-14 text-center text-[12.5px] text-ink-2">Loading privacy settings…</p>
  }

  const receiptsOn = privacy.readReceipts !== 'none'
  const statusListUnknown =
    isListValue('status', privacy.status) && lists.status === undefined
  const callAddLabel = privacy.callAdd
    ? privacy.callAdd === 'all'
      ? 'Everyone'
      : privacy.callAdd === 'none'
        ? 'Nobody'
        : privacy.callAdd === 'contact_blacklist'
          ? 'My contacts except…'
          : unknownValueLabel(privacy.callAdd)
    : null

  return (
    <div className="mx-auto w-full max-w-lg">
      <div className="divide-y divide-line">
        {handleRow('lastSeen', 'Last seen')}
        {handleRow('profilePicture', 'Profile picture')}
        {handleRow('about', 'About')}
        {handleRow(
          'status',
          'Status',
          statusListUnknown ? (
            <p className="pt-1 text-[11.5px] leading-5 text-ink-2">
              The current status list cannot be read here. When you switch modes, check who is on
              it in the original WhatsApp.
            </p>
          ) : undefined,
        )}
        {handleRow('groupAdd', 'Groups')}
        {callAddLabel ? (
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <p className="text-[13.5px] font-medium text-ink">Calls</p>
            <span className="text-[12.5px] text-ink-2">{callAddLabel}</span>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
          <Switch
            size="sm"
            labelSide="left"
            label="Read receipts"
            checked={receiptsOn}
            disabled={savingKeys.includes('readReceipts')}
            onChange={(checked) => changeValue('readReceipts', checked ? 'all' : 'none')}
          />
        </div>
        {handleRow('online', 'Online')}
      </div>

      <BlockedContacts client={client} />

      {picker ? (
        <ContactListPicker
          client={client}
          title={pickerText(picker.key, picker.value).title}
          instruction={pickerText(picker.key, picker.value).instruction}
          initialSelected={lists[picker.key] ?? []}
          onCancel={() => setPicker(null)}
          onConfirm={(list) => {
            const pending = picker
            setPicker(null)
            void doSave(pending.key, pending.value, list)
          }}
        />
      ) : null}

      {confirmSwitch ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setConfirmSwitch(null)
          }}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm switch"
            className="w-[400px] max-w-[92vw]"
          >
            <GlassCard {...GLASS_CARD_PROPS} className="w-full overflow-hidden rounded-3xl">
              <div className="p-5">
                <p className="text-[13.5px] leading-5 text-ink">
                  Changing this setting may replace the current exception list
                  {lists[confirmSwitch.key] && lists[confirmSwitch.key]!.length > 0
                    ? ` (${lists[confirmSwitch.key]!.length} ${
                        lists[confirmSwitch.key]!.length === 1 ? 'contact' : 'contacts'
                      })`
                    : ''}
                  . Do you want to continue?
                </p>
                <div className="mt-4 flex items-center justify-end gap-2">
                  <GlassButton size="md" onClick={() => setConfirmSwitch(null)}>
                    Cancel
                  </GlassButton>
                  <GlassButton
                    size="md"
                    material="tinted"
                    className="bg-solid text-white"
                    onClick={() => {
                      const pending = confirmSwitch
                      setConfirmSwitch(null)
                      void doSave(pending.key, pending.value, lists[pending.key])
                    }}
                  >
                    Continue anyway
                  </GlassButton>
                </div>
              </div>
            </GlassCard>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function AppearanceSettings() {
  const t = useT()
  const [locale, changeLocale] = useLocale()
  const [mode, setMode] = useState<string>(() => {
    try {
      return window.localStorage.getItem('wui:theme') ?? 'system'
    } catch {
      return 'system'
    }
  })

  function apply(next: string) {
    setMode(next)
    try {
      if (next === 'system') window.localStorage.removeItem('wui:theme')
      else window.localStorage.setItem('wui:theme', next)
    } catch {
      /* ignore */
    }
    const dark =
      next === 'dark' ||
      (next === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    const theme = dark ? 'dark' : 'light'
    document.documentElement.dataset.wuiTheme = theme
    document.documentElement.dataset.theme = theme
  }

  return (
    <div className="mx-auto w-full max-w-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 py-3">
        <p className="flex items-center gap-2 text-[13.5px] font-medium text-ink">
          {mode === 'dark' ? <MoonIcon size={17} /> : <SunIcon size={17} />}
          {t('Theme')}
        </p>
        <GlassTabs
          aria-label={t('Theme')}
          size="sm"
          value={mode}
          onValueChange={apply}
          options={[
            { value: 'system', label: t('System') },
            { value: 'light', label: t('Light') },
            { value: 'dark', label: t('Dark') },
          ]}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 border-t border-line py-3">
        <p className="text-[13.5px] font-medium text-ink">{t('Language')}</p>
        <GlassTabs
          aria-label={t('Language')}
          size="sm"
          value={locale}
          onValueChange={(next) => changeLocale(next as Locale)}
          options={[
            { value: 'en', label: 'English' },
            { value: 'pt-BR', label: 'Português (BR)' },
          ]}
        />
      </div>
      <p className="text-[11.5px] leading-5 text-ink-2">
        {t('Applies to this interface in any WhatsApp Web tab.')}
      </p>

      {'__wui' in window ? (
        <div className="mt-8 border-t border-line pt-5">
          <p className="text-[13.5px] font-medium text-ink">{t('WPP UI interface')}</p>
          <p className="mt-1 text-[11.5px] leading-5 text-ink-2">
            {t(
              'Disabling returns to the standard WhatsApp Web on this page, without uninstalling the extension. A "Re-enable" button stays visible on the page to turn it back on.',
            )}
          </p>
          <button
            type="button"
            onClick={() => disableWui()}
            className="mt-3 rounded-full bg-red-500/10 px-4 py-2 text-[13px] font-semibold text-red-500 transition-colors hover:bg-red-500/20"
          >
            {t('Disable WPP UI')}
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function SettingsContent({
  client,
  me,
  picture,
  section,
  onRenamed,
  onPictureChanged,
}: {
  client: WaClient
  me: Me
  picture: string | null
  section: SettingsSection
  onRenamed: (name: string) => void
  onPictureChanged: () => void
}) {
  // Profile draft in this parent component: switching sections does not destroy
  // unsaved text nor the loading/error state.
  const [name, setName] = useState(me.name)
  const [about, setAbout] = useState('')
  const [savedName, setSavedName] = useState(me.name)
  const [savedAbout, setSavedAbout] = useState('')
  const [profileStatus, setProfileStatus] = useState<ProfileStatus>('loading')
  const [busyName, setBusyName] = useState(false)
  const [busyAbout, setBusyAbout] = useState(false)
  const [busyPicture, setBusyPicture] = useState(false)
  const profileLoadSeq = useRef(0)

  function loadProfile() {
    const seq = ++profileLoadSeq.current
    client
      .getProfile()
      .then((profile) => {
        if (profileLoadSeq.current !== seq) return
        const loadedName = profile.name || me.name
        setName(loadedName.slice(0, NAME_MAX))
        setSavedName(loadedName)
        setAbout((profile.about || '').slice(0, ABOUT_MAX))
        setSavedAbout(profile.about || '')
        setProfileStatus('ready')
      })
      .catch(() => {
        if (profileLoadSeq.current !== seq) return
        setProfileStatus('error')
      })
  }

  useEffect(() => {
    loadProfile()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client])

  async function saveName() {
    const value = name.trim()
    if (!value || busyName || profileStatus !== 'ready' || value === savedName) return
    setBusyName(true)
    try {
      await client.setProfileName(value)
      setName(value)
      setSavedName(value)
      onRenamed(value)
      toast.success('Name updated')
    } catch {
      toast.error('Could not save your name')
    } finally {
      setBusyName(false)
    }
  }

  async function saveAbout() {
    const value = about.trim()
    if (busyAbout || profileStatus !== 'ready' || value === savedAbout) return
    setBusyAbout(true)
    try {
      await client.setProfileAbout(value)
      setAbout(value)
      setSavedAbout(value)
      toast.success('About updated')
    } catch {
      toast.error('Could not save about')
    } finally {
      setBusyAbout(false)
    }
  }

  function handlePicture(file: File | undefined) {
    if (!file || busyPicture) return
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '')
      if (!dataUrl) return
      setBusyPicture(true)
      void client
        .setProfilePicture(dataUrl)
        .then(() => {
          toast.success('Picture updated')
          onPictureChanged()
        })
        .catch(() => toast.error('Could not change your picture'))
        .finally(() => setBusyPicture(false))
    }
    reader.onerror = () => toast.error('Could not read the picture')
    reader.readAsDataURL(file)
  }

  return (
    <section className="h-full w-full overflow-y-auto px-6 py-8">
      {section === 'profile' ? (
        <ProfileSettings
          me={me}
          picture={picture}
          name={name}
          about={about}
          savedName={savedName}
          savedAbout={savedAbout}
          status={profileStatus}
          busyName={busyName}
          busyAbout={busyAbout}
          busyPicture={busyPicture}
          onNameChange={(value) => setName(value.slice(0, NAME_MAX))}
          onAboutChange={(value) => setAbout(value.slice(0, ABOUT_MAX))}
          onSaveName={() => void saveName()}
          onSaveAbout={() => void saveAbout()}
          onPicture={handlePicture}
          onRetry={() => {
            setProfileStatus('loading')
            loadProfile()
          }}
        />
      ) : section === 'privacy' ? (
        <PrivacySettings client={client} />
      ) : (
        <AppearanceSettings />
      )}
    </section>
  )
}
