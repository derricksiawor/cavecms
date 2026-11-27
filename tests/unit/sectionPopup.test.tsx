import { describe, it, expect, afterEach, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { SectionFrame } from '@/components/inline-edit/renderShell'
import { parseSectionMeta, SectionMetaSchema } from '@/lib/cms/blockMeta'
import { blockSchemas } from '@/lib/cms/block-registry'
import { leadOrigin, linkLabel, rememberAnchor } from '@/lib/forms/leadContext'
import { formatCreatedAtIdCursor, parseCreatedAtIdCursor } from '@/lib/api/cursor'

// Popup sections: a section with popup:true and an anchor renders, on the
// public page, inside a closed <dialog id={anchor}> that
// components/PopupController opens from links to #anchor. The editor renders
// it in place so it can be edited.

const base = { columns: 1, background: 'obsidian', padding: 'md' } as const

function frame(meta: Record<string, unknown>, editing = false) {
  return renderToStaticMarkup(
    <SectionFrame meta={{ ...base, ...meta }} columnCount={1} sectionId={7} exposeId={editing} editing={editing}>
      <p>Book a Private Viewing</p>
    </SectionFrame>,
  )
}

describe('section popup meta', () => {
  it('parses popup and the close wording, and drops bad values', () => {
    expect(parseSectionMeta({ ...base, popup: true, popupCloseLabel: '  Fermer  ' })).toMatchObject({
      popup: true,
      popupCloseLabel: 'Fermer',
    })
    const loose = parseSectionMeta({ ...base, popup: 'yes', popupCloseLabel: '   ' })
    expect(loose.popup).toBeUndefined()
    expect(loose.popupCloseLabel).toBeUndefined()
  })
  it('is accepted at the write boundary', () => {
    expect(SectionMetaSchema.safeParse({ ...base, popup: true, htmlId: 'book-viewing', popupCloseLabel: 'Close' }).success).toBe(true)
    expect(SectionMetaSchema.safeParse({ ...base, popupCloseLabel: 'x'.repeat(41) }).success).toBe(false)
  })
})

describe('SectionFrame popup render', () => {
  it('puts a popup with an anchor in a closed dialog that carries the anchor', () => {
    const html = frame({ popup: true, htmlId: 'book-viewing', popupCloseLabel: 'Close this form' })
    expect(html).toMatch(/^<dialog id="book-viewing" class="cms-popup" data-cms-popup="">/)
    expect(html).not.toMatch(/<dialog[^>]*\sopen/)
    expect(html).toContain('aria-label="Close this form"')
    // The anchor moves to the dialog, so the section inside has no id.
    expect(html).not.toMatch(/<section[^>]*\sid=/)
    // The close button comes before the content, so it takes focus first.
    expect(html.indexOf('cms-popup-close')).toBeLessThan(html.indexOf('Book a Private Viewing'))
  })
  it('defaults the close wording to Close', () => {
    expect(frame({ popup: true, htmlId: 'enquire-now' })).toContain('aria-label="Close"')
  })
  it('keeps a popup with no anchor on the page, since nothing could open it, and warns in the editor', () => {
    const html = frame({ popup: true })
    expect(html).not.toContain('<dialog')
    expect(html).toMatch(/^<section/)
    expect(html).not.toContain('data-cms-popup-needs-id')
    expect(frame({ popup: true }, true)).toContain('data-cms-popup-needs-id=""')
  })
  it('lets a popup panel scroll: no clipping or minimum height inside the dialog', () => {
    const html = frame({ popup: true, htmlId: 'book-viewing', shapeBottom: 'wave', minHeight: 'screen' })
    const section = html.slice(html.indexOf('<section'))
    expect(section).not.toMatch(/^<section[^>]*overflow-hidden/)
    expect(section).not.toMatch(/^<section[^>]*min-h-/)
    // The same section on the page keeps both.
    const inline = frame({ shapeBottom: 'wave', minHeight: 'screen' })
    expect(inline).toMatch(/^<section[^>]*overflow-hidden/)
    expect(inline).toMatch(/^<section[^>]*min-h-/)
  })
  it('renders in place and marked in the editor', () => {
    const html = frame({ popup: true, htmlId: 'book-viewing' }, true)
    expect(html).not.toContain('<dialog')
    expect(html).toMatch(/^<section[^>]*id="book-viewing"/)
    expect(html).toContain('data-cms-popup-edit=""')
  })
  it('leaves ordinary sections unchanged', () => {
    const html = frame({ htmlId: 'residences' })
    expect(html).toMatch(/^<section[^>]*id="residences"/)
    expect(html).not.toContain('data-cms-popup')
  })
})

describe('lx_form formName', () => {
  const fields = [{ name: 'email', label: 'Email', type: 'email' }]
  it('is optional and capped at 80 characters', () => {
    expect(blockSchemas.lx_form.safeParse({ fields }).success).toBe(true)
    expect(blockSchemas.lx_form.safeParse({ fields, formName: 'Book a Private Viewing' }).success).toBe(true)
    expect(blockSchemas.lx_form.safeParse({ fields, formName: 'x'.repeat(81) }).success).toBe(false)
  })
})

// leadContext reads the DOM; the node test pool has none, so these build
// the few element methods it calls.
type Fake = { closest: (sel: string) => unknown; contains?: (n: unknown) => boolean }

describe('leadContext', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  it('reads a link’s visible words, then its aria-label, in one tidy line', () => {
    const link = (text: string, aria?: string) => ({
      textContent: text,
      getAttribute: (n: string) => (n === 'aria-label' ? (aria ?? null) : null),
    }) as unknown as Element
    expect(linkLabel(link('  Book a\n   Private Viewing '))).toBe('Book a Private Viewing')
    expect(linkLabel(link('', 'Call us now'))).toBe('Call us now')
    expect(linkLabel(link('x'.repeat(200))).length).toBe(120)
  })
  it('gives a popup form the wording and the page stored on its dialog', () => {
    vi.stubGlobal('location', { pathname: '/' })
    const form: Fake = { closest: () => ({ dataset: { cmsCta: 'Request Floor Plans', cmsFrom: '/privacy' } }) }
    expect(leadOrigin(form as unknown as Element)).toEqual({ cta: 'Request Floor Plans', page: '/privacy' })
  })
  it('gives an inline form the last in-page link to its section, on this page only', () => {
    const form: Fake = { closest: () => null }
    const section = { contains: (n: unknown) => n === form }
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'enquire' ? section : null) })
    vi.stubGlobal('location', { pathname: '/' })
    rememberAnchor('/', 'enquire', 'Register Your Interest')
    expect(leadOrigin(form as unknown as Element)).toEqual({ cta: 'Register Your Interest', page: '/' })
    vi.stubGlobal('location', { pathname: '/projects/sage' })
    expect(leadOrigin(form as unknown as Element)).toEqual({ cta: '', page: '/projects/sage' })
  })
})

describe('leads paging cursor', () => {
  it('accepts the text time the database driver returns, and reads back', () => {
    const c = formatCreatedAtIdCursor('2026-11-27 18:10:12.345', 17)
    expect(c).toBe('2026-11-27T18:10:12.345Z_17')
    expect(parseCreatedAtIdCursor(c)?.beforeId).toBe(17)
    expect(formatCreatedAtIdCursor(new Date('2026-11-27T18:10:12.345Z'), 17)).toBe(c)
  })
})

describe('form thank-you pages', () => {
  const fields = [{ name: 'email', label: 'Email', type: 'email' }]
  it('accepts only a page of this site after sending', () => {
    const ok = (v: string) => blockSchemas.lx_form.safeParse({ fields, successRedirect: v }).success
    expect(ok('/thank-you-tour')).toBe(true)
    expect(ok('/thank-you?from=popup')).toBe(true)
    expect(ok('https://evil.example')).toBe(false)
    expect(ok('//evil.example')).toBe(false)
    expect(ok('/\\evil.example')).toBe(false)
    expect(ok('javascript:alert(1)')).toBe(false)
  })
  it('lx_form_thanks parses with a default headline', () => {
    const r = blockSchemas.lx_form_thanks.safeParse({})
    expect(r.success && r.data.headline).toBe('Thank you')
  })
  it('hands the filled message to that page only, without other sites’ download links', async () => {
    const { saveFormThanks, readFormThanks } = await import('@/lib/forms/formThanks')
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    })
    saveFormThanks({
      path: '/thank-you-tour',
      headline: 'Thank you, Ama',
      body: 'A member of our sales team will contact you to confirm your visit.',
      downloads: [{ url: '/api/files/deliver/abc', name: 'Brochure' }, { url: 'https://evil.example/x', name: 'Bad' }],
    })
    expect(readFormThanks('/thank-you-brochure')).toBeNull()
    const got = readFormThanks('/thank-you-tour')
    expect(got?.headline).toBe('Thank you, Ama')
    expect(got?.downloads).toEqual([{ url: '/api/files/deliver/abc', name: 'Brochure' }])
    vi.unstubAllGlobals()
  })
})

describe('site paths and the thank-you handover', () => {
  it('refuses paths a browser would tidy into another site', async () => {
    const { sitePathUrl, samePagePath } = await import('@/lib/http/sitePath')
    for (const bad of ['/.//evil.example/login', '/..//evil.example', '/%2e//evil.example', '/.\\/evil.example', '//evil.example', 'https://evil.example'])
      expect(sitePathUrl(bad), bad).toBeNull()
    expect(sitePathUrl('/thank-you-tour?from=popup')?.pathname).toBe('/thank-you-tour')
    expect(blockSchemas.lx_form.safeParse({ fields: [{ name: 'email', label: 'Email', type: 'email' }], successRedirect: '/.//evil.example/login' }).success).toBe(false)
    expect(samePagePath('/thank-you/')).toBe('/thank-you')
    expect(samePagePath('/')).toBe('/')
  })
  it('reads the message once, leaves one meant for another page, and ignores a trailing slash', async () => {
    const { saveFormThanks, readFormThanks } = await import('@/lib/forms/formThanks')
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    })
    saveFormThanks({ path: '/thank-you-interest/', headline: 'Thank you, Kofi', body: 'We have your details.', downloads: [] })
    expect(readFormThanks('/thank-you-enquiry')).toBeNull()
    expect(store.size).toBe(1)
    expect(readFormThanks('/thank-you-interest')?.headline).toBe('Thank you, Kofi')
    expect(store.size).toBe(0)
    // A second read on the same page (React's second effect run) still finds it.
    expect(readFormThanks('/thank-you-interest')?.headline).toBe('Thank you, Kofi')
    vi.unstubAllGlobals()
  })
})
