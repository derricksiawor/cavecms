// Shared public-render types for the header navigation. The footer keeps
// its own { label, links:[{ text, href }] } shape inline in SiteFooter.tsx.
export interface NavChild {
  label: string
  href: string
}
export interface NavItem {
  label: string
  href: string
  children?: NavChild[]
  /** Shown in the phone menu only. */
  hideOnDesktop?: boolean
}

export interface HeaderIconLink {
  icon: 'phone' | 'whatsapp' | 'email'
  href: string
  label: string
  /** Hover tooltip; falls back to the label. */
  tooltip?: string
  hideOnPhone?: boolean
}
