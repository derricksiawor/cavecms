// Where a form lead came from, read in the browser at submit time.
//
// A popup form takes the wording of the link that opened it and the page that
// link was on (both stored on the dialog by components/PopupController). An
// inline form takes the wording of the last in-page link the visitor followed
// to the section that holds it, such as a "Register Your Interest" button that
// scrolls down to the form, and the page it sits on.

let lastAnchor: { path: string; id: string; label: string } | null = null

/** sessionStorage key for a link's wording carried to where it lands. */
export const CARRY_KEY = 'cms-popup-cta'
/** How long a carried link stays usable: long enough for a slow host to load the next page. */
export const CARRY_MAX_AGE_MS = 120_000

// Runs inline at the top of every page (app/layout.tsx), before the page's
// scripts load. Until PopupController starts (it sets window.__cmsPopups), a
// click on a link with a #fragment is left to the browser, so this keeps the
// link's wording, where it points and the page it was on. The controller picks
// it up when it starts: it opens the popup the address names with that wording,
// or remembers the section link for an inline form. Same wording rule as
// linkLabel below.
export const EARLY_LINK_SCRIPT = `addEventListener('click',function(e){if(window.__cmsPopups||e.defaultPrevented||e.button||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;var a=e.target&&e.target.closest&&e.target.closest('a[href*="#"]');if(!a||(a.target&&a.target!=='_self')||a.hasAttribute('download'))return;try{var u=new URL(a.href,location.href);if(u.origin!==location.origin||u.hash.length<2)return;sessionStorage.setItem(${JSON.stringify(CARRY_KEY)},JSON.stringify({path:u.pathname,hash:u.hash,label:(a.textContent||a.getAttribute('aria-label')||a.getAttribute('title')||'').replace(/\\s+/g,' ').trim().slice(0,120),from:location.pathname,t:Date.now()}))}catch(_){}},true)`

/** The words a visitor saw on a link: its text, else its aria-label or title. */
export function linkLabel(a: Element): string {
  const text = (a.textContent || a.getAttribute('aria-label') || a.getAttribute('title') || '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.slice(0, 120)
}

export function rememberAnchor(path: string, id: string, label: string): void {
  lastAnchor = { path, id, label }
}

export function leadOrigin(form: Element): { cta: string; page: string } {
  const here = location.pathname.slice(0, 255)
  const popup = form.closest<HTMLElement>('dialog[data-cms-popup]')
  if (popup) return { cta: popup.dataset.cmsCta ?? '', page: (popup.dataset.cmsFrom || here).slice(0, 255) }
  if (lastAnchor && lastAnchor.path === location.pathname) {
    const target = document.getElementById(lastAnchor.id)
    if (target?.contains(form)) return { cta: lastAnchor.label, page: here }
  }
  return { cta: '', page: here }
}
