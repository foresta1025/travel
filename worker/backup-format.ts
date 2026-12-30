export const backupFormat = 'travel-archive'
export const formatVersion = 1
export const schemaVersion = 3

// Fixed allowlist, in dependency order. Generated columns, views and runtime settings are excluded.
const times = 'planned_departure_at planned_arrival_at actual_departure_at actual_arrival_at local_clocks'
const publication = 'visibility publication_excluded'
export const backupTables = {
  prefectures: 'code name',
  transport_modes: 'code label',
  trips: 'id title start_date start_precision end_date end_precision time_zone summary region record_kind travel_status visibility distance_m revision created_at updated_at deleted_at',
  trip_private_details: 'trip_id companions cost_yen admin_note',
  trip_prefectures: 'trip_id prefecture_code position',
  trip_modes: 'trip_id mode position',
  tags: 'id name',
  trip_tags: 'trip_id tag_id',
  trip_days: `id trip_id position date title summary lodging note distance_m cost_yen ${publication}`,
  itinerary_items: `id trip_id day_id position kind note ${publication} ${times}`,
  place_details: 'item_id trip_id kind name category prefecture_code municipality_code visit_kind address latitude longitude map_url website_url cost_yen municipality_name',
  leg_details: 'item_id trip_id kind mode origin_item_id destination_item_id origin_name destination_name distance_m fare_yen route_note route_source geometry_ref map_url related_url mode_details_json segments_complete origin_retained_name destination_retained_name',
  leg_waypoints: `id leg_id position name latitude longitude ${publication}`,
  leg_segments: `id leg_id position operator route service_name service_number origin_name destination_name distance_m fare_yen ${publication} ${times}`,
  photos: 'id trip_id item_id position storage_kind storage_key caption alt taken_at demo visibility',
  trip_covers: 'trip_id photo_id',
  import_runs: 'id imported_at',
}
export const tableNames = Object.keys(backupTables) as (keyof typeof backupTables)[]
export const backupColumns = (table: keyof typeof backupTables) => backupTables[table].split(' ')
type Row = Record<string, string | number | null>

export async function readBackup(db: D1Database) {
  // D1 executes batch statements sequentially within a single transaction.
  const results = await db.batch<Row>(tableNames.map(table => {
    const columns = backupColumns(table).join(', ')
    return db.prepare(`SELECT ${columns} FROM ${table} ORDER BY ${columns}`)
  }))
  if (results.some(result => !result.success)) throw new Error('Backup snapshot failed')
  const tables = Object.fromEntries(tableNames.map((table, index) => [table, results[index].results]))
  return {
    format: backupFormat, format_version: formatVersion, schema_version: schemaVersion,
    created_at: new Date().toISOString(),
    row_counts: Object.fromEntries(tableNames.map(table => [table, tables[table].length])),
    tables,
  }
}
