'use client'

import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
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
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import {
  AUTOMATIC_MESSAGES,
  SAMPLE_VARIABLES,
  renderTemplate,
  unknownVariables,
  variablesFor,
  type MessageKey,
} from '@/lib/messages'
import { STATUS_FILTERS, STATUS_LABEL, type RegistrationStatus } from '@/lib/registrations'
import { cn } from '@/lib/utils'
import { countRecipients, resetTemplate, saveTemplate, sendBroadcast, setAutoSend, setReminderHours } from '../loop-actions'

type Template = {
  key: MessageKey
  subject: string
  body: string
  auto_send: boolean
  is_custom: boolean
}

export function MessagesView({
  eventId,
  eventTitle,
  reminderHours,
  transport,
  templates,
}: {
  eventId: string
  eventTitle: string
  reminderHours: number
  transport: boolean
  templates: Template[]
}) {
  const byKey = new Map(templates.map((t) => [t.key, t]))
  const rows = AUTOMATIC_MESSAGES.filter((m) => byKey.has(m.key) && (m.key !== 'bus_details' || transport))
  const [selected, setSelected] = useState<MessageKey>(rows[0]?.key ?? 'seat_held')
  const [broadcast, setBroadcast] = useState(false)
  const [firstCount, setFirstCount] = useState<number | null>(null)
  const [pending, start] = useTransition()
  const sample = { ...SAMPLE_VARIABLES, event: eventTitle }
  const whenText = (when: string) => when.replace('{hours}', String(reminderHours))
  const current = byKey.get(selected)
  const meta = AUTOMATIC_MESSAGES.find((m) => m.key === selected)

  return (
    <>
      <PageHeader
        title="Messages"
        description="What attendees receive, and when."
        actions={
          <Button
            className="h-10 px-3.5 text-sm"
            onClick={() => {
              setFirstCount(null)
              setBroadcast(true)
              countRecipients(eventId, ['confirmed']).then(setFirstCount)
            }}
          >
            New broadcast
          </Button>
        }
      />
      <div className="flex flex-wrap items-start gap-4">
        <section className="min-w-0 flex-[1_1_280px] overflow-hidden rounded-lg border border-neutral-200 bg-white">
          <h2 className="border-b border-neutral-200 px-4 py-3.5 font-semibold">Automatic messages</h2>
          <ul>
            {rows.map((m) => {
              const t = byKey.get(m.key)!
              const sel = m.key === selected
              return (
                <li
                  key={m.key}
                  className={cn(
                    'flex items-center gap-2 border-b border-l-[3px] border-b-neutral-100 pr-4',
                    sel ? 'border-l-neutral-900 bg-neutral-100' : 'border-l-transparent',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => setSelected(m.key)}
                    aria-current={sel ? 'true' : undefined}
                    className="flex flex-1 flex-col gap-0.5 px-4 py-3 text-left"
                  >
                    <span className="font-medium">{m.name}</span>
                    <span className="text-xs text-neutral-500">{whenText(m.when)}</span>
                  </button>
                  <Pill tone={t.auto_send ? 'green' : 'muted'}>{t.auto_send ? 'On' : 'Off'}</Pill>
                  <Switch
                    checked={t.auto_send}
                    disabled={pending}
                    aria-label={`Send ${m.name} automatically`}
                    onCheckedChange={(on) =>
                      start(async () => {
                        const r = await setAutoSend(eventId, m.key, { subject: t.subject, body: t.body }, on)
                        if (r.ok) toast.success(`${m.name} is ${on ? 'on' : 'off'}`)
                        else toast.error(r.error)
                      })
                    }
                  />
                </li>
              )
            })}
          </ul>
        </section>

        {current && meta ? (
          <Editor
            key={`${selected}-${current.subject}-${current.body}-${current.is_custom}`}
            eventId={eventId}
            template={current}
            name={meta.name}
            when={whenText(meta.when)}
            sample={sample}
            reminderHours={reminderHours}
          />
        ) : null}
      </div>

      {broadcast ? <BroadcastSheet eventId={eventId} sample={sample} initialCount={firstCount} onClose={() => setBroadcast(false)} /> : null}
    </>
  )
}

function Editor({
  eventId,
  template,
  name,
  when,
  sample,
  reminderHours,
}: {
  eventId: string
  template: Template
  name: string
  when: string
  sample: Record<string, unknown>
  reminderHours: number
}) {
  const [subject, setSubject] = useState(template.subject)
  const [body, setBody] = useState(template.body)
  const [hours, setHours] = useState(String(reminderHours))
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const unknown = unknownVariables(`${subject}\n${body}`, template.key)
  const vars = variablesFor(template.key).filter((v) => v !== 'subject' && v !== 'body')

  function insert(v: string) {
    const el = bodyRef.current
    const token = `{${v}}`
    if (!el) return setBody((b) => b + token)
    const s = el.selectionStart ?? body.length
    const e = el.selectionEnd ?? body.length
    const next = body.slice(0, s) + token + body.slice(e)
    setBody(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(s + token.length, s + token.length)
    })
  }

  return (
    <section className="flex min-w-0 flex-[2_1_420px] flex-col gap-3.5 rounded-lg border border-neutral-200 bg-white p-4">
      <form
        className="contents"
        onSubmit={(e) => {
          e.preventDefault()
          if (unknown.length) return setError(`Unknown field {${unknown[0]}}`)
          start(async () => {
            if (template.key === 'payment_reminder' && Number(hours) !== reminderHours) {
              const h = await setReminderHours(eventId, Number(hours))
              if (!h.ok) return setError(h.error)
            }
            const r = await saveTemplate(eventId, template.key, { subject, body, autoSend: template.auto_send })
            if (!r.ok) return setError(r.error)
            setError(null)
            toast.success(`${name} saved`)
          })
        }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <span className="flex flex-col gap-0.5">
            <span className="text-base font-semibold">{name}</span>
            <span className="text-[13px] text-neutral-500">Sends {when.charAt(0).toLowerCase() + when.slice(1)} · Email</span>
          </span>
          <span className="flex gap-2">
            {template.is_custom ? (
              <Button
                type="button"
                variant="ghost"
                className="h-10 px-3 text-sm"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await resetTemplate(eventId, template.key)
                    if (r.ok) toast.success(`${name} reset to the default`)
                    else toast.error(r.error)
                  })
                }
              >
                Reset to default
              </Button>
            ) : null}
            <Button type="submit" className="h-10 px-3.5 text-sm" disabled={pending}>
              Save
            </Button>
          </span>
        </div>

        {template.key === 'payment_reminder' ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reminder-hours" className="text-[13px] font-medium">
              Hours before the deadline
            </label>
            <Input id="reminder-hours" type="number" min={1} max={168} value={hours} onChange={(e) => setHours(e.target.value)} className="w-28" />
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="tpl-subject" className="text-[13px] font-medium">
            Subject
          </label>
          <Input id="tpl-subject" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="tpl-body" className="text-[13px] font-medium">
            Message
          </label>
          <Textarea
            id="tpl-body"
            ref={bodyRef}
            rows={8}
            maxLength={5000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            aria-invalid={unknown.length > 0}
            aria-describedby={unknown.length ? 'tpl-unknown' : undefined}
            className="leading-relaxed"
          />
          {unknown.length ? (
            <p id="tpl-unknown" className="text-[13px] text-red-700">
              {unknown.map((u) => `Unknown field {${u}}`).join(' · ')}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium">Insert</span>
          <div className="flex flex-wrap gap-1.5">
            {vars.map((v) => (
              <Button key={v} type="button" variant="outline" className="h-7 px-2 font-mono text-xs" onClick={() => insert(v)}>
                {`{${v}}`}
              </Button>
            ))}
          </div>
        </div>
        {error ? <p className="text-[13px] text-red-700">{error}</p> : null}
      </form>
      <EmailPreview subject={renderTemplate(subject, sample)} body={renderTemplate(body, sample)} />
    </section>
  )
}

function EmailPreview({ subject, body }: { subject: string; body: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium">Preview</span>
      <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-4">
        <div className="flex flex-col gap-3 rounded-md border border-neutral-200 bg-white p-4 text-sm">
          <p className="border-b border-neutral-100 pb-2 font-semibold">{subject || '(no subject)'}</p>
          <p className="leading-relaxed whitespace-pre-wrap">{body}</p>
        </div>
      </div>
    </div>
  )
}

function BroadcastSheet({
  eventId,
  sample,
  initialCount,
  onClose,
}: {
  eventId: string
  sample: Record<string, unknown>
  initialCount: number | null
  onClose: () => void
}) {
  const [statuses, setStatuses] = useState<RegistrationStatus[]>(['confirmed'])
  const [recounted, setCount] = useState<number | null>(null)
  const count = recounted ?? initialCount
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [pending, start] = useTransition()
  const [counting, startCount] = useTransition()

  function recount(next: RegistrationStatus[]) {
    setStatuses(next)
    startCount(async () => setCount(next.length ? await countRecipients(eventId, next) : 0))
  }

  return (
    <Sheet open onOpenChange={(o) => !o && !pending && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[520px]">
        <SheetHeader>
          <SheetTitle>New broadcast</SheetTitle>
          <SheetDescription>An email to everyone in the groups you choose.</SheetDescription>
        </SheetHeader>
        <form
          className="flex flex-col gap-4 px-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!statuses.length) return setError('Choose who gets this message.')
            if (!subject.trim()) return setError('Add a subject.')
            if (!body.trim()) return setError('Write a message.')
            setError(null)
            setConfirming(true)
          }}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-[13px] font-medium">Who gets it</legend>
            {STATUS_FILTERS.map((s) => (
              <label key={s} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={statuses.includes(s)}
                  onCheckedChange={(c) => recount(c ? [...statuses, s] : statuses.filter((x) => x !== s))}
                />
                {STATUS_LABEL[s]}
              </label>
            ))}
            <p className="text-[13px] text-neutral-600" aria-live="polite">
              {counting || count === null ? 'Counting…' : `${count} recipient${count === 1 ? '' : 's'}`}
              <span className="text-neutral-500"> · walk-ins have no email</span>
            </p>
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="bc-subject" className="text-[13px] font-medium">
              Subject
            </label>
            <Input id="bc-subject" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="bc-body" className="text-[13px] font-medium">
              Message
            </label>
            <Textarea id="bc-body" rows={6} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} />
            <p className="text-xs text-neutral-500">You can use {'{first_name}'} {'{event}'} {'{reg_number}'} {'{link}'}.</p>
          </div>
          <EmailPreview subject={renderTemplate(subject, sample)} body={renderTemplate(body, sample)} />
          {error ? <p className="text-[13px] text-red-700">{error}</p> : null}
          <SheetFooter className="px-0">
            <Button type="submit" className="h-10 text-sm" disabled={pending || !count}>
              Send to {count ?? '…'}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send to {count} people?</AlertDialogTitle>
            <AlertDialogDescription>“{subject.trim()}” goes out by email now. You can’t unsend it.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not yet</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                start(async () => {
                  const r = await sendBroadcast(eventId, statuses, subject, body)
                  if (!r.ok) return void toast.error(r.error)
                  toast.success(`Broadcast queued for ${r.data.count}`)
                  onClose()
                })
              }
            >
              Send
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  )
}
