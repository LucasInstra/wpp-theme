// Reloads the extension from disk when the in-page "Reativar" pill asks for
// it. chrome.runtime.reload() exists in most MV3 contexts; on versions where
// the service worker cannot call it, fall back to a hidden extension page
// that performs the reload and closes itself.
chrome.runtime.onMessage.addListener((message) => {
  if (!message || message.type !== 'wui:reload-extension') return
  try {
    chrome.runtime.reload()
  } catch {
    try {
      chrome.tabs.create({ url: chrome.runtime.getURL('reload.html'), active: false })
    } catch {
      /* ignore */
    }
  }
})
