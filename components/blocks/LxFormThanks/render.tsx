import type { BlockData } from '@/lib/cms/block-registry'
import { adaptToneForSurface, type SectionMeta } from '@/lib/cms/blockMeta'
import { LxFormThanksClient } from './LxFormThanksClient'
import type { RenderContext } from '..'

// Form thank-you (lx_form_thanks): the panel a form's thank-you page shows.
// A form whose "After sending, go to this page" points here hands over its
// filled success headline and message; without one, the panel shows its own.
export function LxFormThanks({
  data,
  media,
  outerClass,
  sectionMeta,
}: {
  data: BlockData<'lx_form_thanks'>
  media?: RenderContext['media']
  outerClass?: string
  sectionMeta?: SectionMeta
}) {
  const onDark = adaptToneForSurface(data.tone, sectionMeta) === 'ivory'
  const v = data.logo ? media?.get(data.logo.media_id)?.variants : undefined
  return (
    <div className={outerClass}>
      <div className="mx-auto w-full max-w-xl">
        <LxFormThanksClient
          eyebrow={data.eyebrow}
          headline={data.headline}
          body={data.body}
          logoSrc={v?.md ?? v?.lg ?? v?.thumb ?? null}
          logoAlt={data.logo?.alt}
          actions={data.actions ?? []}
          onDark={onDark}
        />
      </div>
    </div>
  )
}
