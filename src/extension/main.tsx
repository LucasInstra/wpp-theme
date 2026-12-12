import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import css from '../index.css?inline'
import { fontFaceCss } from '../fonts'
import { stripLayers } from '../lib/unlayer'
import { App } from '../app/App'
import { createClient } from '../client'
import { setCallHoldActive } from '../lib/callState'
import { WUI_DISABLED_KEY, enableWui, isWuiDisabled, reloadWppUi } from '../lib/wuiToggle'
import { getLocale } from '../lib/i18n'

const ROOT_ID = 'wui-root'
const STYLE_ID = 'wui-style'
const PILL_ID = 'wui-restore-pill'
const ERROR_PILL_ID = 'wui-error-pill'
const CONFLICT_ID = 'wui-conflict-overlay'
const LOADER_TIMEOUT_MS = 30_000
const LOG = '[wui]'

function applyTheme() {
  const root = document.documentElement
  if (!root) return
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem('wui:theme')
  } catch {
    /* ignore */
  }
  const dark =
    stored === 'dark' || stored === 'light'
      ? stored === 'dark'
      : window.matchMedia('(prefers-color-scheme: dark)').matches
  root.dataset.wuiTheme = dark ? 'dark' : 'light'
  // Mirror the theme on the attribute the kit's engine observes.
  root.dataset.theme = dark ? 'dark' : 'light'
  root.lang = getLocale()
}

let root: Root | null = null
let mounted = false
// Latched on a render/mount failure: the error pill stays up until the user
// reloads, instead of the boot loop remounting into the same crash every
// second (which would hide the native page and the pill in turns).
let renderFailed = false

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function isAuthenticated() {
  try {
    return !!window.WPP?.conn?.isAuthenticated?.()
  } catch {
    return false
  }
}

// States where only the native screen can help: the phone unlinked, a
// ToS/proxy block, an outdated version. CONFLICT ("Use here") is handled
// separately with our own takeover screen so the user can reclaim the session
// directly without dropping back to the native UI.
const NATIVE_ONLY_STATES = new Set([
  'UNPAIRED',
  'UNPAIRED_IDLE',
  'PROXYBLOCK',
  'TOS_BLOCK',
  'SMB_TOS_BLOCK',
  'DEPRECATED_VERSION',
])

function isConflictState(): boolean {
  try {
    const wpp = window.WPP as any
    const state = String(wpp?.whatsapp?.Socket?.state ?? '').toUpperCase()
    if (state === 'CONFLICT') return true
    const mode = String(wpp?.conn?.getStreamData?.()?.mode ?? '').toUpperCase()
    return mode === 'CONFLICT'
  } catch {
    return false
  }
}

function nativeOwnsScreen(): boolean {
  try {
    const wpp = window.WPP as any
    const state = String(wpp?.whatsapp?.Socket?.state ?? '').toUpperCase()
    if (NATIVE_ONLY_STATES.has(state)) return true
    const mode = String(wpp?.conn?.getStreamData?.()?.mode ?? '').toUpperCase()
    return mode === 'PROXYBLOCK' || mode === 'TOS_BLOCK'
  } catch {
    return false
  }
}

function triggerTakeover(): boolean {
  const wpp = window.WPP as any
  try {
    if (typeof wpp?.whatsapp?.Socket?.takeover === 'function') {
      void Promise.resolve(wpp.whatsapp.Socket.takeover()).catch((error) => {
        console.warn(LOG, 'Socket.takeover failed', error)
      })
      return true
    }
  } catch (error) {
    console.warn(LOG, 'Socket.takeover threw', error)
  }
  try {
    if (typeof wpp?.whatsapp?.Stream?.markAvailable === 'function') {
      wpp.whatsapp.Stream.markAvailable()
    }
    if (typeof wpp?.whatsapp?.Socket?.poke === 'function') {
      wpp.whatsapp.Socket.poke()
      return true
    }
  } catch {
    /* fall through to native button click */
  }
  // Last-resort fallback: click the native "Use here" button if mounted in #app.
  try {
    const buttons = document.querySelectorAll<HTMLButtonElement>('#app button, [role="dialog"] button')
    for (const button of buttons) {
      const label = (button.textContent ?? '').trim().toLowerCase()
      if (label === 'use here' || label === 'usar aqui') {
        button.click()
        return true
      }
    }
  } catch {
    /* ignore */
  }
  return false
}

let conflictYieldedNative = false

function hideConflictOverlay() {
  document.getElementById(CONFLICT_ID)?.remove()
}

function showConflictOverlay() {
  if (conflictYieldedNative) return
  if (document.getElementById(CONFLICT_ID)) return
  applyTheme()
  setAppHidden(true)
  const dark = document.documentElement.dataset.wuiTheme !== 'light'
  const overlay = document.createElement('div')
  overlay.id = CONFLICT_ID
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', 'WhatsApp open in another window')
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:2147483500',
    'display:grid',
    'place-items:center',
    'padding:24px',
    `background:${dark ? '#03060d' : '#e8eef6'}`,
    `color:${dark ? '#eef4ff' : '#0a0f1c'}`,
    'font-family:"SF Pro Text","Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif',
  ].join(';')

  const card = document.createElement('div')
  card.style.cssText = [
    'width:min(420px,100%)',
    'border-radius:28px',
    `border:1px solid ${dark ? 'rgba(140,170,220,0.22)' : 'rgba(10,25,55,0.12)'}`,
    `background:${dark ? 'rgba(13,22,40,0.86)' : 'rgba(255,255,255,0.88)'}`,
    'backdrop-filter:blur(22px) saturate(160%)',
    'padding:28px 26px',
    'box-shadow:0 30px 80px -28px rgba(0,0,0,0.65)',
    'text-align:center',
  ].join(';')

  const title = document.createElement('h2')
  title.textContent = 'WhatsApp is open in another window'
  title.style.cssText = 'margin:0;font-size:18px;font-weight:650;letter-spacing:-0.015em;'

  const desc = document.createElement('p')
  desc.textContent = 'Click "Use here" to use WhatsApp in this window.'
  desc.style.cssText = `margin:10px 0 0;font-size:13.5px;line-height:1.45;color:${dark ? '#93a4bd' : '#5b6b82'};`

  const actions = document.createElement('div')
  actions.style.cssText = 'margin-top:22px;display:flex;flex-direction:column;gap:10px;'

  const useHereBtn = document.createElement('button')
  useHereBtn.type = 'button'
  useHereBtn.textContent = 'Use here'
  useHereBtn.style.cssText = [
    'height:42px',
    'border:none',
    'border-radius:999px',
    `background:${dark ? '#0a84ff' : '#007aff'}`,
    'color:#ffffff',
    'font-size:14px',
    'font-weight:600',
    'cursor:pointer',
    'transition:opacity 140ms ease',
  ].join(';')

  const nativeBtn = document.createElement('button')
  nativeBtn.type = 'button'
  nativeBtn.textContent = 'Show native screen'
  nativeBtn.style.cssText = [
    'height:36px',
    'border:none',
    'border-radius:999px',
    'background:transparent',
    `color:${dark ? '#93a4bd' : '#5b6b82'}`,
    'font-size:12.5px',
    'font-weight:600',
    'cursor:pointer',
  ].join(';')

  let retryTimer: number | null = null
  useHereBtn.addEventListener('click', () => {
    useHereBtn.disabled = true
    useHereBtn.style.opacity = '0.65'
    useHereBtn.textContent = 'Connecting…'
    const triggered = triggerTakeover()
    if (!triggered) {
      conflictYieldedNative = true
      hideConflictOverlay()
      setAppHidden(false)
      return
    }
    if (retryTimer !== null) window.clearTimeout(retryTimer)
    retryTimer = window.setTimeout(() => {
      if (!document.getElementById(CONFLICT_ID)) return
      useHereBtn.disabled = false
      useHereBtn.style.opacity = '1'
      useHereBtn.textContent = 'Use here'
    }, 6000)
  })

  nativeBtn.addEventListener('click', () => {
    conflictYieldedNative = true
    hideConflictOverlay()
    setAppHidden(false)
  })

  actions.appendChild(useHereBtn)
  actions.appendChild(nativeBtn)
  card.appendChild(title)
  card.appendChild(desc)
  card.appendChild(actions)
  overlay.appendChild(card)
  document.body.appendChild(overlay)
}

function isLoaderReady() {
  try {
    return !!window.WPP?.loader?.isReady
  } catch {
    return false
  }
}

// Tri-state on purpose: true = a call is active, false = positively no call,
// null = unknown (wa-js without getActiveCall, or it threw). Only false may
// clear a call hold; unknown must never be read as "no call".
function probeActiveCall(): boolean | null {
  try {
    const callApi = window.WPP?.call
    if (typeof callApi?.getActiveCall !== 'function') return null
    return !!callApi.getActiveCall()
  } catch {
    return null
  }
}

async function waitForLoader(timeoutMs = LOADER_TIMEOUT_MS): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (isLoaderReady()) return true
    if (Date.now() >= deadline) return false
    await sleep(250)
  }
}

function hasChatListDom() {
  return !!document.querySelector('#pane-side, [data-testid="chat-list"]')
}

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `${fontFaceCss}\n${stripLayers(css)}`
  document.head.appendChild(style)
}

function setAppHidden(hidden: boolean) {
  for (const selector of ['#app', '.app-wrapper-web']) {
    const element = document.querySelector<HTMLElement>(selector)
    if (element) element.style.visibility = hidden ? 'hidden' : ''
  }
}

const PILL_STYLE = [
  'position:fixed',
  'right:16px',
  'bottom:16px',
  'z-index:2147483647',
  'padding:10px 16px',
  'border-radius:999px',
  'border:1px solid rgba(255,255,255,0.28)',
  'background:#1f2430',
  'color:#ffffff',
  'font:600 13px system-ui, -apple-system, "Segoe UI", sans-serif',
  'box-shadow:0 12px 32px -12px rgba(0,0,0,0.65)',
  'cursor:pointer',
].join(';')

function createPill(id: string): HTMLButtonElement {
  const existing = document.getElementById(id)
  if (existing) return existing as HTMLButtonElement
  const pill = document.createElement('button')
  pill.id = id
  pill.type = 'button'
  pill.style.cssText = PILL_STYLE
  document.body.appendChild(pill)
  return pill
}

// While the user disabled the UI from Settings, the native WhatsApp page is
// visible with only this pill on top. Clicking it clears the flag and reloads,
// so the boot mounts the full UI again. No brave://extensions visit needed.
function showRestorePill() {
  hideErrorPill()
  if (document.getElementById(PILL_ID)) return
  const pill = createPill(PILL_ID)
  pill.textContent = 'WPP UI disabled — Reactivate and update'
  pill.addEventListener('click', () => {
    enableWui()
    // Reload the extension from disk first, then the page, so a freshly built
    // app.js and the new content scripts are picked up.
    reloadWppUi()
  })
}

function hideRestorePill() {
  document.getElementById(PILL_ID)?.remove()
}

// Failure pill: the native page is visible underneath, so a click only needs
// a plain reload to try the boot again.
function showErrorPill(message: string) {
  hideRestorePill()
  const existed = !!document.getElementById(ERROR_PILL_ID)
  const pill = createPill(ERROR_PILL_ID)
  pill.textContent = message
  if (!existed) {
    pill.addEventListener('click', () => {
      window.location.reload()
    })
  }
}

function hideErrorPill() {
  document.getElementById(ERROR_PILL_ID)?.remove()
}

// A render error after mount must never leave the native page hidden under a
// dead UI: restore it, tear this root down and surface the error pill.
class WuiErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state: { hasError: boolean } = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: unknown) {
    console.warn(LOG, 'render failed', error)
    renderFailed = true
    // Restore the native page right away; defer tearing down this root
    // because unmounting it synchronously would run while React is still
    // unwinding the failed tree.
    setAppHidden(false)
    document.getElementById(STYLE_ID)?.remove()
    showErrorPill('WPP UI failed — Reactivate')
    window.setTimeout(() => {
      mounted = false
      unmount()
      showErrorPill('WPP UI failed — Reactivate')
    }, 0)
  }

  render() {
    return this.state.hasError ? null : this.props.children
  }
}

function mount(): boolean {
  if (renderFailed) return false
  if (document.getElementById(ROOT_ID)) return true
  hideRestorePill()
  hideErrorPill()

  try {
    injectStyle()
    applyTheme()

    const host = document.createElement('div')
    host.id = ROOT_ID
    document.body.appendChild(host)
    document.documentElement.classList.add('wui-on')
    setAppHidden(true)

    root = createRoot(host)
    root.render(
      <WuiErrorBoundary>
        <App client={createClient()} />
      </WuiErrorBoundary>,
    )

    console.log(LOG, 'mounted')
    return true
  } catch (error) {
    console.warn(LOG, 'mount failed', error)
    renderFailed = true
    // Pill first: it must be up even if unmount() throws on the way down.
    showErrorPill('WPP UI failed — Reactivate')
    unmount()
    showErrorPill('WPP UI failed — Reactivate')
    return false
  }
}

function unmount() {
  try {
    document.documentElement.classList.remove('wui-on')
    delete document.documentElement.dataset.wuiTheme
    delete document.documentElement.dataset.theme
    setAppHidden(false)
    if (root) {
      try {
        root.unmount()
      } catch (error) {
        console.warn(LOG, 'root unmount failed', error)
      }
    }
  } finally {
    root = null
    document.getElementById(ROOT_ID)?.remove()
    document.getElementById(STYLE_ID)?.remove()
    console.log(LOG, 'unmounted')
  }
}

async function probe() {
  const wpp = window.WPP
  try {
    const chats = await wpp?.chat?.list?.({ count: 2 })
    const first = chats?.[0]
    const messages = first ? await wpp.chat.getMessages(first.id, { count: 3 }) : []
    return {
      ready: isLoaderReady(),
      authed: isAuthenticated(),
      chatCount: chats?.length ?? 0,
      chatKeys: first ? Object.keys(first) : [],
      chatSample: first
        ? {
            id: String(first.id),
            t: first.t,
            unreadCount: first.unreadCount,
            pin: first.pin,
            mute: first.mute,
            isGroup: first.isGroup,
            lastType: first.lastMessage?.type,
          }
        : null,
      msgKeys: messages?.[0] ? Object.keys(messages[0]) : [],
      msgSample: messages?.[0]
        ? {
            id: messages[0].id,
            t: messages[0].t,
            ack: messages[0].ack,
            type: messages[0].type,
            fromMe: messages[0].id?.fromMe,
          }
        : null,
    }
  } catch (error) {
    return { error: String(error) }
  }
}

declare global {
  interface Window {
    __wui?: {
      probe: () => Promise<Record<string, unknown>>
    }
  }
}

async function boot() {
  if (window.__wui) return

  // Transient hold while a call owns the screen (incoming, or started from
  // this UI). Deliberately separate from isWuiDisabled(): clearing the hold
  // brings this UI back without a reload, while the Settings toggle is
  // persistent until the user re-enables it. The generation guards a pending
  // 'call.ended' timer against a newer call taking over meanwhile.
  let callHold = false
  let callHoldGeneration = 0
  let noActiveCallTicks = 0

  const holdForCall = () => {
    callHold = true
    callHoldGeneration += 1
    noActiveCallTicks = 0
    // Mark call-hold active BEFORE unmount so App, Conversation, and Composer
    // cleanups snapshot active chat, reply/edit target, draft, mentions, and
    // pending files to restore seamlessly once the call finishes.
    setCallHoldActive(true)
    if (mounted) {
      unmount()
      mounted = false
    }
    if (!isWuiDisabled()) hideRestorePill()
  }

  window.addEventListener('wui:unmount', () => {
    // The Settings toggle sets the disabled flag before dispatching this:
    // keep the restore pill. Anything else (e.g. starting a call from this
    // UI) is a transient hold for the native call screen, with no pill.
    if (isWuiDisabled()) {
      if (mounted) {
        unmount()
        mounted = false
      }
      showRestorePill()
      return
    }
    holdForCall()
  })

  // Another WhatsApp tab toggling the switch applies here too.
  window.addEventListener('storage', (event) => {
    if (event.key !== WUI_DISABLED_KEY || !isWuiDisabled()) return
    if (mounted) {
      unmount()
      mounted = false
    }
    showRestorePill()
  })

  applyTheme()
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', applyTheme)

  window.__wui = { probe }

  // A slow WhatsApp start (big sync, slow network) can take longer than one
  // wait; keep waiting with the pill up instead of giving up for the session.
  while (!(await waitForLoader())) {
    showErrorPill('WPP UI did not load — Reload')
  }
  hideErrorPill()

  // Registered once, after the loader is ready, so they survive this UI's
  // mount/unmount cycles (native call screen included) instead of dying
  // with App.
  try {
    window.WPP?.on?.('call.incoming_call', () => {
      holdForCall()
    })
    window.WPP?.on?.('call.outgoing_call', () => {
      holdForCall()
    })
    window.WPP?.on?.('call.ended', () => {
      const generation = callHoldGeneration
      window.setTimeout(() => {
        if (generation !== callHoldGeneration) return
        // Only a positively confirmed absence of a call may clear the hold;
        // null (unknown) leaves it to the loop fallback to decide.
        if (probeActiveCall() !== false) return
        callHold = false
        noActiveCallTicks = 0
        setCallHoldActive(false)
        if (!mounted && !isWuiDisabled() && isAuthenticated()) {
          mounted = mount()
        }
      }, 500)
    })
  } catch (error) {
    console.warn(LOG, 'failed to register call listeners', error)
  }

  console.log(LOG, 'loader ready', window.WPP?.version ?? '')
  let emptyTicks = 0

  for (;;) {
    // Fallback if 'call.ended' was missed: two consecutive ticks with a
    // positively-known absence of an active call clear the hold, and the
    // mount branch below remounts in this same tick.
    if (callHold && probeActiveCall() === false) {
      noActiveCallTicks += 1
      if (noActiveCallTicks >= 2) {
        callHold = false
        callHoldGeneration += 1
        noActiveCallTicks = 0
        setCallHoldActive(false)
      }
    } else {
      noActiveCallTicks = 0
    }

    if (isConflictState()) {
      if (mounted) {
        console.log(LOG, 'conflict state detected, showing takeover overlay')
        setCallHoldActive(true)
        unmount()
        setCallHoldActive(false)
        mounted = false
        emptyTicks = 0
      }
      if (!isWuiDisabled()) showConflictOverlay()
    } else if (isAuthenticated() && nativeOwnsScreen()) {
      conflictYieldedNative = false
      hideConflictOverlay()
      if (mounted) {
        console.log(LOG, 'native screen needed (unpaired/blocked), stepping aside')
        unmount()
        mounted = false
        emptyTicks = 0
      }
    } else if (isAuthenticated()) {
      conflictYieldedNative = false
      hideConflictOverlay()
      if (isWuiDisabled()) {
        if (mounted) {
          unmount()
          mounted = false
        }
        showRestorePill()
      } else if (!mounted && !callHold && !renderFailed && probeActiveCall() !== true) {
        if (hasChatListDom() || (emptyTicks += 1) > 20) {
          mounted = mount()
        }
      }
    } else {
      conflictYieldedNative = false
      hideConflictOverlay()
      if (mounted) {
        unmount()
        mounted = false
        emptyTicks = 0
      }
    }

    await sleep(1000)
  }
}

void boot()
