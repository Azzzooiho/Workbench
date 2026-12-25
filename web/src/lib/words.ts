// SPDX-License-Identifier: AGPL-3.0-or-later

const bare = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/**
 * What was corrected, when it is one spot of a few words: then it is likely a
 * word that is always misheard. Null when more changed.
 */
export function corrected(before: string, after: string): { heard: string; meant: string } | null {
  const a = before.split(/\s+/).filter(Boolean)
  const b = after.split(/\s+/).filter(Boolean)
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const old = a.slice(start, a.length - end)
  const now = b.slice(start, b.length - end)
  if (!old.length || !now.length || old.length > 3 || now.length > 3) return null
  const heard = bare(old.join(' ')).toLowerCase()
  const meant = bare(now.join(' '))
  return heard && meant && heard !== meant.toLowerCase() ? { heard, meant } : null
}
