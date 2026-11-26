import clsx from 'clsx'
import { MediaImg } from '../MediaImg'
import type { BlockData } from '@/lib/cms/block-registry'
import type { RenderContext } from '..'

// Site plan: an aerial picture kept at its own proportions, darkened a
// little with a soft vignette, with place labels and a marker per plot.
// Plots in the highlighted group are lettered pins with a slow pulse (still
// under reduced motion); every other plot is a small dot. A key in the
// bottom corner names the highlighted group. Markers are decorative
// (aria-hidden): the picture's alt text and the key carry the meaning.
// Class hooks (cms-sp-*) let Settings → Custom CSS refine any part.

export function LxSitePlan({
  data,
  media,
  outerClass,
}: {
  data: BlockData<'lx_site_plan'>
  media: RenderContext['media']
  outerClass?: string
}) {
  const m = media.get(data.image.media_id)
  const ratio = m?.width && m?.height ? `${m.width}/${m.height}` : '16/10'
  const hl = data.highlight?.trim()
  return (
    <div className={clsx('cms-sp relative w-full overflow-hidden rounded-[4px]', outerClass)} style={{ aspectRatio: ratio }}>
      <MediaImg
        media={m}
        alt={data.image.alt}
        variant="lg"
        sizes="(min-width:1440px) 1360px, 100vw"
        className="absolute inset-0 h-full w-full [filter:saturate(.9)_brightness(.82)]"
      />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[rgba(23,25,30,.16)]" />
      <div aria-hidden="true" className="cms-sp-vignette pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_70%_at_50%_45%,rgba(23,25,30,0)_40%,rgba(23,25,30,.55)_100%)]" />
      {data.landmarks.map((l, i) => (
        <span
          key={i}
          style={{ left: `${l.x}%`, top: `${l.y}%` }}
          className={clsx(
            'cms-sp-place absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full border-[1.5px] border-[#F5F2EC] bg-[rgba(23,25,30,.85)] px-4 py-[9px] font-sans text-[13px] font-medium uppercase leading-[normal] tracking-[0.2em] text-[#F5F2EC] max-[701px]:px-2 max-[701px]:py-1 max-[701px]:text-[9px] max-[701px]:tracking-[0.12em]',
            l.hideOnPhone && 'max-[701px]:hidden',
          )}
        >
          {l.label}
        </span>
      ))}
      <div aria-hidden="true">
        {data.plots.map((p, i) =>
          hl && p.group === hl ? (
            <span
              key={i}
              title={p.title}
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
              className="cms-sp-pin absolute z-[2] flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white bg-[linear-gradient(145deg,#F5F2EC,#C3C5C8)] font-sans text-[15px] font-semibold leading-[normal] text-[#23262D] shadow-[0_0_0_6px_rgba(245,242,236,.25),0_10px_24px_rgba(0,0,0,.55)] after:absolute after:-inset-2 after:rounded-full after:border-2 after:border-[rgba(245,242,236,.8)] after:content-[''] after:[animation:cms-ring_2.6s_ease-out_infinite] motion-reduce:after:[animation:none] motion-reduce:after:opacity-0 max-[701px]:h-[17px] max-[701px]:w-[17px] max-[701px]:border-[1.5px] max-[701px]:text-[8px] max-[701px]:shadow-[0_0_0_3px_rgba(245,242,236,.25),0_4px_10px_rgba(0,0,0,.5)] max-[701px]:after:-inset-[5px]"
            >
              {p.group}
            </span>
          ) : (
            <span
              key={i}
              title={p.title}
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
              className="cms-sp-dot absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[rgba(23,25,30,.55)] bg-[rgba(245,242,236,.85)] shadow-[0_2px_6px_rgba(0,0,0,.4)] max-[701px]:h-[7px] max-[701px]:w-[7px] max-[701px]:border-[1.5px]"
            />
          ),
        )}
      </div>
      {(data.keyName || data.keyOthers) && (
        <div className="cms-sp-key absolute bottom-5 left-5 z-[3] flex flex-wrap items-center gap-x-[22px] gap-y-[10px] rounded-full border border-[rgba(245,242,236,.2)] bg-[rgba(23,25,30,.82)] px-5 py-[10px] text-[15px] text-[#F5F2EC] max-[701px]:bottom-2 max-[701px]:left-2 max-[701px]:gap-x-3 max-[701px]:gap-y-[6px] max-[701px]:px-3 max-[701px]:py-[6px] max-[701px]:text-[12px]">
          {data.keyName && (
            <span className="flex items-center gap-[10px]">
              {hl && (
                <i className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-[linear-gradient(145deg,#F5F2EC,#C3C5C8)] font-sans text-[12px] font-semibold not-italic leading-[normal] text-[#23262D] max-[701px]:h-5 max-[701px]:w-5 max-[701px]:text-[10px]">
                  {hl}
                </i>
              )}
              <b className="font-serif text-[20px] font-medium uppercase leading-[normal] tracking-[0.14em] max-[701px]:text-[15px]">{data.keyName}</b>
            </span>
          )}
          {data.keyOthers && (
            <span className="flex items-center gap-[10px]">
              <i className="h-[11px] w-[11px] rounded-full border-2 border-[rgba(23,25,30,.55)] bg-[rgba(245,242,236,.85)]" />
              {data.keyOthers}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
