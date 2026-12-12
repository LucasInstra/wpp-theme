// Isolated-world bridge: the MAIN-world app cannot call chrome.* APIs.
// The restore pill posts a window message; we forward it to the background
// service worker, which reloads the extension from disk.
window.addEventListener('message', (event) => {
  if (event.source !== window) return
  const data = event.data
  if (!data || data.type !== 'wui:reload-extension') return
  try {
    chrome.runtime.sendMessage({ type: 'wui:reload-extension' })
  } catch {
    /* background not reachable (old install without SW): pill still reloads the page */
  }
})
