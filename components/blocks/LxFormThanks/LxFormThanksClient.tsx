'use client'

import { useEffect, useState } from 'react'
import { readFormThanks, type FormThanks } from '@/lib/forms/formThanks'
import { FormSuccessPanel } from '../LxForm/FormSuccessPanel'

type Action = { label: string; href: string; style: 'solid' | 'outline' }

// The message of the form the visitor just sent replaces the page's own after
// mount, and fades in rather than swapping text in front of the visitor. If
// scripts are slow or fail, globals.css shows the page's own message after
// 1.5 seconds; with scripts off, at once.
export function LxFormThanksClient({
  eyebrow,
  headline,
  body,
  logoSrc,
  logoAlt,
  actions,
  onDark,
}: {
  eyebrow?: string
  headline: string
  body?: string
  logoSrc?: string | null
  logoAlt?: string
  actions: Action[]
  onDark: boolean
}) {
  // undefined until mounted; then the visitor's message, or null.
  const [sent, setSent] = useState<FormThanks | null | undefined>(undefined)
  useEffect(() => {
    setSent(readFormThanks(location.pathname))
  }, [])
  return (
    <>
      <noscript>
        <style>{'.cms-form-thanks-wait{opacity:1!important}'}</style>
      </noscript>
      <FormSuccessPanel
        onDark={onDark}
        logoSrc={logoSrc}
        logoAlt={logoAlt}
        eyebrow={eyebrow}
        headline={sent?.headline || headline}
        body={sent ? sent.body : body}
        actions={actions}
        downloads={sent?.downloads}
        headlineAs="h1"
        wait={{ opacity: sent === undefined ? 0 : 1, transition: 'opacity 300ms ease' }}
      />
    </>
  )
}
