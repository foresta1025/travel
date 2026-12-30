// Fictional data only. These rows never run against the Phase 2-A working database.
const fixtureId = 'phase-2b-preview-v1'
const statements = [
  `INSERT INTO import_runs (id) VALUES ('${fixtureId}')`,
  `INSERT INTO trips (id, title, start_date, start_precision, end_date, end_precision, summary, record_kind, travel_status, visibility, distance_m)
    VALUES
      ('demo-night', '夜行と乗り換えの検証旅行', '2027-02-10', 'day', '2027-02-11', 'day', 'ローカル検証用の架空旅程。', 'sample', 'completed', 'public', 40000),
      ('demo-drive', '高原の検証ドライブ', '2026-09', 'month', NULL, NULL, '日付と写真が未登録の検証用。', 'recorded', 'completed', 'public', 12300),
      ('demo-plan', '港の検証プラン', NULL, NULL, NULL, NULL, '出発日未定。', 'recorded', 'planned', 'public', 999000),
      ('hidden-draft', 'LEAK_DRAFT', '2099', 'year', NULL, NULL, NULL, 'recorded', 'completed', 'draft', 900000),
      ('hidden-private', 'LEAK_PRIVATE', '2098', 'year', NULL, NULL, NULL, 'recorded', 'completed', 'private', 800000),
      ('hidden-deleted', 'LEAK_DELETED', '2097', 'year', NULL, NULL, NULL, 'recorded', 'completed', 'public', 700000)`,
  "UPDATE trips SET deleted_at = '2027-01-01T00:00:00Z' WHERE id = 'hidden-deleted'",
  "INSERT INTO trip_private_details VALUES ('demo-night', 'LEAK_COMPANION', 999111, 'LEAK_ADMIN_NOTE')",
  `INSERT INTO trip_prefectures VALUES
    ('demo-night', '16', 1), ('demo-night', '17', 2), ('demo-drive', '21', 1),
    ('demo-plan', '47', 1), ('hidden-private', '01', 1)`,
  `INSERT INTO trip_modes VALUES
    ('demo-night','rail',1), ('demo-night','bus',2), ('demo-night','ship',3),
    ('demo-night','car',4), ('demo-night','walk',5), ('demo-night','flight',6), ('demo-drive','car',1)`,
  `INSERT INTO trip_days (id, trip_id, position, date, title, visibility) VALUES
    ('demo-d1','demo-night',1,'2027-02-10','夜行の試験','public'),
    ('demo-secret-day','demo-night',2,NULL,'LEAK_DAY','private'),
    ('demo-d2','demo-night',3,NULL,'日付が未登録の日','public')`,
  `INSERT INTO itinerary_items (id, trip_id, day_id, kind, position, visibility, note,
    planned_departure_at, planned_arrival_at, actual_departure_at, actual_arrival_at) VALUES
    ('demo-stop','demo-night','demo-d1','place',1,'public',NULL,NULL,NULL,NULL,'2027-02-10T12:30:00Z'),
    ('demo-hidden-stop','demo-night','demo-d1','place',2,'private','LEAK_ITEM_NOTE',NULL,NULL,NULL,NULL),
    ('demo-rail','demo-night','demo-d1','leg',3,'public',NULL,'2027-02-10T14:00:00Z','2027-02-10T16:45:00Z','2027-02-10T14:10:00Z','2027-02-10T17:00:00Z'),
    ('demo-hidden-leg','demo-night','demo-d1','leg',4,'private','LEAK_HIDDEN_MOVE',NULL,NULL,NULL,NULL),
    ('demo-on-private-day','demo-night','demo-secret-day','place',1,'public',NULL,NULL,NULL,NULL,NULL),
    ('demo-ferry','demo-night','demo-d2','leg',1,'public',NULL,'2027-02-11T08:00:00Z',NULL,NULL,NULL),
    ('demo-bus','demo-night','demo-d2','leg',2,'public',NULL,NULL,NULL,NULL,NULL),
    ('demo-car','demo-night','demo-d2','leg',3,'public',NULL,NULL,NULL,NULL,NULL),
    ('demo-walk','demo-night','demo-d2','leg',4,'public',NULL,NULL,NULL,NULL,NULL),
    ('demo-flight','demo-night','demo-d2','leg',5,'public',NULL,NULL,NULL,NULL,NULL)`,
  `INSERT INTO place_details (item_id, trip_id, name, category, map_url, cost_yen) VALUES
    ('demo-stop','demo-night','検証駅','駅','https://example.com/map',999222),
    ('demo-hidden-stop','demo-night','LEAK_PLACE','駅',NULL,NULL),
    ('demo-on-private-day','demo-night','LEAK_CHILD_ON_HIDDEN_DAY','駅',NULL,NULL)`,
  `INSERT INTO leg_details (item_id, trip_id, mode, origin_item_id, destination_item_id, destination_name, fare_yen, mode_details_json)
    VALUES ('demo-rail','demo-night','rail','demo-stop','demo-hidden-stop','LEAK_FALLBACK_NAME',999333,
      '[{"label":"路線","value":"検証夜行線"},{"label":"料金","value":"LEAK_CUSTOM_FEE"}]')`,
  `INSERT INTO leg_details (item_id, trip_id, mode) VALUES
    ('demo-ferry','demo-night','ship'), ('demo-bus','demo-night','bus'), ('demo-car','demo-night','car'),
    ('demo-walk','demo-night','walk'), ('demo-flight','demo-night','flight'), ('demo-hidden-leg','demo-night','rail')`,
  `INSERT INTO leg_segments (id, leg_id, position, operator, route, origin_name, destination_name, actual_departure_at, actual_arrival_at, fare_yen, visibility) VALUES
    ('demo-ride-1','demo-rail',1,'検証鉄道A','夜行の前半','検証駅','検証乗換駅','2027-02-10T14:10:00Z','2027-02-10T15:20:00Z',999444,'public'),
    ('demo-ride-secret','demo-rail',2,'LEAK_SEGMENT',NULL,NULL,NULL,NULL,NULL,NULL,'private'),
    ('demo-ride-2','demo-rail',3,'検証鉄道B','夜行の後半','検証乗換駅','検証終点','2027-02-10T15:40:00Z','2027-02-10T17:00:00Z',NULL,'public'),
    ('demo-hidden-parent-segment','demo-hidden-leg',1,'LEAK_SEGMENT_ON_PRIVATE_LEG',NULL,NULL,NULL,NULL,NULL,NULL,'public')`,
  `INSERT INTO leg_waypoints (id, leg_id, position, name, visibility) VALUES
    ('demo-waypoint','demo-rail',1,'検証経由地','public'),
    ('demo-private-waypoint','demo-rail',2,'LEAK_WAYPOINT','private')`,
  `INSERT INTO photos (id, trip_id, item_id, position, storage_kind, storage_key, caption, demo, visibility) VALUES
    ('demo-photo','demo-night','demo-stop',1,'asset','images/ama-harashi.webp','検証用のデモ画像',1,'public'),
    ('demo-secret-photo','demo-night','demo-stop',2,'asset','images/yamanaka.webp','LEAK_PRIVATE_PHOTO',1,'private'),
    ('demo-hidden-parent-photo','demo-night','demo-hidden-stop',1,'asset','images/nanki.webp','LEAK_PHOTO_ON_PRIVATE_PLACE',1,'public'),
    ('demo-r2-photo','demo-night',NULL,1,'r2','LEAK_STORAGE_KEY','LEAK_FUTURE_R2',1,'public'),
    ('demo-non-demo','demo-night',NULL,2,'asset','images/nanki.webp','LEAK_NON_DEMO_ASSET',0,'public'),
    ('demo-unknown-asset','demo-night',NULL,3,'asset','images/not-allowlisted.webp','LEAK_UNKNOWN_ASSET',1,'public'),
    ('demo-private-cover','demo-drive',NULL,1,'asset','images/yamanaka.webp','LEAK_HIDDEN_COVER',1,'private')`,
  "INSERT INTO trip_covers VALUES ('demo-night','demo-photo'), ('demo-drive','demo-private-cover')",
]

export async function seedPreviewFixtures(db) {
  if (await db.prepare('SELECT id FROM import_runs WHERE id = ?').bind(fixtureId).first()) return
  await db.batch(statements.map(sql => db.prepare(sql)))
}
