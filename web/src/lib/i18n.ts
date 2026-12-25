// SPDX-License-Identifier: AGPL-3.0-or-later
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

const files = import.meta.glob<Record<string, string>>('../locales/*/*.json', { eager: true, import: 'default' })
const resources: Record<string, Record<string, Record<string, string>>> = {}
for (const [path, words] of Object.entries(files)) {
  const [, lang, area] = /locales\/(\w+)\/(\w+)\.json$/.exec(path) ?? []
  if (lang && area) (resources[lang] ??= {})[area] = words
}

void i18n.use(initReactI18next).init({ resources, lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false }, initAsync: false })

export const t = i18n.t.bind(i18n) as unknown as (key: string, values?: Record<string, unknown>) => string

const number = (max: number) => new Intl.NumberFormat('en', { maximumFractionDigits: max })
export const num = (v: number) => number(v < 10 ? 1 : 0).format(v)
export const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' })
/** Today shows the time, other days the date and the time. */
export function moment(seconds: number): string {
  const d = new Date(seconds * 1000)
  const at = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? t('units:today', { time: at }) : t('units:dayTime', { day: day(seconds), time: at })
}
/** 75 is "1:15". */
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
/** 0.75 is "45 min", 3.5 is "3 h 30 min", 30.2 is "30 h". */
export function time(hours: number): string {
  const min = Math.max(1, Math.round(hours * 60))
  if (min < 60) return t('units:min', { min })
  const h = Math.floor(min / 60)
  return h >= 10 || min % 60 === 0 ? t('units:h', { h: Math.round(min / 60) }) : t('units:hmin', { h, min: min % 60 })
}
