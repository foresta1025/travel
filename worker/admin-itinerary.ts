import { AdminError } from './admin-trips.ts'
import {
  InputError, code, cost, dateOnly, distance, field, link, modeFields, modeLabels,
  nextDate, normalizeTimes, numeric, publication, record, visitLabels,
  type ModeKey, type Publication, type TimesRow, timeKeys,
} from './itinerary-fields.ts'

type Param = string | number | null
type Fields = Record<string, Param>
type Visibility = { visibility: 'private' | 'public'; publication_excluded: number }
export type ItineraryTrip = { id: string; title: string; start_date: string | null; end_date: string | null
  start_precision: string | null; end_precision: string | null; revision: number; visibility: string }
export type Day = Visibility & {
  id: string; position: number; date: string | null; title: string | null; summary: string | null
  lodging: string | null; note: string | null; distance_m: number | null; cost_yen: number | null
}
export type Item = Visibility & TimesRow & {
  id: string; day_id: string; position: number; kind: 'place' | 'leg'; note: string | null
  name: string | null; category: string | null; prefecture_code: string | null; municipality_code: string | null; municipality_name: string | null
  visit_kind: string | null; address: string | null; latitude: number | null; longitude: number | null
  place_map: string | null; website_url: string | null; cost_yen: number | null
  mode: ModeKey | null; origin_item_id: string | null; destination_item_id: string | null
  origin_name: string | null; destination_name: string | null; origin_retained_name: string | null; destination_retained_name: string | null
  distance_m: number | null; fare_yen: number | null; route_note: string | null
  leg_map: string | null; related_url: string | null; mode_details_json: string | null; segments_complete: number | null
}
export type Segment = Visibility & TimesRow & {
  id: string; leg_id: string; position: number; operator: string | null; route: string | null
  service_name: string | null; service_number: string | null; origin_name: string | null
  destination_name: string | null; distance_m: number | null; fare_yen: number | null
}
export type Waypoint = Visibility & {
  id: string; leg_id: string; position: number; name: string; latitude: number | null; longitude: number | null
}
type ItemPhoto = { item_id: string; is_cover: number }
type Editor = { trip: ItineraryTrip; days: Day[]; items: Item[]; segments: Segment[]; waypoints: Waypoint[]; itemPhotos: ItemPhoto[] }

const notFound = () => new AdminError(404, 'not_found', '指定された記録が見つかりません。')
const conflict = () => new AdminError(409, 'conflict', 'ほかの画面で旅行が更新されています。最新の内容を確認してから操作してください。')

export async function readItinerary(db: D1Database, tripId: string): Promise<Editor | undefined> {
  const queries = [
    `SELECT id, title, start_date, end_date, start_precision, end_precision, revision, visibility
      FROM trips WHERE id = ? AND deleted_at IS NULL`,
    `SELECT id, position, date, title, summary, lodging, note, distance_m, cost_yen, visibility, publication_excluded
      FROM trip_days WHERE trip_id = ? ORDER BY position`,
    `SELECT i.*, p.name, p.category, p.prefecture_code, p.municipality_code, p.municipality_name, p.visit_kind, p.address, p.latitude,
      p.longitude, p.map_url AS place_map, p.website_url, p.cost_yen, l.mode, l.origin_item_id, l.destination_item_id,
      l.origin_name, l.destination_name, l.origin_retained_name, l.destination_retained_name, l.distance_m, l.fare_yen,
      l.route_note, l.map_url AS leg_map, l.related_url, l.mode_details_json, l.segments_complete
      FROM itinerary_items i JOIN trip_days d ON d.id = i.day_id LEFT JOIN place_details p ON p.item_id = i.id LEFT JOIN leg_details l ON l.item_id = i.id
      WHERE i.trip_id = ? ORDER BY d.position, i.position`,
    `SELECT s.* FROM leg_segments s JOIN leg_details l ON l.item_id = s.leg_id WHERE l.trip_id = ? ORDER BY s.position`,
    `SELECT w.* FROM leg_waypoints w JOIN leg_details l ON l.item_id = w.leg_id WHERE l.trip_id = ? ORDER BY w.position`,
    `SELECT p.item_id, (p.id IS c.photo_id) AS is_cover FROM photos p LEFT JOIN trip_covers c ON c.trip_id = p.trip_id
      WHERE p.trip_id = ? AND p.item_id IS NOT NULL`,
  ]
  const [trips, days, items, segments, waypoints, photos] = await db.batch(queries.map(sql => db.prepare(sql).bind(tripId)))
  const trip = trips.results[0] as ItineraryTrip | undefined
  return trip && { trip, days: days.results as Day[], items: items.results as Item[],
    segments: segments.results as Segment[], waypoints: waypoints.results as Waypoint[], itemPhotos: photos.results as ItemPhoto[] }
}

export function deletionImpact(editor: Editor, items: Item[]) {
  const ids = new Set(items.map(item => item.id))
  const places = new Set(items.filter(item => item.kind === 'place').map(item => item.id))
  const photos = editor.itemPhotos.filter(photo => places.has(photo.item_id))
  return {
    places: places.size, legs: items.length - places.size,
    waypoints: editor.waypoints.filter(row => ids.has(row.leg_id)).length,
    segments: editor.segments.filter(row => ids.has(row.leg_id)).length,
    photos: photos.length, cover: photos.some(photo => photo.is_cover === 1),
    references: editor.items.filter(item => !ids.has(item.id) &&
      ((item.origin_item_id && places.has(item.origin_item_id)) ||
        (item.destination_item_id && places.has(item.destination_item_id)))).length,
  }
}

export function missingDates(editor: Editor) {
  const { start_date, end_date, start_precision, end_precision } = editor.trip
  if (!start_date || !end_date || start_precision !== 'day' || end_precision !== 'day') return []
  const span = (Date.parse(end_date) - Date.parse(start_date)) / 86400000 + 1
  if (span < 1 || span > 366) return []
  const existing = new Set(editor.days.map(day => day.date))
  const days: string[] = []
  for (let date = start_date; date <= end_date; date = nextDate(date)) {
    if (!existing.has(date)) days.push(date)
    if (date === end_date) break
  }
  return days
}

const eligible = (row: Visibility) => row.publication_excluded === 0
const pending = (row: Visibility) => eligible(row) && row.visibility === 'private'
const label = (item: Item) => item.name ?? (item.mode ? modeLabels[item.mode] : '移動区間')
export function publicationTargets(editor: Editor, scope?: string) {
  const days = editor.days.filter(day => (!scope || day.id === scope) && eligible(day))
  const dayIds = new Set(days.map(day => day.id))
  const items = editor.items.filter(item => dayIds.has(item.day_id) && eligible(item))
  const legs = new Set(items.filter(item => item.kind === 'leg').map(item => item.id))
  const legLabels = new Map(items.map(item => [item.id, label(item)]))
  return [
    ...days.filter(pending).map(row => ({ table: 'trip_days', id: row.id, label: `日別記録 · ${row.title || row.date || row.position + '日目'}` })),
    ...items.filter(pending).map(row => ({ table: 'itinerary_items', id: row.id, label: `${row.kind === 'place' ? '訪問地点' : '移動区間'} · ${label(row)}` })),
    ...editor.segments.filter(row => legs.has(row.leg_id) && pending(row)).map(row =>
      ({ table: 'leg_segments', id: row.id, label: `乗車区間 · ${legLabels.get(row.leg_id)} / ${row.route || row.operator || row.position + '区間目'}` })),
    ...editor.waypoints.filter(row => legs.has(row.leg_id) && pending(row)).map(row =>
      ({ table: 'leg_waypoints', id: row.id, label: `経由地 · ${legLabels.get(row.leg_id)} / ${row.name}` })),
  ]
}
function visibility(value: Publication): Fields {
  return { visibility: value === 'public' ? 'public' : 'private', publication_excluded: Number(value === 'excluded') }
}
function editVisibility(value: unknown, previous?: Visibility) {
  if (!previous) return visibility('private')
  if (value == null) return { visibility: previous.visibility, publication_excluded: previous.publication_excluded }
  return visibility(publication(value))
}
function maxPosition(rows: { position: number }[]) {
  return rows.reduce((max, row) => Math.max(max, row.position), 0)
}

export async function changeItinerary(db: D1Database, tripId: string, raw: unknown) {
  const data = record(raw)
  const editor = await readItinerary(db, tripId)
  if (!editor) throw notFound()
  if (data.revision !== editor.trip.revision) throw conflict()
  const op = data.op
  const statements: D1PreparedStatement[] = []
  function add(sql: string, ...values: Param[]) {
    statements.push(db.prepare(sql).bind(...values))
  }
  function insert(table: string, fields: Fields) {
    const names = Object.keys(fields)
    add(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(fields))
  }
  function insertRows(table: 'trip_days' | 'leg_waypoints' | 'leg_segments', rows: Fields[]) {
    if (!rows.length) return
    const names = Object.keys(rows[0])
    add(`INSERT INTO ${table} (${names.join(', ')})
      SELECT ${names.map(name => `json_extract(value, '$.${name}')`).join(', ')} FROM json_each(?)`, JSON.stringify(rows))
  }
  function update(table: string, fields: Fields, key: 'id' | 'item_id', value: string) {
    add(`UPDATE ${table} SET ${Object.keys(fields).map(name => name + ' = ?').join(', ')} WHERE ${key} = ?`,
      ...Object.values(fields), value)
  }
  function reorder(table: 'trip_days' | 'itinerary_items', parent: string, ids: string[]) {
    if (!ids.length) return
    const parentKey = table === 'trip_days' ? 'trip_id' : 'day_id'
    add(`UPDATE ${table} SET position = position + ? + (SELECT COALESCE(MAX(position),0) FROM ${table} WHERE ${parentKey} = ?) WHERE ${parentKey} = ?`,
      ids.length, parent, parent)
    add(`UPDATE ${table} SET position = (SELECT CAST(key AS INTEGER) + 1 FROM json_each(?) WHERE value = ${table}.id)
          WHERE ${parentKey} = ?`, JSON.stringify(ids), parent)
  }
  const dayOf = (id: unknown) => {
    const day = editor.days.find(day => day.id === id)
    if (!day) throw notFound()
    return day
  }
  const itemOf = (id: unknown) => {
    const item = editor.items.find(item => item.id === id)
    if (!item) throw notFound()
    return item
  }
  const onDay = (id: string) => editor.items.filter(item => item.day_id === id)
  function reordered(ids: string[], id: string) {
    if (data.direction !== 'up' && data.direction !== 'down') throw new InputError('上下を指定してください。')
    const start = ids.indexOf(id)
    const end = start + (data.direction === 'up' ? -1 : 1)
    if (end < 0 || end >= ids.length) throw new InputError('これ以上移動できません。')
    ;[ids[start], ids[end]] = [ids[end], ids[start]]
    return ids
  }
  function insertAt(ids: string[], newId: string) {
    const before = data.beforeId
    const position = before ? ids.indexOf(code(before, '挿入位置')) : ids.length
    if (position < 0) throw new InputError('挿入位置を確認してください。')
    ids.splice(position, 0, newId)
    return ids
  }
  function detach(ids: string[]) {
    if (!ids.length) return
    for (const endpoint of ['origin', 'destination'] as const) {
      add(`UPDATE leg_details SET ${endpoint}_retained_name =
        (SELECT name FROM place_details WHERE item_id = leg_details.${endpoint}_item_id),
        ${endpoint}_item_id = NULL, ${endpoint}_name = NULL
        WHERE trip_id = ? AND ${endpoint}_item_id IN (SELECT value FROM json_each(?))`, tripId, JSON.stringify(ids))
    }
  }

  add(`UPDATE trips SET revision = revision + 1,
    visibility = CASE WHEN visibility = 'public' THEN 'draft' ELSE visibility END,
    updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND revision = ? AND deleted_at IS NULL`, tripId, editor.trip.revision)
  add('INSERT INTO itinerary_write_guard (ok) VALUES (changes())')
  add('DELETE FROM itinerary_write_guard')

  let focusDay: string | undefined
  let createdItem: string | undefined
  if (op === 'day-create' || op === 'day-edit') {
    const previous = op === 'day-edit' ? dayOf(data.dayId) : undefined
    const date = dateOnly(data.date)
    if (date && editor.days.some(day => day.date === date && day.id !== previous?.id)) throw new InputError('同じ日付の日別記録があります。')
    const fields = {
      date, title: field(data.title, 120, '日別タイトル'), summary: field(data.summary, 3000, '概要'),
      lodging: field(data.lodging, 240, '宿泊先'), note: field(data.note, 6000, 'メモ'),
      distance_m: distance(data.distance_km), cost_yen: cost(data.cost_yen),
      ...editVisibility(data.publication, previous),
    }
    focusDay = previous?.id ?? crypto.randomUUID()
    if (previous) update('trip_days', fields, 'id', focusDay)
    else insert('trip_days', { id: focusDay, trip_id: tripId, position: maxPosition(editor.days) + 1, ...fields })
  } else if (op === 'generate') {
    const dates = missingDates(editor)
    if (!dates.length) throw new InputError('開始日と終了日が確定し、追加できる日付がある旅行で利用できます。1回につき366日までです。')
    const base = maxPosition(editor.days)
    const rows = dates.map((date, i) => {
      const id = crypto.randomUUID()
      focusDay ??= id
      return { id, trip_id: tripId, position: base + i + 1, date }
    })
    insertRows('trip_days', rows)
  } else if (op === 'day-delete' || op === 'day-order') {
    const day = dayOf(data.dayId)
    if (op === 'day-delete') {
      if (data.confirm !== 'on' && data.confirm !== true) throw new InputError('削除を確認してください。')
      detach(onDay(day.id).filter(item => item.kind === 'place').map(item => item.id))
      add('DELETE FROM trip_days WHERE id = ? AND trip_id = ?', day.id, tripId)
      reorder('trip_days', tripId, editor.days.filter(row => row.id !== day.id).map(row => row.id))
    } else {
      reorder('trip_days', tripId, reordered(editor.days.map(row => row.id), day.id))
      focusDay = day.id
    }
  } else if (op === 'item-create' || op === 'item-edit') {
    const previous = op === 'item-edit' ? itemOf(data.itemId) : undefined
    const day = dayOf(previous?.day_id ?? data.dayId)
    focusDay = day.id
    const kind = previous?.kind ?? data.kind
    if (kind !== 'place' && kind !== 'leg') throw new InputError('訪問地点か移動区間を選んでください。')
    const id = previous?.id ?? crypto.randomUUID()
    const [planned_departure_at, planned_arrival_at, actual_departure_at, actual_arrival_at, local_clocks] = normalizeTimes(data, day.date, kind)
    const fields = { planned_departure_at, planned_arrival_at, actual_departure_at, actual_arrival_at, local_clocks,
      note: field(data.note, 6000, 'メモ'), ...editVisibility(data.publication, previous) }

    if (previous) update('itinerary_items', fields, 'id', id)
    else insert('itinerary_items', { id, trip_id: tripId, day_id: day.id, position: maxPosition(onDay(day.id)) + 1, kind, ...fields })
    if (kind === 'place') {
      const name = field(data.name, 150, '場所名')
      if (!name) throw new InputError('場所名を入力してください。')
      const prefecture_code = field(data.prefecture_code, 2, '都道府県')
      const municipality_code = field(data.municipality_code, 5, '市区町村コード')
      if (prefecture_code && !/^(0[1-9]|[1-3]\d|4[0-7])$/.test(prefecture_code)) throw new InputError('都道府県を選択してください。')
      if (municipality_code && (!/^\d{5}$/.test(municipality_code) || (prefecture_code && !municipality_code.startsWith(prefecture_code)))) {
        throw new InputError('市区町村コードは都道府県に対応する5桁で入力してください。')
      }
      const visit_kind = field(data.visit_kind, 6, '訪問区分')
      if (visit_kind && !Object.hasOwn(visitLabels, visit_kind)) throw new InputError('訪問区分を選んでください。')
      const place = {
        name, category: field(data.category, 100, '施設分類'), prefecture_code, municipality_code, visit_kind,
        municipality_name: field(data.municipality_name, 100, '市区町村'),
        address: field(data.address, 500, '住所'), latitude: numeric(data.latitude, '緯度', -90, 90, 8),
        longitude: numeric(data.longitude, '経度', -180, 180, 8), map_url: link(data.map_url, '地図リンク'),
        website_url: link(data.website_url, '関連サイト'), cost_yen: cost(data.cost_yen),
      }
      if (previous) update('place_details', place, 'item_id', id)
      else insert('place_details', { item_id: id, trip_id: tripId, ...place })
    } else {
      const mode = field(data.mode, 10, '交通手段') as ModeKey | null
      if (!mode || !Object.hasOwn(modeLabels, mode)) throw new InputError('交通手段を選んでください。')
      const resolvePlace = (value: unknown) => {
        if (!value) return null
        const place = itemOf(code(value, '発着地点'))
        if (place.kind !== 'place') throw new InputError('訪問地点を選んでください。')
        return place.id
      }
      const origin_item_id = resolvePlace(data.origin_item_id)
      const destination_item_id = resolvePlace(data.destination_item_id)
      const origin_name = origin_item_id ? null : field(data.origin_name, 150, '出発地')
      const destination_name = destination_item_id ? null : field(data.destination_name, 150, '到着地')
      const details = modeFields[mode].flatMap(([key, label]) => {
        const value = field(data['mode_' + mode + '_' + key], 300, label)
        return value ? [{ label, value }] : []
      })
      const legs = {
        mode, origin_item_id, destination_item_id, origin_name, destination_name,
        origin_retained_name: origin_item_id || origin_name ? null : previous?.origin_retained_name ?? null,
        destination_retained_name: destination_item_id || destination_name ? null : previous?.destination_retained_name ?? null,
        distance_m: distance(data.distance_km), fare_yen: cost(data.cost_yen),
        route_note: field(data.route_note, 3000, '経路情報'), map_url: link(data.map_url, '地図リンク'),
        related_url: link(data.related_url, '関連リンク'), mode_details_json: JSON.stringify(details),
        segments_complete: Number(data.segments_complete === true || data.segments_complete === 'on'),
      }
      if (previous) update('leg_details', legs, 'item_id', id)
      else insert('leg_details', { item_id: id, trip_id: tripId, ...legs })
      const validRows = (value: unknown, limit: number) => {
        if (value == null) return undefined
        if (!Array.isArray(value) || value.length > limit) throw new InputError(`子項目は一度に${limit}件までです。`)
        return value.map(record)
      }
      const seen = new Set<string>()
      const sub = (row: Record<string, unknown>, prior: (Segment | Waypoint)[]) => {
        if (!row.id) return { id: crypto.randomUUID(), ...visibility('private') }
        const old = prior.find(candidate => candidate.id === row.id && candidate.leg_id === id)
        if (!old || seen.has(old.id)) throw new InputError('子項目のIDを確認してください。')
        seen.add(old.id)
        return { id: old.id, ...editVisibility(row.publication, old) }
      }
      const waypoints = validRows(data.waypoints, 40)
      if (waypoints) {
        add('DELETE FROM leg_waypoints WHERE leg_id = ?', id)
        insertRows('leg_waypoints', waypoints.map((row, i) => {
          const name = field(row.name, 150, '経由地')
          if (!name) throw new InputError('経由地名を入力してください。')
          return { ...sub(row, editor.waypoints), leg_id: id, position: i + 1, name,
            latitude: numeric(row.latitude, '緯度', -90, 90, 8), longitude: numeric(row.longitude, '経度', -180, 180, 8) }
        }))
      }
      const segments = validRows(data.segments, 40)
      if (segments) {
        add('DELETE FROM leg_segments WHERE leg_id = ?', id)
        insertRows('leg_segments', segments.map((row, i) => {
          const [planned_departure_at, planned_arrival_at, actual_departure_at, actual_arrival_at, local_clocks] = normalizeTimes(row, day.date, 'leg')
          return {
            ...sub(row, editor.segments), leg_id: id, position: i + 1, planned_departure_at, planned_arrival_at,
            actual_departure_at, actual_arrival_at, local_clocks, operator: field(row.operator, 150, '事業者'),
            route: field(row.route, 150, '路線'), service_name: field(row.service_name, 150, '便名'),
            service_number: field(row.service_number, 100, '便番号'), origin_name: field(row.origin_name, 150, '乗車地点'),
            destination_name: field(row.destination_name, 150, '降車地点'), distance_m: distance(row.distance_km), fare_yen: cost(row.cost_yen),
          }
        }))
      }
    }
    if (!previous) {
      reorder('itinerary_items', day.id, insertAt(onDay(day.id).map(item => item.id), id))
      createdItem = id
    }
  } else if (op === 'item-delete' || op === 'item-order' || op === 'item-duplicate' || op === 'item-move') {
    const item = itemOf(data.itemId)
    const from = onDay(item.day_id)
    focusDay = item.day_id
    if (op === 'item-order') reorder('itinerary_items', item.day_id, reordered(from.map(row => row.id), item.id))
    if (op === 'item-delete') {
      if (data.confirm !== 'on' && data.confirm !== true) throw new InputError('削除を確認してください。')
      if (item.kind === 'place') detach([item.id])
      add('DELETE FROM itinerary_items WHERE id = ? AND trip_id = ?', item.id, tripId)
      reorder('itinerary_items', item.day_id, from.filter(row => row.id !== item.id).map(row => row.id))
    }
    if (op === 'item-move') {
      const target = dayOf(data.targetDayId)
      const targetRows = onDay(target.id)
      if (target.id === item.day_id) throw new InputError('別の日を選んでください。')
      update('itinerary_items', { day_id: target.id, position: maxPosition(targetRows) + 1 }, 'id', item.id)
      reorder('itinerary_items', item.day_id, from.filter(row => row.id !== item.id).map(row => row.id))
      reorder('itinerary_items', target.id, insertAt(targetRows.map(row => row.id), item.id))
      focusDay = target.id
    }
    if (op === 'item-duplicate') {
      const target = data.targetDayId ? dayOf(data.targetDayId) : dayOf(item.day_id)
      const id = crypto.randomUUID()
      const targetRows = onDay(target.id)
      const timing = timeKeys.join(', ') + ', local_clocks'
      add(`INSERT INTO itinerary_items (id, trip_id, day_id, position, kind, note, publication_excluded, ${timing})
           SELECT ?, trip_id, ?, ?, kind, note, publication_excluded, ${timing} FROM itinerary_items WHERE id = ?`,
        id, target.id, maxPosition(targetRows) + 1, item.id)
      const placeColumns = 'trip_id, name, category, prefecture_code, municipality_code, municipality_name, visit_kind, address, latitude, longitude, map_url, website_url, cost_yen'
      const legColumns = 'trip_id, mode, origin_item_id, destination_item_id, origin_name, destination_name, origin_retained_name, destination_retained_name, distance_m, fare_yen, route_note, route_source, geometry_ref, map_url, related_url, mode_details_json, segments_complete'
      const table = item.kind === 'place' ? 'place_details' : 'leg_details'
      const columns = item.kind === 'place' ? placeColumns : legColumns
      add(`INSERT INTO ${table} (item_id, ${columns}) SELECT ?, ${columns} FROM ${table} WHERE item_id = ?`, id, item.id)
      if (item.kind === 'leg') {
        for (const [table, cols] of [
          ['leg_waypoints', 'name, latitude, longitude'],
          ['leg_segments', `operator, route, service_name, service_number, origin_name, destination_name, distance_m, fare_yen, ${timing}`],
        ]) {
          add(`INSERT INTO ${table} (id, leg_id, position, publication_excluded, ${cols})
               SELECT ? || CAST(position AS TEXT), ?, position, publication_excluded, ${cols} FROM ${table} WHERE leg_id = ?`,
            id + '-', id, item.id)
        }
      }
      const ids = targetRows.map(row => row.id)
      if (data.beforeId || target.id !== item.day_id) insertAt(ids, id)
      else ids.splice(ids.indexOf(item.id) + 1, 0, id)
      reorder('itinerary_items', target.id, ids)
      focusDay = target.id
    }
  } else if (op === 'bulk-public') {
    const scope = data.dayId ? dayOf(data.dayId).id : undefined
    if (data.confirm !== 'on' && data.confirm !== true) throw new InputError('変更対象を確認してください。')
    const targets = publicationTargets(editor, scope)
    if (!targets.length) throw new InputError('一括指定できる項目がありません。')
    for (const table of ['trip_days', 'itinerary_items', 'leg_segments', 'leg_waypoints']) {
      const ids = targets.filter(target => target.table === table).map(target => target.id)
      if (ids.length) add(`UPDATE ${table} SET visibility = 'public' WHERE publication_excluded = 0 AND id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids))
    }
    focusDay = scope
  } else {
    throw new InputError('操作を確認してください。')
  }

  try {
    await db.batch(statements)
  } catch (error) {
    // On some runtimes the failed guarded write is returned as a generic transaction error.
    const current = await db.prepare('SELECT revision, deleted_at FROM trips WHERE id = ?').bind(tripId)
      .first<{ revision: number; deleted_at: string | null }>()
    if (!current || current.deleted_at || current.revision !== editor.trip.revision) throw conflict()
    throw error
  }
  return { id: tripId, dayId: focusDay, itemId: createdItem, revision: editor.trip.revision + 1 }
}
