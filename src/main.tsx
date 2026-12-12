import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { fontFaceCss } from './fonts'
import { App } from './app/App'
import { createClient } from './client'
import { getLocale } from './lib/i18n'

const fontStyle = document.createElement('style')
fontStyle.textContent = fontFaceCss
document.head.appendChild(fontStyle)

const forced = new URLSearchParams(window.location.search).get('theme')

function applyTheme() {
  const dark = window.matchMedia('(prefers-color-scheme: dark)').matches
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem('wui:theme')
  } catch {
    /* ignore */
  }
  const theme =
    forced === 'dark' || forced === 'light'
      ? forced
      : stored === 'dark' || stored === 'light'
        ? stored
        : dark
          ? 'dark'
          : 'light'
  document.documentElement.dataset.wuiTheme = theme
  document.documentElement.dataset.theme = theme
}

applyTheme()
document.documentElement.lang = getLocale()

if (!forced) {
  window
    .matchMedia('(prefers-color-scheme: dark)')
    .addEventListener('change', applyTheme)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App client={createClient()} />
  </StrictMode>,
)
