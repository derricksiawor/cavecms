import type { CSSProperties, Ref } from 'react'
import clsx from 'clsx'

type Action = { label: string; href: string; style: 'solid' | 'outline' }

// The thank-you panel, shared by a form's in-place success (LxFormClient) and
// a thank-you page (LxFormThanks), so a site's styling of the .cms-form-success
// classes covers both.
export function FormSuccessPanel({
  onDark,
  logoSrc,
  logoAlt,
  eyebrow,
  headline,
  body,
  actions = [],
  downloads = [],
  headlineAs: Headline = 'p',
  wait,
  panelRef,
}: {
  onDark: boolean
  logoSrc?: string | null
  logoAlt?: string
  eyebrow?: string
  headline: string
  body?: string
  actions?: Action[]
  downloads?: Array<{ url: string; name: string }>
  /** h1 on a thank-you page, where the panel is the page's main content. */
  headlineAs?: 'p' | 'h1'
  /** Thank-you page: the message is hidden until the visitor's own is in. */
  wait?: CSSProperties
  /** In-place success: focused once shown, so screen readers read it. */
  panelRef?: Ref<HTMLDivElement>
}) {
  const waitClass = wait && 'cms-form-thanks-wait'
  return (
    <div
      ref={panelRef}
      tabIndex={panelRef ? -1 : undefined}
      role="status"
      className={`cms-form-success rounded-2xl p-8 text-center outline-none ${onDark ? 'bg-white/[0.06] ring-1 ring-white/15' : 'bg-cream-50/80'}`}
    >
      {logoSrc && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img src={logoSrc} alt={logoAlt ?? ''} className="cms-form-success-logo mx-auto h-[76px] w-auto" />
      )}
      {eyebrow && (
        <p className={`cms-form-success-eyebrow font-sans text-[14px] font-medium uppercase tracking-[0.26em] ${onDark ? 'text-white/70' : 'text-warm-stone'}`}>
          {eyebrow}
        </p>
      )}
      <Headline style={wait} className={clsx(waitClass, 'cms-form-success-headline font-serif text-2xl font-semibold', onDark ? 'text-white' : 'text-near-black')}>
        {headline}
      </Headline>
      {body && (
        <p style={wait} className={clsx(waitClass, 'cms-form-success-body mt-2 font-sans text-sm', onDark ? 'text-white/70' : 'text-warm-stone')}>
          {body}
        </p>
      )}
      {actions.length > 0 && (
        <div className="cms-form-success-actions mt-5 flex flex-wrap justify-center gap-3">
          {actions.map((a, i) => (
            <a
              key={i}
              href={a.href}
              data-style={a.style}
              className={clsx(
                'cms-form-success-action inline-flex min-h-[58px] items-center rounded-full px-[34px] font-sans text-[14px] font-medium uppercase tracking-[0.2em] no-underline transition-colors',
                a.style === 'solid'
                  ? onDark ? 'bg-ivory text-near-black hover:bg-white' : 'bg-near-black text-cream-50 hover:bg-copper-700'
                  : onDark ? 'border-[1.5px] border-white/85 text-white hover:bg-white/10' : 'border-[1.5px] border-near-black text-near-black hover:bg-black/5',
              )}
            >
              {a.label}
            </a>
          ))}
        </div>
      )}
      {downloads.length > 0 && (
        <div className="mt-5 flex flex-col items-center gap-3">
          {downloads.map((d, i) => (
            <a
              key={i}
              href={d.url}
              className={clsx(
                'inline-flex w-fit items-center rounded-full px-7 py-3 font-sans text-xs font-semibold uppercase tracking-[0.2em] transition-colors',
                onDark ? 'bg-white text-near-black hover:bg-white/85' : 'bg-near-black text-cream-50 hover:bg-copper-700',
              )}
            >
              Download {d.name}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}
