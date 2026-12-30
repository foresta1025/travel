import { accessPolicy, accessVerifier, type AccessSettings } from './access.ts'

interface Env extends AccessSettings {
  DB: D1Database
}

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy': 'no-referrer',
}

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...headers, ...extraHeaders } })
}

const home = `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>旅行記録 管理サイト</title>
<main>
  <h1>旅行記録 管理サイト</h1>
  <p>管理者として認証されました。</p>
  <p><a href="/api/admin/v1/trips">旅行の管理用一覧を確認する（JSON）</a></p>
</main>
</html>`

export function createAdminWorker(verify = accessVerifier()) {
  return {
    async fetch(request, env) {
      const policy = accessPolicy(env)
      if (!policy) return json({ error: 'service_unavailable' }, 503)

      const url = new URL(request.url)
      // Fail closed on alternate hosts even when they reach this Worker.
      if (url.origin !== policy.origin) return json({ error: 'not_found' }, 404)

      const identity = await verify(request, policy)
      if (identity === 'unauthenticated') return json({ error: 'authentication_required' }, 401)
      if (identity !== 'owner') return json({ error: 'forbidden' }, 403)
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET' })

      if (url.pathname === '/') {
        return new Response(home, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
      }
      if (url.pathname === '/api/admin/v1/session') return json({ authenticated: true })
      if (url.pathname !== '/api/admin/v1/trips') return json({ error: 'not_found' }, 404)

      try {
        // Deliberately small, read-only endpoint until Phase 2-D.
        const { results } = await env.DB.prepare(`
          SELECT id, title, start_date, end_date, visibility, travel_status, deleted_at
          FROM trips ORDER BY start_date DESC, id LIMIT 101
        `).all()
        return json({ trips: results.slice(0, 100), has_more: results.length > 100 })
      } catch {
        console.error('Failed to list trips in the admin Worker')
        return json({ error: 'service_unavailable' }, 503)
      }
    },
  } satisfies ExportedHandler<Env>
}

export default createAdminWorker()
