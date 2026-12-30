ALTER TABLE trip_days ADD COLUMN publication_excluded INTEGER NOT NULL DEFAULT 0
  CHECK (publication_excluded IN (0, 1));
-- Pre-existing private records require an explicit choice before bulk publication.
UPDATE trip_days SET publication_excluded = 1 WHERE visibility = 'private';

ALTER TABLE itinerary_items ADD COLUMN publication_excluded INTEGER NOT NULL DEFAULT 0
  CHECK (publication_excluded IN (0, 1));
-- Pre-existing private records require an explicit choice before bulk publication.
UPDATE itinerary_items SET publication_excluded = 1 WHERE visibility = 'private';

ALTER TABLE leg_waypoints ADD COLUMN publication_excluded INTEGER NOT NULL DEFAULT 0
  CHECK (publication_excluded IN (0, 1));
-- Pre-existing private records require an explicit choice before bulk publication.
UPDATE leg_waypoints SET publication_excluded = 1 WHERE visibility = 'private';

ALTER TABLE leg_segments ADD COLUMN publication_excluded INTEGER NOT NULL DEFAULT 0
  CHECK (publication_excluded IN (0, 1));
-- Pre-existing private records require an explicit choice before bulk publication.
UPDATE leg_segments SET publication_excluded = 1 WHERE visibility = 'private';

ALTER TABLE itinerary_items ADD COLUMN local_clocks TEXT NOT NULL DEFAULT '{}'
  CHECK (json_type(local_clocks) = 'object');

ALTER TABLE leg_segments ADD COLUMN local_clocks TEXT NOT NULL DEFAULT '{}'
  CHECK (json_type(local_clocks) = 'object');

ALTER TABLE leg_details ADD COLUMN origin_retained_name TEXT;

ALTER TABLE leg_details ADD COLUMN destination_retained_name TEXT;

-- The first write in an itinerary transaction checks the trip revision.
CREATE TABLE itinerary_write_guard (
  ok INTEGER PRIMARY KEY CONSTRAINT itinerary_revision_conflict CHECK (ok = 1)
) STRICT;

ALTER TABLE place_details ADD COLUMN municipality_name TEXT;
