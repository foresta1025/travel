import { accessPolicy, accessVerifier, type AccessSettings } from './access.ts'
import { AdminError, changeAdminTrip, listAdminTrips, readAdminTrip, saveAdminTrip, tripLookups } from './admin-trips.ts'
import { dataPage, deletePage, editPage, listPage, missingPage, previewPage, restorePage } from './admin-pages.ts'
import { readBackup } from './backup-format.ts'
import { readAdminPreview } from './public-trips'
import { changeItinerary, readItinerary } from './admin-itinerary.ts'
import { itineraryPage } from './itinerary-pages.ts'
import css from './admin-assets/admin.css'
import script from './admin-assets/admin.js.txt'
import itineraryScript from './admin-assets/itinerary.js.txt'
import coast from '../public/images/ama-harashi.webp'
import inn from '../public/images/yamanaka.webp'
import shore from '../public/images/nanki.webp'

const previewImages = new Map([
  ['/assets/preview/ama-harashi.webp', coast],
  ['/assets/preview/yamanaka.webp', inn],
  ['/assets/preview/nanki.webp', shore],
])

interface Env extends AccessSettings {
  DB: D1Database
}

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'Referrer-Policy': 'no-referrer',
}

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...headers, ...extraHeaders } })
}

function content(body: string, type = 'text/html; charset=utf-8', status = 200) {
  return new Response(body, { status, headers: { ...headers, 'Content-Type': type } })
}

function badMethod(reason: string) {
  return json({ error: 'method_not_allowed' }, 405, { Allow: reason })
}

async function payload(request: Request, origin: string): Promise<unknown> {
  if (request.headers.get('Origin') !== origin) {
    throw new AdminError(403, 'invalid_origin', 'このページから操作をやり直してください。')
  }
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim() !== 'application/json') {
    throw new AdminError(415, 'invalid_content_type', '入力形式を確認してください。')
  }
  const body = await request.text()
  if (body.length > 160000) throw new AdminError(413, 'too_large', '入力内容が長すぎます。')
  try {
    return JSON.parse(body)
  } catch {
    throw new AdminError(400, 'invalid_input', '入力形式を確認してください。')
  }
}

async function adminApi(request: Request, db: D1Database, url: URL) {
  if (url.pathname === '/api/admin/v1/export') {
    if (request.method !== 'GET') return badMethod('GET')
    const backup = await readBackup(db)
    const timestamp = backup.created_at.replace(/[:.]/g, '-')
    const payload = JSON.stringify(backup)
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload))
    const checksum = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
    return new Response(`${payload.slice(0, -1)},"sha256":"${checksum}"}`, { headers: {
      ...headers, 'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="travel-archive-backup-${timestamp}.json"`,
    } })
  }
  if (url.pathname === '/api/admin/v1/session') {
    return request.method === 'GET' ? json({ authenticated: true }) : badMethod('GET')
  }
  if (url.pathname === '/api/admin/v1/trips') {
    if (request.method === 'GET') return json(await listAdminTrips(db, url.searchParams))
    if (request.method === 'POST') return json(await saveAdminTrip(db, await payload(request, url.origin)), 201)
    return badMethod('GET, POST')
  }
  const itinerary = url.pathname.match(/^\/api\/admin\/v1\/trips\/([\w-]+)\/itinerary$/)
  if (itinerary) {
    if (request.method !== 'POST') return badMethod('POST')
    return json(await changeItinerary(db, itinerary[1], await payload(request, url.origin)))
  }
  const match = url.pathname.match(/^\/api\/admin\/v1\/trips\/([\w-]+)(?:\/(publish|delete|restore))?$/)
  if (!match) return json({ error: 'not_found' }, 404)
  const [, id, action] = match
  if (action === 'publish' || action === 'delete' || action === 'restore') {
    if (request.method !== 'POST') return badMethod('POST')
    return json(await changeAdminTrip(db, id, action, await payload(request, url.origin)))
  }
  if (request.method === 'PUT') return json(await saveAdminTrip(db, await payload(request, url.origin), id))
  if (request.method !== 'GET') return badMethod('GET, PUT')
  const trip = await readAdminTrip(db, id)
  return trip ? json(trip) : json({ error: 'not_found' }, 404)
}

async function adminPages(db: D1Database, url: URL) {
  if (url.pathname === '/assets/admin.css') return content(css, 'text/css; charset=utf-8')
  if (url.pathname === '/assets/itinerary.js') return content(itineraryScript, 'application/javascript; charset=utf-8')
  if (url.pathname === '/assets/admin.js') return content(script, 'application/javascript; charset=utf-8')
  const photo = previewImages.get(url.pathname)
  if (photo) return new Response(photo, { headers: { ...headers, 'Content-Type': 'image/webp' } })
  if (url.pathname === '/') return content(listPage(await listAdminTrips(db, url.searchParams), url))
  if (url.pathname === '/data') return content(dataPage())
  if (url.pathname === '/trips/new') return content(editPage(await tripLookups(db)))
  const match = url.pathname.match(/^\/trips\/([\w-]+)(?:\/(preview|delete|days))?$/)
  if (!match) return content(missingPage(), undefined, 404)
  const [, id, action] = match
  const trip = await readAdminTrip(db, id)
  if (!trip) return content(missingPage(), undefined, 404)
  if (trip.deleted_at) return content(restorePage(trip))
  if (action === 'delete') return content(deletePage(trip))
  if (action === 'days') {
    const editor = await readItinerary(db, id)
    return editor ? content(itineraryPage(editor, await tripLookups(db), url)) : content(missingPage(), undefined, 404)
  }
  if (action === 'preview') {
    const preview = await readAdminPreview(db, id, trip.revision)
    if (!preview) throw new AdminError(409, 'conflict', '旅行が更新されたため、公開確認画面を読み直してください。')
    return content(previewPage(trip, preview))
  }
  return content(editPage(await tripLookups(db), trip, url.searchParams.get('notice')))
}

export function createAdminWorker(verify = accessVerifier()) {
  return {
    async fetch(request, env) {
      const policy = accessPolicy(env)
      if (!policy) return json({ error: 'service_unavailable' }, 503)
      const url = new URL(request.url)
      if (url.origin !== policy.origin) return json({ error: 'not_found' }, 404)
      const identity = await verify(request, policy)
      if (identity === 'unauthenticated') return json({ error: 'authentication_required' }, 401)
      if (identity !== 'owner') return json({ error: 'forbidden' }, 403)
      try {
        if (url.pathname.startsWith('/api/')) return await adminApi(request, env.DB, url)
        if (request.method !== 'GET') return badMethod('GET')
        return await adminPages(env.DB, url)
      } catch (error) {
        if (error instanceof AdminError) return json({ error: error.code, message: error.message }, error.status)
        console.error('Admin request failed')
        return json({ error: 'service_unavailable' }, 503)
      }
    },
  } satisfies ExportedHandler<Env>
}
export default createAdminWorker()
