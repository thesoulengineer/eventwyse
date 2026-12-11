'use client'

import { useRouter } from 'next/navigation'
import { ACTION_GROUP_LABELS, WHEN_LABELS } from './labels'

type Filters = { person: string; action: string; event: string; when: string }

export function AuditFiltersBar({
  filters,
  people,
  events,
}: {
  filters: Filters
  people: { id: string; name: string }[]
  events: { id: string; title: string }[]
}) {
  const router = useRouter()
  function set(key: keyof Filters, value: string) {
    const next = { ...filters, [key]: value }
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v !== 'all'))
    router.push(`/admin/audit${qs.size ? `?${qs}` : ''}`)
  }
  const cls = 'h-10 min-w-40 rounded-md border border-neutral-200 bg-white px-3 text-sm'
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field id="f-person" label="Person">
        <select id="f-person" className={cls} value={filters.person} onChange={(e) => set('person', e.target.value)}>
          <option value="all">Everyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="system">System</option>
        </select>
      </Field>
      <Field id="f-action" label="Action">
        <select id="f-action" className={cls} value={filters.action} onChange={(e) => set('action', e.target.value)}>
          <option value="all">All actions</option>
          {Object.entries(ACTION_GROUP_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field id="f-event" label="Event">
        <select id="f-event" className={cls} value={filters.event} onChange={(e) => set('event', e.target.value)}>
          <option value="all">All events</option>
          {events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
        </select>
      </Field>
      <Field id="f-when" label="When">
        <select id="f-when" className={cls} value={filters.when} onChange={(e) => set('when', e.target.value)}>
          {Object.entries(WHEN_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
    </div>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
      {children}
    </div>
  )
}
