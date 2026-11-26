// Per-block custom CSS (E19) — Elementor's "Custom CSS" escape hatch, made
// SAFE by a declarations-only model. The operator writes CSS DECLARATIONS
// (property: value; pairs) — NOT selectors and NOT at-rules — for the base
// element and, optionally, the hover state. We wrap them in a scoped
// selector (`.cms-r-{id}` — a unique class on the block) so the CSS can
// only ever touch that one block. A denylist rejects anything that could
// escape the declaration context (braces, angle brackets, at-rules,
// url()/expression()/javascript:, comments), so an operator can never emit
// a global selector, import a remote sheet, or inject markup.

const DANGEROUS = /[{}<>@]|expression\s*\(|javascript:|url\s*\(|<\/|\/\*|\\/i

/** Returns the trimmed declarations if safe, else undefined. */
export function sanitizeDeclarations(css: unknown): string | undefined {
  if (typeof css !== 'string') return undefined
  const trimmed = css.trim()
  if (!trimmed || trimmed.length > 1200) return undefined
  if (DANGEROUS.test(trimmed)) return undefined
  // Must look like declarations (contain at least one `prop: value`).
  if (!/[a-z-]+\s*:/i.test(trimmed)) return undefined
  return trimmed
}

/** Build the scoped <style> CSS string for a block's base + hover custom CSS.
 *  Returns '' when nothing safe to emit. */
export function buildScopedCss(
  id: number | string,
  base: unknown,
  hover: unknown,
): string {
  const b = sanitizeDeclarations(base)
  const h = sanitizeDeclarations(hover)
  let out = ''
  if (b) out += `.cms-r-${id}{${b}}`
  if (h) out += `.cms-r-${id}:hover{${h}}`
  return out
}

// ─── Site-wide custom CSS (Settings → Custom CSS) ───────────────────
// Full stylesheets (selectors, media queries, keyframes) written by an
// admin — the WordPress "Additional CSS" / Elementor site-CSS escape hatch,
// for matching a brand design exactly. Rendered in a nonce'd <style> on
// public pages only. Guards, in order:
//   1. On the raw text: it can never close its own <style> tag or open a
//      script or comment (the HTML parser reads the raw text, not CSS).
//   2. CSS escapes are decoded ("u\72l(" → "url(", "\2f" → "/"), so nothing
//      below can be dodged by escaping it.
//   3. No @import, image-set(), src(), or legacy script-in-CSS vectors.
//   4. Every url( must hold a same-site path ("/uploads/…"); schemes,
//      "//host" and backslash tricks are refused.
// Together these keep the stylesheet from loading anything off-site, which
// is what attribute-selector tricks need to leak a page's values. CSP stays
// the second line of defence. Every check is linear in the input length.
export const SITE_CSS_MAX = 100_000
const SITE_CSS_TAG_BREAKOUT = /<\/?\s*style|<\s*script|<!--|-->/i
const SITE_CSS_DANGEROUS =
  /@import|expression\s*\(|javascript:|(?<![\w-])behaviou?r\s*:|-moz-binding|image-set\s*\(|(?<![\w-])src\s*\(/i

function decodeCssEscapes(css: string): string {
  return css
    .replace(/\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?/g, (_m, hex: string) => {
      const cp = parseInt(hex, 16)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '�'
    })
    .replace(/\\([\s\S])/g, '$1')
}

const isCssSpace = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f'

/** Every url( … ) points at a path on this site. Mirrors the URL parser:
 *  leading/trailing spaces and control characters are trimmed, and a tab,
 *  line break or backslash anywhere inside would be dropped or read as "/",
 *  so any of those is refused outright. One pass, linear time. */
function urlsStaySameSite(css: string): boolean {
  const re = /url\(/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(css))) {
    let j = m.index + 4
    while (isCssSpace(css[j])) j++
    const quote = css[j] === '"' || css[j] === "'" ? css[j] : ''
    if (quote) j++
    const end = css.indexOf(quote || ')', j)
    const value = (end === -1 ? css.slice(j) : css.slice(j, end)).replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '')
    if (/[\x00-\x1f\\]/.test(value)) return false
    if (value[0] !== '/' || value[1] === '/') return false
    if (end === -1) break
    re.lastIndex = end + 1
  }
  return true
}

/** Short content version for the cached stylesheet address (FNV-1a, hex).
 *  Only busts caches when the stylesheet changes; not a security check. */
export function siteCssVersion(css: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < css.length; i++) {
    h ^= css.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(16)
}

export function isSafeSiteCss(css: unknown): css is string {
  if (typeof css !== 'string' || css.length > SITE_CSS_MAX) return false
  if (SITE_CSS_TAG_BREAKOUT.test(css)) return false
  const plain = decodeCssEscapes(css)
  return !SITE_CSS_DANGEROUS.test(plain) && urlsStaySameSite(plain)
}
