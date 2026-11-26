import Link from 'next/link'
import type { HeaderThemeClasses, ChromeOverrideProps } from '@/lib/cms/headerTheme'
import type { HeaderIconLink, NavItem } from '@/lib/cms/navTypes'
import { LINE_ICON_PATHS } from '@/lib/cms/lineIcons'
import { isLikelyExternal } from '@/lib/url/external'
import { SiteHeaderMobile } from './SiteHeaderMobile'
import { SiteHeaderNav } from './SiteHeaderNav'

// The header bar's inner content — logo + brand on the left, nav in the
// centre, CTA on the right, hamburger on mobile. Shared by BOTH header
// modes so they can never drift:
//   - solid:   <SiteHeader> (server) renders it inside a sticky bar
//   - overlay: <SiteHeaderOverlay> (client) renders it inside a fixed
//              bar whose classes + logo flip on scroll
// No 'use client' directive — it stays a server component in the solid
// tree and becomes part of the client tree under the overlay wrapper.
//
// Dual-logo treatment: when `overlayLogoSrc` is set, BOTH <img>s are
// always in the DOM and visibility flips via the `hidden` class — so
// both files are fetched up front and the swap on the first scroll is
// instant, never a flash of missing logo.

interface Cta {
  text: string
  href: string
  openInNew?: boolean
}

interface Project {
  slug: string
  name: string
}

export interface SiteHeaderBarBodyProps {
  theme: HeaderThemeClasses
  brandText: string
  /** Screen-reader name of the logo link, e.g. "Chrome Realty — home". */
  homeLabel?: string
  logoSrc: string | null
  logoAlt: string
  logoMaxHeight: number
  /** White/light logo for the transparent overlay state. */
  overlayLogoSrc?: string | null
  /** True while the overlay header is in its transparent top state. */
  showOverlayLogo?: boolean
  navItems: NavItem[]
  projects: Project[]
  pathname: string
  cta: Cta | null
  ctaOverride: ChromeOverrideProps | null
  navColor?: string | null
  navActiveColor?: string | null
  iconLinks?: HeaderIconLink[]
  mobileMenuStyle?: 'drawer' | 'fullscreen'
  mobileMenuCta?: Cta | null
}

const ICON_PATHS: Record<HeaderIconLink['icon'], string> = LINE_ICON_PATHS

export function SiteHeaderBarBody({
  theme,
  brandText,
  homeLabel,
  logoSrc,
  logoAlt,
  logoMaxHeight,
  overlayLogoSrc,
  showOverlayLogo,
  navItems,
  projects,
  pathname,
  cta,
  ctaOverride,
  navColor,
  navActiveColor,
  iconLinks = [],
  mobileMenuStyle = 'drawer',
  mobileMenuCta = null,
}: SiteHeaderBarBodyProps) {
  const hasCta = cta !== null && cta.text.trim() !== '' && cta.href.trim() !== ''
  const overlayActive = Boolean(overlayLogoSrc && showOverlayLogo)

  return (
    <div className="cms-header-bar flex items-center gap-4 px-6 py-4 sm:px-8 lg:px-12">
      <Link
        href="/"
        aria-label={homeLabel || brandText || 'Home'}
        className={`cms-header-brand group flex items-center gap-3 ${theme.brand}`}
      >
        {logoSrc || overlayLogoSrc ? (
          <>
            {logoSrc && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoSrc}
                alt={logoAlt}
                style={{ height: `${logoMaxHeight}px` }}
                // One image when both logos are the same file, so its height
                // animates on scroll instead of swapping between two images.
                className={`w-auto max-w-[280px] object-contain${overlayActive && overlayLogoSrc !== logoSrc ? ' hidden' : ''}`}
              />
            )}
            {overlayLogoSrc && overlayLogoSrc !== logoSrc && (
              // Hidden only when the main logo exists to take over — if the
              // operator uploaded ONLY the overlay logo, it stays visible in
              // the solid state too (a blank brand area is never acceptable).
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={overlayLogoSrc}
                alt={logoAlt}
                style={{ height: `${logoMaxHeight}px` }}
                className={`w-auto max-w-[280px] object-contain${overlayActive || !logoSrc ? '' : ' hidden'}`}
              />
            )}
          </>
        ) : (
          <span className="font-serif text-xl font-bold tracking-tight">
            {brandText || 'CaveCMS'}
          </span>
        )}
        {(logoSrc || overlayLogoSrc) && brandText && (
          <span className={`hidden font-serif text-base font-semibold tracking-tight sm:inline ${theme.brand}`}>
            {brandText}
          </span>
        )}
      </Link>

      <SiteHeaderNav
        navItems={navItems}
        theme={theme}
        projects={projects}
        initialPathname={pathname}
        navColor={navColor ?? undefined}
        navActiveColor={navActiveColor ?? undefined}
      />

      {iconLinks.length > 0 && (
        <div className="cms-header-icons ml-auto flex items-center gap-3 lg:ml-6">
          {iconLinks.map((l, i) => (
            <a
              key={i}
              href={l.href}
              aria-label={l.label}
              title={l.tooltip || l.label}
              data-icon={l.icon}
              target={isLikelyExternal(l.href) ? '_blank' : undefined}
              rel={isLikelyExternal(l.href) ? 'noopener noreferrer' : undefined}
              className={`cms-header-icon inline-flex h-[46px] w-[46px] items-center justify-center rounded-full border-[1.5px] border-current/55 transition-colors hover:bg-current/10 ${theme.brand}${l.hideOnPhone ? ' max-[701px]:hidden' : ''}`}
            >
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d={ICON_PATHS[l.icon]} />
              </svg>
            </a>
          ))}
        </div>
      )}

      {hasCta && (
        <Link
          href={cta.href}
          target={cta.openInNew || isLikelyExternal(cta.href) ? '_blank' : undefined}
          rel={cta.openInNew || isLikelyExternal(cta.href) ? 'noopener noreferrer' : undefined}
          className={`cms-header-cta ${iconLinks.length ? 'ml-3' : 'ml-auto lg:ml-6'} hidden w-fit items-center gap-2 rounded-full px-5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.22em] transition-all sm:inline-flex ${theme.cta}${ctaOverride ? ` ${ctaOverride.className}` : ''}`}
          style={ctaOverride?.style}
        >
          {cta.text}
        </Link>
      )}

      <div className={`cms-header-mobile ${iconLinks.length ? '' : 'ml-auto '}lg:hidden`}>
        <SiteHeaderMobile
          navItems={navItems}
          cta={mobileMenuCta && mobileMenuCta.text.trim() && mobileMenuCta.href.trim() ? mobileMenuCta : hasCta ? cta : null}
          menuStyle={mobileMenuStyle}
          theme={theme}
          projects={projects}
          ctaOverride={ctaOverride}
          navColor={navColor ?? undefined}
          navActiveColor={navActiveColor ?? undefined}
        />
      </div>
    </div>
  )
}
