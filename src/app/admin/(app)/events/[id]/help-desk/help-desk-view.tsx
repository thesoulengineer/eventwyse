'use client'

import { useCallback, useEffect, useState } from 'react'
import { Camera, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { StatusBadge } from '@/components/admin/status-badge'
import { cn } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import { dbErrorMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { formatClock } from '@/lib/scanning/labels'
import type { Database } from '@/types/supabase'

type Found = Database['public']['Functions']['help_desk_find']['Returns'][number]
type CaseKind = Database['public']['Enums']['help_desk_kind']
type Case = {
  id: string
  kind: CaseKind
  status: 'open' | 'resolved'
  notes: string | null
  details: Record<string, unknown>
  opened_at: string
  registrations: { full_name: string; reg_number: number } | null
}
type EventInfo = {
  id: string
  title: string
  phase: string
  startsAt: string
  allowWalkIns: boolean
  price: number
  busPrice: number
  transport: boolean
}
type Option = { id: string; name: string; price: number }
type Action = 'payment' | 'reprint' | 'not_found' | 'walk_in'

const CASE_LABEL: Record<CaseKind, string> = {
  late_payment: 'Late payment',
  walk_in: 'Walk-in',
  badge_reprint: 'Badge reprint',
  scan_problem: 'Scan problem',
  other: 'Other',
}

const ACTIONS: { value: Action; title: string; body: string }[] = [
  { value: 'payment', title: 'Take a late payment', body: 'They paid now. Attach a photo of the proof, then confirm and issue the ticket.' },
  { value: 'reprint', title: 'Reprint badge', body: 'Lost or damaged badge. The code stays the same.' },
  { value: 'not_found', title: 'Fix a “not found”', body: 'A ticket didn’t scan. Find the person and note what happened.' },
  { value: 'walk_in', title: 'Walk-in registration', body: 'Register, take payment and print a badge in one go.' },
]

/** Upload a desk proof to pop/desk/{event_id}/{uuid}.{ext}. */
async function uploadProof(eventId: string, file: File): Promise<{ path: string } | { error: string }> {
  const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
  const path = `desk/${eventId}/${crypto.randomUUID()}.${ext}`
  const { error } = await createClient().storage.from('pop').upload(path, file, { contentType: file.type || undefined })
  return error ? { error: 'The photo didn’t upload. Check the connection and try again.' } : { path }
}

/** HelpDesk: the only place changes happen during the event. */
export function HelpDeskView({ event, packages, options, initialQuery }: { event: EventInfo; packages: Option[]; options: Option[]; initialQuery: string }) {
  const [supabase] = useState(() => createClient())
  const [query, setQuery] = useState(initialQuery)
  const [results, setResults] = useState<Found[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [action, setAction] = useState<Action>('payment')
  const [cases, setCases] = useState<Case[]>([])
  const [openCase, setOpenCase] = useState<Case | null>(null)
  const [done, setDone] = useState<{ id: string; name: string } | null>(null)
  const live = event.phase === 'event_day'
  const selected = results.find((r) => r.registration_id === selectedId) ?? null

  const search = useCallback(
    async (q: string) => {
      if (q.trim().length < 2) return setResults([])
      const { data, error } = await supabase.rpc('help_desk_find', { p_event_id: event.id, p_query: q })
      if (error) return toast.error(dbErrorMessage(error))
      setResults(data ?? [])
      if (data?.length === 1) setSelectedId(data[0].registration_id)
    },
    [event.id, supabase],
  )

  const loadCases = useCallback(async () => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const { data } = await supabase
      .from('help_desk_cases')
      .select('id, kind, status, notes, details, opened_at, registrations(full_name, reg_number)')
      .eq('event_id', event.id)
      .or(`status.eq.open,opened_at.gte.${since}`)
      .order('opened_at', { ascending: false })
    const rows = (data ?? []) as unknown as Case[]
    setCases([...rows.filter((c) => c.status === 'open'), ...rows.filter((c) => c.status !== 'open')])
  }, [event.id, supabase])

  useEffect(() => {
    const t = setTimeout(() => {
      void loadCases()
      if (initialQuery) void search(initialQuery)
    }, 0)
    return () => clearTimeout(t)
  }, [loadCases, search, initialQuery])

  const finished = async (id: string, name: string) => {
    setDone({ id, name })
    await loadCases()
    await search(query)
  }

  return (
    <>
      <PageHeader title="Help desk" description="Online · the only place changes happen during the event. Every action is logged." />
      {!live ? (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          The help desk works while the event is in event day mode.
        </p>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <section aria-labelledby="find" className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4">
          <h2 id="find" className="font-semibold">
            Find attendee
          </h2>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void search(query)
            }}
          >
            <Label htmlFor="desk-find" className="sr-only">
              Name, REG code, phone or ticket
            </Label>
            <Input id="desk-find" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, REG code, phone or ticket" />
            <Button type="submit" variant="outline">
              Find
            </Button>
          </form>
          {results.length > 1 ? (
            <ul className="flex flex-col">
              {results.map((r) => (
                <li key={r.registration_id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(r.registration_id)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-md px-2 py-2 text-left hover:bg-neutral-100',
                      r.registration_id === selectedId && 'bg-neutral-100',
                    )}
                  >
                    <span className="font-medium">{r.full_name}</span>
                    <span className="text-xs text-neutral-500">{r.reg_number}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {selected ? <PersonCard person={selected} /> : query && results.length === 0 ? <p className="text-neutral-500">Search to find someone.</p> : null}
        </section>

        <section aria-labelledby="actions" className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4">
          <h2 id="actions" className="font-semibold">
            What do they need?
          </h2>
          <div role="radiogroup" aria-labelledby="actions" className="grid gap-2 sm:grid-cols-2">
            {ACTIONS.map((a) => {
              const disabled = a.value === 'walk_in' && !event.allowWalkIns
              return (
                <button
                  key={a.value}
                  type="button"
                  role="radio"
                  aria-checked={action === a.value}
                  disabled={disabled}
                  onClick={() => {
                    setAction(a.value)
                    setDone(null)
                  }}
                  className={cn(
                    'flex flex-col gap-1 rounded-lg border p-3 text-left disabled:cursor-not-allowed disabled:opacity-60',
                    action === a.value ? 'border-neutral-900 ring-1 ring-neutral-900' : 'border-neutral-200 hover:border-neutral-300',
                  )}
                >
                  <span className="font-semibold">{a.title}</span>
                  <span className="text-[13px] text-neutral-600">{disabled ? 'This event doesn’t take walk-ins.' : a.body}</span>
                </button>
              )
            })}
          </div>

          {done ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-green-200 bg-green-50 p-3 text-green-900">
              <span className="font-medium">{done.name} is confirmed. Ticket sent.</span>
              <Button asChild variant="outline" size="sm">
                <a href={`/admin/events/${event.id}/badges/print?ids=${done.id}&paper=4x6`} target="_blank" rel="noreferrer">
                  <Printer className="size-3.5" aria-hidden /> Print badge
                </a>
              </Button>
            </div>
          ) : action === 'payment' ? (
            <LatePayment eventId={event.id} person={selected} disabled={!live} onDone={finished} />
          ) : action === 'reprint' ? (
            <Reprint eventId={event.id} person={selected} disabled={!live} onDone={loadCases} />
          ) : action === 'not_found' ? (
            <NotFound eventId={event.id} person={selected} disabled={!live} onDone={loadCases} />
          ) : (
            <WalkIn event={event} packages={packages} options={options} disabled={!live || !event.allowWalkIns} onDone={finished} />
          )}
        </section>
      </div>

      <section aria-labelledby="cases" className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-4">
        <h2 id="cases" className="font-semibold">
          Today’s cases
        </h2>
        {cases.length === 0 ? (
          <p className="text-neutral-500">No cases yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Case</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cases.map((c) => (
                <TableRow key={c.id} className="cursor-pointer" onClick={() => setOpenCase(c)}>
                  <TableCell className="tabular-nums">{formatClock(c.opened_at)}</TableCell>
                  <TableCell>{c.registrations?.full_name ?? '–'}</TableCell>
                  <TableCell>
                    <button type="button" className="text-left underline-offset-2 hover:underline">
                      {CASE_LABEL[c.kind]}
                    </button>
                  </TableCell>
                  <TableCell>
                    <Pill tone={c.status === 'open' ? 'amber' : 'green'}>{c.status === 'open' ? 'Open' : 'Resolved'}</Pill>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <CaseDialog
        open={openCase}
        onClose={() => setOpenCase(null)}
        onResolved={async () => {
          setOpenCase(null)
          await loadCases()
        }}
      />
    </>
  )
}

function PersonCard({ person }: { person: Found }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-neutral-200 p-3" data-testid="person-card">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-semibold">{person.full_name}</span>
        <StatusBadge status={person.status} />
        {person.amount_open ? <Pill tone="amber">owes {formatMoney(person.amount_open)}</Pill> : null}
      </div>
      <span className="text-[13px] text-neutral-600">
        {person.reg_number}
        {person.whatsapp ? ` · ${person.whatsapp}` : ''}
      </span>
      <span className="text-[13px] text-neutral-600">
        {[person.meal_package, person.bus ? `Bus: ${person.bus}` : null, person.bed ? `Bed: ${person.bed}` : null].filter(Boolean).join(' · ') || 'No add-ons'}
      </span>
      <span className="text-[13px] text-neutral-600">{person.checked_in_at ? `Checked in ${formatClock(person.checked_in_at)}` : 'Not checked in'}</span>
    </div>
  )
}

/** The proof photo picker (D18): required for anything paid at the desk. */
function ProofField({ file, onFile }: { file: File | null; onFile: (f: File | null) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor="desk-proof">Proof of payment</Label>
      <label
        htmlFor="desk-proof"
        className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-neutral-300 px-3 py-3 text-[13px] text-neutral-700 hover:bg-neutral-50"
      >
        <Camera className="size-4" aria-hidden />
        {file ? file.name : 'Upload or take a photo of their proof'}
      </label>
      <input
        id="desk-proof"
        type="file"
        accept="image/*,application/pdf"
        capture="environment"
        className="sr-only"
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
      />
    </div>
  )
}

function LatePayment({
  eventId,
  person,
  disabled,
  onDone,
}: {
  eventId: string
  person: Found | null
  disabled: boolean
  onDone: (id: string, name: string) => Promise<void>
}) {
  const [file, setFile] = useState<File | null>(null)
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const payable = person && ['awaiting_payment', 'pop_submitted', 'expired'].includes(person.status)
  if (!person) return <p className="text-neutral-500">Find the person first.</p>
  if (!payable) return <p className="text-neutral-500">Nothing to pay: {person.full_name} is {person.status.replace(/_/g, ' ')}.</p>
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault()
        if (!file) return
        setBusy(true)
        try {
          const up = await uploadProof(eventId, file)
          if ('error' in up) return void toast.error(up.error)
          const { error } = await createClient().rpc('help_desk_take_payment', {
            p_registration_id: person.registration_id,
            p_storage_path: up.path,
            p_notes: notes || undefined,
          })
          if (error) return void toast.error(dbErrorMessage(error))
          setFile(null)
          setNotes('')
          await onDone(person.registration_id, person.full_name)
        } finally {
          setBusy(false)
        }
      }}
    >
      <p className="text-[13px]">
        Amount due: <span className="font-semibold">{formatMoney(person.amount_open ?? 0)}</span>
      </p>
      <ProofField file={file} onFile={setFile} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pay-notes">Note (optional)</Label>
        <Textarea id="pay-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </div>
      <Button type="submit" disabled={disabled || busy || !file}>
        Confirm and issue ticket
      </Button>
      {!file ? <p className="text-xs text-neutral-500">Add a photo of their proof of payment first.</p> : null}
    </form>
  )
}

function Reprint({ eventId, person, disabled, onDone }: { eventId: string; person: Found | null; disabled: boolean; onDone: () => Promise<void> }) {
  if (!person) return <p className="text-neutral-500">Find the person first.</p>
  if (person.status !== 'confirmed') return <p className="text-neutral-500">Only confirmed people have a badge.</p>
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-neutral-600">Opens the badge for {person.full_name} at 4×6 in. The code stays the same.</p>
      <Button
        disabled={disabled}
        onClick={async () => {
          const w = window.open(`/admin/events/${eventId}/badges/print?ids=${person.registration_id}&paper=4x6`, '_blank')
          const { error } = await createClient().rpc('help_desk_log_case', {
            p_event_id: eventId,
            p_kind: 'badge_reprint',
            p_registration_id: person.registration_id,
            p_resolved: true,
          })
          if (error) {
            w?.close()
            return void toast.error(dbErrorMessage(error))
          }
          toast.success('Badge reprint logged.')
          await onDone()
        }}
      >
        <Printer className="size-4" aria-hidden /> Reprint badge
      </Button>
    </div>
  )
}

function NotFound({ eventId, person, disabled, onDone }: { eventId: string; person: Found | null; disabled: boolean; onDone: () => Promise<void> }) {
  const [code, setCode] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          const { error } = await createClient().rpc('help_desk_log_case', {
            p_event_id: eventId,
            p_kind: 'scan_problem',
            p_registration_id: person?.registration_id,
            p_notes: [code ? `Scanned: ${code}` : null, notes || null].filter(Boolean).join('\n') || undefined,
            p_resolved: false,
          })
          if (error) return void toast.error(dbErrorMessage(error))
          toast.success('Case logged. Resolve it when sorted.')
          setCode('')
          setNotes('')
          await onDone()
        } finally {
          setBusy(false)
        }
      }}
    >
      <p className="text-[13px] text-neutral-600">
        {person ? `For ${person.full_name} (${person.reg_number}).` : 'Search by name or phone on the left, or log it without a person.'}
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="nf-code">Code that was scanned</Label>
        <Input id="nf-code" value={code} onChange={(e) => setCode(e.target.value)} className="font-mono" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="nf-notes">What happened</Label>
        <Textarea id="nf-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </div>
      <Button type="submit" disabled={disabled || busy || (!code && !notes)}>
        Log case
      </Button>
    </form>
  )
}

function WalkIn({
  event,
  packages,
  options,
  disabled,
  onDone,
}: {
  event: EventInfo
  packages: Option[]
  options: Option[]
  disabled: boolean
  onDone: (id: string, name: string) => Promise<void>
}) {
  const [f, setF] = useState({ full_name: '', whatsapp: '', date_of_birth: '', gender: '', guardian_name: '', guardian_phone: '' })
  const [pkg, setPkg] = useState<string>(packages[0]?.id ?? '')
  const [bus, setBus] = useState(false)
  const [option, setOption] = useState<string>('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  if (!event.allowWalkIns) return <p className="text-neutral-500">This event doesn’t take walk-ins.</p>
  const total =
    event.price + (packages.find((p) => p.id === pkg)?.price ?? 0) + (bus ? event.busPrice : 0) + (options.find((o) => o.id === option)?.price ?? 0)
  const age = f.date_of_birth ? Math.floor((new Date(event.startsAt).getTime() - new Date(f.date_of_birth).getTime()) / (365.25 * 864e5)) : null
  const minor = age !== null && age < 18
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })
  const selectCls = 'h-9 rounded-md border border-neutral-200 bg-white px-2 text-sm'
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          let path: string | undefined
          if (total > 0) {
            if (!file) return
            const up = await uploadProof(event.id, file)
            if ('error' in up) return void toast.error(up.error)
            path = up.path
          }
          const details: Record<string, string> = { full_name: f.full_name, whatsapp: f.whatsapp, date_of_birth: f.date_of_birth, gender: f.gender }
          if (minor) Object.assign(details, { guardian_name: f.guardian_name, guardian_phone: f.guardian_phone })
          const { data, error } = await createClient().rpc('help_desk_walk_in', {
            p_event_id: event.id,
            p_details: details,
            p_meal_package_id: pkg || undefined,
            p_wants_bus: bus,
            p_accommodation_option_id: option || undefined,
            p_storage_path: path,
          })
          if (error) return void toast.error(dbErrorMessage(error))
          const reg = data as unknown as { id: string; full_name: string }
          setF({ full_name: '', whatsapp: '', date_of_birth: '', gender: '', guardian_name: '', guardian_phone: '' })
          setFile(null)
          await onDone(reg.id, reg.full_name)
        } finally {
          setBusy(false)
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="wi-name" label="Full name">
          <Input id="wi-name" value={f.full_name} onChange={set('full_name')} required />
        </Field>
        <Field id="wi-phone" label="WhatsApp number">
          <Input id="wi-phone" value={f.whatsapp} onChange={set('whatsapp')} inputMode="tel" required />
        </Field>
        <Field id="wi-dob" label="Date of birth">
          <Input id="wi-dob" type="date" value={f.date_of_birth} onChange={set('date_of_birth')} required />
        </Field>
        <Field id="wi-gender" label="Gender">
          <select id="wi-gender" className={selectCls} value={f.gender} onChange={set('gender')} required>
            <option value="">Choose</option>
            <option value="female">Female</option>
            <option value="male">Male</option>
          </select>
        </Field>
        {minor ? (
          <>
            <Field id="wi-gname" label="Parent or guardian’s name">
              <Input id="wi-gname" value={f.guardian_name} onChange={set('guardian_name')} required />
            </Field>
            <Field id="wi-gphone" label="Parent or guardian’s phone">
              <Input id="wi-gphone" value={f.guardian_phone} onChange={set('guardian_phone')} inputMode="tel" required />
            </Field>
          </>
        ) : null}
        {packages.length ? (
          <Field id="wi-meals" label="Meals">
            <select id="wi-meals" className={selectCls} value={pkg} onChange={(e) => setPkg(e.target.value)}>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {formatMoney(p.price)}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {options.length ? (
          <Field id="wi-bed" label="Accommodation">
            <select id="wi-bed" className={selectCls} value={option} onChange={(e) => setOption(e.target.value)}>
              <option value="">Not staying</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} · {formatMoney(o.price)}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
      </div>
      {event.transport ? (
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={bus} onChange={(e) => setBus(e.target.checked)} /> Bus seat · {formatMoney(event.busPrice)}
        </label>
      ) : null}
      <p className="text-[13px]">
        Total: <span className="font-semibold">{formatMoney(total)}</span>
      </p>
      {total > 0 ? <ProofField file={file} onFile={setFile} /> : null}
      <Button type="submit" disabled={disabled || busy || (total > 0 && !file)}>
        Register and issue ticket
      </Button>
    </form>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function CaseDialog({ open, onClose, onResolved }: { open: Case | null; onClose: () => void; onResolved: () => Promise<void> }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open={!!open}
      onOpenChange={(o) => {
        if (!o) {
          setNote('')
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{open ? CASE_LABEL[open.kind] : ''}</DialogTitle>
          <DialogDescription>
            {open?.registrations?.full_name ?? 'No person'} · opened {open ? formatClock(open.opened_at) : ''}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm whitespace-pre-line text-neutral-700">{open?.notes || 'No notes.'}</p>
        {open?.status === 'open' ? (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="case-note">Note (optional)</Label>
              <Textarea id="case-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
            </div>
            <DialogFooter>
              <Button
                disabled={busy}
                onClick={async () => {
                  if (!open) return
                  setBusy(true)
                  const { error } = await createClient().rpc('help_desk_resolve_case', { p_case_id: open.id, p_notes: note || undefined })
                  setBusy(false)
                  if (error) return void toast.error(dbErrorMessage(error))
                  setNote('')
                  toast.success('Case resolved.')
                  await onResolved()
                }}
              >
                Resolve
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
