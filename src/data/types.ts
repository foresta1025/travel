export type Mode = 'rail' | 'car' | 'flight' | 'walk' | 'bus' | 'ship' | 'other'

export interface Photo {
  storage_key: string
  caption: string
  alt: string
  demo: boolean
}

export interface Trip {
  id: string
  title: string
  start_date: string | null
  end_date: string | null
  summary: string
  status: 'sample' | 'recorded'
  travel_status: 'unknown' | 'planned' | 'completed'
  region?: string
  prefectures: string[]
  modes: Mode[]
  distance_km?: number
}

export type EventTimeKey = 'planned_arrival_at' | 'planned_departure_at' | 'actual_arrival_at' | 'actual_departure_at'

export interface EventTimes {
  local_clocks?: Partial<Record<EventTimeKey, { time: string; nextDay: boolean }>>
  planned_arrival_at?: string
  planned_departure_at?: string
  actual_arrival_at?: string
  actual_departure_at?: string
}

export interface Segment extends EventTimes {
  operator?: string
  route?: string
  service_name?: string
  service_number?: string
  origin_name?: string
  destination_name?: string
  distance_km?: number
}

interface Place extends EventTimes {
  name: string
  category?: string
  address?: string
  municipality_name?: string
  prefecture_name?: string
  visit_kind?: string
  latitude?: number
  longitude?: number
  map_url?: string
  website_url?: string
}

interface Leg extends EventTimes {
  mode: Mode
  waypoints: string[]
  segments: Segment[]
  distance_km?: number
  route_note?: string
  route_source?: string
  map_url?: string
  related_url?: string
  mode_details: { label: string; value: string }[]
}

export interface TripListEntry {
  trip: Trip
  cover?: Photo
  dayCount: number
  searchText: string
}

export type TimelineItem =
  | { type: 'place'; detail: Place; photos: Photo[]; note?: string }
  | { type: 'leg'; detail: Leg; origin?: string; destination?: string; note?: string }

interface TripDay {
  date: string | null
  day_number: number
  summary?: string
  lodging?: string
  distance_km?: number
  title?: string
  note?: string
}

export interface TripDetail extends TripListEntry {
  days: { day: TripDay; items: TimelineItem[] }[]
}

export interface TravelRepository {
  listTrips(): Promise<TripListEntry[]>
  getTrip(id: string): Promise<TripDetail | undefined>
}
