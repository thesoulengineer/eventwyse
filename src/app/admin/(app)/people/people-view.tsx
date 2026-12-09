'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { formatRelative, initial } from '@/lib/format'
import { ROLE_LABEL, stationLabel, type StaffRole } from '@/lib/roles'
import type { Database } from '@/types/supabase'
import { AccessFields, type BusOption, type EventOption } from './access-fields'
import {
  inviteStaff,
  removeAccess,
  removeFromEvent,
  resendInvite,
  resetAuthenticator,
  revokeInvite,
  updateAccess,
  type ActionResult,
} from './actions'

type Person = Database['public']['Functions']['staff_directory']['Returns'][number]
type Assignment = { event_id: string; title: string; stations: string[] }

export function PeopleView({ meId, people, events, buses }: { meId: string; people: Person[]; events: EventOption[]; buses: BusOption[] }) {
  const [editing, setEditing] = useState<Person | null>(null)
  const busNames = Object.fromEntries(buses.map((b) => [b.id, b.name]))

  const sorted = [...people].sort((a, b) => {
    const rank = (p: Person) => (p.kind === 'invite' ? 3 : p.staff_role === 'super_admin' ? 0 : p.staff_role === 'organiser' ? 1 : 2)
    return rank(a) - rank(b) || (a.full_name ?? a.email ?? '').localeCompare(b.full_name ?? b.email ?? '')
  })

  return (
    <>
      <PageHeader
        title="Organisers"
        description="People who can run events with you."
        actions={
          <Button className="h-10 px-3.5 text-sm" onClick={() => document.getElementById('invite-email')?.focus()}>
            Invite person
          </Button>
        }
      />
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-[2_1_480px] overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                {['Person', 'Role', 'Events', 'Last active', 'Status'].map((h) => (
                  <th key={h} scope="col" className="border-b border-neutral-200 px-3 py-2.5 text-left text-xs font-medium whitespace-nowrap text-neutral-500">{h}</th>
                ))}
                <th scope="col" className="border-b border-neutral-200 px-3 py-2.5"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => {
                const assignments = (p.assignments as Assignment[]) ?? []
                const name = p.full_name || '—'
                return (
                  <tr key={p.profile_id ?? p.invite_id}>
                    <Td>
                      <span className="flex items-center gap-2.5">
                        <span className="flex size-7 flex-none items-center justify-center rounded-full bg-neutral-100 text-xs font-semibold">
                          {p.full_name ? initial(p.full_name) : '?'}
                        </span>
                        <span className="flex flex-col">
                          <span className="font-medium">{name}</span>
                          <span className="text-xs text-neutral-500">{p.email}</span>
                        </span>
                      </span>
                    </Td>
                    <Td>
                      <Pill tone={p.staff_role === 'super_admin' ? 'dark' : 'neutral'}>{ROLE_LABEL[p.staff_role]}</Pill>
                    </Td>
                    <Td className="min-w-40 text-[13px] text-neutral-600">{eventsSummary(p.staff_role, assignments, busNames)}</Td>
                    <Td className="whitespace-nowrap text-neutral-500">
                      {p.kind === 'person' ? (p.profile_id === meId ? 'Now' : formatRelative(p.last_sign_in_at)) : '—'}
                    </Td>
                    <Td>
                      {p.kind === 'invite' ? (
                        <Pill tone="amber">{new Date(p.expires_at!) <= new Date() ? 'Invite expired' : 'Invite sent'}</Pill>
                      ) : p.mfa_enrolled ? (
                        <Pill tone="green">Active</Pill>
                      ) : (
                        <Pill tone="amber">No authenticator</Pill>
                      )}
                    </Td>
                    <Td className="text-right">
                      <Button variant="outline" className="h-8 px-3 text-[13px]" aria-label={`Edit ${p.full_name ?? p.email}`} onClick={() => setEditing(p)}>
                        Edit
                      </Button>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
          <InvitePanel events={events} buses={buses} />
          <RolesTable />
        </div>
      </div>
      <EditSheet key={editing?.profile_id ?? editing?.invite_id ?? 'none'} person={editing} meId={meId} events={events} buses={buses} onClose={() => setEditing(null)} />
    </>
  )
}

function eventsSummary(role: StaffRole, assignments: Assignment[], busNames: Record<string, string>) {
  if (role === 'super_admin') return 'All events'
  if (!assignments.length) return '—'
  const titles = assignments.map((a) => a.title).join(', ')
  if (role !== 'checkin') return titles
  const stations = [...new Set(assignments.flatMap((a) => a.stations))].map((s) => stationLabel(s, busNames))
  return stations.length ? `${titles} · ${stations.join(', ')}` : titles
}

function Td({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <td className={`border-b border-neutral-100 p-3 align-middle ${className}`}>{children}</td>
}

function useAction() {
  const [pending, start] = useTransition()
  const run = (fn: () => Promise<ActionResult>, onOk?: () => void, onError?: (r: Extract<ActionResult, { ok: false }>) => void) =>
    start(async () => {
      const r = await fn()
      if (r.ok) {
        if (r.message) toast.success(r.message)
        onOk?.()
      } else if (onError) onError(r)
      else toast.error(r.error)
    })
  return { pending, run }
}

function InvitePanel({ events, buses }: { events: EventOption[]; buses: BusOption[] }) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<StaffRole>('organiser')
  const [eventIds, setEventIds] = useState<string[]>([])
  const [stations, setStations] = useState<string[]>([])
  const [errors, setErrors] = useState<{ email?: string; events?: string; stations?: string }>({})
  const { pending, run } = useAction()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    const next: typeof errors = {}
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) next.email = 'Enter a valid email address.'
    if (role !== 'super_admin' && eventIds.length === 0) next.events = 'Choose at least one event.'
    if (role === 'checkin' && stations.length === 0) next.stations = 'Choose at least one station.'
    setErrors(next)
    if (Object.keys(next).length) return
    run(
      () => inviteStaff({ email, role, eventIds: role === 'super_admin' ? [] : eventIds, stations: role === 'checkin' ? stations : [] }),
      () => {
        setEmail('')
        setEventIds([])
        setStations([])
      },
      (r) => setErrors({ [r.field ?? 'email']: r.error }),
    )
  }

  return (
    <section className="flex flex-col rounded-lg border border-neutral-200 bg-white" aria-labelledby="invite-title">
      <div className="flex flex-col gap-0.5 px-4 pt-4 pb-1">
        <h2 id="invite-title" className="text-[15px] font-semibold">Invite someone</h2>
        <p className="text-[13px] text-neutral-500">They get an email link to create their account.</p>
      </div>
      <form className="flex flex-col gap-3 px-4 pt-3 pb-4" onSubmit={submit} noValidate>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-email" className="text-[13px]">Email</Label>
          <Input id="invite-email" type="email" placeholder="name@example.com" className="h-10 text-sm" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} />
          {errors.email ? <p role="alert" className="text-[13px] text-red-700">{errors.email}</p> : null}
        </div>
        <AccessFields
          idPrefix="invite"
          role={role}
          onRole={setRole}
          eventIds={eventIds}
          onEventIds={setEventIds}
          stations={stations}
          onStations={setStations}
          events={events}
          buses={buses}
          errors={errors}
        />
        <Button type="submit" className="h-10 text-sm" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Send invite
        </Button>
      </form>
    </section>
  )
}

function EditSheet({
  person,
  meId,
  events,
  buses,
  onClose,
}: {
  person: Person | null
  meId: string
  events: EventOption[]
  buses: BusOption[]
  onClose: () => void
}) {
  const assignments = ((person?.assignments as Assignment[]) ?? []) as Assignment[]
  const [role, setRole] = useState<StaffRole>(person?.staff_role ?? 'organiser')
  const [eventIds, setEventIds] = useState<string[]>(assignments.map((a) => a.event_id))
  const [stations, setStations] = useState<string[]>([...new Set(assignments.flatMap((a) => a.stations))])
  const [errors, setErrors] = useState<{ events?: string; stations?: string }>({})
  const [confirm, setConfirm] = useState<null | 'reset' | 'remove' | 'revoke'>(null)
  const { pending, run } = useAction()
  if (!person) return null

  const isInvite = person.kind === 'invite'
  const isMe = person.profile_id === meId
  const label = person.full_name || person.email || 'this person'

  function save() {
    const next: typeof errors = {}
    if (role !== 'super_admin' && eventIds.length === 0) next.events = 'Choose at least one event.'
    if (role === 'checkin' && stations.length === 0) next.stations = 'Choose at least one station.'
    setErrors(next)
    if (Object.keys(next).length) return
    if (isInvite) {
      run(() => resendInvite({ email: person!.email!, role, eventIds, stations: role === 'checkin' ? stations : [] }), onClose)
    } else {
      run(() => updateAccess({ profileId: person!.profile_id!, role, eventIds, stations }), onClose, (r) => {
        if (r.field && r.field !== 'email') setErrors({ [r.field]: r.error })
        else toast.error(r.error)
      })
    }
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{label}</SheetTitle>
          <SheetDescription>{person.email}</SheetDescription>
        </SheetHeader>
        <div className="flex flex-col gap-4 px-4 pb-4 text-sm">
          <AccessFields
            idPrefix="edit"
            role={role}
            onRole={setRole}
            roleDisabled={isMe}
            eventIds={eventIds}
            onEventIds={setEventIds}
            stations={stations}
            onStations={setStations}
            events={events}
            buses={buses}
            errors={errors}
          />
          {isMe ? <p className="text-[13px] text-neutral-500">You can&apos;t remove your own admin role.</p> : null}

          {!isInvite && assignments.length > 0 && person.staff_role !== 'super_admin' ? (
            <section className="flex flex-col gap-2 border-t border-neutral-200 pt-4">
              <h3 className="text-[13px] font-medium">Assigned events</h3>
              {assignments.map((a) => (
                <div key={a.event_id} className="flex items-center justify-between gap-2">
                  <span>{a.title}</span>
                  <Button variant="ghost" className="h-8 text-[13px]" disabled={pending} onClick={() => run(() => removeFromEvent(person.profile_id!, a.event_id), onClose)}>
                    Remove from event
                  </Button>
                </div>
              ))}
            </section>
          ) : null}

          <section className="flex flex-col items-start gap-2 border-t border-neutral-200 pt-4">
            {isInvite ? (
              <Button variant="outline" className="h-9 text-[13px]" onClick={() => setConfirm('revoke')}>Revoke invite</Button>
            ) : (
              <>
                {!isMe && person.mfa_enrolled ? (
                  <Button variant="outline" className="h-9 text-[13px]" onClick={() => setConfirm('reset')}>Reset authenticator</Button>
                ) : null}
                {!isMe ? (
                  <Button variant="destructive" className="h-9 text-[13px]" onClick={() => setConfirm('remove')}>Remove staff access</Button>
                ) : null}
              </>
            )}
          </section>
        </div>
        <SheetFooter className="flex-row justify-end gap-2">
          <Button variant="outline" className="h-10 text-sm" onClick={onClose}>Cancel</Button>
          <Button className="h-10 text-sm" disabled={pending} onClick={save}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {isInvite ? 'Resend invite' : 'Save changes'}
          </Button>
        </SheetFooter>
      </SheetContent>

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === 'reset' ? `Reset ${label}’s authenticator?` : confirm === 'remove' ? `Remove ${label}’s staff access?` : 'Revoke this invite?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === 'reset'
                ? 'Their authenticator app stops working here. Next time they sign in, they set up a new one. This is recorded in the audit log.'
                : confirm === 'remove'
                  ? 'They lose access to every event. Their attendee account stays.'
                  : 'The link in their email stops working.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const action =
                  confirm === 'reset'
                    ? () => resetAuthenticator(person.profile_id!)
                    : confirm === 'remove'
                      ? () => removeAccess(person.profile_id!)
                      : () => revokeInvite(person.invite_id!)
                setConfirm(null)
                run(action, onClose)
              }}
            >
              {confirm === 'reset' ? 'Reset authenticator' : confirm === 'remove' ? 'Remove access' : 'Revoke invite'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  )
}

function RolesTable() {
  const rows: [string, string, string, string][] = [
    ['See registrations & export', '✓', '✓', '—'],
    ['Review PoPs, confirm, cancel', '✓', '✓', '—'],
    ['Message attendees', '✓', '✓', '—'],
    ['Scan at stations', 'All', 'All', 'Assigned only'],
    ['Create events & edit payment details', '✓', '—', '—'],
    ['Invite people, change roles', '✓', '—', '—'],
  ]
  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4" aria-labelledby="roles-title">
      <h2 id="roles-title" className="mb-2 text-[15px] font-semibold">What each role can do</h2>
      <table className="w-full border-collapse">
        <thead>
          <tr>
            <th scope="col" className="pb-1.5 text-left"><span className="sr-only">Permission</span></th>
            {['Super admin', 'Organiser', 'Volunteer'].map((h) => (
              <th key={h} scope="col" className="pb-1.5 text-[11px] font-medium text-neutral-500">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, ...cells]) => (
            <tr key={label}>
              <td className="border-t border-neutral-100 py-2 text-[13px]">{label}</td>
              {cells.map((c, i) => (
                <td key={i} className={`border-t border-neutral-100 py-2 text-center text-[13px] ${c === '—' ? 'text-neutral-500' : ''}`}>
                  {c === '—' ? <><span aria-hidden>—</span><span className="sr-only">No</span></> : c === '✓' ? <><span aria-hidden>✓</span><span className="sr-only">Yes</span></> : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
