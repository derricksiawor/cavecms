'use client'

import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { MotionTarget } from '@/components/motion/MotionTarget'
import { MediaImg } from '../MediaImg'
import type { BlockData } from '@/lib/cms/block-registry'
import type { RenderContext } from '..'

// Feature picker: a numbered list beside a large picture. Choosing an item
// cross-fades the picture to that item's image and names it in the corner.
// Every image is mounted up front (stacked) so a choice never waits on the
// network; only the first loads eagerly. List items are real buttons with
// aria-pressed, so keyboard and screen-reader users get the same control.
// Class hooks (cms-fp-*) let Settings → Custom CSS refine any part.

const pad = (n: number) => String(n).padStart(2, '0')

export function LxFeaturePicker({
  data,
  media,
  outerClass,
}: {
  data: BlockData<'lx_feature_picker'>
  media: RenderContext['media']
  outerClass?: string
}) {
  const [active, setActive] = useState(0)
  // The picture follows `active`; with the 'dip' change it lags 180 ms
  // behind while the old picture dims, then the new one brightens.
  const [shown, setShown] = useState(0)
  const [dim, setDim] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const dip = data.change === 'dip'
  const choose = (i: number) => {
    setActive(i)
    if (!dip) {
      setShown(i)
      return
    }
    setDim(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setShown(i)
      setDim(false)
    }, 180)
  }
  const onDark = data.tone === 'ivory'
  const current = data.items[active] ?? data.items[0]

  const picture = (
    <div className="cms-fp-pic relative flex-[1_1_520px] self-start overflow-hidden rounded-[4px] bg-obsidian md:sticky md:top-[100px] h-[clamp(380px,52vw,760px)] max-md:sticky max-md:top-[100px]">
      <div
        className={clsx(
          'absolute inset-0',
          dip && 'transition-opacity duration-[450ms] ease-[ease] motion-reduce:transition-none',
          dip && dim ? 'opacity-0' : 'opacity-100',
        )}
      >
        {data.items.map((it, i) => (
          <MediaImg
            key={i}
            media={media.get(it.image.media_id)}
            alt={i === shown ? it.image.alt : ''}
            variant="lg"
            // A landscape photo cover-fitted into this tall box is drawn about
            // 1.4 times the box's width, up to roughly 1,100 px.
            sizes="(min-width:1024px) 1100px, 100vw"
            className={clsx(
              'absolute inset-0 h-full w-full object-cover',
              !dip && 'transition-opacity duration-[450ms] ease-out motion-reduce:transition-none',
              i === shown ? 'opacity-100' : 'opacity-0',
            )}
          />
        ))}
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[rgba(23,25,30,.82)] to-transparent to-[42%]" />
      <div className="cms-fp-label absolute bottom-7 left-8 right-8 flex items-baseline gap-4 text-ivory" aria-live="polite">
        {data.numbered && <b className="cms-fp-label-num font-serif text-[58px] font-medium leading-none text-[#C3C5C8]">{pad(active + 1)}</b>}
        <span className="cms-fp-label-name font-serif text-[clamp(24px,2.3vw,34px)] font-medium uppercase leading-[1.1] tracking-[0.12em]">{current?.title}</span>
      </div>
    </div>
  )

  const list = (
    <ol className={clsx('cms-fp-list m-0 flex-[1_1_500px] list-none border-t p-0', onDark ? 'border-ivory/20' : 'border-[#D9D2C8]')}>
      {data.items.map((it, i) => (
        <li key={i} className={clsx('cms-fp-item border-b', onDark ? 'border-ivory/20' : 'border-[#D9D2C8]')}>
          <button
            type="button"
            aria-pressed={i === active}
            onClick={() => choose(i)}
            className={clsx(
              'grid w-full cursor-pointer grid-cols-[48px_minmax(0,1fr)] gap-x-4 gap-y-1 border-0 px-[18px] py-5 text-left transition-colors duration-200',
              i === active ? (onDark ? 'bg-ivory/10' : 'bg-[#EEEBE6]') : 'bg-transparent hover:bg-black/[0.03]',
              onDark ? 'text-ivory' : 'text-obsidian',
            )}
          >
            {data.numbered && <span className={clsx('cms-fp-num pt-[9px] font-sans text-[15px] font-medium leading-[normal]', onDark ? 'text-ivory/60' : 'text-[#4B4F57]')}>{pad(i + 1)}</span>}
            <span
              className={clsx(
                'cms-fp-name font-serif text-[clamp(25px,2.2vw,31px)] font-medium uppercase leading-[1.15] tracking-[0.1em] transition-colors',
                !data.numbered && 'col-span-2',
                i === active ? '' : onDark ? 'text-ivory/70' : 'text-[#4B4F57]',
              )}
            >
              {it.title}
            </span>
            {it.body && (
              <span className={clsx('cms-fp-desc col-start-2 font-sans text-[17px] leading-[1.55]', !data.numbered && 'col-start-1 col-span-2', onDark ? 'text-ivory/70' : 'text-[#4B4F57]')}>
                {it.body}
              </span>
            )}
          </button>
        </li>
      ))}
    </ol>
  )

  const composed = (
    <div className={clsx('cms-fp flex flex-wrap items-start gap-14', data.imageSide === 'right' && 'flex-row-reverse', outerClass)}>
      {picture}
      {list}
    </div>
  )

  if (data.animation === 'none') return composed
  return <MotionTarget preset={data.animation}>{composed}</MotionTarget>
}
