// Where a form lead came from, read in the browser at submit time.
//
// A popup form takes the wording of the link that opened it and the page that
// link was on (both stored on the dialog by components/PopupController). An
// inline form takes the wording of the last in-page link the visitor followed
// to the section that holds it, such as a "Register Your Interest" button that
// scrolls down to the form, and the page it sits on.

let lastAnchor: { path: string; id: string; label: string } | null = null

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
