import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, relative, sep } from 'node:path'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { unstable_dev } from 'wrangler'
import { localConfig, openLocalD1, projectRoot } from './local-d1.mjs'
import { seedPhaseOne } from './seed-local-d1.mjs'
import { seedPreviewFixtures } from './preview-fixtures.mjs'

export const issuer = 'https://local-test-team.cloudflareaccess.com'
export const audience = 'local-admin-audience'
export const owner = 'owner@example.test'
const kid = 'local-test-key'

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

async function seedAccessFixtures(db) {
  await seedPhaseOne(db)
  await seedPreviewFixtures(db)
  await db.prepare("UPDATE trip_days SET cost_yen = 999555 WHERE id = 'demo-d1'").run()
}

export async function startAdminTestRuntime(prepare = seedAccessFixtures) {
  const root = join(projectRoot, '.wrangler', 'tests')
  await mkdir(root, { recursive: true })
  const state = await mkdtemp(join(root, 'admin-'))
  let admin
  let viewer
  async function stopWorkers() {
    await Promise.all([admin?.stop(), viewer?.stop()])
    admin = viewer = undefined
  }
  async function stop() {
    try { await stopWorkers() }
    finally { await rm(state, { recursive: true, force: true }) }
  }

  try {
    execFileSync(process.execPath, [
      join(projectRoot, 'node_modules/wrangler/bin/wrangler.js'),
      'd1', 'migrations', 'apply', 'DB', '--local', '--config', localConfig,
      '--persist-to', state, '--force',
    ], { cwd: projectRoot, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
    const local = await openLocalD1(state)
    try {
      await prepare(local.db)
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
    const adminReady = await admin.fetch(config.ADMIN_ORIGIN + '/api/admin/v1/trips', {
      headers: { 'Cf-Access-Jwt-Assertion': await token() }, signal: AbortSignal.timeout(15000),
    })
    await adminReady.text()
    if (!adminReady.ok) throw new Error(`Local admin startup failed: ${adminReady.status}`)
    viewer = await unstable_dev(join(projectRoot, 'worker/index.ts'), {
      ...options, port: 0, config: localConfig,
    })
    const viewerReady = await viewer.fetch('/api/v1/trips', { signal: AbortSignal.timeout(15000) })
    await viewerReady.text()
    if (!viewerReady.ok) throw new Error(`Local viewer startup failed: ${viewerReady.status}`)

    return { admin, viewer, config, token, wrongKey, now, stop, stopWorkers, openDb: () => openLocalD1(state) }
  } catch (error) {
    await stop()
    throw error
  }
}
