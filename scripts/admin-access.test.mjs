import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accessPolicy } from '../worker/access.ts'
import { startAdminTestRuntime, owner } from './admin-test-runtime.mjs'

const indexPath = '/api/admin/v1/trips'
const sessionPath = '/api/admin/v1/session'
const header = 'Cf-Access-Jwt-Assertion'

test('admin Worker using local D1 and signed test credentials', async t => {
  const { admin, viewer, config, token, wrongKey, now, stop } = await startAdminTestRuntime()
  t.after(stop)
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
    assert.match(await html.text(), /旅行一覧/)
    const days = await fetchAdmin('/trips/hokuriku/days', valid)
    assert.equal(days.status, 200)
    assert.match(await days.text(), /2-Eで追加予定/)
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
    const deleted = await fetchAdmin(indexPath + '?state=deleted', valid)
    assert.ok((await deleted.json()).trips.some(trip => trip.id === 'hidden-deleted' && trip.deleted_at))
    assert.doesNotMatch(JSON.stringify(trips), /LEAK_COMPANION|LEAK_ADMIN_NOTE|999111/)
    await expectDenial(indexPath, valid, 405, { method: 'DELETE' })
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
    const response = await admin.fetch('https://preview-travel-admin.workers.dev' + indexPath, {
      headers: { [header]: valid },
    })
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    for (const change of [{ ACCESS_AUD: '' }, { ACCESS_ISSUER: 'https://not-cloudflare.example.test' }, { ADMIN_EMAIL: '' }, { ADMIN_ORIGIN: '' }]) {
      assert.equal(accessPolicy({ ...config, ...change }), undefined)
    }
  })
  const origin = config.ADMIN_ORIGIN
  const mutation = (path, method, data, assertion = valid, requestOrigin = origin) =>
    fetchAdmin(path, assertion, {
      method, headers: { 'Content-Type': 'application/json', Origin: requestOrigin },
      body: JSON.stringify(data),
    })

  await t.test('write routes reject unauthenticated requests and cross-origin submissions', async () => {
    for (const [path, method] of [
      [indexPath, 'POST'], [indexPath + '/hokuriku', 'PUT'], [indexPath + '/hokuriku/delete', 'POST'],
      [indexPath + '/hidden-deleted/restore', 'POST'], [indexPath + '/hokuriku/publish', 'POST'],
    ]) assert.equal((await mutation(path, method, {}, '', origin)).status, 401)
    const crossOrigin = await mutation(indexPath, 'POST', { title: '拒否される旅行' }, valid, 'https://other.example.test')
    assert.equal(crossOrigin.status, 403)
    assert.equal((await crossOrigin.json()).error, 'invalid_origin')
    assert.equal((await fetchAdmin(indexPath, valid, { method: 'POST' })).status, 403)
    assert.equal((await fetchAdmin(indexPath, valid, {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'title=Rejected',
    })).status, 415)
    for (const asset of ['/assets/admin.css', '/assets/admin.js', '/assets/preview/ama-harashi.webp']) {
      assert.equal((await fetchAdmin(asset)).status, 401)
      const authorized = await fetchAdmin(asset, valid)
      assert.equal(authorized.status, 200)
      assert.equal(authorized.headers.get('cache-control'), 'private, no-store')
    }
  })

  await t.test('creates a draft with unknown dates and edits all travel fields atomically', async () => {
    const created = await mutation(indexPath, 'POST', { title: '管理APIの試験旅行', visibility: 'private' })
    assert.equal(created.status, 201)
    const { id, revision } = await created.json()
    const route = indexPath + '/' + id
    const initial = await (await fetchAdmin(route, valid)).json()
    assert.equal(initial.start_date, null)
    assert.equal(initial.end_date, null)
    assert.equal(initial.visibility, 'draft')
    assert.equal((await viewer.fetch('/api/v1/trips/' + id)).status, 404)
    for (const data of [
      { title: ' ' }, { title: '試験', start_precision: 'day', start_date: '2027-02-29' },
      { title: '試験', start_precision: 'year', start_date: '2028', end_precision: 'month', end_date: '2027-02' },
      { title: '試験', modes: ['alien'] }, { title: '試験', prefectures: ['99'] }, { title: '試験', cost_yen: '-1' },
    ]) assert.equal((await mutation(route, 'PUT', { ...data, revision })).status, 400)

    const changes = {
      title: '更新した架空旅行', start_date: '2028', start_precision: 'year',
      end_date: '2028-07', end_precision: 'month', region: '北陸', summary: '公開できる概要', travel_status: 'planned',
      prefectures: ['16', '17'], modes: ['rail', 'bus', 'ship'], tags: '山、海, 山', distance_km: '12.345',
      cost_yen: '0', companions: 'PRIVATE_COMPANION', admin_note: 'PRIVATE_ADMIN_NOTE', visibility: 'private',
    }
    const edits = await Promise.all([
      mutation(route, 'PUT', { ...changes, revision }),
      mutation(route, 'PUT', { ...changes, revision, tags: '競合タグ', prefectures: ['01'] }),
    ])
    assert.deepEqual(edits.map(response => response.status).sort(), [200, 409])
    const winner = edits[0].status === 200 ? changes : { ...changes, tags: '競合タグ', prefectures: ['01'] }
    const saved = await (await fetchAdmin(route, valid)).json()
    assert.equal(saved.revision, revision + 1)
    assert.equal(saved.start_date, '2028')
    assert.equal(saved.end_date, '2028-07')
    assert.deepEqual(saved.prefectures, winner.prefectures)
    assert.deepEqual(saved.modes, changes.modes)
    assert.deepEqual(saved.tags, winner.tags === '競合タグ' ? ['競合タグ'] : ['山', '海'])
    assert.equal(saved.distance_m, 12345)
    assert.equal(saved.cost_yen, 0)
    assert.equal(saved.admin_note, 'PRIVATE_ADMIN_NOTE')

    const results = await (await fetchAdmin(indexPath + '?q=' + encodeURIComponent('架空旅行') + '&year=2028&state=private&travel=planned', valid)).json()
    assert.deepEqual(results.trips.map(trip => trip.id), [id])
    assert.equal(results.counts.total, 10)
    assert.equal(results.counts.deleted, 1)
    const preview = await fetchAdmin('/trips/' + id + '/preview', valid)
    assert.equal(preview.status, 200)
    const previewHtml = await preview.text()
    assert.match(previewHtml, /公開できる概要/)
    assert.match(previewHtml, /これは予定の旅行です/)
    assert.doesNotMatch(previewHtml, /PRIVATE_COMPANION|PRIVATE_ADMIN_NOTE/)
    assert.equal((await mutation(route + '/publish', 'POST', { revision: saved.revision })).status, 400)
    assert.equal((await mutation(route + '/publish', 'POST', { revision: saved.revision, confirmPublic: true })).status, 400)
    assert.equal((await mutation(route + '/publish', 'POST', { revision, confirmPublic: true, confirmPlanned: true })).status, 409)
    const published = await mutation(route + '/publish', 'POST', { revision: saved.revision, confirmPublic: true, confirmPlanned: true })
    assert.equal(published.status, 200)
    const publicResponse = await viewer.fetch('/api/v1/trips/' + id)
    assert.equal(publicResponse.status, 200)
    const publicBody = await publicResponse.text()
    assert.match(publicBody, /公開できる概要/)
    assert.doesNotMatch(publicBody, /PRIVATE_|cost_yen|admin_note|companions/)

    const liveRevision = (await published.json()).revision
    const edited = await mutation(route, 'PUT', { ...changes, visibility: 'draft', revision: liveRevision })
    assert.equal(edited.status, 200)
    assert.equal((await viewer.fetch('/api/v1/trips/' + id)).status, 404)
    assert.equal((await mutation(route + '/delete', 'POST', { revision: liveRevision + 1 })).status, 400)
    const removed = await mutation(route + '/delete', 'POST', { revision: liveRevision + 1, confirmDelete: true })
    assert.equal(removed.status, 200)
    const trash = await (await fetchAdmin(indexPath + '?state=deleted', valid)).json()
    assert.ok(trash.trips.some(trip => trip.id === id && trip.deleted_at))
    assert.equal((await mutation(route, 'PUT', { ...changes, revision: liveRevision + 2 })).status, 409)
    assert.equal((await mutation(route + '/restore', 'POST', { revision: liveRevision + 2 })).status, 200)
    const restored = await (await fetchAdmin(route, valid)).json()
    assert.equal(restored.visibility, 'draft')
    assert.equal(restored.deleted_at, null)
    assert.deepEqual(restored.prefectures, changes.prefectures)
    assert.equal((await viewer.fetch('/api/v1/trips/' + id)).status, 404)
  })

  await t.test('the preview of a newly hidden trip retains public children without leaking private ones', async () => {
    const path = indexPath + '/demo-night'
    const trip = await (await fetchAdmin(path, valid)).json()
    const save = await mutation(path, 'PUT', {
      title: trip.title, summary: trip.summary, start_date: trip.start_date, start_precision: trip.start_precision,
      visibility: 'draft', revision: trip.revision,
    })
    assert.equal(save.status, 200)
    assert.equal((await viewer.fetch('/api/v1/trips/demo-night')).status, 404)
    const preview = await fetchAdmin('/trips/demo-night/preview', valid)
    assert.equal(preview.status, 200)
    const html = await preview.text()
    assert.match(html, /検証鉄道A/)
    assert.match(html, /検証経由地/)
    assert.doesNotMatch(html, /LEAK_|999111|999555|cost_yen|fare_yen/)
  })

})
