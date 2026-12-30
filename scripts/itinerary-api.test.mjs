import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startAdminTestRuntime } from './admin-test-runtime.mjs'

test('Phase 2-E editor through authenticated Workers and local D1', async t => {
  const runtime = await startAdminTestRuntime()
  t.after(runtime.stop)
  const { admin, viewer, config } = runtime
  const token = await runtime.token()
  const origin = config.ADMIN_ORIGIN
  const route = '/api/admin/v1/trips'
  const headers = { 'Cf-Access-Jwt-Assertion': token, Origin: origin, 'Content-Type': 'application/json' }
  async function request(path, method = 'GET', body, overrides = {}) {
    const response = await admin.fetch(origin + path, {
      method, headers: { ...headers, ...overrides }, body: body === undefined ? undefined : JSON.stringify(body),
    })
    return response
  }

  const trip = await (await request(route, 'POST', {
    title: '夏の航路テスト', start_precision: 'day', start_date: '2027-08-01',
    end_precision: 'day', end_date: '2027-08-03', cost_yen: 10000, distance_km: 123,
  })).json()
  const tripId = trip.id
  assert.ok(tripId)
  const tripApi = route + '/' + tripId
  const mutation = tripApi + '/itinerary'
  let revision = trip.revision
  const dayPage = '/trips/' + tripId + '/days'
  async function change(fields, status = 200) {
    const response = await request(mutation, 'POST', { revision, ...fields })
    assert.equal(response.status, status, await response.clone().text())
    const result = await response.json()
    if (status === 200) revision = result.revision
    return result
  }
  const view = async (dayId, extra = '') => (await request(dayPage + (dayId ? '?day=' + dayId + extra : extra))).text()
  const ids = (page, field) => [...page.matchAll(new RegExp('name="' + field + '" value="([\\w-]+)"', 'g'))].map(result => result[1])

  await t.test('guards all itinerary writes and generates missing days for one-day and multi-day generation', async () => {
    assert.equal((await request(mutation, 'POST', { op: 'generate', revision }, { 'Cf-Access-Jwt-Assertion': '' })).status, 401)
    assert.equal((await request(mutation, 'POST', { op: 'generate', revision }, { Origin: 'https://other.example.test' })).status, 403)
    assert.equal((await request(mutation, 'GET')).status, 405)
    assert.equal((await admin.fetch(origin + '/assets/itinerary.js')).status, 401)
    await change({ op: 'day-create', date: '2027-08-02', title: '既存記録', cost_yen: 9123, distance_km: 80 })
    await change({ op: 'generate' })
    await change({ op: 'generate' }, 400)
    const html = await view()
    assert.match(html, /既存記録/)
    assert.match(html, /2027-08-01/)
    assert.match(html, /2027-08-03/)
    const one = await (await request(route, 'POST', { title: '日帰り', start_precision: 'day', start_date: '2027-09-01',
      end_precision: 'day', end_date: '2027-09-01' })).json()
    const generated = await request(route + '/' + one.id + '/itinerary', 'POST', { op: 'generate', revision: 1 })
    assert.equal(generated.status, 200)
    assert.match(await (await request('/trips/' + one.id + '/days')).text(), /1日目/)
  })

  let knownDay, unknownDay, secretPlace, ferry, train
  await t.test('preserves unknown dates and clocks, supports all modes and records overnight and transfer details', async () => {
    knownDay = (await change({ op: 'day-create', date: '2027-08-04', title: '航路', summary: '説明', lodging: '宿泊の試験',
      note: '日別メモ', distance_km: '20', cost_yen: 9345 })).dayId
    unknownDay = (await change({ op: 'day-create', title: '日付不明' })).dayId
    await change({ op: 'day-create', date: '2027-08-04' }, 400)
    await change({ op: 'item-create', dayId: knownDay, kind: 'place', name: '秘密の訪問地点' })
    secretPlace = ids(await view(knownDay), 'itemId')[0]
    await change({ op: 'item-edit', itemId: secretPlace, name: '秘密の訪問地点', publication: 'excluded' })
    await change({ op: 'item-create', dayId: knownDay, kind: 'leg', mode: 'ship', origin_item_id: secretPlace,
      planned_departure_at_clock: '22:30', planned_arrival_at_clock: '06:10', planned_arrival_at_next: 'on',
      actual_departure_at_clock: '23:00', actual_arrival_at_clock: '06:45', actual_arrival_at_next: 'on',
      cost_yen: '9567', distance_km: '42', mode_ship_operator: '架空フェリー' })
    ferry = [...new Set(ids(await view(knownDay), 'itemId'))].at(-1)
    await change({ op: 'item-create', dayId: knownDay, beforeId: ferry, kind: 'leg', mode: 'rail', mode_rail_route: '架空本線', distance_km: '40', cost_yen: '1500',
      waypoints: [{ name: '中間駅' }], segments_complete: 'on', segments: [
        { operator: '北社', route: '線A', actual_departure_at_clock: '18:00', actual_arrival_at_clock: '19:00', distance_km: '20', cost_yen: '600' },
        { operator: '南社', route: '線B', actual_departure_at_clock: '19:30', actual_arrival_at_clock: '20:00', distance_km: '15', cost_yen: '700' },
      ] })
    train = [...new Set(ids(await view(knownDay), 'itemId'))][1]
    for (const mode of ['car','walk','bus','flight','other']) {
      await change({ op: 'item-create', dayId: unknownDay, kind: 'leg', mode })
    }
    await change({ op: 'item-create', dayId: unknownDay, kind: 'place', name: '未知駅', actual_arrival_at_clock: '10:15' })
    await change({ op: 'item-create', dayId: unknownDay, kind: 'place', name: '未知駅' })
    const main = await view(knownDay)
    assert.ok(main.indexOf('鉄道</span>') < main.indexOf('フェリー</span>'))
    assert.match(main, /2027-08-05/)
    assert.match(main, /06:45:00/)
    const unknown = await view(unknownDay)
    assert.match(unknown, /10:15/)
    assert.match(unknown, /時刻だけを保存/)
    assert.match(unknown, /未知駅/)
  })

  await t.test('orders, duplicates, moves and safely removes referenced items without changing instants', async () => {
    await change({ op: 'day-order', dayId: unknownDay, direction: 'up' })
    await change({ op: 'day-edit', dayId: knownDay, date: '2027-08-07', title: '航路（日付変更）',
      summary: '説明', lodging: '宿泊の試験', note: '日別メモ', cost_yen: 9345, distance_km: '20' })
    assert.match(await view(knownDay), /2027-08-05/)
    await change({ op: 'item-order', itemId: ferry, direction: 'up' })
    await change({ op: 'item-duplicate', itemId: train })
    assert.equal((await view(knownDay)).match(/value="架空本線"/g).length, 2)
    await change({ op: 'item-move', itemId: ferry, targetDayId: unknownDay })
    assert.match(await view(unknownDay), /2027-08-05/)
    await change({ op: 'item-delete', itemId: secretPlace }, 400)
    await change({ op: 'item-delete', itemId: secretPlace, confirm: true })
    assert.match(await view(unknownDay), /削除した参照先（管理者のみ） · 秘密の訪問地点/)
    const obsoleteDay = (await change({ op: 'day-create', title: '削除テスト' })).dayId
    await change({ op: 'item-create', dayId: obsoleteDay, kind: 'place', name: '削除される日の日程' })
    await change({ op: 'day-delete', dayId: obsoleteDay, confirm: true })
    assert.doesNotMatch(await view(knownDay), /削除テスト/)
  })

  await t.test('bulk selection protects explicit exclusions and bumps revision before publication', async () => {
    await change({ op: 'item-create', dayId: knownDay, kind: 'place', name: '明示非公開の駅' })
    const hide = [...new Set(ids(await view(knownDay), 'itemId'))].at(-1)
    await change({ op: 'item-edit', itemId: hide, name: '明示非公開の駅', publication: 'excluded' })
    const bulk = await view(knownDay, '&bulk=day')
    assert.match(bulk, /乗車区間 · 鉄道/)
    assert.doesNotMatch(bulk.match(/<ul class="targets">[\s\S]*?<\/ul>/)?.[0] ?? '', /明示非公開/)
    const oldRevision = revision
    await change({ op: 'bulk-public', dayId: knownDay, confirm: true })
    const preview = await (await request('/trips/' + tripId + '/preview')).text()
    assert.match(preview, /架空本線/)
    assert.doesNotMatch(preview, /明示非公開の駅|9345|9567/)
    assert.equal((await request(tripApi + '/publish', 'POST', { revision: oldRevision, confirmPublic: true })).status, 409)
    assert.equal((await request(tripApi + '/publish', 'POST', { revision, confirmPublic: true })).status, 200)
    revision++
    let publicTrip = await (await viewer.fetch('/api/v1/trips/' + tripId)).json()
    assert.equal(publicTrip.days.length, 1)
    assert.doesNotMatch(JSON.stringify(publicTrip), /日付不明|明示非公開の駅|秘密の訪問地点|cost_yen|fare_yen/)
    await change({ op: 'bulk-public', confirm: true })
    assert.equal((await viewer.fetch('/api/v1/trips/' + tripId)).status, 404)
    assert.equal((await request(tripApi + '/publish', 'POST', { revision, confirmPublic: true })).status, 200)
    revision++
    publicTrip = await (await viewer.fetch('/api/v1/trips/' + tripId)).json()
    const visible = JSON.stringify(publicTrip)
    assert.doesNotMatch(visible, /明示非公開の駅|秘密の訪問地点|cost_yen|fare_yen|9345|9567/)
    assert.match(visible, /10:15/)
    assert.match(visible, /2027-08-04T21:45:00Z/)
  })

  await t.test('racing writes cannot add items using the same trip revision', async () => {
    const body = { revision, op: 'item-create', dayId: knownDay, kind: 'place' }
    const responses = await Promise.all(['重複防止A', '重複防止B'].map(name => request(mutation, 'POST', { ...body, name })))
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409])
    const html = await view(knownDay)
    assert.notEqual(html.includes('重複防止A'), html.includes('重複防止B'))
  })

  await t.test('maintains independently entered trip, day and leg metrics without double counting segments', async () => {
    await runtime.stopWorkers()
    const local = await runtime.openDb()
    try {
      const totals = await local.db.prepare(`SELECT m.distance_m, m.fare_yen, m.actual_elapsed_seconds,
        d.distance_m AS day_distance, d.cost_yen AS day_cost, t.distance_m AS trip_distance, p.cost_yen AS trip_cost
        FROM leg_metrics m JOIN itinerary_items i ON i.id = m.item_id JOIN trip_days d ON d.id = i.day_id
        JOIN trips t ON t.id = i.trip_id JOIN trip_private_details p ON p.trip_id = t.id
        WHERE m.item_id = ?`).bind(train).first()
      assert.deepEqual(totals, { distance_m: 40000, fare_yen: 1500, actual_elapsed_seconds: 7200,
        day_distance: 20000, day_cost: 9345, trip_distance: 123000, trip_cost: 10000 })
    } finally { await local.dispose() }
  })
})
