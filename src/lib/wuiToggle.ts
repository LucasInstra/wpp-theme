// Page-level on/off switch for the WPP UI layer. The extension itself stays
// installed; this only controls whether our UI mounts over WhatsApp Web.
// main.tsx (extension entry) reads the same key at boot and shows a small
// restore pill on the native page while disabled.
export const WUI_DISABLED_KEY = 'wui:disabled'

export function isWuiDisabled(): boolean {
  try {
    return window.localStorage.getItem(WUI_DISABLED_KEY) === '1'
  } catch {
    return false
  }
}

export function disableWui(): void {
  try {
    window.localStorage.setItem(WUI_DISABLED_KEY, '1')
  } catch {
    /* ignore */
  }
  // The extension boot listens for this and unmounts back to native WhatsApp.
  window.dispatchEvent(new Event('wui:unmount'))
}

export function enableWui(): void {
  try {
    window.localStorage.removeItem(WUI_DISABLED_KEY)
  } catch {
    /* ignore */
  }
}

// Ask the background worker to reload the extension from disk, then reload
// the page so the new content scripts are injected. This is the same path the
// "Reactivate and update" pill uses.
export function reloadWppUi(): void {
  // Suppress WhatsApp Web's native beforeunload prompt ("Reload site?") when
  // the user explicitly reloads the extension.
  try {
    window.onbeforeunload = null
    window.addEventListener(
      'beforeunload',
      (event) => {
        event.stopImmediatePropagation()
      },
      true,
    )
  } catch {
    /* ignore */
  }
  try {
    window.postMessage({ type: 'wui:reload-extension' }, '*')
  } catch {
    /* ignore */
  }
  window.setTimeout(() => window.location.reload(), 700)
}
