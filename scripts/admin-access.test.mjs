import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { unstable_dev } from 'wrangler'
import { localConfig, openLocalD1, projectRoot } from './local-d1.mjs'
import { seedPhaseOne } from './seed-local-d1.mjs'
import { seedPreviewFixtures } from './preview-fixtures.mjs'
import { accessVerifier } from '../worker/access.ts'
import { createAdminWorker } from '../worker/admin.ts'

const issuer = 'https://local-test-team.cloudflareaccess.com'
const audience = 'local-admin-audience'
const owner = 'owner@example.test'
const kid = 'local-test-key'
const indexPath = '/api/admin/v1/trips'
const sessionPath = '/api/admin/v1/session'
const header = 'Cf-Access-Jwt-Assertion'

// Wrangler does not know the eventual origin when started on port zero.
async function allocatePort() {
  const server = createServer()
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(error => error ? reject(error) : resolve(port))
    })
  })
}

test('Phase 2-C admin Worker using local D1 and signed test credentials', async t => {
  const root = join(projectRoot, '.wrangler', 'tests')
  await mkdir(root, { recursive: true })
  const state = await mkdtemp(join(root, 'phase-2c-'))
  let admin
  let viewer
  t.after(async () => {
    await Promise.all([admin?.stop(), viewer?.stop()])
    await rm(state, { recursive: true, force: true })
  })

  execFileSync(process.execPath, [
    join(projectRoot, 'node_modules/wrangler/bin/wrangler.js'),
    'd1', 'migrations', 'apply', 'DB', '--local', '--config', localConfig,
    '--persist-to', state, '--force',
  ], { cwd: projectRoot, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
  const local = await openLocalD1(state)
  try {
    await seedPhaseOne(local.db)
    await seedPreviewFixtures(local.db)
    await local.db.prepare("UPDATE trip_days SET cost_yen = 999555 WHERE id = 'demo-d1'").run()
  } finally {
    await local.dispose()
  }

  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true })
  const wrongKey = (await generateKeyPair('RS256')).privateKey
  const jwks = { keys: [{ ...await exportJWK(publicKey), kid, alg: 'RS256', use: 'sig' }] }
  const now = Math.floor(Date.now() / 1000)
  async function token(overrides = {}, key = privateKey) {
    return new SignJWT({
      type: 'app', email: owner, sub: 'fixture-owner',
      iss: issuer, aud: [audience], iat: now, nbf: now - 1, exp: now + 300, ...overrides,
    }).setProtectedHeader({ alg: 'RS256', kid }).sign(key)
  }

  const options = {
    local: true, ip: '127.0.0.1', inspect: false, persist: true, persistTo: state,
    experimental: { disableExperimentalWarning: true, watch: false },
  }
  // Inject only the public JWK into an ignored, ephemeral test entry point.
  // The actual Worker entry point always obtains keys from the configured Access issuer.
  const path = relative(state, join(projectRoot, 'worker')).split(sep).join('/')
  const testEntry = join(state, 'test-admin.ts')
  await writeFile(testEntry, `import { createLocalJWKSet } from 'jose'
import { accessVerifier } from ${JSON.stringify(path + '/access.ts')}
import { createAdminWorker } from ${JSON.stringify(path + '/admin.ts')}
export default createAdminWorker(accessVerifier(() => createLocalJWKSet(${JSON.stringify(jwks)})))
`)
  const port = await allocatePort()
  const config = {
    ADMIN_ORIGIN: `http://127.0.0.1:${port}`, ACCESS_ISSUER: issuer, ACCESS_AUD: audience, ADMIN_EMAIL: owner,
  }
  admin = await unstable_dev(testEntry, {
    ...options, port, config: join(projectRoot, 'wrangler.local-admin.jsonc'), vars: config,
  })
  viewer = await unstable_dev(join(projectRoot, 'worker/index.ts'), {
    ...options, port: 0, config: localConfig,
  })

  const valid = await token()
  function fetchAdmin(path, assertion, init = {}) {
    return admin.fetch(config.ADMIN_ORIGIN + path, {
      ...init,
      headers: { ...init.headers, ...(assertion ? { [header]: assertion } : {}) },
    })
  }
  async function expectDenial(path, assertion, status, init) {
    const response = await fetchAdmin(path, assertion, init)
    assert.equal(response.status, status)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    const data = await response.json()
    assert.deepEqual(Object.keys(data), ['error'])
  }

  await t.test('the admin HTML and API reject missing authentication', async () => {
    for (const path of ['/', indexPath, sessionPath]) await expectDenial(path, undefined, 401)
    await expectDenial(indexPath, undefined, 401, {
      headers: { 'Cf-Access-Authenticated-User-Email': owner, Cookie: `CF_Authorization=${valid}` },
    })
  })

  await t.test('valid credentials for a different email are denied', async () => {
    await expectDenial(indexPath, await token({ email: 'other@example.test' }), 403)
  })

  await t.test('wrong signatures, expired and invalid claims are denied', async () => {
    const invalid = [
      'invalid-token',
      await token({}, wrongKey),
      await token({ exp: now - 60, iat: now - 120 }),
      await token({ nbf: now + 60 }),
      await token({ iss: 'https://different-test-team.cloudflareaccess.com' }),
      await token({ aud: ['public-site-test-audience'] }),
      await token({ type: 'other' }),
      await token({ exp: undefined }),
      await token({ email: undefined }),
    ]
    for (const assertion of invalid) await expectDenial(indexPath, assertion, 401)
  })

  await t.test('owner can access the admin site and list drafts without caching or mutations', async () => {
    const html = await fetchAdmin('/', valid)
    assert.equal(html.status, 200)
    assert.match(await html.text(), /管理者として認証/)
    assert.equal(html.headers.get('Cache-Control'), 'private, no-store')
    assert.match(html.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/)
    const session = await fetchAdmin(sessionPath, valid)
    assert.deepEqual(await session.json(), { authenticated: true })
    assert.equal(session.headers.get('Cache-Control'), 'private, no-store')
    const response = await fetchAdmin(indexPath, valid)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    const { trips } = await response.json()
    assert.ok(trips.some(trip => trip.id === 'hokuriku' && trip.visibility === 'draft'))
    assert.ok(trips.some(trip => trip.id === 'hidden-deleted' && trip.deleted_at))
    assert.doesNotMatch(JSON.stringify(trips), /LEAK_COMPANION|LEAK_ADMIN_NOTE|999111/)
    await expectDenial(indexPath, valid, 405, { method: 'POST' })
  })

  await t.test('the shared database does not grant the public Worker access to admin routes or private data', async () => {
    const response = await viewer.fetch('/api/v1/trips')
    const { trips } = await response.json()
    assert.deepEqual(trips.map(({ trip }) => trip.id), ['demo-night', 'demo-drive', 'demo-plan'])
    const detail = await viewer.fetch('/api/v1/trips/demo-night')
    assert.doesNotMatch(await detail.text(), /LEAK_|999111|999222|999333|999444|999555|cost_yen|fare_yen/)
    const adminOnViewer = await viewer.fetch(indexPath, { headers: { [header]: valid } })
    assert.equal(adminOnViewer.status, 404)
    assert.equal((await viewer.fetch('/api/v1/trips/hokuriku')).status, 404)
  })

  await t.test('alternate origins and absent or invalid server configuration fail closed', async () => {
    const worker = createAdminWorker(accessVerifier(() => createLocalJWKSet(jwks)))
    // The binding should not be touched at all, for example by an alternate preview hostname.
    const DB = { prepare() { throw new Error('Unexpected DB access') } }
    const request = new Request('https://preview-travel-admin.workers.dev' + indexPath, { headers: { [header]: valid } })
    assert.equal((await worker.fetch(request, { ...config, DB })).status, 404)
    const exact = new Request(config.ADMIN_ORIGIN + indexPath, { headers: { [header]: valid } })
    for (const change of [{ ACCESS_AUD: '' }, { ACCESS_ISSUER: 'https://not-cloudflare.example.test' }, { ADMIN_EMAIL: '' }, { ADMIN_ORIGIN: '' }]) {
      const response = await worker.fetch(exact, { ...config, ...change, DB })
      assert.equal(response.status, 503)
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    }
  })
})
