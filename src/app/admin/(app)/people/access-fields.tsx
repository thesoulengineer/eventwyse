'use client'

import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { ROLE_LABEL, type StaffRole } from '@/lib/roles'

export type EventOption = { id: string; title: string }
export type BusOption = { id: string; name: string; event_id: string }

/** Role select, stations (volunteers) and events: shared by the invite panel and the Edit sheet. */
export function AccessFields({
  idPrefix,
  role,
  onRole,
  eventIds,
  onEventIds,
  stations,
  onStations,
  events,
  buses,
  errors,
  roleDisabled,
}: {
  idPrefix: string
  role: StaffRole
  onRole: (r: StaffRole) => void
  eventIds: string[]
  onEventIds: (ids: string[]) => void
  stations: string[]
  onStations: (s: string[]) => void
  events: EventOption[]
  buses: BusOption[]
  errors: { events?: string; stations?: string }
  roleDisabled?: boolean
}) {
  const visibleBuses = buses.filter((b) => eventIds.includes(b.event_id))
  const boarding = stations.find((s) => s.startsWith('board:'))
  const toggle = (list: string[], v: string, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v))
  const setBoarding = (value: string | null) => onStations([...stations.filter((s) => !s.startsWith('board:')), ...(value ? [value] : [])])

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-role`} className="text-[13px]">Role</Label>
        <select
          id={`${idPrefix}-role`}
          value={role}
          disabled={roleDisabled}
          onChange={(e) => onRole(e.target.value as StaffRole)}
          className="h-10 rounded-md border border-neutral-200 bg-white px-3 text-sm disabled:opacity-60"
        >
          {(['organiser', 'checkin', 'super_admin'] as const).map((r) => (
            <option key={r} value={r}>{ROLE_LABEL[r]}</option>
          ))}
        </select>
      </div>

      {role === 'checkin' ? (
        <fieldset className="flex flex-col gap-2" aria-describedby={`${idPrefix}-stations-help`}>
          <legend className="mb-1.5 text-[13px] font-medium">Stations (volunteers only)</legend>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={stations.includes('gate')} onCheckedChange={(v) => onStations(toggle(stations, 'gate', v === true))} />
            Gate check-in
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={stations.includes('meal')} onCheckedChange={(v) => onStations(toggle(stations, 'meal', v === true))} />
            Meal service
          </label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={!!boarding}
                onCheckedChange={(v) => setBoarding(v === true ? (visibleBuses.length === 1 ? `board:${visibleBuses[0].id}` : 'board:*') : null)}
              />
              Bus boarding for
            </label>
            <select
              aria-label="Which bus"
              value={boarding ?? 'board:*'}
              disabled={!boarding}
              onChange={(e) => setBoarding(e.target.value)}
              className="h-8 rounded-md border border-neutral-200 bg-white px-2 text-sm disabled:opacity-60"
            >
              {visibleBuses.map((b) => (
                <option key={b.id} value={`board:${b.id}`}>{b.name}</option>
              ))}
              <option value="board:*">All buses</option>
            </select>
          </div>
          <span id={`${idPrefix}-stations-help`} className="text-xs text-neutral-500">
            They only see the stations you tick. A conductor with one bus goes straight to its roll call.
          </span>
          {errors.stations ? <p role="alert" className="text-[13px] text-red-700">{errors.stations}</p> : null}
        </fieldset>
      ) : null}

      {role !== 'super_admin' ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-medium">Events</legend>
          {events.length === 0 ? <p className="text-sm text-neutral-500">No events yet.</p> : null}
          {events.map((e) => (
            <label key={e.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={eventIds.includes(e.id)}
                onCheckedChange={(v) => {
                  const next = toggle(eventIds, e.id, v === true)
                  onEventIds(next)
                  // Drop a chosen bus that is no longer part of the chosen events.
                  if (boarding && boarding !== 'board:*' && !buses.some((b) => `board:${b.id}` === boarding && next.includes(b.event_id))) {
                    setBoarding('board:*')
                  }
                }}
              />
              {e.title}
            </label>
          ))}
          {errors.events ? <p role="alert" className="text-[13px] text-red-700">{errors.events}</p> : null}
        </fieldset>
      ) : (
        <p className="text-[13px] text-neutral-500">Super admins see every event.</p>
      )}
    </>
  )
}
