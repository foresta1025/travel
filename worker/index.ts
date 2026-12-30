import { readPublicTrips } from './public-trips'

interface Env {
  DB: D1Database
  ASSETS: Fetcher
}

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    if (path !== '/api' && !path.startsWith('/api/')) return env.ASSETS.fetch(request)
    const collection = path === '/api/v1/trips'
    const match = path.match(/^\/api\/v1\/trips\/([\w-]+)$/)
    if (!collection && !match) return json({ error: 'not_found' }, 404)
    if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET' })
    try {
      if (!match) return json({ trips: await readPublicTrips(env.DB) })
      const trip = await readPublicTrips(env.DB, match[1])
      return trip ? json(trip) : json({ error: 'not_found' }, 404)
    } catch {
      console.error('Failed to read the public trip database')
      return json({ error: 'service_unavailable' }, 503)
    }
  },
} satisfies ExportedHandler<Env>
