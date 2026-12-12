'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { ReasonDialog } from '@/components/admin/reason-dialog'
import { decideRegistration } from '../loop-actions'

type Row = {
  registration_id: string
  reg_number: string
  full_name: string
  age: number
  home_church: string | null
  church_unlisted: boolean
  guardian_name: string | null
  guardian_phone: string | null
  answers_summary: string | null
  meal_package: string | null
  wants_bus: boolean
  accommodation: string | null
  under_18: boolean
  first_time: boolean
}

const PRESETS = ['Event is full for this group', 'Age requirement not met', 'Duplicate registration']

export function ApprovalsView({ eventId, rows: initial }: { eventId: string; rows: Row[] }) {
  // A snapshot: acted-on cards stay put (with their result) until the next visit.
  const [rows] = useState(initial)
  const [done, setDone] = useState<Record<string, 'approved' | 'declined'>>({})
  const [declining, setDeclining] = useState<Row | null>(null)
  const [pending, start] = useTransition()
  const waiting = rows.filter((r) => !done[r.registration_id])

  function approve(ids: string[]) {
    start(async () => {
      let n = 0
      for (const id of ids) {
        const r = await decideRegistration(eventId, id, true)
        if (!r.ok) {
          toast.error(r.error)
          break
        }
        n++
        setDone((d) => ({ ...d, [id]: 'approved' }))
      }
      if (n) toast.success(n === 1 ? 'Approved · ticket sent' : `${n} approved · tickets sent`)
    })
  }

  return (
    <>
      <PageHeader
        title="Approvals"
        description="This event approves each registration before confirming it"
        actions={
          <>
            <span className="self-center text-sm text-neutral-500">{waiting.length} waiting</span>
            {waiting.length > 1 ? (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" className="h-10 px-3.5 text-sm" disabled={pending}>
                    Approve all shown
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Approve {waiting.length} registrations?</AlertDialogTitle>
                    <AlertDialogDescription>Each is confirmed and gets their ticket by email.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Not yet</AlertDialogCancel>
                    <AlertDialogAction onClick={() => approve(waiting.map((r) => r.registration_id))}>
                      Approve {waiting.length}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : null}
          </>
        }
      />

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-5 text-neutral-600">
          No one is waiting for approval.
        </p>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Waiting for approval">
          {rows.map((r) => {
            const addOns = [r.meal_package, r.wants_bus ? 'Bus' : null, r.accommodation].filter(Boolean).join(' · ')
            const flags = [
              r.under_18 ? `Under 18 · guardian: ${r.guardian_name ?? 'not given'}${r.guardian_phone ? `, ${r.guardian_phone}` : ''}` : null,
              r.first_time ? 'First time attending' : null,
              r.church_unlisted && r.home_church ? `Typed church: ${r.home_church}` : null,
            ].filter(Boolean)
            const state = done[r.registration_id]
            return (
              <li
                key={r.registration_id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-neutral-200 bg-white p-4"
                aria-label={r.full_name}
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <Link
                    href={`/admin/events/${eventId}/registrations/${r.reg_number}`}
                    className="text-[15px] font-semibold hover:underline"
                  >
                    {r.full_name}
                  </Link>
                  <span className="text-xs text-neutral-500">
                    {r.reg_number} · age {r.age}
                    {r.home_church ? ` · ${r.home_church}` : ''}
                  </span>
                  {addOns ? <span className="text-[13px] text-neutral-600">{addOns}</span> : null}
                  {r.answers_summary ? <span className="text-[13px] text-neutral-600">{r.answers_summary}</span> : null}
                  {flags.length ? <span className="text-[13px] text-amber-800">{flags.join(' · ')}</span> : null}
                </div>
                {state ? (
                  <Pill tone={state === 'approved' ? 'green' : 'red'}>
                    {state === 'approved' ? 'Approved · ticket sent' : 'Declined · message sent'}
                  </Pill>
                ) : (
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="h-10 border-red-200 px-3.5 text-sm text-red-800"
                      disabled={pending}
                      onClick={() => setDeclining(r)}
                    >
                      Decline…
                    </Button>
                    <Button
                      className="h-10 bg-green-700 px-3.5 text-sm text-white hover:bg-green-800"
                      disabled={pending}
                      onClick={() => approve([r.registration_id])}
                      aria-label={`Approve ${r.full_name}`}
                    >
                      Approve
                    </Button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      <p className="text-[13px] text-neutral-500">
        Approving confirms the registration and sends the ticket. Declining releases the seat and asks you for a short
        reason that goes to the attendee.
      </p>

      {declining ? (
        <ReasonDialog
          title={`Decline ${declining.full_name}?`}
          description="Their seat is released. The reason is sent to them by email."
          presets={PRESETS}
          confirm="Decline"
          pending={pending}
          onClose={() => setDeclining(null)}
          onConfirm={(reason) =>
            start(async () => {
              const r = await decideRegistration(eventId, declining.registration_id, false, reason)
              if (!r.ok) return void toast.error(r.error)
              setDone((d) => ({ ...d, [declining.registration_id]: 'declined' }))
              setDeclining(null)
              toast.success('Declined · message sent')
            })
          }
        />
      ) : null}
    </>
  )
}
