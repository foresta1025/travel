export type Mode = 'rail' | 'car' | 'flight' | 'walk' | 'bus' | 'ship' | 'other'
export type Visibility = 'private' | 'public'

export interface Photo {
  id: string
  trip_id: string
  item_id?: string
  storage_key: string
  caption: string
  alt: string
  demo: boolean
  visibility: Visibility
}

export interface Trip {
  id: string
  title: string
  start_date: string
  end_date?: string | null
  date_precision: 'day' | 'month'
  summary: string
  status: 'sample' | 'recorded'
  region?: string
  prefectures: string[]
  modes: Mode[]
  distance_km?: number | null
  cost?: number | null
  note?: string
  cover_photo_id?: string
  visibility: Visibility
}

export interface TripDay {
  id: string
  trip_id: string
  date: string
  day_number: number
  note?: string
}

interface ItineraryItem {
  id: string
  day_id: string
  position: number
  note?: string
  visibility: Visibility
}

export interface Place {
  item_id: string
  name: string
  category?: string
  arrival_at?: string | null
  departure_at?: string | null
  address?: string
  latitude?: number | null
  longitude?: number | null
  prefecture_code?: string
  municipality_code?: string
  map_url?: string
  cost?: number | null
}

export interface Leg {
  item_id: string
  origin_item_id?: string
  destination_item_id?: string
  mode: Mode
  departure_at?: string | null
  arrival_at?: string | null
  waypoints?: string[]
  distance_km?: number | null
  fare?: number | null
  route_note?: string
  route_source?: string
  geometry_ref?: string
  map_url?: string
  mode_details?: { label: string; value: string }[]
}

export interface ArchiveData {
  trips: Trip[]
  trip_days: TripDay[]
  itinerary_items: (ItineraryItem & { type: 'place' | 'leg' })[]
  places: Place[]
  legs: Leg[]
  photos: Photo[]
}

export interface TripListEntry {
  trip: Trip
  cover?: Photo
  dayCount: number
  searchText: string
}

export type TimelineItem =
  | (ItineraryItem & { type: 'place'; detail: Place; photos: Photo[] })
  | (ItineraryItem & { type: 'leg'; detail: Leg; origin?: string; destination?: string })

export interface TripDetail extends TripListEntry {
  days: { day: TripDay; items: TimelineItem[] }[]
}

export interface TravelRepository {
  listTrips(): Promise<TripListEntry[]>
  getTrip(id: string): Promise<TripDetail | undefined>
}
