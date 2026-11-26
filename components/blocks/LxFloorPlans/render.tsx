'use client'

import { useRef, useState } from 'react'
import clsx from 'clsx'
import { MediaImg } from '../MediaImg'
import type { BlockData } from '@/lib/cms/block-registry'
import type { RenderContext } from '..'

// Floor plans: a tab per floor (with a small picture of its plan), the
// chosen plan on a paper sheet with numbered room markers, and a dark key
// listing the rooms. Choosing a marker or a row lights up both. "Enlarge"
// opens the plan full screen in a native modal dialog (Escape closes it and
// focus returns to the button); on phones the plan is wider than the screen
// and the visitor drags to move around it. Class hooks (cms-flp-*) let
// Settings → Custom CSS refine any part.

const PILL =
  'inline-flex items-center justify-center gap-[10px] rounded-full px-[34px] text-center font-sans text-[14px] font-medium uppercase leading-[normal] tracking-[0.2em] no-underline transition-colors duration-200'

export function LxFloorPlans({
  data,
  media,
  outerClass,
}: {
  data: BlockData<'lx_floor_plans'>
  media: RenderContext['media']
  outerClass?: string
}) {
  const [floorIndex, setFloorIndex] = useState(0)
  const [room, setRoom] = useState(-1)
  const zoomRef = useRef<HTMLDialogElement>(null)
  const openRef = useRef<HTMLButtonElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const floor = data.floors[floorIndex] ?? data.floors[0]
  if (!floor) return null
  const title = data.name ? `${data.name} · ${floor.label}` : floor.label
  const planAlt = `${data.name ? `${data.name} ` : ''}${floor.label} plan`
  const chooseFloor = (i: number) => {
    setFloorIndex(i)
    setRoom(-1)
  }
  const openZoom = () => {
    zoomRef.current?.showModal()
    closeRef.current?.focus()
  }
  const closeZoom = () => {
    zoomRef.current?.close()
    openRef.current?.focus()
  }

  return (
    <div className={clsx('cms-flp flex flex-col gap-[44px]', outerClass)}>
      <div
        role="tablist"
        aria-label={data.tabsLabel}
        className="cms-flp-tabs grid gap-[14px] [grid-template-columns:repeat(var(--n),minmax(0,1fr))] max-[1100px]:grid-cols-2 max-[701px]:grid-cols-1"
        style={{ '--n': data.floors.length } as React.CSSProperties}
      >
        {data.floors.map((f, i) => (
          <button
            key={i}
            type="button"
            role="tab"
            aria-selected={i === floorIndex}
            onClick={() => chooseFloor(i)}
            className="cms-flp-tab grid cursor-pointer grid-cols-[90px_minmax(0,1fr)] items-center gap-4 rounded-[4px] border-[1.5px] border-[#23262D] bg-[#FBF9F5] p-[14px] text-left font-[inherit] text-[#23262D] aria-selected:bg-[#23262D] aria-selected:text-[#F5F2EC]"
          >
            <span className="cms-flp-thumb flex h-[66px] items-center justify-center overflow-hidden rounded-[2px] bg-white">
              <MediaImg media={media.get(f.image.media_id)} alt="" variant="thumb" sizes="90px" className="block h-auto max-h-full w-auto max-w-full" />
            </span>
            <span>
              <b className="cms-flp-tab-name mb-[6px] block font-serif text-[26px] font-medium uppercase leading-none tracking-[0.12em]">{f.label}</b>
              {f.subtitle && <small className="cms-flp-tab-sub text-[15px] opacity-85">{f.subtitle}</small>}
            </span>
          </button>
        ))}
      </div>

      <div className="cms-flp-wrap flex flex-wrap items-stretch gap-9">
        <div className="cms-flp-sheet flex flex-[1_1_720px] flex-col items-center gap-[22px] rounded-[4px] bg-[#FBF9F5] p-[clamp(20px,3.4vw,46px)] shadow-[0_24px_60px_rgba(35,38,45,.12)]">
          <div className="cms-flp-head flex w-full flex-wrap items-baseline justify-between gap-3 border-b border-[#D9D2C8] pb-[14px]">
            <b className="cms-flp-title font-serif text-[28px] font-medium uppercase leading-none tracking-[0.14em]">{title}</b>
            {data.subtitle && (
              <span className="cms-flp-subtitle font-sans text-[12px] font-medium uppercase leading-[1.4] tracking-[0.26em] text-[#4B4F57]">{data.subtitle}</span>
            )}
          </div>
          <div className="cms-flp-plan relative w-full">
            <MediaImg
              key={floorIndex}
              media={media.get(floor.image.media_id)}
              alt={planAlt}
              variant="lg"
              sizes="(min-width:1100px) 760px, 100vw"
              className="block h-auto w-full"
            />
            {floor.rooms.map((r, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={i === room}
                aria-label={r.name}
                onClick={() => setRoom(i)}
                style={{ left: `${r.x}%`, top: `${r.y}%` }}
                className="cms-flp-marker absolute h-9 w-9 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full border-2 border-[#F5F2EC] bg-[#23262D] p-0 font-sans text-[14px] font-semibold leading-[normal] text-[#F5F2EC] shadow-[0_4px_14px_rgba(23,25,30,.35)] transition-transform duration-200 aria-pressed:scale-125 aria-pressed:bg-[#C3C5C8] aria-pressed:text-[#23262D] max-[701px]:h-[30px] max-[701px]:w-[30px] max-[701px]:text-[12px]"
              >
                {i + 1}
              </button>
            ))}
          </div>
          <button
            ref={openRef}
            type="button"
            onClick={openZoom}
            className={clsx(PILL, 'cms-flp-enlarge min-h-[52px] cursor-pointer border-[1.5px] border-[#23262D] bg-transparent text-[#23262D] hover:bg-[rgba(35,38,45,.06)]')}
          >
            {data.enlargeLabel}
          </button>
        </div>

        <div className="cms-flp-key flex flex-[1_1_340px] flex-col gap-[18px] rounded-[4px] bg-[#23262D] px-8 py-9 text-[#F5F2EC]">
          <p className="cms-flp-key-title m-0 font-sans text-[14px] font-medium uppercase leading-[1.4] tracking-[0.26em] text-[#C3C5C8]">{floor.label}</p>
          {floor.summary && (
            <p className="cms-flp-key-sum m-0 font-serif text-[25px] font-normal italic leading-[1.35] text-[#EEEBE6] [text-wrap:balance]">{floor.summary}</p>
          )}
          <ol className="cms-flp-rooms m-0 list-none border-t border-[rgba(245,242,236,.18)] p-0">
            {floor.rooms.map((r, i) => (
              <li key={i} className="border-b border-[rgba(245,242,236,.18)]">
                <button
                  type="button"
                  aria-pressed={i === room}
                  onClick={() => setRoom(i)}
                  className="cms-flp-room grid w-full cursor-pointer grid-cols-[40px_minmax(0,1fr)] items-center gap-[10px] border-0 bg-transparent px-2 py-3 text-left font-[inherit] text-[18px] text-[#F5F2EC] aria-pressed:bg-[rgba(195,197,200,.16)]"
                >
                  <i className="flex h-[30px] w-[30px] items-center justify-center rounded-full border-[1.5px] border-[#C3C5C8] font-sans text-[13px] font-semibold not-italic leading-[normal]">{i + 1}</i>
                  <span>{r.name}</span>
                </button>
              </li>
            ))}
          </ol>
          {data.actions.length > 0 && (
            <div className="cms-flp-actions mt-auto flex flex-col gap-3 pt-2">
              {data.actions.map((a, i) => (
                <a
                  key={i}
                  href={a.href}
                  data-style={a.style}
                  className={clsx(
                    PILL,
                    'cms-flp-action min-h-[58px]',
                    a.style === 'solid'
                      ? 'bg-[#F5F2EC] text-[#23262D] hover:bg-white'
                      : 'border-[1.5px] border-[rgba(245,242,236,.85)] bg-transparent text-[#F5F2EC] hover:bg-[rgba(245,242,236,.12)]',
                  )}
                >
                  {a.label}
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      <dialog
        ref={zoomRef}
        aria-label={title}
        onCancel={(e) => {
          e.preventDefault()
          closeZoom()
        }}
        className="cms-flp-zoom fixed inset-0 z-[80] m-0 hidden h-full max-h-none w-full max-w-none flex-col items-center gap-[18px] border-0 bg-[rgba(23,25,30,.96)] p-6 backdrop:bg-transparent open:flex"
      >
        <div className="flex w-full max-w-[1300px] items-center justify-between gap-3 text-[#F5F2EC]">
          <b className="cms-flp-zoom-title font-serif text-[26px] font-medium uppercase leading-[normal] tracking-[0.14em]">{title}</b>
          <button
            ref={closeRef}
            type="button"
            onClick={closeZoom}
            className={clsx(PILL, 'cms-flp-close min-h-[50px] cursor-pointer border-0 bg-[#F5F2EC] text-[#23262D] hover:bg-white')}
          >
            {data.closeLabel}
          </button>
        </div>
        <p className="cms-flp-hint m-0 hidden text-[15px] text-[#C3C5C8] max-[701px]:block">{data.dragHint}</p>
        <div className="cms-flp-paper flex min-h-0 w-full max-w-[1300px] flex-1 items-center justify-center rounded-[4px] bg-[#FBF9F5] p-5 max-[701px]:block max-[701px]:overflow-auto max-[701px]:p-3">
          <MediaImg
            key={floorIndex}
            media={media.get(floor.image.media_id)}
            alt={`${planAlt}, enlarged`}
            variant="lg"
            sizes="1300px"
            className="block h-auto max-h-full w-auto max-w-full object-contain max-[701px]:max-h-none max-[701px]:w-[900px] max-[701px]:max-w-none"
          />
        </div>
      </dialog>
    </div>
  )
}
