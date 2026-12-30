import { AdminError } from './admin-trips.ts'

export const timeKeys = ['planned_departure_at', 'planned_arrival_at', 'actual_departure_at', 'actual_arrival_at'] as const
export type TimeKey = typeof timeKeys[number]
export const timeLabels: Record<TimeKey, string> = {
  planned_departure_at: '予定 出発', planned_arrival_at: '予定 到着',
  actual_departure_at: '実績 出発', actual_arrival_at: '実績 到着',
}

export const modeLabels = { car: '自動車', walk: '徒歩', bus: 'バス', rail: '鉄道', ship: 'フェリー', flight: '飛行機', other: 'その他' }
export type ModeKey = keyof typeof modeLabels
export const modeIcons: Record<ModeKey, string> = { car: '🚗', walk: '🚶', bus: '🚌', rail: '🚆', ship: '⛴', flight: '✈', other: '…' }
export const modeFields: Record<ModeKey, [string, string][]> = {
  car: [['vehicle','車両区分'], ['road','道路名'], ['route_number','国道番号'], ['highway','高速道路名'], ['ic','IC・JCT'], ['toll','高速料金'], ['fuel','燃料費']],
  walk: [['way','歩行ルート']],
  bus: [['operator','事業者'], ['line_number','系統番号'], ['route','路線名'], ['service','便名'], ['stops','乗降停留所']],
  rail: [['operator','事業者'], ['route','路線名'], ['train_type','列車種別'], ['train_name','列車名'], ['train_number','列車番号'], ['stations','乗降駅'], ['seat','座席種別']],
  ship: [['operator','船会社'], ['ship','船名'], ['route','航路'], ['ports','乗降港'], ['cabin','客室等級']],
  flight: [['operator','航空会社'], ['service','便名'], ['aircraft','機材'], ['from','出発空港'], ['to','到着空港'], ['seat','座席種別']],
  other: [['description','移動手段の詳細']],
}
export const visitLabels = { visit: '訪問', stay: '宿泊', stop: '接地', pass: '通過' }
export type Publication = 'private' | 'excluded' | 'public'
export type Clock = { time: string; nextDay: boolean }
export type Clocks = Partial<Record<TimeKey, Clock>>
export type TimesRow = Record<TimeKey, string | null> & { local_clocks: string }

export class InputError extends AdminError {
  constructor(message: string) { super(400, 'invalid_input', message) }
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError('入力内容を確認してください。')
  return value as Record<string, unknown>
}
export function field(value: unknown, max: number, label: string) {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || value.length > max) throw new InputError(`${label}は${max}文字以内で入力してください。`)
  return value.trim() || null
}
export function code(value: unknown, label: string) {
  const result = field(value, 100, label)
  if (!result || !/^[\w-]+$/.test(result)) throw new InputError(`${label}を選んでください。`)
  return result
}
export function dateOnly(value: unknown, label = '日付') {
  const input = field(value, 10, label)
  if (!input) return null
  const asDate = new Date(input + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input) || input.startsWith('0000') ||
    !Number.isFinite(asDate.valueOf()) || asDate.toISOString().slice(0, 10) !== input) {
    throw new InputError(`${label}はYYYY-MM-DD形式の実在する日を指定してください。`)
  }
  return input
}
export function numeric(value: unknown, label: string, min: number, max: number, precision = 0) {
  if (value == null || value === '') return null
  if (typeof value !== 'number' && typeof value !== 'string') throw new InputError(`${label}を数値で入力してください。`)
  const format = new RegExp(precision ? `^-?\\d+(\\.\\d{1,${precision}})?$` : '^-?\\d+$')
  const number = Number(value)
  if (!format.test(String(value)) || !Number.isFinite(number) || number < min || number > max) {
    throw new InputError(`${label}は${min}から${max}の範囲で入力してください。`)
  }
  return number
}
export const distance = (value: unknown) => {
  const km = numeric(value, '移動距離', 0, 999999, 3)
  return km === null ? null : Math.round(km * 1000)
}
export const cost = (value: unknown) => numeric(value, '費用', 0, 999999999999)
export function link(value: unknown, label: string) {
  const input = field(value, 2000, label)
  if (!input) return null
  try {
    const target = new URL(input)
    if (['https:', 'http:'].includes(target.protocol) && !target.username && !target.password) return target.href
  } catch { /* Invalid URL. */ }
  throw new InputError(`${label}にはHTTP(S)のURLを入力してください。`)
}
export function publication(value: unknown): Publication {
  if (value == null || value === '' || value === 'private') return 'private'
  if (value === 'public' || value === 'excluded') return value
  throw new InputError('公開範囲を選んでください。')
}

export function nextDate(date: string) {
  const instant = new Date(date + 'T00:00:00Z')
  instant.setUTCDate(instant.getUTCDate() + 1)
  return instant.toISOString().slice(0, 10)
}

export function normalizeTimes(data: Record<string, unknown>, dayDate: string | null, kind: 'place' | 'leg') {
  const clocks: Clocks = {}
  const times = Object.fromEntries(timeKeys.map(key => {
    const clock = field(data[key + '_clock'], 8, timeLabels[key])
    const explicit = dateOnly(data[key + '_date'], timeLabels[key] + 'の日付')
    const nextDay = data[key + '_next'] === true || data[key + '_next'] === 'on'
    if (!clock && (explicit || nextDay)) throw new InputError(`${timeLabels[key]}の時刻を入力してください。`)
    if (!clock) return [key, null]
    if (!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(clock)) throw new InputError(`${timeLabels[key]}は24時間表記で入力してください。`)
    if (explicit && nextDay) throw new InputError('日付を指定する場合は「翌日」を解除してください。')
    const clockOnly = data[key + '_clock_only'] === true || data[key + '_clock_only'] === 'on'
    if (explicit && clockOnly) throw new InputError('日付を指定する場合は「時刻だけを保存」を解除してください。')
    const baseDate = clockOnly ? null : explicit ?? dayDate
    if (!baseDate) {
      clocks[key] = { time: clock, nextDay }
      return [key, null]
    }
    const realDate = dateOnly(nextDay ? nextDate(baseDate) : baseDate)
    const actual = new Date(`${realDate}T${clock.length === 5 ? clock + ':00' : clock}+09:00`)
    const utc = actual.toISOString().replace('.000Z', 'Z')
    if (utc.length !== 20) throw new InputError('保存できる日時の範囲を超えています。')
    return [key, utc]
  })) as Record<TimeKey, string | null>

  for (const prefix of ['planned', 'actual'] as const) {
    const departure = `${prefix}_departure_at` as const
    const arrival = `${prefix}_arrival_at` as const
    const first = kind === 'leg' ? departure : arrival
    const last = kind === 'leg' ? arrival : departure
    const clockStart = clocks[first]
    const clockEnd = clocks[last]
    if ((times[first] && times[last] && times[first] > times[last]) ||
      (clockStart && clockEnd &&
        `${Number(clockStart.nextDay)}${(clockStart.time.length === 5 ? clockStart.time + ':00' : clockStart.time)}` >
        `${Number(clockEnd.nextDay)}${(clockEnd.time.length === 5 ? clockEnd.time + ':00' : clockEnd.time)}`)) {
      throw new InputError('発着の前後関係を確認してください。日をまたぐ場合は「翌日」または別の日付を指定してください。')
    }
  }
  return [...timeKeys.map(key => times[key]), JSON.stringify(clocks)]
}
