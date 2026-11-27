import { headers } from 'next/headers'
import { withError } from '@/lib/api/withError'
import { rateLimit } from '@/lib/auth/rateLimit'
import { ensurePublicPreCsrf } from '@/lib/auth/preCsrfForPublic'
import { clientIpFromHeaders } from '@/lib/http/clientIp'

// A fresh public form token. A page's forms carry a token that lasts 15
// minutes; a visitor who reads longer than that and then sends a form gets
// "session_expired", and LxFormClient fetches a new token here and sends
// again, so the visitor never retypes and the lead is never lost. Loading
// any page with a form already hands out the same token, so this exposes
// nothing new; the limit only stops it being hammered.
const ipLimit = rateLimit('form-token:ip', { limit: 20, windowSec: 60 })

export const GET = withError(async () => {
  const h = await headers()
  const headerObj: Record<string, string | undefined> = {}
  h.forEach((v, k) => {
    headerObj[k] = v
  })
  const ip = clientIpFromHeaders(headerObj, '127.0.0.1') ?? '0.0.0.0'
  if (!ipLimit(ip)) {
    return new Response(JSON.stringify({ error: 'rate_limited' }), {
      status: 429,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    })
  }
  return new Response(JSON.stringify({ csrf: await ensurePublicPreCsrf() }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })
})
