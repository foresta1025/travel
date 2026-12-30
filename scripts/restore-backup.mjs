import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { backupColumns, backupFormat, formatVersion, readBackup, schemaVersion, tableNames } from '../worker/backup-format.ts'
import { localConfig, openLocalD1, projectRoot } from './local-d1.mjs'

const referenceTables = ['prefectures', 'transport_modes']
const writableTables = tableNames.filter(table => !referenceTables.includes(table))
const timeColumns = ['planned_departure_at', 'planned_arrival_at', 'actual_departure_at', 'actual_arrival_at']
const clockFormat = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/
const encoder = new TextEncoder()

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const matchesKeys = (value, keys) => isObject(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
const reject = message => { throw new Error(message) }

export function parseBackup(text) {
  let data
  try { data = JSON.parse(text) } catch { reject('JSONを読み取れません。') }
  if (!matchesKeys(data, ['format', 'format_version', 'schema_version', 'created_at', 'row_counts', 'tables', 'sha256']) ||
      data.format !== backupFormat || data.format_version !== formatVersion || data.schema_version !== schemaVersion) {
    reject('バックアップ形式またはバージョンが未対応です。')
  }
  const created = new Date(data.created_at)
  if (typeof data.created_at !== 'string' || !Number.isFinite(created.valueOf()) || created.toISOString() !== data.created_at) {
    reject('バックアップ作成日時が正しくありません。')
  }
  if (!matchesKeys(data.tables, tableNames) || !matchesKeys(data.row_counts, tableNames)) reject('テーブル一覧が一致しません。')
  for (const table of tableNames) {
    const rows = data.tables[table]
    if (!Array.isArray(rows) || rows.length !== data.row_counts[table]) reject(`件数が一致しません（${table}）。`)
    const columns = backupColumns(table)
    for (const row of rows) {
      if (!matchesKeys(row, columns)) reject(`列の構造が一致しません（${table}）。`)
    }
  }
  const { sha256, ...payload } = data
  if (sha256 !== createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex')) {
    reject('バックアップのチェックサムが一致しません。')
  }
  return data
}

function validValue(value, column) {
  if (value === null) return !column.notnull && !column.pk
  if (column.type === 'TEXT') return typeof value === 'string'
  if (column.type === 'INTEGER') return Number.isSafeInteger(value)
  return column.type === 'REAL' && typeof value === 'number' && Number.isFinite(value)
}

function validateDetails(row, table) {
  try {
    if ('local_clocks' in row) {
      const clocks = JSON.parse(row.local_clocks)
      if (!isObject(clocks) || Object.entries(clocks).some(([key, value]) =>
        !timeColumns.includes(key) || row[key] !== null || !matchesKeys(value, ['time', 'nextDay']) ||
        typeof value.time !== 'string' || !clockFormat.test(value.time) || typeof value.nextDay !== 'boolean')) {
        reject('clock shape')
      }
    }
    if ('mode_details_json' in row) {
      const details = JSON.parse(row.mode_details_json)
      if (!Array.isArray(details) || details.some(entry => !matchesKeys(entry, ['label', 'value']) ||
        typeof entry.label !== 'string' || typeof entry.value !== 'string')) reject('mode detail shape')
    }
  } catch { reject(`日時または交通手段の詳細が正しくありません（${table}）。`) }
}

// Keep each bound JSON parameter below D1's 2 MB statement value limit.
function* rowBatches(rows) {
  const maxBytes = 1_900_000
  let rowsJson = []
  let bytes = 2
  for (const row of rows) {
    const json = JSON.stringify(row)
    const size = encoder.encode(json).length + 1
    if (size + 2 > maxBytes) reject('1件あたりのデータが復元ツールの上限を超えています。')
    if (bytes + size > maxBytes) {
      yield '[' + rowsJson.join(',') + ']'
      rowsJson = []
      bytes = 2
    }
    rowsJson.push(json)
    bytes += size
  }
  if (rowsJson.length) yield '[' + rowsJson.join(',') + ']'
}

// This helper operates on the isolated local D1 created below. There is no restore endpoint in the Worker.
export async function restoreBackup(db, data) {
  const before = await readBackup(db)
  if (writableTables.some(table => before.tables[table].length)) reject('復元先が空ではありません。')
  for (const table of referenceTables) {
    if (!isDeepStrictEqual(data.tables[table], before.tables[table])) reject(`参照マスターが一致しません（${table}）。`)
  }
  const schema = await db.batch(writableTables.map(table => db.prepare(`PRAGMA table_info(${table})`)))
  const hasRows = writableTables.map(table => `EXISTS (SELECT 1 FROM ${table})`).join(' OR ')
  const statements = [db.prepare(`INSERT INTO itinerary_write_guard (ok) SELECT CASE WHEN ${hasRows} THEN 0 ELSE 1 END`)]
  for (const [index, table] of writableTables.entries()) {
    const columns = backupColumns(table)
    if (schema[index].results.length !== columns.length || schema[index].results.some(column => !columns.includes(column.name))) {
      reject(`復元先のスキーマが一致しません（${table}）。`)
    }
    for (const row of data.tables[table]) {
      if (schema[index].results.some(column => !validValue(row[column.name], column))) reject(`列の型が正しくありません（${table}）。`)
      validateDetails(row, table)
    }
    const sql = `INSERT INTO ${table} (${columns.join(', ')})
      SELECT ${columns.map(column => `json_extract(value, '$.${column}')`).join(', ')} FROM json_each(?)`
    for (const rows of rowBatches(data.tables[table])) statements.push(db.prepare(sql).bind(rows))
  }
  statements.push(db.prepare('DELETE FROM itinerary_write_guard'))
  try { await db.batch(statements) } catch { reject('参照・必須値・重複などの整合性検査に失敗しました。復元は取り消されました。') }
  const restored = await readBackup(db)
  for (const table of tableNames) {
    // Table rows may be in a different JSON property or array order. IDs and positions are compared as stored values.
    const columns = backupColumns(table)
    const rows = values => values.map(row => JSON.stringify(columns.map(column => row[column]))).sort()
    if (!isDeepStrictEqual(rows(data.tables[table]), rows(restored.tables[table]))) reject(`復元後の照合に失敗しました（${table}）。`)
  }
  return restored.row_counts
}

export async function verifyBackup(data, { keep = false } = {}) {
  const root = join(projectRoot, '.wrangler', 'backups')
  await mkdir(root, { recursive: true })
  const state = await mkdtemp(join(root, 'restore-'))
  let complete = false
  try {
    execFileSync(process.execPath, [join(projectRoot, 'node_modules/wrangler/bin/wrangler.js'),
      'd1', 'migrations', 'apply', 'DB', '--local', '--config', localConfig, '--persist-to', state, '--force'],
    { cwd: projectRoot, stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } })
    const local = await openLocalD1(state)
    let counts
    try { counts = await restoreBackup(local.db, data) } finally { await local.dispose() }
    complete = true
    return { counts, directory: keep ? state : undefined }
  } finally {
    if (!complete || !keep) await rm(state, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [mode, file, ...extra] = process.argv.slice(2)
  if (!['check', 'restore'].includes(mode) || !file || extra.length) {
    console.error('使い方: npm run backup:local -- <check|restore> <バックアップのパス>')
    process.exitCode = 1
  } else {
    try {
      const data = parseBackup(await readFile(file, 'utf8').catch(() => reject('バックアップファイルを開けません。')))
      const { counts, directory } = await verifyBackup(data, { keep: mode === 'restore' })
      console.log(`検証完了。旅行 ${counts.trips} 件、日別記録 ${counts.trip_days} 件、時程 ${counts.itinerary_items} 件。`)
      if (directory) console.log(`復元先: ${relative(projectRoot, directory)}`)
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  }
}
