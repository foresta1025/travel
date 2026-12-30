import sample from './sample.json'
import type { ArchiveData, TimelineItem, TravelRepository, Trip, TripListEntry } from './types'

const data = sample as ArchiveData
const places = new Map(data.places.map(place => [place.item_id, place]))
const legs = new Map(data.legs.map(leg => [leg.item_id, leg]))
const photos = new Map(data.photos.map(photo => [photo.id, photo]))

function daysFor(trip: Trip) {
  return data.trip_days
    .filter(day => day.trip_id === trip.id)
    .sort((a, b) => a.day_number - b.day_number)
}

function itemsFor(dayId: string) {
  return data.itinerary_items
    .filter(item => item.day_id === dayId)
    .sort((a, b) => a.position - b.position)
}

function listEntry(trip: Trip): TripListEntry {
  const days = daysFor(trip)
  const names = days.flatMap(day => itemsFor(day.id).map(item => places.get(item.id)?.name))
  return {
    trip,
    cover: trip.cover_photo_id ? photos.get(trip.cover_photo_id) : undefined,
    dayCount: days.length,
    searchText: [trip.title, trip.region, ...trip.prefectures, ...names].join(' '),
  }
}

export const travelRepository: TravelRepository = {
  async listTrips() {
    return [...data.trips].sort((a, b) => b.start_date.localeCompare(a.start_date)).map(listEntry)
  },

  async getTrip(id) {
    const trip = data.trips.find(entry => entry.id === id)
    if (!trip) return undefined

    return {
      ...listEntry(trip),
      days: daysFor(trip).map(day => ({
        day,
        items: itemsFor(day.id).map((item): TimelineItem => {
          if (item.type === 'place') {
            const detail = places.get(item.id)
            if (!detail) throw new Error(`Missing place for ${item.id}`)
            return { ...item, type: 'place', detail, photos: data.photos.filter(photo => photo.item_id === item.id) }
          }
          const detail = legs.get(item.id)
          if (!detail) throw new Error(`Missing leg for ${item.id}`)
          return {
            ...item,
            type: 'leg',
            detail,
            origin: detail.origin_item_id ? places.get(detail.origin_item_id)?.name : undefined,
            destination: detail.destination_item_id ? places.get(detail.destination_item_id)?.name : undefined,
          }
        }),
      })),
    }
  },
}
