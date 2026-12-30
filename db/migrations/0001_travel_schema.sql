CREATE TABLE prefectures (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  CHECK (code GLOB '[0-9][0-9]')
) STRICT;

INSERT INTO prefectures VALUES
  ('01','北海道'), ('02','青森県'), ('03','岩手県'), ('04','宮城県'), ('05','秋田県'),
  ('06','山形県'), ('07','福島県'), ('08','茨城県'), ('09','栃木県'), ('10','群馬県'),
  ('11','埼玉県'), ('12','千葉県'), ('13','東京都'), ('14','神奈川県'), ('15','新潟県'),
  ('16','富山県'), ('17','石川県'), ('18','福井県'), ('19','山梨県'), ('20','長野県'),
  ('21','岐阜県'), ('22','静岡県'), ('23','愛知県'), ('24','三重県'), ('25','滋賀県'),
  ('26','京都府'), ('27','大阪府'), ('28','兵庫県'), ('29','奈良県'), ('30','和歌山県'),
  ('31','鳥取県'), ('32','島根県'), ('33','岡山県'), ('34','広島県'), ('35','山口県'),
  ('36','徳島県'), ('37','香川県'), ('38','愛媛県'), ('39','高知県'), ('40','福岡県'),
  ('41','佐賀県'), ('42','長崎県'), ('43','熊本県'), ('44','大分県'), ('45','宮崎県'),
  ('46','鹿児島県'), ('47','沖縄県');

CREATE TABLE transport_modes (
  code TEXT PRIMARY KEY,
  label TEXT NOT NULL UNIQUE
) STRICT;

INSERT INTO transport_modes VALUES
  ('car','自動車'), ('walk','徒歩'), ('bus','バス'), ('rail','鉄道'),
  ('ship','フェリー'), ('flight','飛行機'), ('other','その他');

CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  start_date TEXT,
  start_precision TEXT,
  end_date TEXT,
  end_precision TEXT,
  time_zone TEXT NOT NULL DEFAULT 'Asia/Tokyo',
  summary TEXT,
  region TEXT,
  record_kind TEXT NOT NULL DEFAULT 'recorded' CHECK (record_kind IN ('sample','recorded')),
  travel_status TEXT NOT NULL DEFAULT 'unknown' CHECK (travel_status IN ('unknown','planned','completed')),
  visibility TEXT NOT NULL DEFAULT 'draft' CHECK (visibility IN ('draft','private','public')),
  distance_m INTEGER CHECK (distance_m >= 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  deleted_at TEXT,
  CHECK (CASE WHEN start_date IS NULL THEN start_precision IS NULL
    WHEN start_precision = 'day' THEN length(start_date) = 10 AND date(start_date, '+0 days') IS start_date
    WHEN start_precision = 'month' THEN length(start_date) = 7 AND date(start_date || '-01', '+0 days') IS start_date || '-01'
    WHEN start_precision = 'year' THEN start_date GLOB '[0-9][0-9][0-9][0-9]'
    ELSE 0 END),
  CHECK (CASE WHEN end_date IS NULL THEN end_precision IS NULL
    WHEN end_precision = 'day' THEN length(end_date) = 10 AND date(end_date, '+0 days') IS end_date
    WHEN end_precision = 'month' THEN length(end_date) = 7 AND date(end_date || '-01', '+0 days') IS end_date || '-01'
    WHEN end_precision = 'year' THEN end_date GLOB '[0-9][0-9][0-9][0-9]'
    ELSE 0 END),
  CHECK (start_date <= CASE end_precision
    WHEN 'year' THEN end_date || '-12-31' WHEN 'month' THEN end_date || '-31' ELSE end_date END)
) STRICT;

CREATE INDEX trips_visibility_start ON trips(visibility, start_date, id) WHERE deleted_at IS NULL;

-- This table is admin-only by contract. Never serialize it in a public response.
CREATE TABLE trip_private_details (
  trip_id TEXT PRIMARY KEY REFERENCES trips(id) ON DELETE CASCADE,
  companions TEXT,
  cost_yen INTEGER CHECK (cost_yen >= 0),
  admin_note TEXT
) STRICT;

CREATE TABLE trip_prefectures (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  prefecture_code TEXT NOT NULL REFERENCES prefectures(code),
  position INTEGER NOT NULL CHECK (position > 0),
  UNIQUE (trip_id, position),
  PRIMARY KEY (trip_id, prefecture_code)
) STRICT;

CREATE TABLE trip_modes (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  mode TEXT NOT NULL REFERENCES transport_modes(code),
  position INTEGER NOT NULL CHECK (position > 0),
  UNIQUE (trip_id, position),
  PRIMARY KEY (trip_id, mode)
) STRICT;

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0)
) STRICT;

CREATE TABLE trip_tags (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (trip_id, tag_id)
) STRICT;

CREATE TABLE trip_days (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position > 0),
  date TEXT CHECK (date(date, '+0 days') IS date),
  title TEXT,
  summary TEXT,
  lodging TEXT,
  note TEXT,
  distance_m INTEGER CHECK (distance_m >= 0),
  cost_yen INTEGER CHECK (cost_yen >= 0),
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  UNIQUE (trip_id, position),
  UNIQUE (trip_id, id)
) STRICT;

-- Deferred links require exactly one matching detail when a write batch commits.
CREATE TABLE itinerary_items (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  day_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  kind TEXT NOT NULL CHECK (kind IN ('place','leg')),
  note TEXT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  planned_departure_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', planned_departure_at, '+0 seconds') IS planned_departure_at),
  planned_arrival_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', planned_arrival_at, '+0 seconds') IS planned_arrival_at),
  actual_departure_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', actual_departure_at, '+0 seconds') IS actual_departure_at),
  actual_arrival_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', actual_arrival_at, '+0 seconds') IS actual_arrival_at),
  place_ref TEXT GENERATED ALWAYS AS (CASE WHEN kind = 'place' THEN id END) VIRTUAL,
  leg_ref TEXT GENERATED ALWAYS AS (CASE WHEN kind = 'leg' THEN id END) VIRTUAL,
  CHECK (CASE kind WHEN 'leg' THEN planned_departure_at <= planned_arrival_at ELSE planned_arrival_at <= planned_departure_at END),
  CHECK (CASE kind WHEN 'leg' THEN actual_departure_at <= actual_arrival_at ELSE actual_arrival_at <= actual_departure_at END),
  FOREIGN KEY (trip_id, day_id) REFERENCES trip_days(trip_id, id) ON DELETE CASCADE,
  FOREIGN KEY (place_ref) REFERENCES place_details(item_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (leg_ref) REFERENCES leg_details(item_id) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE (day_id, position),
  UNIQUE (trip_id, id, kind)
) STRICT;

CREATE TABLE place_details (
  item_id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'place' CHECK (kind = 'place'),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  category TEXT,
  prefecture_code TEXT REFERENCES prefectures(code),
  municipality_code TEXT CHECK (municipality_code GLOB '[0-9][0-9][0-9][0-9][0-9]'),
  visit_kind TEXT CHECK (visit_kind IN ('visit','stay','stop','pass')),
  address TEXT,
  latitude REAL CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL CHECK (longitude BETWEEN -180 AND 180),
  map_url TEXT,
  website_url TEXT,
  cost_yen INTEGER CHECK (cost_yen >= 0),
  FOREIGN KEY (trip_id, item_id, kind) REFERENCES itinerary_items(trip_id, id, kind) ON DELETE CASCADE,
  UNIQUE (trip_id, item_id)
) STRICT;

CREATE TABLE leg_details (
  item_id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'leg' CHECK (kind = 'leg'),
  mode TEXT NOT NULL REFERENCES transport_modes(code),
  origin_item_id TEXT,
  destination_item_id TEXT,
  origin_name TEXT,
  destination_name TEXT,
  distance_m INTEGER CHECK (distance_m >= 0),
  fare_yen INTEGER CHECK (fare_yen >= 0),
  route_note TEXT,
  route_source TEXT,
  geometry_ref TEXT,
  map_url TEXT,
  related_url TEXT,
  mode_details_json TEXT NOT NULL DEFAULT '[]' CHECK (json_type(mode_details_json) = 'array'),
  segments_complete INTEGER NOT NULL DEFAULT 0 CHECK (segments_complete IN (0,1)),
  FOREIGN KEY (trip_id, item_id, kind) REFERENCES itinerary_items(trip_id, id, kind) ON DELETE CASCADE,
  FOREIGN KEY (trip_id, origin_item_id) REFERENCES place_details(trip_id, item_id),
  FOREIGN KEY (trip_id, destination_item_id) REFERENCES place_details(trip_id, item_id)
) STRICT;

CREATE INDEX leg_origin ON leg_details(trip_id, origin_item_id);
CREATE INDEX leg_destination ON leg_details(trip_id, destination_item_id);

CREATE TABLE leg_waypoints (
  id TEXT PRIMARY KEY,
  leg_id TEXT NOT NULL REFERENCES leg_details(item_id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  latitude REAL CHECK (latitude BETWEEN -90 AND 90),
  longitude REAL CHECK (longitude BETWEEN -180 AND 180),
  UNIQUE (leg_id, position)
) STRICT;

CREATE TABLE leg_segments (
  id TEXT PRIMARY KEY,
  leg_id TEXT NOT NULL REFERENCES leg_details(item_id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position > 0),
  operator TEXT,
  route TEXT,
  service_name TEXT,
  service_number TEXT,
  origin_name TEXT,
  destination_name TEXT,
  planned_departure_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', planned_departure_at, '+0 seconds') IS planned_departure_at),
  planned_arrival_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', planned_arrival_at, '+0 seconds') IS planned_arrival_at),
  actual_departure_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', actual_departure_at, '+0 seconds') IS actual_departure_at),
  actual_arrival_at TEXT CHECK (strftime('%Y-%m-%dT%H:%M:%SZ', actual_arrival_at, '+0 seconds') IS actual_arrival_at),
  distance_m INTEGER CHECK (distance_m >= 0),
  fare_yen INTEGER CHECK (fare_yen >= 0),
  CHECK (planned_departure_at <= planned_arrival_at),
  CHECK (actual_departure_at <= actual_arrival_at),
  UNIQUE (leg_id, position)
) STRICT;

CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  item_id TEXT,
  position INTEGER NOT NULL CHECK (position > 0),
  storage_kind TEXT NOT NULL DEFAULT 'asset' CHECK (storage_kind IN ('asset','r2')),
  storage_key TEXT NOT NULL,
  caption TEXT,
  alt TEXT NOT NULL DEFAULT '',
  taken_at TEXT,
  demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0,1)),
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  FOREIGN KEY (trip_id, item_id) REFERENCES place_details(trip_id, item_id) ON DELETE CASCADE,
  UNIQUE (trip_id, id)
) STRICT;

CREATE INDEX photo_order ON photos(trip_id, item_id, position);

CREATE TABLE trip_covers (
  trip_id TEXT PRIMARY KEY REFERENCES trips(id) ON DELETE CASCADE,
  photo_id TEXT NOT NULL,
  FOREIGN KEY (trip_id, photo_id) REFERENCES photos(trip_id, id) ON DELETE CASCADE
) STRICT;

CREATE TABLE import_runs (
  id TEXT PRIMARY KEY,
  imported_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
) STRICT;

-- Public API code must also filter descendants and select an explicit field allowlist.
CREATE VIEW published_trip_ids AS
SELECT id FROM trips WHERE visibility = 'public' AND deleted_at IS NULL;

-- One row per leg. Parent values take precedence independently for each metric.
-- Segment sums are eligible only when coverage and all values for that metric are known.
CREATE VIEW leg_metrics AS
WITH segment_totals AS (
  SELECT leg_id,
    CASE WHEN COUNT(distance_m) = COUNT(*) THEN SUM(distance_m) END AS distance_m,
    CASE WHEN COUNT(fare_yen) = COUNT(*) THEN SUM(fare_yen) END AS fare_yen,
    MIN(position) AS first_position, MAX(position) AS last_position
  FROM leg_segments GROUP BY leg_id
)
SELECT l.item_id, l.trip_id,
  COALESCE(l.distance_m, CASE WHEN l.segments_complete = 1 THEN totals.distance_m END) AS distance_m,
  COALESCE(l.fare_yen, CASE WHEN l.segments_complete = 1 THEN totals.fare_yen END) AS fare_yen,
  CASE WHEN i.planned_departure_at IS NOT NULL AND i.planned_arrival_at IS NOT NULL
    THEN unixepoch(i.planned_arrival_at) - unixepoch(i.planned_departure_at)
    WHEN l.segments_complete = 1 AND first.planned_departure_at <= last.planned_arrival_at
    THEN unixepoch(last.planned_arrival_at) - unixepoch(first.planned_departure_at)
  END AS planned_elapsed_seconds,
  CASE WHEN i.actual_departure_at IS NOT NULL AND i.actual_arrival_at IS NOT NULL
    THEN unixepoch(i.actual_arrival_at) - unixepoch(i.actual_departure_at)
    WHEN l.segments_complete = 1 AND first.actual_departure_at <= last.actual_arrival_at
    THEN unixepoch(last.actual_arrival_at) - unixepoch(first.actual_departure_at)
  END AS actual_elapsed_seconds
FROM leg_details l
JOIN itinerary_items i ON i.id = l.item_id
LEFT JOIN segment_totals totals ON totals.leg_id = l.item_id
LEFT JOIN leg_segments first ON first.leg_id = l.item_id AND first.position = totals.first_position
LEFT JOIN leg_segments last ON last.leg_id = l.item_id AND last.position = totals.last_position;
