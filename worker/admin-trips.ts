import type { Mode } from '../src/data/types'

export const travelLabels = { unknown: '未設定', planned: '予定', completed: '実施済み' }
export const visibilityLabels = { draft: '下書き', private: '非公開', public: '公開中' }
type TravelStatus = keyof typeof travelLabels
type Visibility = keyof typeof visibilityLabels
type Precision = 'year' | 'month' | 'day'

export type AdminTripRow = {
  id: string; title: string; start_date: string | null; end_date: string | null
  visibility: Visibility; travel_status: TravelStatus; deleted_at: string | null; revision: number
}
type AdminDetails = AdminTripRow & {
  start_precision: Precision | null; end_precision: Precision | null
  summary: string | null; region: string | null; distance_m: number | null
  cost_yen: number | null; companions: string | null; admin_note: string | null
}
export type AdminTrip = AdminDetails & { prefectures: string[]; modes: Mode[]; tags: string[] }
type Counts = {
  total: number; draft: number; private: number; public: number; deleted: number
}
type Lookup = { code: string; label: string }
const modes = ['car', 'walk', 'bus', 'rail', 'ship', 'flight', 'other'] as const
const pageSize = 50

export class AdminError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

const invalid = (message: string) => new AdminError(400, 'invalid_input', message)
const conflict = () => new AdminError(409, 'conflict', 'ほかの画面で更新されたか、操作できない状態です。再読み込みして最新の情報を確認してください。')

function known<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return typeof value === 'string' && choices.some(choice => choice === value)
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('入力形式を確認してください。')
  return value as Record<string, unknown>
}

function text(value: unknown, label: string, max: number) {
  if (value == null) return null
  if (typeof value !== 'string' || value.length > max) throw invalid(`${label}は${max}文字以内で入力してください。`)
  return value.trim() || null
}

function date(value: unknown, precision: unknown, label: string): [string | null, Precision | null] {
  const string = text(value, label, 10)
  if (!string) {
    if (precision) throw invalid(`${label}を入力するか、「不明」を選んでください。`)
    return [null, null]
  }
  if (!known(precision, ['year', 'month', 'day'])) throw invalid(`${label}の精度を選んでください。`)
  const length = { year: 4, month: 7, day: 10 }[precision]
  const full = precision === 'year' ? string + '-01-01' : precision === 'month' ? string + '-01' : string
  const parsed = new Date(full + 'T00:00:00Z')
  if (string.length !== length || !/^\d{4}-\d{2}-\d{2}$/.test(full) || full.startsWith('0000') ||
      !Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== full) {
    throw invalid(`${label}は選んだ精度に合わせて、実在する日付を入力してください。`)
  }
  return [string, precision]
}

function quantity(value: unknown, label: string, scale: 1 | 1000) {
  if (value == null || value === '') return null
  if (typeof value !== 'number' && typeof value !== 'string') throw invalid(`${label}を数値で入力してください。`)
  const pattern = scale === 1 ? /^\d{1,12}$/ : /^\d{1,9}(\.\d{1,3})?$/
  if (!pattern.test(String(value))) throw invalid(`${label}は0以上の数値で入力してください。${scale === 1000 ? '小数は3桁までです。' : '円単位の整数を入力してください。'}`)
  return Math.round(Number(value) * scale)
}

function values(value: unknown, limit: number, label: string) {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > limit || value.some(entry => typeof entry !== 'string')) {
    throw invalid(`${label}の入力を確認してください。`)
  }
  return [...new Set(value as string[])]
}

function validate(value: unknown) {
  const data = object(value)
  const title = text(data.title, '旅行名', 120)
  if (!title) throw invalid('旅行名を入力してください。')
  const [start_date, start_precision] = date(data.start_date, data.start_precision, '開始日')
  const [end_date, end_precision] = date(data.end_date, data.end_precision, '終了日')
  const latestEnd = end_precision === 'year' ? end_date + '-12-31' : end_precision === 'month' ? end_date + '-31' : end_date
  if (start_date && latestEnd && start_date > latestEnd) throw invalid('終了日は開始日以降にしてください。')
  const prefectures = values(data.prefectures, 47, '都道府県')
  if (prefectures.some(code => !/^(0[1-9]|[1-3][0-9]|4[0-7])$/.test(code))) throw invalid('都道府県を選択肢から選んでください。')
  const selectedModes = values(data.modes, modes.length, '交通手段')
  if (selectedModes.some(code => !known(code, modes))) throw invalid('交通手段を選択肢から選んでください。')
  const tags = [...new Set((text(data.tags, 'タグ', 1000) ?? '').split(/[、,\n]/).map(tag => tag.trim()).filter(Boolean))]
  if (tags.length > 20 || tags.some(tag => tag.length > 40)) throw invalid('タグは各40文字以内、最大20件です。')
  const travel_status = data.travel_status || 'unknown'
  if (!known(travel_status, ['unknown', 'planned', 'completed'])) throw invalid('実施状態を選んでください。')
  const visibility = data.visibility || 'draft'
  if (!known(visibility, ['draft', 'private'])) throw invalid('公開する場合は、保存して公開内容を確認してください。')
  return {
    title, start_date, start_precision, end_date, end_precision, travel_status, visibility,
    summary: text(data.summary, '概要', 3000), region: text(data.region, '訪問地域', 120),
    distance_m: quantity(data.distance_km, '移動距離', 1000),
    cost_yen: quantity(data.cost_yen, '費用', 1),
    companions: text(data.companions, '同行者', 500), admin_note: text(data.admin_note, '管理者メモ', 6000),
    prefectures, modes: selectedModes, tags,
  }
}

function revisionOf(data: Record<string, unknown>) {
  const revision = data.revision
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
    throw invalid('編集画面を再読み込みしてください。')
  }
  return revision
}

export async function listAdminTrips(db: D1Database, params: URLSearchParams) {
  const query = (params.get('q') ?? '').trim().slice(0, 120)
  const year = params.get('year') ?? ''
  const state = params.get('state') ?? ''
  const travel = params.get('travel') ?? ''
  const page = Math.max(1, Math.min(100000, Math.trunc(Number(params.get('page')) || 1)))
  const deleted = state === 'deleted'
  const filters = [deleted ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL']
  const bindings: string[] = []
  if (query) { filters.push('instr(lower(title), lower(?)) > 0'); bindings.push(query) }
  if (year === 'unknown') filters.push('COALESCE(start_date, end_date) IS NULL')
  else if (/^\d{4}$/.test(year)) {
    filters.push('substr(COALESCE(start_date, end_date), 1, 4) = ?')
    bindings.push(year)
  }
  if (known(state, ['public', 'draft', 'private'])) { filters.push('visibility = ?'); bindings.push(state) }
  if (known(travel, ['unknown', 'planned', 'completed'])) { filters.push('travel_status = ?'); bindings.push(travel) }
  const where = filters.join(' AND ')
  const [results, totals, matches, years] = await db.batch([
    db.prepare(`SELECT id, title, start_date, end_date, visibility, travel_status, deleted_at, revision
      FROM trips WHERE ${where} ORDER BY start_date DESC, id LIMIT ? OFFSET ?`).bind(...bindings, pageSize, (page - 1) * pageSize),
    db.prepare(`SELECT COUNT(CASE WHEN deleted_at IS NULL THEN 1 END) AS total,
      COUNT(CASE WHEN visibility = 'public' AND deleted_at IS NULL THEN 1 END) AS public,
      COUNT(CASE WHEN visibility = 'draft' AND deleted_at IS NULL THEN 1 END) AS draft,
      COUNT(CASE WHEN visibility = 'private' AND deleted_at IS NULL THEN 1 END) AS private,
      COUNT(deleted_at) AS deleted FROM trips`),
    db.prepare(`SELECT COUNT(*) AS n FROM trips WHERE ${where}`).bind(...bindings),
    db.prepare(`SELECT DISTINCT substr(COALESCE(start_date, end_date), 1, 4) AS year
      FROM trips WHERE COALESCE(start_date, end_date) IS NOT NULL ORDER BY year DESC`),
  ])
  const matching = (matches.results[0] as { n: number }).n
  return {
    trips: results.results as AdminTripRow[], counts: totals.results[0] as Counts,
    has_more: matching > page * pageSize, matching, page, query, year, state, travel,
    years: (years.results as { year: string }[]).map(row => row.year),
  }
}

export async function readAdminTrip(db: D1Database, id: string): Promise<AdminTrip | undefined> {
  const [trip, prefectures, modes, tags] = await db.batch([
    db.prepare(`SELECT t.id, t.title, t.start_date, t.start_precision, t.end_date, t.end_precision,
      t.summary, t.region, t.distance_m, t.travel_status, t.visibility, t.revision, t.deleted_at,
      p.cost_yen, p.companions, p.admin_note FROM trips t LEFT JOIN trip_private_details p ON p.trip_id = t.id
      WHERE t.id = ?`).bind(id),
    db.prepare('SELECT prefecture_code FROM trip_prefectures WHERE trip_id = ? ORDER BY position').bind(id),
    db.prepare('SELECT mode FROM trip_modes WHERE trip_id = ? ORDER BY position').bind(id),
    db.prepare('SELECT name FROM tags JOIN trip_tags ON tag_id = tags.id WHERE trip_id = ? ORDER BY name').bind(id),
  ])
  const row = trip.results[0] as AdminDetails | undefined
  if (!row) return undefined
  return {
    ...row, prefectures: (prefectures.results as { prefecture_code: string }[]).map(row => row.prefecture_code),
    modes: (modes.results as { mode: Mode }[]).map(row => row.mode),
    tags: (tags.results as { name: string }[]).map(row => row.name),
  }
}

export async function tripLookups(db: D1Database) {
  const [prefectures, modes] = await db.batch([
    db.prepare('SELECT code, name AS label FROM prefectures ORDER BY code'),
    db.prepare('SELECT code, label FROM transport_modes ORDER BY rowid'),
  ])
  return { prefectures: prefectures.results as Lookup[], modes: modes.results as Lookup[] }
}

const activeRevision = 'EXISTS (SELECT 1 FROM trips WHERE id = ? AND revision = ? AND deleted_at IS NULL)'
const timestamp = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"

export async function saveAdminTrip(db: D1Database, raw: unknown, id?: string) {
  const trip = validate(raw)
  const update = id !== undefined
  const tripId = id ?? crypto.randomUUID()
  const revision = update ? revisionOf(object(raw)) : 1
  const args = [trip.title, trip.start_date, trip.start_precision, trip.end_date, trip.end_precision,
    trip.summary, trip.region, trip.travel_status, trip.distance_m]
  const statements: D1PreparedStatement[] = []
  const add = (sql: string, ...args: (string | number | null)[]) => statements.push(db.prepare(sql).bind(...args))

  if (!update) {
    add(`INSERT INTO trips (id, title, start_date, start_precision, end_date, end_precision,
         summary, region, travel_status, distance_m) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, tripId, ...args)
  }
  // Apply children before advancing the parent revision. All statements share one transaction.
  add(`INSERT INTO trip_private_details (trip_id, cost_yen, companions, admin_note)
       SELECT ?, ?, ?, ? WHERE ${activeRevision}
       ON CONFLICT(trip_id) DO UPDATE SET cost_yen = excluded.cost_yen,
         companions = excluded.companions, admin_note = excluded.admin_note`,
     tripId, trip.cost_yen, trip.companions, trip.admin_note, tripId, revision)
  for (const [table, column, values] of [
    ['trip_prefectures', 'prefecture_code', trip.prefectures],
    ['trip_modes', 'mode', trip.modes],
  ] as const) {
    add(`DELETE FROM ${table} WHERE trip_id = ? AND ${activeRevision}`, tripId, tripId, revision)
    values.forEach((value, i) => add(`INSERT INTO ${table} (trip_id, ${column}, position)
      SELECT ?, ?, ? WHERE ${activeRevision}`, tripId, value, i + 1, tripId, revision))
  }
  add(`DELETE FROM trip_tags WHERE trip_id = ? AND ${activeRevision}`, tripId, tripId, revision)
  for (const name of trip.tags) {
    add(`INSERT INTO tags (id, name) SELECT ?, ? WHERE ${activeRevision} ON CONFLICT(name) DO NOTHING`,
      crypto.randomUUID(), name, tripId, revision)
    add(`INSERT INTO trip_tags (trip_id, tag_id) SELECT ?, id FROM tags WHERE name = ? AND ${activeRevision}`,
      tripId, name, tripId, revision)
  }
  if (update) {
    add(`UPDATE trips SET title = ?, start_date = ?, start_precision = ?, end_date = ?, end_precision = ?,
      summary = ?, region = ?, travel_status = ?, distance_m = ?, visibility = ?,
      revision = revision + 1, updated_at = ${timestamp}
      WHERE id = ? AND revision = ? AND deleted_at IS NULL`, ...args, trip.visibility, tripId, revision)
  }
  const result = await db.batch(statements)
  if (update && !result.at(-1)?.meta.changes) throw conflict()
  return { id: tripId, revision: update ? revision + 1 : revision }
}

export async function changeAdminTrip(db: D1Database, id: string, action: 'publish' | 'delete' | 'restore', raw: unknown) {
  const data = object(raw)
  const revision = revisionOf(data)
  if (action === 'publish' && data.confirmPublic !== true) throw invalid('公開内容を確認してから公開してください。')
  if (action === 'delete' && data.confirmDelete !== true) throw invalid('削除を確認してください。')
  const updates = {
    publish: "visibility = 'public'",
    delete: `deleted_at = ${timestamp}`,
    restore: "deleted_at = NULL, visibility = 'draft'",
  }
  const active = action === 'restore' ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'
  const statusCheck = action === 'publish' && data.confirmPlanned !== true ? " AND travel_status <> 'planned'" : ''
  const result = await db.prepare(`UPDATE trips SET ${updates[action]}, revision = revision + 1, updated_at = ${timestamp}
    WHERE id = ? AND revision = ? AND ${active}${statusCheck}`).bind(id, revision).run()
  if (!result.meta.changes) {
    if (statusCheck) {
      const row = await db.prepare('SELECT travel_status FROM trips WHERE id = ? AND revision = ? AND deleted_at IS NULL')
        .bind(id, revision).first<{ travel_status: TravelStatus }>()
      if (row?.travel_status === 'planned') throw invalid('予定を公開する場合は、日程の公開にも同意してください。')
    }
    throw conflict()
  }
  return { id, revision: revision + 1 }
}
