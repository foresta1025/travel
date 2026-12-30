import type { TravelRepository, TripDetail, TripListEntry } from './types'

async function request(path: string) {
  const response = await fetch(path, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  })
  if (!response.headers.get('content-type')?.startsWith('application/json')) {
    throw new Error('Travel API did not return JSON')
  }
  return response
}

export const travelRepository: TravelRepository = {
  async listTrips() {
    const response = await request('/api/v1/trips')
    if (!response.ok) throw new Error('Could not load trips')
    return (await response.json() as { trips: TripListEntry[] }).trips
  },

  async getTrip(id) {
    const response = await request(`/api/v1/trips/${encodeURIComponent(id)}`)
    if (response.status === 404) return undefined
    if (!response.ok) throw new Error('Could not load the trip')
    return await response.json() as TripDetail
  },
}
