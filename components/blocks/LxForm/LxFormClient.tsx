'use client'

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import clsx from 'clsx'
import { HONEYPOT_FIELD } from '@/lib/leads/honeypot'
import { useRecaptchaForLead } from '@/lib/security/recaptchaClient'
import { resolveColorValue } from '@/lib/cms/designTokens'
import type { BlockData } from '@/lib/cms/block-registry'
import { DIAL_CODES, guessCountry, formatPhone } from '@/lib/forms/countryCodes'
import { leadOrigin } from '@/lib/forms/leadContext'
import { saveFormThanks } from '@/lib/forms/formThanks'
import { samePagePath } from '@/lib/http/sitePath'
import { FormSuccessPanel } from './FormSuccessPanel'

type Field = BlockData<'lx_form'>['fields'][number]
type SuccessAction = NonNullable<BlockData<'lx_form'>['successActions']>[number]
type LeadReply = {
  saved?: boolean
  hint?: string
  downloads?: Array<{ url: string; name: string }>
  emailed?: boolean
}

// Success copy may quote what was sent: {name}, {name.reply}, {name?text}.
function fillTemplate(
  tpl: string,
  vals: Record<string, string>,
  replies: Record<string, string>,
  checked: Record<string, boolean>,
): string {
  return tpl.replace(/\{([a-z][a-z0-9_]*)(?:\.(reply)|\?([^}]*))?\}/g, (_m, name: string, reply?: string, cond?: string) => {
    if (cond !== undefined) return checked[name] ? cond : ''
    if (reply) return replies[name] ?? vals[name] ?? ''
    return vals[name] ?? ''
  })
}

// "first name, last name and phone number"
function joinNatural(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}
const EMAIL_RE = /^\S+@\S+\.\S+$/
const EMAILED_BODY = 'Check your inbox for your download link. If it doesn’t arrive shortly, contact us.'
const DEFAULT_BODY = 'Your message has been sent. We’ll be in touch soon.'

// Inputs are TONE-AWARE so text never collides with its background: on a dark
// section (onDark) the field is a translucent dark well with light text; on a
// light section it's the cream well with near-black text.
// onDark uses EXPLICIT white (not the `ivory` token — that token is
// theme-reactive and flips dark in dark-mode, which is exactly what caused the
// white-on-white field bug). White is theme-independent, so light text on the
// translucent-white well always reads.
const inputClassFor = (onDark: boolean) =>
  onDark
    ? 'w-full rounded-xl border border-white/25 bg-white/[0.06] px-4 py-3 font-sans text-sm text-white placeholder:text-white/45 transition-colors focus:border-white/60 focus:bg-white/10 focus:outline-none focus:ring-2 focus:ring-white/20'
    : 'w-full rounded-xl border border-warm-stone/30 bg-cream-50/80 px-4 py-3 font-sans text-sm text-near-black placeholder:text-warm-stone/60 transition-colors focus:border-copper-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-copper-300/30'

// Field column width on the sm+ 6-col grid. full = whole row, half = side by
// side, third = three across. Always full-width on mobile (grid-cols-1).
const colSpanFor = (w?: string) =>
  w === 'half' ? 'sm:col-span-3' : w === 'third' ? 'sm:col-span-2' : 'sm:col-span-6'

export function LxFormClient({
  fields,
  submitLabel,
  submitFillColor,
  submitTextColor,
  submitFullWidth = false,
  submitRadius,
  successHeadline,
  successBody,
  successEyebrow,
  successLogoSrc,
  successLogoAlt,
  successActions = [],
  validationMessage,
  successRedirect,
  formName,
  csrf,
  blockId,
  onDark = false,
}: {
  successEyebrow?: string
  successLogoSrc?: string | null
  successLogoAlt?: string
  successActions?: SuccessAction[]
  validationMessage?: string
  /** A page of this site to go to after sending; it shows the message. */
  successRedirect?: string
  fields: Field[]
  submitLabel: string
  /** Optional submit-button overrides (token or #hex). Unset keeps the
   *  tone-derived default pill. Fill/text route through the shared
   *  rest-state CSS vars so the values live in the cascade, decoupled
   *  from the field-text colour entirely. */
  submitFillColor?: string
  submitTextColor?: string
  submitFullWidth?: boolean
  submitRadius?: number
  successHeadline?: string
  successBody?: string
  formName: string
  csrf: string
  blockId?: number
  onDark?: boolean
}) {
  const inputClass = inputClassFor(onDark)
  const labelClass = onDark ? 'text-white/70' : 'text-warm-stone'

  // Resolve the submit overrides once. resolveColorValue maps a brand
  // token to its var(--color-*) and passes #hex through (anything else
  // is dropped, so a malformed persist can't inject CSS).
  const submitFill = resolveColorValue(submitFillColor)
  const submitText = resolveColorValue(submitTextColor)
  const submitStyle: CSSProperties | undefined =
    submitFill || submitText || typeof submitRadius === 'number'
      ? ({
          ...(submitFill ? { '--cms-rest-bg': submitFill } : {}),
          ...(submitText ? { '--cms-rest-fg': submitText } : {}),
          ...(typeof submitRadius === 'number'
            ? { borderRadius: `${submitRadius}px` }
            : {}),
        } as CSSProperties)
      : undefined
  // A dropdown's starting choice applies only when it names one of its
  // options; an old leftover value keeps the placeholder as before.
  const startChoice = (f: (typeof safeFields)[number]) =>
    f.defaultValue && (resolvedSelects[f.name] ?? f.options ?? []).some((o) => o.value === f.defaultValue) ? f.defaultValue : ''
  const formRef = useRef<HTMLFormElement>(null)
  // Unique per form, so two forms on one page never share an id.
  const uid = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const recaptcha = useRecaptchaForLead()
  const [status, setStatus] = useState<'idle' | 'sending' | 'done' | 'error' | 'expired'>('idle')
  // Set just before leaving for a thank-you page (see the pageshow reset).
  const redirecting = useRef(false)
  const [downloads, setDownloads] = useState<Array<{ url: string; name: string }>>([])
  const [emailed, setEmailed] = useState(false)
  // Dynamic dropdown options resolved from a taxonomy collection (tags/categories),
  // keyed by field name. Static selects fall back to their own `options` list.
  const [resolvedSelects, setResolvedSelects] = useState<
    Record<string, Array<{ label: string; value: string }>>
  >({})
  const [errorText, setErrorText] = useState('')
  const [sent, setSent] = useState<{
    vals: Record<string, string>
    replies: Record<string, string>
    checked: Record<string, boolean>
  }>({ vals: {}, replies: {}, checked: {} })
  // Country picker per phone field: the visitor's guessed country after mount
  // (the server renders the list's first entry, so markup matches on hydrate).
  const countryList = (f: Field) =>
    (f.countryCodes && f.countryCodes.length ? f.countryCodes : Object.keys(DIAL_CODES)).filter((c) => DIAL_CODES[c])
  const [countries, setCountries] = useState<Record<string, string>>({})
  // After a sign-up, bring the thank-you panel to the middle of the screen
  // (as the design does) and give it focus so screen readers read it.
  useEffect(() => {
    if (status !== 'done') return
    const p = panelRef.current
    if (!p) return
    p.scrollIntoView({ block: 'center' })
    p.focus({ preventScroll: true })
  }, [status])
  // Back from this form's thank-you page, the browser may restore this page
  // as it was left, mid-send: show a fresh form instead. Any other Back
  // keeps what the visitor typed.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted || !redirecting.current) return
      redirecting.current = false
      formRef.current?.reset()
      setStatus('idle')
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])
  useEffect(() => {
    const next: Record<string, string> = {}
    for (const f of fields) if (f.type === 'tel' && f.countryCode) next[f.name] = guessCountry(countryList(f))
    if (Object.keys(next).length) setCountries(next)
  }, [fields])

  // Defense-in-depth: the schema now reserves HONEYPOT_FIELD, but a legacy
  // block saved before that guard could still carry a field with that name —
  // which would shadow the hidden anti-bot input in FormData. Drop it so it
  // can neither render nor clobber the honeypot.
  const safeFields = fields.filter((f) => f.name !== HONEYPOT_FIELD)

  // Resolve dynamic dropdown options (optionsSource tags/categories) from the
  // public, cached options endpoint. Static selects use their own `options`.
  useEffect(() => {
    const cols = new Set<string>()
    for (const f of fields) {
      if (f.type === 'select' && f.optionsSource && f.optionsSource !== 'static') {
        cols.add(f.optionsSource)
      }
    }
    if (cols.size === 0) return
    let cancelled = false
    const controller = new AbortController()
    // A hung options request must not wedge the dropdown forever — abort after
    // 8s so the field degrades to its static fallback instead of leaving
    // Promise.all unresolved + the socket open.
    const timer = setTimeout(() => controller.abort(), 8000)
    void Promise.all(
      [...cols].map(async (col) => {
        try {
          const r = await fetch(`/api/forms/options/${col}`, { signal: controller.signal })
          if (!r.ok) return [col, []] as const
          const j = (await r.json()) as {
            options?: Array<{ label: string; value: string }>
          }
          return [col, Array.isArray(j.options) ? j.options : []] as const
        } catch {
          return [col, []] as const
        }
      }),
    ).then((pairs) => {
      if (cancelled) return
      const byCol = Object.fromEntries(pairs) as Record<
        string,
        Array<{ label: string; value: string }>
      >
      const next: Record<string, Array<{ label: string; value: string }>> = {}
      for (const f of fields) {
        if (f.type === 'select' && f.optionsSource && f.optionsSource !== 'static') {
          next[f.name] = byCol[f.optionsSource] ?? []
        }
      }
      setResolvedSelects(next)
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [fields])

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (status === 'sending') return
    const el = e.currentTarget
    if (validationMessage) {
      const check = new FormData(el)
      const missing: string[] = []
      const badNames: string[] = []
      for (const f of safeFields) {
        if (f.type === 'hidden') continue
        // Same rule as the browser: a required list with no options can't be filled.
        if (f.type === 'select' && (resolvedSelects[f.name] ?? f.options ?? []).length === 0) continue
        const v = String(check.get(f.name) ?? '').trim()
        const bad =
          (f.required && !v) ||
          (v && f.type === 'email' && !EMAIL_RE.test(v)) ||
          (f.type === 'tel' && (f.required || v) && v.replace(/\D/g, '').length < 6)
        if (bad) {
          missing.push(f.validationName || f.label.toLowerCase())
          badNames.push(f.name)
        }
      }
      // Mark each field for screen readers, point it at the message, and
      // move focus to the first one to fix.
      for (const f of safeFields) {
        const input = el.elements.namedItem(f.name)
        if (!(input instanceof HTMLElement)) continue
        if (badNames.includes(f.name)) {
          input.setAttribute('aria-invalid', 'true')
          input.setAttribute('aria-describedby', `${uid}-error`)
        } else {
          input.removeAttribute('aria-invalid')
          input.removeAttribute('aria-describedby')
        }
      }
      if (missing.length) {
        setErrorText(validationMessage.replace('{fields}', joinNatural(missing)))
        const first = el.elements.namedItem(badNames[0] ?? '')
        if (first instanceof HTMLElement) first.focus()
        return
      }
      setErrorText('')
      // The form skips the browser's own checks to show one friendly line;
      // anything that line does not cover (dates, number limits, patterns)
      // still gets the browser's message.
      if (!el.checkValidity()) {
        el.reportValidity()
        return
      }
    }
    setStatus('sending')
    try {
      const raw = new FormData(el)
      // Compose the payload (label:value for every field) + role mappings.
      const items: Array<{ label: string; value: string }> = []
      const fieldsByName: Record<string, string> = {}
      let _name = '', _email = '', _phone = ''
      const replies: Record<string, string> = {}
      const shown: Record<string, string> = {}
      const checked: Record<string, boolean> = {}
      for (const f of safeFields) {
        let v = String(raw.get(f.name) ?? '').trim()
        if (f.type === 'tel' && f.countryCode && v) {
          v = formatPhone(String(raw.get(`${f.name}__cc`) ?? ''), v)
        }
        if (f.type === 'select' && v) {
          const opt = (resolvedSelects[f.name] ?? f.options ?? []).find((o) => o.value === v) as
            | { label: string; value: string; reply?: string }
            | undefined
          if (opt?.reply) replies[f.name] = opt.reply
          if (opt) shown[f.name] = opt.label
        }
        // The hidden project binding is read from the stored form on the
        // server and shown on the lead as its project, so it stays out of the
        // submitted answers (the CRM field map still gets it).
        if (f.type === 'hidden' && f.name === 'project_id') {
          if (v) fieldsByName[f.name] = v
          continue
        }
        if (f.type === 'checkbox') {
          checked[f.name] = !!raw.get(f.name)
          const cv = raw.get(f.name) ? 'Yes' : 'No'
          items.push({ label: f.label, value: cv })
          fieldsByName[f.name] = cv
        } else if (v) {
          items.push({ label: f.label, value: v })
          fieldsByName[f.name] = v
        }
        if (v) {
          if (f.role === 'name') _name = v
          else if (f.role === 'email') _email = v
          else if (f.role === 'phone') _phone = v
        }
      }
      const fd = new FormData()
      const hp = raw.get(HONEYPOT_FIELD)
      if (hp) fd.set(HONEYPOT_FIELD, String(hp))
      fd.set('_payload', JSON.stringify(items))
      fd.set('_fields', JSON.stringify(fieldsByName))
      fd.set('_formName', formName)
      if (_name) fd.set('_name', _name)
      if (_email) fd.set('_email', _email)
      if (_phone) fd.set('_phone', _phone)
      if (blockId) fd.set('_blockId', String(blockId))
      // Where the lead came from: the button that opened this popup (or led
      // to this section of the page), and the page that button was on.
      const origin = leadOrigin(el)
      fd.set('_page', origin.page)
      if (origin.cta) fd.set('_cta', origin.cta)
      // A page left open past the form token's 15 minutes gets
      // "session_expired": fetch a fresh token and send once more, so the
      // visitor never retypes and the lead is never lost.
      const send = async (token: string) => {
        fd.set('csrf', token)
        const rcToken = await recaptcha.getToken('lead')
        if (rcToken) fd.set('recaptcha', rcToken)
        else fd.delete('recaptcha')
        const r = await fetch('/api/leads/form', { method: 'POST', body: fd })
        return r.ok ? ((await r.json().catch(() => ({}))) as LeadReply) : null
      }
      let json = await send(csrf)
      if (json?.hint === 'session_expired') {
        const t = await fetch('/api/public/form-token', { cache: 'no-store' })
          .then((r) => (r.ok ? (r.json() as Promise<{ csrf?: string }>) : null))
          .catch(() => null)
        json = t?.csrf ? await send(t.csrf) : json
      }
      if (!json) {
        setStatus('error')
        return
      }
      if (json.hint === 'session_expired') {
        setStatus('expired')
        return
      }
      const got = Array.isArray(json.downloads) ? json.downloads : []
      // {field} in the success copy shows what the visitor saw (a dropdown's label).
      const vals = { ...fieldsByName, ...shown }
      // Go to the thank-you page only for a lead that was saved (a refused
      // one must not count as a conversion there), and only within this site.
      const to = successRedirect ? new URL(successRedirect, location.href) : null
      if (json.saved && to && to.origin === location.origin && samePagePath(to.pathname) !== samePagePath(location.pathname)) {
        const fill = (t: string) => fillTemplate(t, vals, replies, checked)
        saveFormThanks({
          path: to.pathname,
          headline: fill(successHeadline || 'Thank you'),
          body: json.emailed ? EMAILED_BODY : fill(successBody || DEFAULT_BODY),
          downloads: got,
        })
        // The button keeps saying "Sending…" until that page loads.
        redirecting.current = true
        location.assign(to.href)
        return
      }
      setDownloads(got)
      setEmailed(!!json.emailed)
      setSent({ vals, replies, checked })
      setStatus('done')
      el.reset()
    } catch {
      setStatus('error')
    }
  }

  if (status === 'done') {
    const fill = (t: string) => fillTemplate(t, sent.vals, sent.replies, sent.checked)
    return (
      <FormSuccessPanel
        panelRef={panelRef}
        onDark={onDark}
        logoSrc={successLogoSrc}
        logoAlt={successLogoAlt}
        eyebrow={successEyebrow}
        headline={fill(successHeadline || 'Thank you')}
        body={emailed ? EMAILED_BODY : fill(successBody || DEFAULT_BODY)}
        actions={successActions}
        downloads={downloads}
      />
    )
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate={!!validationMessage} className="cms-form space-y-4">
      <input type="hidden" name="csrf" value={csrf} />
      <input
        type="text"
        name={HONEYPOT_FIELD}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="absolute left-[-9999px] h-0 w-0 opacity-0"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-6">
      {safeFields.map((f) =>
        f.type === 'hidden' ? (
          <input key={f.name} type="hidden" name={f.name} defaultValue={f.defaultValue ?? ''} />
        ) : (
        f.type === 'checkbox' ? (
          // A box whose placeholder reads differently from its label keeps the
          // label as a heading above it (e.g. "Consent" over "I agree to be
          // contacted"), as before; a label-only box shows its text once.
          f.placeholder && f.placeholder !== f.label ? (
            <div key={f.name} data-field={f.name} className={clsx('cms-form-field block', colSpanFor(f.width))}>
              <span className={`cms-form-label mb-1.5 block font-sans text-xs font-semibold uppercase tracking-[0.16em] ${labelClass}`}>
                {f.label}
                {f.required && <span className="text-copper-500"> *</span>}
              </span>
              <label className="cms-form-check flex cursor-pointer items-center gap-2">
                <input type="checkbox" name={f.name} required={f.required} defaultChecked={f.defaultChecked === true} className="h-4 w-4 accent-copper-500" />
                <span className={`font-sans text-sm ${onDark ? 'text-white/85' : 'text-near-black'}`}>{f.placeholder}</span>
              </label>
            </div>
          ) : (
            <label key={f.name} data-field={f.name} className={clsx('cms-form-field cms-form-check flex cursor-pointer items-center gap-3', colSpanFor(f.width))}>
              <input type="checkbox" name={f.name} required={f.required} defaultChecked={f.defaultChecked === true} className="h-4 w-4 accent-copper-500" />
              <span className={`font-sans text-sm ${onDark ? 'text-white/85' : 'text-near-black'}`}>
                {f.label}
                {f.required && <span className="text-copper-500"> *</span>}
              </span>
            </label>
          )
        ) : f.type === 'tel' && f.countryCode ? (
          <div key={f.name} data-field={f.name} className={clsx('cms-form-field cms-form-phone block', colSpanFor(f.width))}>
            <span id={`${uid}-${f.name}-label`} className={`cms-form-label mb-1.5 block font-sans text-xs font-semibold uppercase tracking-[0.16em] ${labelClass}`}>
              {f.label}
              {f.required && <span className="text-copper-500"> *</span>}
            </span>
            <div className="cms-form-phone-row grid grid-cols-[minmax(0,150px)_minmax(0,1fr)] gap-4 max-[520px]:grid-cols-[118px_minmax(0,1fr)]">
              <select
                name={`${f.name}__cc`}
                aria-label="Country code"
                value={countries[f.name] ?? countryList(f)[0]}
                onChange={(e) => setCountries((m) => ({ ...m, [f.name]: e.target.value }))}
                className={clsx('cms-form-control', inputClass)}
              >
                {countryList(f).map((c) => (
                  <option key={c} value={c}>
                    {c} {DIAL_CODES[c]}
                  </option>
                ))}
              </select>
              <input
                type="tel"
                name={f.name}
                inputMode="tel"
                autoComplete="tel-national"
                aria-labelledby={`${uid}-${f.name}-label`}
                required={f.required}
                placeholder={f.placeholder}
                className={clsx('cms-form-control', inputClass)}
              />
            </div>
          </div>
        ) : (
        <label key={f.name} data-field={f.name} className={clsx('cms-form-field block', colSpanFor(f.width))}>
          <span className={`cms-form-label mb-1.5 block font-sans text-xs font-semibold uppercase tracking-[0.16em] ${labelClass}`}>
            {f.label}
            {f.required && <span className="text-copper-500"> *</span>}
          </span>
          {f.type === 'textarea' ? (
            <textarea name={f.name} required={f.required} placeholder={f.placeholder} rows={4} className={clsx('cms-form-control', inputClass, 'resize-y')} />
          ) : f.type === 'select' ? (
            <select name={f.name} required={f.required && (resolvedSelects[f.name] ?? f.options ?? []).length > 0} className={clsx('cms-form-control', inputClass)} defaultValue={startChoice(f)}>
              {!startChoice(f) && (
                <option value="" disabled>
                  {f.placeholder || 'Select…'}
                </option>
              )}
              {(resolvedSelects[f.name] ?? f.options ?? []).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              type={f.type}
              name={f.name}
              required={f.required}
              placeholder={f.placeholder}
              // Native date/time picker chrome (calendar grid, clock face)
              // follows the field theme via color-scheme — without it a dark
              // section gets a glaring light popover.
              className={clsx(
                'cms-form-control',
                inputClass,
                (f.type === 'date' || f.type === 'time') &&
                  (onDark ? '[color-scheme:dark]' : '[color-scheme:light]'),
              )}
            />
          )}
        </label>
        )
        )
      )}
      </div>
      {validationMessage && (
        <p id={`${uid}-error`} role="alert" className="cms-form-error min-h-[1em] font-sans text-sm text-red-500">
          {errorText}
        </p>
      )}
      <button
        type="submit"
        disabled={status === 'sending'}
        className={clsx(
          'cms-form-submit inline-flex items-center font-sans text-xs font-semibold uppercase tracking-[0.2em] transition-colors disabled:opacity-50',
          submitFullWidth ? 'w-full justify-center' : 'w-fit',
          // submitRadius overrides the pill via inline style.
          typeof submitRadius !== 'number' && 'rounded-full',
          'px-7 py-3',
          // On a dark card a near-black button vanishes — use a white pill with
          // dark text for contrast; on a light section keep the dark pill.
          // Operator fill/text overrides ride the unlayered rest-state var
          // classes, which beat these layered utilities when set.
          onDark
            ? 'bg-white text-near-black hover:bg-white/85'
            : 'bg-near-black text-cream-50 hover:bg-copper-700',
          submitFill && 'cms-rest-bg',
          submitText && 'cms-rest-fg',
        )}
        style={submitStyle}
      >
        {status === 'sending' ? 'Sending…' : submitLabel}
      </button>
      {status === 'error' && (
        <p className="cms-form-error font-sans text-sm text-red-500">Something went wrong. Please try again.</p>
      )}
      {status === 'expired' && (
        <p className="cms-form-error font-sans text-sm text-red-500">This page has been open a while. Please refresh it and send the form again.</p>
      )}
      <recaptcha.Widget />
    </form>
  )
}
