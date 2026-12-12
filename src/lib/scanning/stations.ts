/** my_scan_stations(): the events a person can scan and their stations there. */
export type StationEntry =
  | { station: 'gate' }
  | { station: 'meal' }
  | { station: 'board'; bus_id: string; name: string; departs_at: string | null; departed_at: string | null }

export type ScanEvent = {
  event_id: string
  title: string
  starts_at: string
  ends_at: string | null
  phase: string
  manager: boolean
  stations: StationEntry[]
}

export function stationHref(eventId: string, s: StationEntry): string {
  return s.station === 'board' ? `/scan/${eventId}/bus/${s.bus_id}` : `/scan/${eventId}/${s.station}`
}

export function stationTitle(s: StationEntry): string {
  if (s.station === 'gate') return 'Gate check-in'
  if (s.station === 'meal') return 'Meal service'
  return `${s.name} · boarding`
}

export function stationShort(s: StationEntry): string {
  if (s.station === 'gate') return 'Gate'
  if (s.station === 'meal') return 'Meals'
  return s.name
}
