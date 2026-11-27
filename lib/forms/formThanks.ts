// A form with "After sending, go to this page" hands its filled thank-you
// message to that page through sessionStorage: it stays in the visitor's own
// tab and never appears in an address, a log or an analytics report. The
// lx_form_thanks block on the page reads it back once and removes it, so the
// visitor's details don't linger in the tab.

import { samePagePath } from '@/lib/http/sitePath'

const KEY = 'cms-form-thanks'
const MAX_AGE_MS = 2 * 60 * 60 * 1000

export interface FormThanks {
  /** The thank-you page's path; any other page ignores the message. */
  path: string
  headline: string
  body: string
  downloads: Array<{ url: string; name: string }>
}

// Kept after the read, so React's second effect run in development (and a
// remount on the same page) still finds the message it just removed.
let lastRead: FormThanks | null = null

export function saveFormThanks(t: FormThanks): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...t, path: samePagePath(t.path), at: Date.now() }))
  } catch {
    // storage blocked: the thank-you page shows its own message instead
  }
}

export function readFormThanks(rawPath: string): FormThanks | null {
  const path = samePagePath(rawPath)
  try {
    const raw = sessionStorage.getItem(KEY)
    const v = raw === null ? null : (JSON.parse(raw) as Partial<FormThanks & { at: number }> | null)
    // Not for this page (or none): leave it for the page it was meant for.
    if (!v || v.path !== path) return lastRead?.path === path ? lastRead : null
    sessionStorage.removeItem(KEY)
    if (typeof v.at !== 'number' || Date.now() - v.at > MAX_AGE_MS) return null
    if (typeof v.headline !== 'string' || typeof v.body !== 'string') return null
    const downloads = Array.isArray(v.downloads)
      ? v.downloads.filter(
          (d): d is { url: string; name: string } =>
            !!d && typeof d.url === 'string' && d.url.startsWith('/api/files/deliver/') && typeof d.name === 'string',
        )
      : []
    lastRead = { path, headline: v.headline.slice(0, 300), body: v.body.slice(0, 2000), downloads }
    return lastRead
  } catch {
    return null
  }
}
