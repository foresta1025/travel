import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { openLocalD1 } from './local-d1.mjs'

const seedId = 'phase-1-samples-v1'

// The bundled Phase 1 data is the only supported input to this local seed.
export async function seedPhaseOne(db) {
  const sample = JSON.parse(await readFile(new URL('../db/fixtures/phase-1-sample.json', import.meta.url), 'utf8'))
  const run = await db.prepare('SELECT id FROM import_runs WHERE id = ?').bind(seedId).first()
  if (run) return false

  const { results: prefectures } = await db.prepare('SELECT code, name FROM prefectures').all()
  const prefectureCodes = new Map(prefectures.map(row => [row.name, row.code]))
  const itemsById = new Map(sample.itinerary_items.map(item => [item.id, item]))
  const tripsByDay = new Map(sample.trip_days.map(day => [day.id, day.trip_id]))
  const placeDetails = new Map(sample.places.map(place => [place.item_id, place]))
  const legDetails = new Map(sample.legs.map(leg => [leg.item_id, leg]))
  const statements = []

  function write(sql, ...params) {
    statements.push(db.prepare(sql).bind(...params.map(value => value ?? null)))
  }

  const time = value => value == null ? null : new Date(value).toISOString().replace('.000Z', 'Z')
  const metres = value => value == null ? null : Math.round(value * 1000)
  const tripForItem = id => tripsByDay.get(itemsById.get(id).day_id)

  write('INSERT INTO import_runs (id) VALUES (?)', seedId)
  for (const trip of sample.trips) {
    write(`INSERT INTO trips (
      id, title, start_date, start_precision, end_date, end_precision, summary,
      region, record_kind, travel_status, distance_m
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    trip.id, trip.title, trip.start_date, trip.date_precision, trip.end_date,
    trip.end_date == null ? null : trip.date_precision, trip.summary, trip.region,
    trip.status, trip.status === 'recorded' ? 'completed' : 'unknown', metres(trip.distance_km))

    if (trip.cost != null || trip.note != null) {
      write('INSERT INTO trip_private_details (trip_id, cost_yen, admin_note) VALUES (?, ?, ?)',
        trip.id, trip.cost, trip.note)
    }
    for (const [index, name] of trip.prefectures.entries()) {
      const code = prefectureCodes.get(name)
      if (!code) throw new Error(`Unknown prefecture in Phase 1 sample: ${name}`)
      write('INSERT INTO trip_prefectures (trip_id, prefecture_code, position) VALUES (?, ?, ?)',
        trip.id, code, index + 1)
    }
    for (const [index, mode] of trip.modes.entries()) {
      write('INSERT INTO trip_modes (trip_id, mode, position) VALUES (?, ?, ?)', trip.id, mode, index + 1)
    }
  }

  for (const day of sample.trip_days) {
    write('INSERT INTO trip_days (id, trip_id, position, date, note, publication_excluded) VALUES (?, ?, ?, ?, ?, 1)',
      day.id, day.trip_id, day.day_number, day.date, day.note)
  }

  for (const item of sample.itinerary_items) {
    const detail = item.type === 'place' ? placeDetails.get(item.id) : legDetails.get(item.id)
    const record = sample.trips.find(trip => trip.id === tripForItem(item.id))
    // Demo times belong to neither a real plan nor actual travel. This sample
    // source represents their illustrative schedule, so keep them on the planned side.
    const isRecorded = record.status === 'recorded'
    write(`INSERT INTO itinerary_items (
      id, trip_id, day_id, position, kind, note, publication_excluded,
      planned_departure_at, planned_arrival_at, actual_departure_at, actual_arrival_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    item.id, record.id, item.day_id, item.position, item.type, item.note,
    isRecorded ? null : time(detail.departure_at), isRecorded ? null : time(detail.arrival_at),
    isRecorded ? time(detail.departure_at) : null, isRecorded ? time(detail.arrival_at) : null)
  }

  for (const place of sample.places) {
    write(`INSERT INTO place_details (
      item_id, trip_id, name, category, prefecture_code, municipality_code,
      address, latitude, longitude, map_url, cost_yen
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    place.item_id, tripForItem(place.item_id), place.name, place.category,
    place.prefecture_code, place.municipality_code, place.address,
    place.latitude, place.longitude, place.map_url, place.cost)
  }

  for (const leg of sample.legs) {
    write(`INSERT INTO leg_details (
      item_id, trip_id, mode, origin_item_id, destination_item_id, distance_m,
      fare_yen, route_note, route_source, geometry_ref, map_url, mode_details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    leg.item_id, tripForItem(leg.item_id), leg.mode, leg.origin_item_id,
    leg.destination_item_id, metres(leg.distance_km), leg.fare, leg.route_note,
    leg.route_source, leg.geometry_ref, leg.map_url, JSON.stringify(leg.mode_details ?? []))

    for (const [index, waypoint] of (leg.waypoints ?? []).entries()) {
      write('INSERT INTO leg_waypoints (id, leg_id, position, name, publication_excluded) VALUES (?, ?, ?, ?, 1)',
        `${leg.item_id}-waypoint-${index + 1}`, leg.item_id, index + 1, waypoint)
    }
  }

  const photoPositions = new Map()
  for (const photo of sample.photos) {
    const key = photo.item_id ?? photo.trip_id
    const position = (photoPositions.get(key) ?? 0) + 1
    photoPositions.set(key, position)
    write(`INSERT INTO photos (
      id, trip_id, item_id, position, storage_key, caption, alt, demo
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    photo.id, photo.trip_id, photo.item_id, position, photo.storage_key,
    photo.caption, photo.alt, Number(photo.demo))
  }
  for (const trip of sample.trips) {
    if (trip.cover_photo_id) {
      write('INSERT INTO trip_covers (trip_id, photo_id) VALUES (?, ?)', trip.id, trip.cover_photo_id)
    }
  }

  await db.batch(statements)
  return true
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const local = await openLocalD1()
  try {
    console.log(await seedPhaseOne(local.db)
      ? 'Loaded the four Phase 1 trips as drafts in local D1.'
      : 'Phase 1 trips already loaded. Local edits were preserved.')
  } finally {
    await local.dispose()
  }
}
