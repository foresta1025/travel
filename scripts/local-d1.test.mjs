import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { localConfig, openLocalD1, projectRoot } from './local-d1.mjs'
import { seedPhaseOne } from './seed-local-d1.mjs'

test('Phase 2-A on the local D1 runtime', async t => {
  const testRoot = join(projectRoot, '.wrangler', 'tests')
  await mkdir(testRoot, { recursive: true })
  const state = await mkdtemp(join(testRoot, 'phase-2a-'))
  let dispose
  t.after(async () => {
    try {
      await dispose?.()
    } finally {
      await rm(state, { recursive: true, force: true })
    }
  })

  function migrate() {
    execFileSync(process.execPath, [
      join(projectRoot, 'node_modules/wrangler/bin/wrangler.js'),
      'd1', 'migrations', 'apply', 'DB', '--local', '--config', localConfig,
      '--persist-to', state, '--force',
    ], { cwd: projectRoot, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
  }

  migrate()
  const local = await openLocalD1(state)
  const { db } = local
  dispose = local.dispose
  const sql = (query, ...params) => db.prepare(query).bind(...params)
  const rows = async (query, ...params) => (await sql(query, ...params).all()).results
  const run = (query, ...params) => sql(query, ...params).run()

  await t.test('retains all four Phase 1 trips as drafts, with stable child IDs', async () => {
    assert.equal(await seedPhaseOne(db), true)
    assert.deepEqual(await rows('SELECT id FROM trips ORDER BY id'), [
      { id: 'gifu' }, { id: 'hokuriku' }, { id: 'nanki' }, { id: 'yamanaka' },
    ])
    assert.equal(await sql("SELECT COUNT(*) AS n FROM trips WHERE visibility = 'draft'").first('n'), 4)
    for (const [query, expected] of [
      ['SELECT COUNT(*) AS n FROM trip_days', 4],
      ['SELECT COUNT(*) AS n FROM itinerary_items', 16],
      ['SELECT COUNT(*) AS n FROM place_details', 10],
      ['SELECT COUNT(*) AS n FROM leg_details', 6],
      ['SELECT COUNT(*) AS n FROM photos', 3],
      ['SELECT COUNT(*) AS n FROM trip_covers', 3],
    ]) assert.equal(await sql(query).first('n'), expected)
    assert.deepEqual(await rows('SELECT id FROM published_trip_ids'), [])
    assert.equal(await sql("SELECT distance_m FROM trips WHERE id = 'gifu'").first('distance_m'), 558800)
    assert.equal(await sql("SELECT actual_departure_at FROM itinerary_items WHERE id = 'hokuriku-1-train'").first('actual_departure_at'), null)
    assert.equal(await sql("SELECT planned_departure_at FROM itinerary_items WHERE id = 'hokuriku-1-train'").first('planned_departure_at'), '2027-01-16T02:10:00Z')
    await run("UPDATE trips SET summary = '開発用に編集' WHERE id = 'gifu'")
    assert.equal(await seedPhaseOne(db), false)
    assert.equal(await sql("SELECT summary FROM trips WHERE id = 'gifu'").first('summary'), '開発用に編集')
  })

  await t.test('accepts partial or unknown dates and times without inventing values', async () => {
    await run("INSERT INTO trips (id, title) VALUES ('test-trip', 'テスト旅行')")
    await run("INSERT INTO trip_days (id, trip_id, position) VALUES ('test-day', 'test-trip', 1)")
    await db.batch([
      sql("INSERT INTO itinerary_items (id, trip_id, day_id, kind, position) VALUES ('stop-a', 'test-trip', 'test-day', 'place', 1)"),
      sql("INSERT INTO place_details (item_id, trip_id, name, cost_yen) VALUES ('stop-a', 'test-trip', '試験駅', 0)"),
    ])
    assert.deepEqual(await rows("SELECT start_date, end_date, visibility FROM trips WHERE id = 'test-trip'"),
      [{ start_date: null, end_date: null, visibility: 'draft' }])
    assert.deepEqual(await rows("SELECT actual_arrival_at, planned_arrival_at FROM itinerary_items WHERE id = 'stop-a'"),
      [{ actual_arrival_at: null, planned_arrival_at: null }])
    assert.equal(await sql("SELECT cost_yen FROM place_details WHERE item_id = 'stop-a'").first('cost_yen'), 0)
    assert.deepEqual(await rows("SELECT start_date, start_precision FROM trips WHERE id = 'gifu'"),
      [{ start_date: '2026-10', start_precision: 'month' }])
    await assert.rejects(run("UPDATE trips SET start_date = '2027-02-29', start_precision = 'day' WHERE id = 'test-trip'"), /CHECK/)
    await assert.rejects(run("UPDATE trips SET start_date = '2027' WHERE id = 'test-trip'"), /CHECK/)
    await assert.rejects(run("UPDATE trips SET start_date = '2027-12', start_precision = 'month', end_date = '2027-01', end_precision = 'month' WHERE id = 'test-trip'"), /CHECK/)
    await run("UPDATE trips SET start_date = '2027', start_precision = 'year', end_date = '2027-01', end_precision = 'month' WHERE id = 'test-trip'")
  })

  await t.test('keeps multiple prefectures and independent visits to the same place', async () => {
    await db.batch([
      sql("INSERT INTO trip_prefectures VALUES ('test-trip', '16', 1), ('test-trip', '17', 2)"),
      sql("INSERT INTO itinerary_items (id, trip_id, day_id, kind, position) VALUES ('stop-b', 'test-trip', 'test-day', 'place', 2)"),
      sql("INSERT INTO place_details (item_id, trip_id, name) VALUES ('stop-b', 'test-trip', '試験駅')"),
    ])
    assert.deepEqual(await rows("SELECT prefecture_code FROM trip_prefectures WHERE trip_id = 'test-trip' ORDER BY position"),
      [{ prefecture_code: '16' }, { prefecture_code: '17' }])
    assert.deepEqual(await rows("SELECT item_id FROM place_details WHERE trip_id = 'test-trip' AND name = '試験駅' ORDER BY item_id"),
      [{ item_id: 'stop-a' }, { item_id: 'stop-b' }])
    await assert.rejects(run("INSERT INTO trip_prefectures VALUES ('test-trip', '99', 3)"), /FOREIGN KEY/)
    await assert.rejects(run("INSERT INTO trip_prefectures VALUES ('test-trip', '16', 3)"), /UNIQUE/)
  })

  await t.test('stores planned and actual overnight travel and ordered changes of operator', async () => {
    await db.batch([
      sql(`INSERT INTO itinerary_items (
        id, trip_id, day_id, kind, position, planned_departure_at, planned_arrival_at, actual_departure_at, actual_arrival_at
      ) VALUES ('night-leg', 'test-trip', 'test-day', 'leg', 3, ?, ?, ?, ?)`,
      '2027-05-04T14:00:00Z', '2027-05-05T00:00:00Z', '2027-05-04T14:20:00Z', '2027-05-05T00:10:00Z'),
      sql(`INSERT INTO leg_details (
        item_id, trip_id, mode, origin_item_id, destination_name, segments_complete, distance_m, fare_yen
      ) VALUES ('night-leg', 'test-trip', 'rail', 'stop-a', '未登録駅', 1, 200000, 0)`),
      sql(`INSERT INTO leg_segments (
        id, leg_id, position, operator, route, destination_name, actual_departure_at, actual_arrival_at, distance_m, fare_yen
      ) VALUES ('ride-a', 'night-leg', 1, '事業者A', '夜行線', '乗換駅', ?, ?, 120000, 2000)`,
      '2027-05-04T14:20:00Z', '2027-05-04T18:10:00Z'),
      sql(`INSERT INTO leg_segments (
        id, leg_id, position, operator, route, origin_name, actual_departure_at, actual_arrival_at, distance_m, fare_yen
      ) VALUES ('ride-b', 'night-leg', 2, '事業者B', '接続線', '乗換駅', ?, ?, 80000, 3000)`,
      '2027-05-04T20:00:00Z', '2027-05-05T00:10:00Z'),
    ])
    assert.deepEqual(await rows("SELECT operator, route FROM leg_segments WHERE leg_id = 'night-leg' ORDER BY position"),
      [{ operator: '事業者A', route: '夜行線' }, { operator: '事業者B', route: '接続線' }])
    await assert.rejects(run("UPDATE itinerary_items SET actual_arrival_at = '2027-05-04T00:00:00Z' WHERE id = 'night-leg'"), /CHECK/)
    await assert.rejects(run("UPDATE itinerary_items SET actual_arrival_at = '2027-06-31T00:00:00Z' WHERE id = 'night-leg'"), /CHECK/)
    // Clock time crosses midnight in Japan even if both instants share a UTC date.
    await run("UPDATE itinerary_items SET actual_arrival_at = '2027-05-04T21:00:00Z' WHERE id = 'night-leg'")
    assert.equal(await sql("SELECT actual_arrival_at FROM itinerary_items WHERE id = 'night-leg'").first('actual_arrival_at'), '2027-05-04T21:00:00Z')
    await run("UPDATE itinerary_items SET actual_arrival_at = '2027-05-05T00:10:00Z' WHERE id = 'night-leg'")
  })

  await t.test('uses one measurement per leg and preserves unknown or zero values', async () => {
    const metrics = () => sql(`SELECT distance_m, fare_yen, planned_elapsed_seconds, actual_elapsed_seconds
      FROM leg_metrics WHERE item_id = 'night-leg'`).first()
    assert.deepEqual(await metrics(), { distance_m: 200000, fare_yen: 0, planned_elapsed_seconds: 36000, actual_elapsed_seconds: 35400 })
    await run("UPDATE leg_details SET distance_m = NULL, fare_yen = NULL WHERE item_id = 'night-leg'")
    await run("UPDATE itinerary_items SET actual_arrival_at = NULL, actual_departure_at = NULL WHERE id = 'night-leg'")
    assert.deepEqual(await metrics(), { distance_m: 200000, fare_yen: 5000, planned_elapsed_seconds: 36000, actual_elapsed_seconds: 35400 })
    await run("UPDATE leg_segments SET fare_yen = NULL WHERE id = 'ride-a'")
    assert.equal((await metrics()).fare_yen, null)
    await run("UPDATE leg_details SET segments_complete = 0 WHERE item_id = 'night-leg'")
    assert.deepEqual(await metrics(), { distance_m: null, fare_yen: null, planned_elapsed_seconds: 36000, actual_elapsed_seconds: null })
  })

  await t.test('handles an overnight bus, ferry and flight with the same date model', async () => {
    await db.batch([
      sql("INSERT INTO trips (id, title) VALUES ('overnight', '夜行のテスト')"),
      sql("INSERT INTO trip_days (id, trip_id, position, date) VALUES ('overnight-1', 'overnight', 1, '2027-05-04')"),
      ...['bus', 'ship', 'flight'].flatMap((mode, index) => [
        sql(`INSERT INTO itinerary_items (
          id, trip_id, day_id, kind, position, actual_departure_at, actual_arrival_at
        ) VALUES (?, 'overnight', 'overnight-1', 'leg', ?, '2027-05-04T14:00:00Z', '2027-05-05T00:00:00Z')`, mode, index + 1),
        sql("INSERT INTO leg_details (item_id, trip_id, mode) VALUES (?, 'overnight', ?)", mode, mode),
      ]),
    ])
    assert.deepEqual(await rows("SELECT item_id, actual_elapsed_seconds FROM leg_metrics WHERE trip_id = 'overnight' ORDER BY item_id"), [
      { item_id: 'bus', actual_elapsed_seconds: 36000 },
      { item_id: 'flight', actual_elapsed_seconds: 36000 },
      { item_id: 'ship', actual_elapsed_seconds: 36000 },
    ])
  })

  await t.test('reorders days and itinerary independently of recorded dates or times', async () => {
    await run("INSERT INTO trip_days (id, trip_id, position, date) VALUES ('test-day-2', 'test-trip', 2, '2027-05-04')")
    await assert.rejects(run("UPDATE trip_days SET position = 1 WHERE id = 'test-day-2'"), /UNIQUE/)
    await db.batch([
      sql("UPDATE trip_days SET position = position + 2 WHERE trip_id = 'test-trip'"),
      sql("UPDATE trip_days SET position = CASE id WHEN 'test-day-2' THEN 1 ELSE 2 END WHERE trip_id = 'test-trip'"),
      sql("UPDATE itinerary_items SET position = position + 3 WHERE day_id = 'test-day'"),
      sql("UPDATE itinerary_items SET position = CASE id WHEN 'stop-b' THEN 1 WHEN 'night-leg' THEN 2 ELSE 3 END WHERE day_id = 'test-day'"),
    ])
    assert.deepEqual(await rows("SELECT id FROM trip_days WHERE trip_id = 'test-trip' ORDER BY position"),
      [{ id: 'test-day-2' }, { id: 'test-day' }])
    assert.deepEqual(await rows("SELECT id FROM itinerary_items WHERE day_id = 'test-day' ORDER BY position"),
      [{ id: 'stop-b' }, { id: 'night-leg' }, { id: 'stop-a' }])
  })

  await t.test('rejects cross-trip links and rolls back incomplete or wrong item subtypes', async () => {
    await assert.rejects(run("UPDATE leg_details SET origin_item_id = 'hokuriku-1-coast' WHERE item_id = 'night-leg'"), /FOREIGN KEY/)
    await assert.rejects(run("INSERT INTO trip_covers VALUES ('test-trip', 'hokuriku-cover')"), /FOREIGN KEY/)
    // workerd can report deferred FK failures at commit as a generic internal error.
    await assert.rejects(db.batch([
      sql("UPDATE trips SET title = '変更が残ってはいけない' WHERE id = 'test-trip'"),
      sql("INSERT INTO itinerary_items (id, trip_id, day_id, kind, position) VALUES ('broken', 'test-trip', 'test-day', 'place', 4)"),
    ]), /FOREIGN KEY|internal error/)
    assert.equal(await sql("SELECT title FROM trips WHERE id = 'test-trip'").first('title'), 'テスト旅行')
    assert.equal(await sql("SELECT COUNT(*) AS n FROM itinerary_items WHERE id = 'broken'").first('n'), 0)
    await assert.rejects(run("INSERT INTO leg_details (item_id, trip_id, mode) VALUES ('stop-a', 'test-trip', 'rail')"), /FOREIGN KEY/)
    await assert.rejects(run("DELETE FROM itinerary_items WHERE id = 'stop-a'"), /FOREIGN KEY/)
    assert.deepEqual(await rows('PRAGMA foreign_key_check'), [])
  })

  await t.test('supports reversible deletion and retains private details after restoring', async () => {
    await run("INSERT INTO trip_private_details (trip_id, companions, cost_yen, admin_note) VALUES ('test-trip', '試験同行者', 0, '試験メモ')")
    await run("UPDATE trips SET visibility = 'public' WHERE id = 'test-trip'")
    assert.deepEqual(await rows('SELECT id FROM published_trip_ids'), [{ id: 'test-trip' }])
    await run("UPDATE trips SET deleted_at = '2027-05-06T00:00:00Z' WHERE id = 'test-trip'")
    assert.deepEqual(await rows('SELECT id FROM published_trip_ids'), [])
    assert.equal(await sql("SELECT cost_yen FROM trip_private_details WHERE trip_id = 'test-trip'").first('cost_yen'), 0)
    await run("UPDATE trips SET deleted_at = NULL, visibility = 'draft' WHERE id = 'test-trip'")
    assert.equal(await sql("SELECT COUNT(*) AS n FROM itinerary_items WHERE trip_id = 'test-trip'").first('n'), 3)
    assert.deepEqual(await rows('SELECT id FROM published_trip_ids'), [])
  })
})
