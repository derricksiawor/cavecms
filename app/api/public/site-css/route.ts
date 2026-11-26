import { getSetting } from '@/lib/cms/getSettings'
import { isSafeSiteCss, siteCssVersion } from '@/lib/cms/customCss'

// Settings → Custom CSS served as a real stylesheet, so browsers cache it
// instead of receiving it inline (twice, with the page's RSC data) on every
// page view. The root layout links /api/public/site-css?v=<version>: when
// the version matches the current stylesheet the response is cached for a
// year; any other request is revalidated. Re-checked with isSafeSiteCss in
// case a row was hand-edited.
export const dynamic = 'force-dynamic'

export async function GET(req: Request): Promise<Response> {
  const css = (await getSetting('custom_css')).css
  const safe = css && isSafeSiteCss(css) ? css : ''
  const v = new URL(req.url).searchParams.get('v')
  return new Response(safe, {
    status: 200,
    headers: {
      'content-type': 'text/css; charset=utf-8',
      'cache-control': v && v === siteCssVersion(safe) ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
    },
  })
}
