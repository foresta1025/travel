ALTER TABLE leg_segments ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
  CHECK (visibility IN ('private', 'public'));
ALTER TABLE leg_waypoints ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
  CHECK (visibility IN ('private', 'public'));

CREATE VIEW published_days AS
SELECT d.id, d.trip_id
FROM trip_days d JOIN published_trip_ids t ON t.id = d.trip_id
WHERE d.visibility = 'public';

CREATE VIEW published_items AS
SELECT i.id, i.trip_id, i.day_id, i.kind
FROM itinerary_items i JOIN published_days d ON d.id = i.day_id AND d.trip_id = i.trip_id
WHERE i.visibility = 'public';

CREATE VIEW published_photos AS
SELECT p.id, p.trip_id, p.item_id
FROM photos p JOIN published_trip_ids t ON t.id = p.trip_id
WHERE p.visibility = 'public' AND (
  p.item_id IS NULL OR EXISTS (
    SELECT 1 FROM published_items i WHERE i.id = p.item_id AND i.trip_id = p.trip_id AND i.kind = 'place'
  )
);
