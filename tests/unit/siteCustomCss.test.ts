import { describe, expect, it } from 'vitest'
import { isSafeSiteCss, SITE_CSS_MAX } from '@/lib/cms/customCss'

describe('isSafeSiteCss (Settings → Custom CSS)', () => {
  it('accepts a full stylesheet: selectors, media queries, keyframes, same-site url()', () => {
    const css = `html{scroll-behavior:smooth}
.hero > div:not(.x) + p{letter-spacing:.2em}
@media (max-width:700px){.hero{height:100svh}}
@keyframes drift{from{opacity:0}to{opacity:1}}
.bg{background:url(/uploads/variants/a-lg.webp) center/cover}`
    expect(isSafeSiteCss(css)).toBe(true)
  })

  it.each([
    ['closing its own style tag', 'a{color:red}</style><script>alert(1)</script>'],
    ['a script tag', '<script>alert(1)</script>'],
    ['an html comment', '<!-- x -->'],
    ['@import', '@import url(/x.css);'],
    ['an off-site url()', 'input[value^="a"]{background:url(https://evil.example/a)}'],
    ['a protocol-relative url()', 'a{background:url(//evil.example/a)}'],
    ['a data: url()', 'a{background:url("data:image/svg+xml,<svg/>")}'],
    ['IE expression()', 'a{width:expression(alert(1))}'],
    ['javascript:', 'a{background:url(javascript:alert(1))}'],
    ['IE behavior', 'a{behavior:url(/x.htc)}'],
    ['-moz-binding', 'a{-moz-binding:url(/x.xml)}'],
    ['an escaped scheme in url()', 'a{background:url("h\\74tps://evil.example/a")}'],
    ['an escaped slash making //host', 'a{background:url(/\\2f evil.example/a)}'],
    ['an escaped url function', 'a{background:u\\72l(https://evil.example/a)}'],
    ['an escaped @import', '@\\69mport "https://evil.example/a.css";'],
    ['image-set()', 'a{background:image-set("https://evil.example/a" 1x)}'],
    ['-webkit-image-set()', 'a{background:-webkit-image-set(url(/a) 1x)}'],
    ['src()', 'a{background:src("https://evil.example/a")}'],
    ['an empty url()', 'a{background:url()}'],
  ])('refuses %s', (_label, css) => {
    expect(isSafeSiteCss(css)).toBe(false)
  })

  it('stays fast on pathological whitespace (no backtracking blow-up)', () => {
    const css = 'a{b:url(' + ' '.repeat(99_000) + ')}'
    const t = performance.now()
    expect(isSafeSiteCss(css)).toBe(false)
    expect(performance.now() - t).toBeLessThan(200)
  })

  it('accepts quoted same-site urls with spaces', () => {
    expect(isSafeSiteCss(`a{background:url( ' /uploads/a.webp' )}`)).toBe(true)
  })

  it('refuses url() tricks the URL parser would turn off-site', () => {
    // A lowercase copy can change length ("İ" becomes two characters); the scan must not drift.
    expect(isSafeSiteCss('/*İİİİİİİ*/a{background:url(https://evil.com/x)}')).toBe(false)
    // Escaped tab and line feed: the URL parser deletes them, leaving //evil.com.
    expect(isSafeSiteCss('a{background:url(/\\9/evil.com/x)}')).toBe(false)
    expect(isSafeSiteCss('a{background:url("/\\a/evil.com/x")}')).toBe(false)
    expect(isSafeSiteCss('a{background:url("/\t/evil.com/x")}')).toBe(false)
    // Leading spaces inside quotes are trimmed by the parser.
    expect(isSafeSiteCss('a{background:url("  //evil.com/x")}')).toBe(false)
    expect(isSafeSiteCss('a{background:url( /img/a.png )}')).toBe(true)
  })

  it('refuses non-strings and oversize input', () => {
    expect(isSafeSiteCss(42)).toBe(false)
    expect(isSafeSiteCss('a{}'.padEnd(SITE_CSS_MAX + 1, ' '))).toBe(false)
  })
})
