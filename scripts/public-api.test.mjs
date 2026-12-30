import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { unstable_dev } from 'wrangler'
import { localConfig, openLocalD1, projectRoot } from './local-d1.mjs'
import { seedPhaseOne } from './seed-local-d1.mjs'
import { seedPreviewFixtures } from './preview-fixtures.mjs'

const path = '/api/v1/trips'
const fixtureTrip = path + '/demo-night'

test('Phase 2-B on a local Worker and isolated D1', async t => {
  const root = join(projectRoot, '.wrangler', 'tests')
  await mkdir(root, { recursive: true })
  const state = await mkdtemp(join(root, 'phase-2b-'))
  let worker
  let local
  t.after(async () => {
    await local?.dispose()
    await worker?.stop()
    await rm(state, { recursive: true, force: true })
  })
  execFileSync(process.execPath, [
    join(projectRoot, 'node_modules/wrangler/bin/wrangler.js'),
    'd1', 'migrations', 'apply', 'DB', '--local', '--config', localConfig,
    '--persist-to', state, '--force',
  ], { cwd: projectRoot, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })

  worker = await unstable_dev(join(projectRoot, 'worker/index.ts'), {
    config: localConfig, local: true, ip: '127.0.0.1', port: 0, inspect: false,
    persist: true, persistTo: state, experimental: { disableExperimentalWarning: true },
  })
  const get = async (route, status = 200, options) => {
    const response = await worker.fetch(route, options)
    assert.equal(response.status, status)
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    assert.match(response.headers.get('Content-Type'), /^application\/json/)
    return response.json()
  }

  await t.test('empty D1 and the four Phase 1 drafts return an empty public list', async () => {
    assert.deepEqual(await get(path), { trips: [] })
    local = await openLocalD1(state)
    await seedPhaseOne(local.db)
    assert.deepEqual(await get(path), { trips: [] })
    assert.deepEqual(await get(path + '/hokuriku', 404), { error: 'not_found' })
    assert.equal(await local.db.prepare("SELECT COUNT(*) AS n FROM trips WHERE visibility = 'draft'").first('n'), 4)
    await seedPreviewFixtures(local.db)
  })

  await t.test('list contains only published trips and search text from published places', async () => {
    const { trips } = await get(path + '?visibility=private')
    assert.deepEqual(trips.map(({ trip }) => trip.id), ['demo-night', 'demo-drive', 'demo-plan'])
    assert.match(trips[0].searchText, /検証駅/)
    assert.equal(trips[0].dayCount, 2)
    assert.equal(trips[1].cover, undefined)
    assert.equal(trips[2].trip.start_date, null)
    assert.doesNotMatch(JSON.stringify(trips), /LEAK_|hidden-|北海道/)
    assert.deepEqual(trips.filter(({ trip }) => trip.status === 'recorded' && trip.travel_status === 'completed')
      .map(({ trip }) => [trip.prefectures, trip.distance_km]), [[['岐阜県'], 12.3]])
  })

  await t.test('detail preserves visible itinerary, planned versus actual times and transfers', async () => {
    const trip = await get(fixtureTrip)
    assert.deepEqual(trip.trip.modes, ['rail', 'bus', 'ship', 'car', 'walk', 'flight'])
    assert.deepEqual(trip.days.map(({ day }) => day.day_number), [1, 2])
    assert.equal(trip.days[1].day.date, null)
    assert.deepEqual(trip.days[0].items.map(item => item.type), ['place', 'leg'])
    const [place, leg] = trip.days[0].items
    assert.equal(place.detail.actual_arrival_at, '2027-02-10T12:30:00Z')
    assert.equal(place.detail.planned_arrival_at, undefined)
    assert.equal(place.detail.map_url, 'https://example.com/map')
    assert.deepEqual(place.photos, [{ storage_key: 'images/ama-harashi.webp', caption: '検証用のデモ画像', alt: '', demo: true }])
    assert.deepEqual(trip.cover, place.photos[0])
    assert.equal(leg.origin, '検証駅')
    assert.equal(leg.destination, undefined)
    assert.deepEqual(leg.detail.waypoints, ['検証経由地'])
    assert.deepEqual(leg.detail.mode_details, [{ label: '路線', value: '検証夜行線' }])
    assert.deepEqual(leg.detail.segments.map(segment => segment.operator), ['検証鉄道A', '検証鉄道B'])
    assert.equal(leg.detail.planned_arrival_at, '2027-02-10T16:45:00Z')
    assert.equal(leg.detail.actual_arrival_at, '2027-02-10T17:00:00Z')
    assert.doesNotMatch(JSON.stringify(trip), /LEAK_|999111|999222|999333|999444|fare_yen|cost_yen|place_ref|deleted_at|r2/)
  })

  await t.test('unknown and undisclosed records or write methods cannot be accessed', async () => {
    for (const id of ['hidden-draft', 'hidden-private', 'hidden-deleted', 'made-up']) {
      assert.deepEqual(await get(path + '/' + id, 404), { error: 'not_found' })
    }
    assert.deepEqual(await get('/api/admin/v1/export', 404), { error: 'not_found' })
    assert.deepEqual(await get(fixtureTrip, 405, { method: 'PATCH' }), { error: 'method_not_allowed' })
  })

  await t.test('changing public visibility removes the record immediately', async () => {
    await local.db.prepare("UPDATE trips SET visibility = 'private' WHERE id = 'demo-night'").run()
    assert.deepEqual(await get(fixtureTrip, 404), { error: 'not_found' })
    const { trips } = await get(path)
    assert.deepEqual(trips.map(({ trip }) => trip.id), ['demo-drive', 'demo-plan'])
    assert.doesNotMatch(JSON.stringify(trips), /検証駅|検証用のデモ画像/)
  })

  await t.test('branch build does not contain either seed dataset', async () => {
    const names = await readdir(join(projectRoot, 'dist'), { recursive: true })
    assert.ok(!names.some(name => /fixture|sample\.json|\.sqlite|\.db$/.test(name)))
    for (const name of names.filter(name => /\.(js|html|css|json)$/.test(name))) {
      const output = await readFile(join(projectRoot, 'dist', name), 'utf8')
      assert.doesNotMatch(output, /岐阜一人旅|山中温泉旅行|ホテル〇〇|hokuriku-1|夜行と乗り換えの検証旅行|LEAK_/)
    }
  })

  await t.test('database errors return a generic non-cacheable JSON response', async () => {
    await local.db.prepare('DROP VIEW published_trip_ids').run()
    assert.deepEqual(await get(path, 503), { error: 'service_unavailable' })
  })
})
