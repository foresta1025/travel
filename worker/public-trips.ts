import type { EventTimeKey, EventTimes, Mode, Photo, Segment, TimelineItem, Trip, TripDetail, TripListEntry } from '../src/data/types'

type TripRow = {
  id: string; title: string; start_date: string | null; end_date: string | null
  summary: string | null; region: string | null; record_kind: Trip['status']
  travel_status: Trip['travel_status']; distance_m: number | null; day_count: number
}
type Owned<T> = T & { trip_id: string }
type ItemPhoto = Omit<Photo, 'demo' | 'caption'> & { item_id: string | null; is_cover: number; caption: string | null }
type DayRow = { id: string; date: string | null; title: string | null; note: string | null; summary: string | null; lodging: string | null; distance_m: number | null }
type TimesRow = {
  local_clocks: string
  planned_arrival_at: string | null; planned_departure_at: string | null
  actual_arrival_at: string | null; actual_departure_at: string | null
}
type PlaceRow = {
  id: string; day_id: string; kind: 'place'; note: string | null; name: string
  category: string | null; address: string | null; municipality_name: string | null; prefecture_name: string | null; visit_kind: string | null; latitude: number | null; longitude: number | null
  map_url: string | null; website_url: string | null
} & TimesRow
type LegRow = {
  id: string; day_id: string; kind: 'leg'; note: string | null; mode: Mode
  origin: string | null; destination: string | null; distance_m: number | null
  route_note: string | null; route_source: string | null; map_url: string | null
  related_url: string | null; mode_details_json: string
} & TimesRow
type SegmentRow = {
  leg_id: string; operator: string | null; route: string | null; service_name: string | null
  service_number: string | null; origin_name: string | null; destination_name: string | null
  distance_m: number | null
} & TimesRow

// These demo files have always been public. D1 storage keys never create arbitrary asset URLs.
const demoKeys = ['images/ama-harashi.webp', 'images/yamanaka.webp', 'images/nanki.webp']
const detailLabels = new Set(['路線', '路線名', '鉄道会社', '列車名', '便名', '船名', '道路名',
  '車両区分', '国道番号', '高速道路名', 'IC・JCT', '歩行ルート', '事業者', '系統番号', '乗降停留所',
  '列車種別', '列車番号', '乗降駅', '座席種別', '船会社', '航路', '乗降港', '客室等級',
  '航空会社', '機材', '出発空港', '到着空港', '移動手段の詳細'])

const listQueries = [
  `SELECT tr.id, tr.title, tr.start_date, tr.end_date, tr.summary, tr.region,
    tr.record_kind, tr.travel_status, tr.distance_m,
    (SELECT COUNT(*) FROM published_days d WHERE d.trip_id = t.id) AS day_count
    FROM published_trip_ids t JOIN trips tr ON tr.id = t.id`,
  `SELECT t.id AS trip_id, p.name FROM published_trip_ids t
    JOIN trip_prefectures tp ON tp.trip_id = t.id JOIN prefectures p ON p.code = tp.prefecture_code`,
  `SELECT t.id AS trip_id, m.mode FROM published_trip_ids t JOIN trip_modes m ON m.trip_id = t.id`,
  `SELECT t.id AS trip_id, p.name FROM published_trip_ids t
    JOIN published_items i ON i.trip_id = t.id AND i.kind = 'place'
    JOIN place_details p ON p.item_id = i.id`,
  `SELECT t.id AS trip_id, p.item_id, p.storage_key, p.caption, p.alt, p.demo,
    CASE WHEN c.photo_id IS NULL THEN 0 ELSE 1 END AS is_cover
    FROM published_trip_ids t JOIN published_photos visible ON visible.trip_id = t.id
    JOIN photos p ON p.id = visible.id
    LEFT JOIN trip_covers c ON c.trip_id = t.id AND c.photo_id = p.id
    AND p.storage_kind = 'asset' AND p.demo = 1`,
]
const listOrders = [
  'tr.start_date DESC, t.id', 'tp.position', 'm.position', 'i.id', 'p.position, p.id',
]
const times = 'i.planned_arrival_at, i.planned_departure_at, i.actual_arrival_at, i.actual_departure_at, i.local_clocks'
const detailQueries = [
  `SELECT d.id, d.date, d.title, d.note, d.summary, d.lodging, d.distance_m FROM published_trip_ids t
    JOIN published_days visible ON visible.trip_id = t.id JOIN trip_days d ON d.id = visible.id`,
  `SELECT i.id, i.day_id, i.kind, i.note, ${times},
    p.name, p.category, p.address, p.municipality_name, pref.name AS prefecture_name, p.visit_kind, p.latitude, p.longitude, p.map_url, p.website_url,
    l.mode, l.distance_m, l.route_note, l.route_source, l.map_url AS leg_map_url, l.related_url, l.mode_details_json,
    CASE WHEN l.origin_item_id IS NULL THEN l.origin_name ELSE origin.name END AS origin,
    CASE WHEN l.destination_item_id IS NULL THEN l.destination_name ELSE destination.name END AS destination
    FROM published_trip_ids t JOIN published_items visible ON visible.trip_id = t.id
    JOIN itinerary_items i ON i.id = visible.id
    LEFT JOIN place_details p ON p.item_id = i.id
    LEFT JOIN prefectures pref ON pref.code = p.prefecture_code
    LEFT JOIN leg_details l ON l.item_id = i.id
    LEFT JOIN published_items vo ON vo.id = l.origin_item_id AND vo.trip_id = t.id
    LEFT JOIN place_details origin ON origin.item_id = vo.id
    LEFT JOIN published_items vd ON vd.id = l.destination_item_id AND vd.trip_id = t.id
    LEFT JOIN place_details destination ON destination.item_id = vd.id`,
  `SELECT w.leg_id, w.name FROM published_trip_ids t
    JOIN published_items visible ON visible.trip_id = t.id
    JOIN leg_waypoints w ON w.leg_id = visible.id AND w.visibility = 'public'`,
  `SELECT i.leg_id, i.operator, i.route, i.service_name, i.service_number, i.origin_name,
    i.destination_name, i.distance_m, ${times} FROM published_trip_ids t
    JOIN published_items visible ON visible.trip_id = t.id
    JOIN leg_segments i ON i.leg_id = visible.id AND i.visibility = 'public'`,
]
const detailOrders = ['d.position', 'i.position', 'w.position', 'i.position']

function group<T>(rows: T[], key: (row: T) => string) {
  const byKey = new Map<string, T[]>()
  for (const row of rows) {
    const id = key(row)
    const group = byKey.get(id)
    if (group) group.push(row)
    else byKey.set(id, [row])
  }
  return byKey
}

function safeLink(value: string | null) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch {
    return undefined
  }
}

function projectPhoto(row: ItemPhoto): Photo {
  return { storage_key: row.storage_key, caption: row.caption ?? '', alt: row.alt, demo: true }
}

function projectTimes(row: TimesRow): EventTimes {
  const keys: EventTimeKey[] = ['planned_arrival_at', 'planned_departure_at', 'actual_arrival_at', 'actual_departure_at']
  const raw: Record<string, unknown> = JSON.parse(row.local_clocks)
  const clocks: NonNullable<EventTimes['local_clocks']> = {}
  const times: EventTimes = {}
  for (const key of keys) {
    const clock = raw[key]
    if (row[key]) times[key] = row[key]
    else if (clock && typeof clock === 'object' && 'time' in clock && 'nextDay' in clock &&
      typeof clock.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(clock.time) &&
      typeof clock.nextDay === 'boolean') {
      clocks[key] = { time: clock.time, nextDay: clock.nextDay }
    }
  }
  if (Object.keys(clocks).length) times.local_clocks = clocks
  return times
}

function projectSegment(row: SegmentRow): Segment {
  return {
    ...projectTimes(row), operator: row.operator ?? undefined, route: row.route ?? undefined,
    service_name: row.service_name ?? undefined, service_number: row.service_number ?? undefined,
    origin_name: row.origin_name ?? undefined, destination_name: row.destination_name ?? undefined,
    distance_km: km(row.distance_m),
  }
}

const km = (metres: number | null) => metres === null ? undefined : metres / 1000

function modeDetails(json: string): { label: string; value: string }[] {
  const details: unknown = JSON.parse(json)
  if (!Array.isArray(details)) return []
  return details.flatMap((entry: unknown) => {
    if (typeof entry !== 'object' || !entry || !('label' in entry) || !('value' in entry)) return []
    const { label, value } = entry
    return typeof label === 'string' && detailLabels.has(label) && typeof value === 'string' ? [{ label, value }] : []
  })
}

export function readPublicTrips(db: D1Database): Promise<TripListEntry[]>
export function readPublicTrips(db: D1Database, id: string): Promise<TripDetail | undefined>
export function readPublicTrips(db: D1Database, id?: string): Promise<TripListEntry[] | TripDetail | undefined> {
  return readTrips(db, id)
}

// Admin preview relaxes the trip-level condition for one exact saved revision.
// Days, items and photos still follow the same public projection and rules.
const previewScope = `WITH published_trip_ids AS (
  SELECT id FROM trips WHERE id = ?1 AND revision = ?2 AND deleted_at IS NULL
), published_days AS (
  SELECT d.id, d.trip_id FROM trip_days d JOIN published_trip_ids t ON t.id = d.trip_id
  WHERE d.visibility = 'public'
), published_items AS (
  SELECT i.id, i.trip_id, i.day_id, i.kind FROM itinerary_items i JOIN published_days d
    ON d.id = i.day_id AND d.trip_id = i.trip_id WHERE i.visibility = 'public'
), published_photos AS (
  SELECT p.id, p.trip_id, p.item_id FROM photos p JOIN published_trip_ids t ON t.id = p.trip_id
  WHERE p.visibility = 'public' AND (p.item_id IS NULL OR EXISTS (
    SELECT 1 FROM published_items i WHERE i.id = p.item_id AND i.trip_id = p.trip_id AND i.kind = 'place'
  ))
) `

export async function readAdminPreview(db: D1Database, id: string, revision: number) {
  return await readTrips(db, id, revision) as TripDetail | undefined
}

async function readTrips(db: D1Database, id?: string, revision?: number) {
  const prefix = revision === undefined ? '' : previewScope
  const scopedArgs = id === undefined ? [] : revision === undefined ? [id] : [id, revision]
  const where = id === undefined ? '' : 'WHERE t.id = ?1'
  const photoWhere = (where ? where + ' AND' : 'WHERE') +
    " p.storage_kind = 'asset' AND p.demo = 1 AND p.storage_key IN (" + demoKeys.map(() => '?').join(',') + ')' +
    (id === undefined ? ' AND c.photo_id IS NOT NULL' : '')
  const queries = listQueries.map((query, index) => {
    const photos = index === 4
    const args = [...scopedArgs, ...(photos ? demoKeys : [])]
    return db.prepare(`${prefix}${query} ${photos ? photoWhere : where} ORDER BY ${listOrders[index]}`).bind(...args)
  })
  if (id !== undefined) {
    for (const [index, query] of detailQueries.entries()) {
      queries.push(db.prepare(`${prefix}${query} ${where} ORDER BY ${detailOrders[index]}`).bind(...scopedArgs))
    }
  }

  // Batch reads share one snapshot. Scope every query to published parents as well.
  const results = await db.batch(queries)
  const trips = results[0].results as TripRow[]
  const prefectures = group(results[1].results as Owned<{ name: string }>[], row => row.trip_id)
  const modes = group(results[2].results as Owned<{ mode: Mode }>[], row => row.trip_id)
  const names = group(results[3].results as Owned<{ name: string }>[], row => row.trip_id)
  const photos = results[4].results as Owned<ItemPhoto>[]
  const covers = new Map(photos.filter(row => row.is_cover).map(row => [row.trip_id, projectPhoto(row)]))

  const entries: TripListEntry[] = trips.map(row => {
    const locations = (prefectures.get(row.id) ?? []).map(prefecture => prefecture.name)
    return {
      trip: {
        id: row.id, title: row.title, start_date: row.start_date, end_date: row.end_date,
        summary: row.summary ?? '', status: row.record_kind, travel_status: row.travel_status,
        region: row.region ?? undefined, prefectures: locations,
        modes: (modes.get(row.id) ?? []).map(mode => mode.mode), distance_km: km(row.distance_m),
      },
      cover: covers.get(row.id), dayCount: row.day_count,
      searchText: [row.title, row.region, ...locations, ...(names.get(row.id) ?? []).map(place => place.name)].filter(Boolean).join(' '),
    }
  })
  if (id === undefined) return entries
  if (!entries.length) return undefined

  const itemPhotos = group(photos.filter(row => row.item_id !== null), row => row.item_id!)
  const items = group(results[6].results as (PlaceRow | (LegRow & { leg_map_url: string | null }))[], row => row.day_id)
  const waypoints = group(results[7].results as { leg_id: string; name: string }[], row => row.leg_id)
  const segments = group(results[8].results as SegmentRow[], row => row.leg_id)
  return {
    ...entries[0],
    days: (results[5].results as DayRow[]).map((row, index) => ({
      day: { date: row.date, day_number: index + 1, title: row.title ?? undefined, note: row.note ?? undefined,
        summary: row.summary ?? undefined, lodging: row.lodging ?? undefined, distance_km: km(row.distance_m) },
      items: (items.get(row.id) ?? []).map((item): TimelineItem => {
        const note = item.note ?? undefined
        const time = projectTimes(item)
        return item.kind === 'place' ? {
          type: 'place', note, photos: (itemPhotos.get(item.id) ?? []).map(projectPhoto),
          detail: {
            ...time, name: item.name, category: item.category ?? undefined, address: item.address ?? undefined,
            municipality_name: item.municipality_name ?? undefined, prefecture_name: item.prefecture_name ?? undefined,
            visit_kind: item.visit_kind ?? undefined,
            latitude: item.latitude ?? undefined, longitude: item.longitude ?? undefined,
            map_url: safeLink(item.map_url), website_url: safeLink(item.website_url),
          },
        } : {
          type: 'leg', note, origin: item.origin ?? undefined, destination: item.destination ?? undefined,
          detail: {
            ...time, mode: item.mode, distance_km: km(item.distance_m),
            route_note: item.route_note ?? undefined, route_source: item.route_source ?? undefined,
            map_url: safeLink(item.leg_map_url), related_url: safeLink(item.related_url),
            waypoints: (waypoints.get(item.id) ?? []).map(waypoint => waypoint.name),
            segments: (segments.get(item.id) ?? []).map(projectSegment),
            mode_details: modeDetails(item.mode_details_json),
          },
        }
      }),
    })),
  } satisfies TripDetail
}
