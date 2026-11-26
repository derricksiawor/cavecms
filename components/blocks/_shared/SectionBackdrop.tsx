'use client'

import { useEffect, useRef, useState } from 'react'
import type { SectionKenBurns, SectionSlideTransition } from '@/lib/cms/blockMeta'

// Animated section background: a slideshow (2+ photos) or a single photo
// with Ken Burns drift. Two engines:
//   • 'through-black' | 'crossfade' | 'fade' — a timer advances the active
//     slide; CSS transitions do the fade / counter-zoom.
//   • 'drift' — pure CSS: every slide runs the same keyframe cycle, offset
//     by one interval, so each fades in, holds, and fades out while slowly
//     zooming as the next overlaps it. No timer; pausing just freezes the
//     animations where they are.
// Phone versions (≤700px) swap in through <picture>. The optional pause
// button stops either engine (WCAG 2.2.2). Reduced motion shows the first
// slide still.

export type BackdropSlide = { src: string; alt: string; mobileSrc?: string | null }

const SINGLE_DRIFT_MS = 16000
const TRANSITION_MS = 1300
const DRIFT_FADE_IN_MS = 1120
const DRIFT_FADE_OUT_MS = 1400
const PHONE_QUERY = '(max-width: 700px)'

function effectiveTransition(intervalMs: number): number {
  return Math.min(TRANSITION_MS, Math.max(200, Math.round(intervalMs * 0.5)))
}

/** Keyframes for the drift cycle: n slides × intervalMs. */
function driftKeyframes(name: string, n: number, intervalMs: number, zoom: boolean): string {
  const cycle = n * intervalMs
  const pct = (ms: number) => `${Math.min(100, (ms / cycle) * 100).toFixed(3)}%`
  const from = zoom ? 'transform:scale(1.04);' : ''
  const to = zoom ? 'transform:scale(1.13);' : ''
  return (
    `@keyframes ${name}{0%{opacity:0;${from}}${pct(DRIFT_FADE_IN_MS)}{opacity:1}` +
    `${pct(intervalMs)}{opacity:1}${pct(intervalMs + DRIFT_FADE_OUT_MS)}{opacity:0;${to}}100%{opacity:0;${to}}}`
  )
}

function PauseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="5" y="3" width="4.5" height="18" />
      <rect x="14.5" y="3" width="4.5" height="18" />
    </svg>
  )
}
function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6 3l15 9-15 9z" />
    </svg>
  )
}

function SlideImg({
  slide,
  i,
  className,
  style,
}: {
  slide: BackdropSlide
  /** index, exposed as data-slide for the reduced-motion still frame */
  i: number
  className: string
  style?: React.CSSProperties
}) {
  const img = (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={slide.src}
      alt={slide.alt}
      aria-hidden={slide.alt === '' ? 'true' : undefined}
      className={className}
      style={style}
      data-slide={i}
      loading={i === 0 ? 'eager' : 'lazy'}
      decoding="async"
      fetchPriority={i === 0 ? 'high' : undefined}
      draggable={false}
    />
  )
  if (!slide.mobileSrc) return img
  return (
    <picture className="contents">
      <source media={PHONE_QUERY} srcSet={slide.mobileSrc} />
      {img}
    </picture>
  )
}

export function SectionBackdrop({
  slides,
  fitClass,
  position,
  kenBurns,
  transition,
  intervalMs,
  pauseControl = false,
  pauseLabel,
  playLabel,
  instanceId,
  children,
}: {
  slides: BackdropSlide[]
  fitClass: string
  position?: string
  kenBurns: SectionKenBurns
  transition: SectionSlideTransition
  intervalMs: number
  pauseControl?: boolean
  pauseLabel?: string
  playLabel?: string
  instanceId?: number
  /** Rendered between the pictures and the pause button (overlay, content). */
  children?: React.ReactNode
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const [reduced, setReduced] = useState(false)
  const [paused, setPaused] = useState(false)
  // Drift only: freeze the film while the section is off screen, so its
  // full-size layers don't keep animating out of sight.
  const [onScreen, setOnScreen] = useState(true)
  const isShow = slides.length > 1
  const isDrift = transition === 'drift' && isShow
  const period = Math.max(1000, intervalMs)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const on = () => setReduced(mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])

  useEffect(() => {
    if (!isDrift || typeof IntersectionObserver === 'undefined') return
    const el = rootRef.current
    if (!el) return
    const io = new IntersectionObserver((entries) => setOnScreen(!!entries[0]?.isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [isDrift])

  // Timer engine only. Runs while the section is on screen and not paused.
  useEffect(() => {
    if (!isShow || isDrift || reduced || paused) return
    const el = rootRef.current
    if (!el || typeof window === 'undefined') return
    let timer = 0
    const start = () => {
      if (!timer) timer = window.setInterval(() => setIndex((i) => (i + 1) % slides.length), period)
    }
    const stop = () => {
      if (timer) {
        window.clearInterval(timer)
        timer = 0
      }
    }
    const io = new IntersectionObserver((entries) => (entries[0]?.isIntersecting ? start() : stop()), {
      rootMargin: '0px',
    })
    io.observe(el)
    return () => {
      io.disconnect()
      stop()
    }
  }, [isShow, isDrift, reduced, paused, period, slides.length])

  if (!slides.length) return <>{children}</>

  const pauseText = pauseLabel || 'Pause'
  const playText = playLabel || 'Play'
  const button =
    pauseControl && isShow && !reduced ? (
      <button
        type="button"
        onClick={() => setPaused((p) => !p)}
        aria-label={paused ? playText : pauseText}
        className="cms-slide-pause pointer-events-auto absolute bottom-[34px] left-[4%] z-20 flex min-h-[48px] cursor-pointer items-center gap-3 border-0 bg-transparent text-ivory max-[701px]:bottom-auto max-[701px]:left-auto max-[701px]:right-3 max-[701px]:top-[84px]"
      >
        <span className="cms-slide-pause-icon flex h-[46px] w-[46px] items-center justify-center rounded-full border-[1.5px] border-[rgba(245,242,236,.8)]">
          {paused ? <PlayIcon /> : <PauseIcon />}
        </span>
        <span className="cms-slide-pause-label font-sans text-[14px] font-medium uppercase leading-[1.4] tracking-[0.26em] max-[701px]:hidden">
          {paused ? playText : pauseText}
        </span>
      </button>
    ) : null

  if (isDrift) {
    const name = `cms-drift-${instanceId ?? 0}`
    const cycle = slides.length * period
    const zoom = kenBurns !== 'none'
    return (
      <>
        <div ref={rootRef} className={`cms-slides cms-slides-drift ${name} pointer-events-none absolute inset-0`} data-paused={paused || undefined}>
          {/* Keyframes, plus a CSS-only still frame for reduced motion so the
              first photo shows even before (or without) JavaScript. */}
          <style>
            {driftKeyframes(name, slides.length, period, zoom) +
              `@media (prefers-reduced-motion: reduce){.${name} .cms-slide{animation:none !important;opacity:0 !important}.${name} [data-slide="0"]{opacity:1 !important}}`}
          </style>
          {slides.map((s, i) => (
            <SlideImg
              key={i}
              slide={s}
              i={i}
              className={`cms-slide absolute inset-0 h-full w-full ${fitClass}`}
              style={{
                objectPosition: position,
                opacity: reduced ? (i === 0 ? 1 : 0) : 0,
                animation: reduced ? undefined : `${name} ${cycle}ms linear ${i * period}ms infinite`,
                animationPlayState: paused || !onScreen ? 'paused' : 'running',
              }}
            />
          ))}
        </div>
        {children}
        {button}
      </>
    )
  }

  const safeIndex = index % slides.length
  const counterZoom = transition !== 'fade'
  const transitionMs = effectiveTransition(period)
  const driftMs = isShow ? period + transitionMs : SINGLE_DRIFT_MS
  const kbName = kenBurns !== 'none' ? `cms-kb-${kenBurns}` : undefined

  return (
    <>
      <div ref={rootRef} className="cms-slides pointer-events-none absolute inset-0" data-paused={paused || undefined}>
        {transition === 'through-black' && <div aria-hidden="true" className="absolute inset-0 bg-black" />}
        {slides.map((s, i) => {
          const active = reduced ? i === 0 : i === safeIndex
          return (
            <div
              key={i}
              className="absolute inset-0"
              style={{
                opacity: active ? 1 : 0,
                transform: counterZoom ? `scale(${active ? 1 : 1.12})` : undefined,
                transition: reduced ? undefined : `opacity ${transitionMs}ms ease, transform ${transitionMs}ms ease`,
              }}
            >
              <SlideImg
                slide={s}
                i={i}
                className={`cms-slide h-full w-full cms-kb-img ${fitClass}`}
                style={{
                  objectPosition: position,
                  animation: !reduced && kbName && active ? `${kbName} ${driftMs}ms ease-in-out infinite alternate` : undefined,
                  animationPlayState: paused ? 'paused' : 'running',
                }}
              />
            </div>
          )
        })}
      </div>
      {children}
      {button}
    </>
  )
}
