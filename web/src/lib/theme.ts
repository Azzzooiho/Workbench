// SPDX-License-Identifier: AGPL-3.0-or-later

export const THEMES = ['device', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

const system = () => matchMedia('(prefers-color-scheme: dark)')

export const theme = (): Theme => THEMES.find((t) => t === localStorage.getItem('theme')) ?? 'device'
export const isDark = () => (theme() === 'device' ? system().matches : theme() === 'dark')

export function applyTheme() {
  const t = theme()
  if (t === 'device') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = t
}

export function setTheme(t: Theme) {
  localStorage.setItem('theme', t)
  applyTheme()
  dispatchEvent(new Event('theme'))
}

/** Calls f when the look changes; returns the way to stop. */
export function onTheme(f: () => void) {
  const s = system()
  s.addEventListener('change', f)
  addEventListener('theme', f)
  return () => {
    s.removeEventListener('change', f)
    removeEventListener('theme', f)
  }
}
