// SAP Horizon theming for the UI5 Web Components shell (v1.6 UI refresh).
// - Themes: sap_horizon (light) and sap_horizon_dark, switchable from the profile menu, stored per browser.
// - The "72" font is served from this app's own bundle (no CDN request), with system fallbacks.
// Theme parameters only (the app is English; UI5's built-in English texts are used, no other languages are shipped).
import '@ui5/webcomponents-theming/dist/Assets.js'
import '@ui5/webcomponents/dist/generated/json-imports/Themes.js'
import '@ui5/webcomponents-fiori/dist/generated/json-imports/Themes.js'
import { setTheme } from '@ui5/webcomponents-base/dist/config/Theme.js'
import { setDefaultFontLoading } from '@ui5/webcomponents-base/dist/config/Fonts.js'
import fontFaceCss from '@ui5/webcomponents-base/dist/generated/css/FontFace.css.js'

export type ThemeId = 'sap_horizon' | 'sap_horizon_dark'
const KEY = 'rise.theme'

const fontUrls = import.meta.glob('/node_modules/@sap-theming/theming-base-content/content/Base/baseLib/baseTheme/fonts/*.woff2', { query: '?url', import: 'default', eager: true }) as Record<string, string>

function installLocalFonts() {
  setDefaultFontLoading(false)
  if (document.querySelector('style[data-rls-font-face]')) return
  const byName = new Map(Object.entries(fontUrls).map(([p, u]) => [p.split('/').pop()!, u]))
  // Point UI5's own @font-face rules at the bundled files; drop any face whose file is not shipped.
  const css = fontFaceCss.replace(/@font-face\{[^}]*\}/g, rule => {
    const m = rule.match(/url\(https?:[^)]*\/fonts\/([^)]+)\)/)
    if (!m) return rule
    const local = byName.get(m[1])
    return local ? rule.replace(/url\(https?:[^)]*\/fonts\/[^)]+\)/, `url(${local})`) : ''
  })
  const el = document.createElement('style')
  el.setAttribute('data-rls-font-face', '')
  el.textContent = css
  document.head.appendChild(el)
}

export function initialTheme(): ThemeId {
  const saved = localStorage.getItem(KEY)
  if (saved === 'sap_horizon' || saved === 'sap_horizon_dark') return saved
  return 'sap_horizon'
}

export async function applyTheme(t: ThemeId) {
  localStorage.setItem(KEY, t)
  document.documentElement.dataset.theme = t
  document.documentElement.style.colorScheme = t === 'sap_horizon_dark' ? 'dark' : 'light'
  await setTheme(t)
}

export function bootTheme() {
  installLocalFonts()
  void applyTheme(initialTheme())
}
