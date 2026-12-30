import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { test } from 'node:test'
import { readBackup } from '../worker/backup-format.ts'
import { startAdminTestRuntime } from './admin-test-runtime.mjs'
import { openLocalD1 } from './local-d1.mjs'
import { seedPreviewFixtures } from './preview-fixtures.mjs'
import { parseBackup, restoreBackup, verifyBackup } from './restore-backup.mjs'
import { seedPhaseOne } from './seed-local-d1.mjs'

const endpoint = '/api/admin/v1/export'
const snapshot = data => parseBackup(JSON.stringify(data))
function sealedSnapshot({ sha256: ignored, ...payload }) {
  return snapshot({ ...payload, sha256: createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex') })
}

test('backup through the authenticated Worker and restore into a fresh local D1', async t => {
  const runtime = await startAdminTestRuntime(async db => {
    await seedPhaseOne(db)
    await seedPreviewFixtures(db)
    await db.batch([
      db.prepare("INSERT INTO tags VALUES ('test-tag', '冬の旅')"),
      db.prepare("INSERT INTO trip_tags VALUES ('demo-night', 'test-tag')"),
      db.prepare("INSERT INTO trip_days (id, trip_id, position, cost_yen) VALUES ('deleted-day', 'hidden-deleted', 1, 0)"),
      db.prepare("UPDATE trip_days SET cost_yen = 0 WHERE id = 'demo-d1'"),
      db.prepare("UPDATE itinerary_items SET local_clocks = ?, publication_excluded = 1 WHERE id = 'demo-hidden-stop'")
        .bind('{"actual_arrival_at":{"time":"06:35","nextDay":true}}'),
    ])
  })
  t.after(runtime.stop)
  const origin = runtime.config.ADMIN_ORIGIN
  const owner = { 'Cf-Access-Jwt-Assertion': await runtime.token() }
  const request = (url, headers, method = 'GET', body) => runtime.admin.fetch(origin + url, { headers, method, body, signal: AbortSignal.timeout(12000) })
  let backup

  await t.test('blocks anonymous, non-owner, invalid and public requests; serves only a private JSON attachment', async () => {
    assert.equal((await request('/data')).status, 401)
    assert.equal((await request(endpoint)).status, 401)
    const other = { 'Cf-Access-Jwt-Assertion': await runtime.token({ email: 'other@example.test' }) }
    assert.equal((await request(endpoint, other)).status, 403)
    const invalid = { 'Cf-Access-Jwt-Assertion': await runtime.token({}, runtime.wrongKey) }
    assert.equal((await request(endpoint, invalid)).status, 401)
    assert.equal((await request(endpoint, owner, 'POST')).status, 405)
    assert.equal((await runtime.viewer.fetch(endpoint)).status, 404)
    assert.match(await (await request('/data', owner)).text(), /バックアップをダウンロード/)
    const response = await request(endpoint, owner)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^application\/json/)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.match(response.headers.get('content-disposition'), /^attachment; filename="travel-archive-backup-.+\.json"$/)
    const file = await response.text()
    assert.doesNotMatch(file, /ACCESS_AUD|ADMIN_EMAIL|local-test-key|owner@example\.test/)
    backup = parseBackup(file)
  })

  await t.test('retains relationships, privacy, metadata, stable IDs and unknown values', () => {
    const { tables } = backup
    assert.equal(backup.row_counts.trips, 10)
    assert.equal(tables.trips.find(row => row.id === 'hidden-deleted').deleted_at, '2027-01-01T00:00:00Z')
    assert.equal(tables.trip_days.find(row => row.id === 'deleted-day').date, null)
    assert.equal(tables.trip_days.find(row => row.id === 'deleted-day').cost_yen, 0)
    assert.equal(tables.trip_private_details.find(row => row.trip_id === 'demo-night').admin_note, 'LEAK_ADMIN_NOTE')
    assert.equal(tables.trip_covers.find(row => row.trip_id === 'demo-night').photo_id, 'demo-photo')
    assert.equal(tables.photos.find(row => row.id === 'demo-secret-photo').visibility, 'private')
    assert.deepEqual(tables.trip_tags.find(row => row.tag_id === 'test-tag'), { trip_id: 'demo-night', tag_id: 'test-tag' })
    const hidden = tables.itinerary_items.find(row => row.id === 'demo-hidden-stop')
    assert.equal(hidden.publication_excluded, 1)
    assert.equal(hidden.actual_arrival_at, null)
    assert.equal(JSON.parse(hidden.local_clocks).actual_arrival_at.time, '06:35')
    const rail = tables.itinerary_items.find(row => row.id === 'demo-rail')
    assert.notEqual(rail.planned_departure_at, rail.actual_departure_at)
    assert.equal(tables.leg_segments.find(row => row.id === 'demo-ride-2').position, 3)
  })

  await t.test('rejects broken JSON, incompatible versions, altered counts and unexpected keys', () => {
    assert.throws(() => parseBackup('{'), /JSON/)
    assert.throws(() => snapshot({ ...backup, schema_version: 99 }), /バージョン/)
    const changed = structuredClone(backup)
    changed.tables.trips.pop()
    assert.throws(() => snapshot(changed), /件数/)
    changed.tables.trips.push({ ...backup.tables.trips.at(-1), unexpected: true })
    assert.throws(() => snapshot(changed), /列の構造/)
    const damaged = structuredClone(backup)
    damaged.tables.trips[0].title += '✕'
    assert.throws(() => snapshot(damaged), /チェックサム/)
  })

  await t.test('round trips to a fresh database and rejects accidental re-import into that database', async () => {
    const restored = await verifyBackup(backup, { keep: true })
    t.after(() => rm(restored.directory, { recursive: true, force: true }))
    assert.deepEqual(restored.counts, backup.row_counts)
    const db = await openLocalD1(restored.directory)
    try {
      assert.deepEqual((await readBackup(db.db)).tables, backup.tables)
      assert.deepEqual((await db.db.prepare('PRAGMA foreign_key_check').all()).results, [])
      await assert.rejects(restoreBackup(db.db, backup), /空ではありません/)
      assert.deepEqual((await readBackup(db.db)).tables, backup.tables)
    } finally { await db.dispose() }
  })

  await t.test('rejects type errors, damaged clock data, duplicate IDs and broken foreign keys in local D1', async () => {
    const fresh = Object.fromEntries(Object.entries(backup.tables).map(([table, rows]) =>
      [table, ['prefectures', 'transport_modes'].includes(table) ? rows : []]))
    const empty = { ...backup, tables: fresh, row_counts: Object.fromEntries(Object.entries(fresh).map(([table, rows]) => [table, rows.length])) }
    const restored = await verifyBackup(empty, { keep: true })
    t.after(() => rm(restored.directory, { recursive: true, force: true }))
    const db = await openLocalD1(restored.directory)
    try {
      const wrongType = structuredClone(backup)
      wrongType.tables.trips[0].revision = '1'
      await assert.rejects(restoreBackup(db.db, wrongType), /列の型/)
      const clock = structuredClone(backup)
      clock.tables.itinerary_items[0].local_clocks = '{"actual_arrival_at":{"time":"61:12","nextDay":false}}'
      await assert.rejects(restoreBackup(db.db, clock), /詳細/)
      const dup = structuredClone(backup)
      dup.tables.trips.push(dup.tables.trips[0])
      dup.row_counts.trips++
      await assert.rejects(restoreBackup(db.db, sealedSnapshot(dup)), /整合性検査/)
      const missing = structuredClone(backup)
      missing.tables.trip_days[0].trip_id = 'missing-trip'
      await assert.rejects(restoreBackup(db.db, sealedSnapshot(missing)), /整合性検査/)
      assert.deepEqual((await readBackup(db.db)).row_counts, empty.row_counts)
    } finally { await db.dispose() }
  })

  await t.test('shows the consequences of deleting a referenced place and preserves the remaining leg', async () => {
    const page = await (await request('/trips/demo-night/days?day=demo-d1', owner)).text()
    const place = page.slice(page.indexOf('id="item-demo-stop"'), page.indexOf('id="item-demo-hidden-stop"'))
    assert.match(place, /写真の登録 2件/)
    assert.match(place, /カバー写真の指定も解除/)
    assert.match(place, /参照元の移動区間 1件/)
    assert.match(page, /削除対象<\/strong> 1日目 夜行の試験/)
    const headers = { ...owner, Origin: origin, 'Content-Type': 'application/json' }
    const fields = { op: 'item-delete', itemId: 'demo-stop', revision: backup.tables.trips.find(trip => trip.id === 'demo-night').revision }
    const path = '/api/admin/v1/trips/demo-night/itinerary'
    assert.equal((await request(path, headers, 'POST', JSON.stringify(fields))).status, 400)
    assert.equal((await request(path, headers, 'POST', JSON.stringify({ ...fields, confirm: true }))).status, 200)
    const after = parseBackup(await (await request(endpoint, owner)).text()).tables
    assert.equal(after.photos.some(photo => photo.item_id === 'demo-stop'), false)
    assert.equal(after.trip_covers.some(cover => cover.trip_id === 'demo-night'), false)
    const leg = after.leg_details.find(row => row.item_id === 'demo-rail')
    assert.equal(leg.origin_item_id, null)
    assert.equal(leg.origin_name, null)
    assert.equal(leg.origin_retained_name, '検証駅')
  })
})
