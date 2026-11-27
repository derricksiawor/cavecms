// A path on this site, such as "/thank-you" or "/projects/sage?x=1".
//
// It must start with a single "/", and still do once a browser tidies it:
// "/.//evil.example" becomes "//evil.example", which a browser reads as
// another site. Used for a form's "after sending" page and for the page a
// lead came from, which the Leads screen links to.

export const SITE_PATH_RE = /^\/(?![/\\])[^\s<>"]*$/

const BASE = 'http://site.invalid'

export function sitePathUrl(raw: string): URL | null {
  if (!SITE_PATH_RE.test(raw)) return null
  try {
    const u = new URL(raw, BASE)
    return u.origin === BASE && !u.pathname.startsWith('//') ? u : null
  } catch {
    return null
  }
}

/** "/thank-you/" and "/thank-you" are the same page. */
export function samePagePath(p: string): string {
  return p.length > 1 ? p.replace(/\/+$/, '') || '/' : p
}
