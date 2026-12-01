'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { CARRY_KEY, CARRY_MAX_AGE_MS, linkLabel, rememberAnchor } from '@/lib/forms/leadContext'

// Opens and closes popup sections (a section with "Show as a popup" renders
// as <dialog data-cms-popup id={htmlId}>, see renderShell SectionFrame).
//
// A link opens a popup when its #fragment names one on the current page and
// it points at this page or at the home page. Header and footer links point
// at "/#book-viewing", so they open the popup of whatever page the visitor is
// on, and on a page without one they go to the home page, which opens it from
// the address. The dialog keeps the link's wording and the page it was on, so
// a form inside can record which button the visitor clicked, and where.
//
// Open and close run one CSS animation on the panel and its backdrop
// (globals.css .cms-popup). Closing waits for that animation to end.

function idFrom(hash: string): string | null {
  if (hash.length < 2) return null
  try {
    return decodeURIComponent(hash.slice(1))
  } catch {
    return null
  }
}

function popupFor(hash: string): HTMLDialogElement | null {
  const id = idFrom(hash)
  const el = id ? document.getElementById(id) : null
  return el instanceof HTMLDialogElement && el.hasAttribute('data-cms-popup') ? el : null
}

function isPopup(t: EventTarget | null): t is HTMLDialogElement {
  return t instanceof HTMLDialogElement && t.hasAttribute('data-cms-popup')
}

// A close in progress, per popup, so a later open or close can cancel it.
const closing = new WeakMap<HTMLDialogElement, () => void>()
function stopClosing(d: HTMLDialogElement) {
  closing.get(d)?.()
  closing.delete(d)
  d.removeAttribute('data-closing')
}

function noop() {}

function openPopup(d: HTMLDialogElement, cta: string, from: string) {
  if (d.open) return
  stopClosing(d)
  // Screen readers announce the popup by its first heading.
  if (!d.hasAttribute('aria-label') && !d.hasAttribute('aria-labelledby')) {
    const h = d.querySelector('h1, h2, h3')
    if (h) {
      if (!h.id) h.id = `${d.id}-title`
      d.setAttribute('aria-labelledby', h.id)
    }
  }
  // iOS Safari sends a tap on the backdrop as a click only when the element
  // itself listens for clicks.
  if (!d.onclick) d.onclick = noop
  // Keep the scrollbar's space only when the page has a scrollbar, so the
  // page never moves sideways as it locks.
  const root = document.documentElement
  root.toggleAttribute('data-cms-popup-gutter', window.innerWidth > root.clientWidth)
  d.dataset.cmsCta = cta
  d.dataset.cmsFrom = from
  d.showModal()
}

function closePopup(d: HTMLDialogElement, then?: () => void) {
  if (!d.open || d.hasAttribute('data-closing')) return
  d.setAttribute('data-closing', '')
  const finish = () => {
    stopClosing(d)
    if (d.open) d.close()
    then?.()
  }
  // Custom CSS may turn the animation off; then there is nothing to wait for.
  if (getComputedStyle(d).animationName === 'none') return finish()
  const onEnd = (e: AnimationEvent) => {
    if (e.target === d) finish()
  }
  // Safety net: close even if the animation never reports its end.
  const timer = setTimeout(finish, 1000)
  d.addEventListener('animationend', onEnd)
  closing.set(d, () => {
    clearTimeout(timer)
    d.removeEventListener('animationend', onEnd)
  })
}

function openPopupNow(): HTMLDialogElement | null {
  return document.querySelector<HTMLDialogElement>('dialog[data-cms-popup][open]')
}

export function PopupController() {
  const pathname = usePathname()

  useEffect(() => {
    // From here on this controller handles link clicks, not the early script
    // in the page head (EARLY_LINK_SCRIPT).
    const w = window as Window & { __cmsPopups?: boolean }
    w.__cmsPopups = true
    let downTarget: EventTarget | null = null
    const onPointerDown = (e: PointerEvent) => {
      downTarget = e.target
    }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return
      const t = e.target instanceof Element ? e.target : null
      const open = (t?.closest('dialog[data-cms-popup][open]') ?? null) as HTMLDialogElement | null
      if (open && t?.closest('[data-cms-popup-close]')) {
        closePopup(open)
        return
      }
      // A press that starts and ends on the backdrop (not a text selection
      // dragged out of the panel) closes the popup.
      if (isPopup(e.target) && e.target === downTarget) {
        closePopup(e.target)
        return
      }
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = t?.closest('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return
      const url = new URL(a.href, location.href)
      if (url.origin !== location.origin) return
      const here = url.pathname === location.pathname
      const label = linkLabel(a)
      const target = url.hash ? popupFor(url.hash) : null
      if (target && (here || url.pathname === '/')) {
        e.preventDefault()
        if (open && open !== target) {
          stopClosing(open)
          open.close()
        }
        const from = location.pathname
        // Next frame, so a menu the link sits in closes first and its focus
        // return can't land behind the popup.
        requestAnimationFrame(() => openPopup(target, label, from))
        return
      }
      const id = idFrom(url.hash)
      if (id) {
        if (here) {
          rememberAnchor(location.pathname, id, label)
        } else {
          // Another page may open this as a popup on arrival.
          try {
            sessionStorage.setItem(
              CARRY_KEY,
              JSON.stringify({ path: url.pathname, hash: url.hash, label, from: location.pathname, t: Date.now() }),
            )
          } catch {
            // storage blocked: the lead just won't carry the button wording
          }
        }
      }
      if (open) {
        if (here && id) {
          // A jump to a section of this page: close first, then go there.
          e.preventDefault()
          closePopup(open, () => {
            location.hash = url.hash
          })
        } else {
          closePopup(open)
        }
      }
    }
    // Esc runs the same closing animation. Stopping the key here means the
    // browser sends no close request, which it may otherwise act on at once.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const d = openPopupNow()
      if (!d) return
      e.preventDefault()
      closePopup(d)
    }
    const onCancel = (e: Event) => {
      if (!isPopup(e.target)) return
      e.preventDefault()
      closePopup(e.target)
    }
    const onClose = (e: Event) => {
      if (!isPopup(e.target)) return
      stopClosing(e.target)
      if (location.hash === `#${e.target.id}`) {
        // null state: the form Next.js syncs its router with.
        history.replaceState(null, '', location.pathname + location.search)
      }
    }
    // Back from a thank-you page, the browser may restore this page with the
    // popup still open: close it.
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return
      document.querySelectorAll<HTMLDialogElement>('dialog[data-cms-popup][open]').forEach((d) => {
        stopClosing(d)
        d.close()
      })
    }
    window.addEventListener('pageshow', onPageShow)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('keydown', onKeyDown, true)
    // cancel and close don't bubble; the capture phase still sees them.
    document.addEventListener('cancel', onCancel, true)
    document.addEventListener('close', onClose, true)
    return () => {
      w.__cmsPopups = false
      window.removeEventListener('pageshow', onPageShow)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('cancel', onCancel, true)
      document.removeEventListener('close', onClose, true)
    }
  }, [])

  // An address that names a popup opens it: on first load, after moving to
  // another page, and when the hash changes. The wording of the link that led
  // here comes from this controller on another page, or from the early script
  // when the link was clicked before this controller started.
  useEffect(() => {
    const openFromHash = () => {
      let carried: { label: string; from: string } | null = null
      try {
        const c = JSON.parse(sessionStorage.getItem(CARRY_KEY) ?? 'null') as {
          path?: string
          hash?: string
          label?: string
          from?: string
          t?: number
        } | null
        // An entry for another page is that page's to use: the page a link
        // was clicked on can start up while the next page is still loading.
        if (c && c.path === location.pathname) {
          if (c.hash === location.hash && Date.now() - (c.t ?? 0) < CARRY_MAX_AGE_MS) {
            carried = {
              label: String(c.label ?? '').slice(0, 120),
              from: typeof c.from === 'string' && c.from.startsWith('/') ? c.from : location.pathname,
            }
          }
          sessionStorage.removeItem(CARRY_KEY)
        }
      } catch {
        // storage blocked or malformed: go on without the button wording
      }
      const d = popupFor(location.hash)
      if (d) {
        openPopup(d, carried?.label ?? '', carried?.from ?? location.pathname)
        return
      }
      // A section link clicked before this controller started: an inline
      // form in that section records it as the button the visitor used.
      const id = idFrom(location.hash)
      if (carried && id) rememberAnchor(location.pathname, id, carried.label)
    }
    const frame = requestAnimationFrame(openFromHash)
    window.addEventListener('hashchange', openFromHash)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('hashchange', openFromHash)
    }
  }, [pathname])

  return null
}
