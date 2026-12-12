// Runs on a hidden extension page: reload the extension (picking up the
// newest app.js from disk), then close this tab.
chrome.runtime.reload()
window.setTimeout(() => window.close(), 300)
