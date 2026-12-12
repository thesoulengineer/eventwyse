'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { PageHeader } from '@/components/admin/page-header'
import { Pill } from '@/components/admin/pill'
import { formatMoney } from '@/lib/format'
import { formatTimeLeft, kindLabel, lineItems, timeLeftTone, type PaymentKind } from '@/lib/registrations'
import { cn } from '@/lib/utils'
import type { Json } from '@/types/supabase'
import { reviewProof } from '../loop-actions'

export type QueueItem = {
  proofId: string
  kind: PaymentKind
  reference: string
  amountDue: number
  lineItems: Json
  path: string
  url: string | null
  uploadedAt: string
  secondsLeft: number | null
  regNumber: string
  name: string
  whatsapp: string
}

const PRESETS = ['Amount doesn’t match', 'Proof is unreadable', 'Wrong reference used']
const OTHER = '__other'

function typing(target: EventTarget | null) {
  const el = target as HTMLElement | null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

export function ReviewView({ eventId, items }: { eventId: string; items: QueueItem[] }) {
  const router = useRouter()
  const [selectedId, setSelectedId] = useState<string | null>(items[0]?.proofId ?? null)
  const [preset, setPreset] = useState(PRESETS[0])
  const [other, setOther] = useState('')
  const [rejectError, setRejectError] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')
  const [pending, start] = useTransition()
  const reasonRef = useRef<HTMLSelectElement>(null)

  // After a decision the queue reloads without the item: keep the selection on what came next.
  const index = Math.max(0, items.findIndex((i) => i.proofId === selectedId))
  const current = items.length ? (items.find((i) => i.proofId === selectedId) ?? items[Math.min(index, items.length - 1)]) : null
  const pos = current ? items.indexOf(current) : -1

  function select(i: number) {
    const next = items[i]
    if (!next) return
    setSelectedId(next.proofId)
    setAnnounce(`Now reviewing ${next.name}, ${next.reference}`)
    setRejectError(null)
  }

  function decide(accept: boolean) {
    if (!current || pending) return
    const reason = preset === OTHER ? other.trim() : preset
    if (!accept && !reason) {
      setRejectError('Write the reason.')
      return
    }
    const after = items[pos + 1] ?? items[pos - 1] ?? null
    start(async () => {
      const r = await reviewProof(eventId, current.proofId, accept, accept ? undefined : reason)
      if (!r.ok) {
        if (r.code === 'PROOF_ALREADY_REVIEWED') {
          toast.error('Someone else already reviewed this proof.')
          router.refresh()
        } else toast.error(r.error)
        return
      }
      toast.success(
        accept
          ? current.kind === 'registration'
            ? 'Confirmed · ticket sent'
            : 'Confirmed · add-on updated'
          : `Rejected · ${current.name} has ${formatTimeLeft(current.secondsLeft).replace(' left', '')} left`,
      )
      setOther('')
      setPreset(PRESETS[0])
      setSelectedId(after?.proofId ?? null)
      setAnnounce(after ? `Now reviewing ${after.name}, ${after.reference}` : 'All caught up')
    })
  }

  const decideRef = useRef(decide)
  const selectRef = useRef(select)
  useEffect(() => {
    decideRef.current = decide
    selectRef.current = select
  })
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
      const k = e.key.toLowerCase()
      if (k === 'a') decideRef.current(true)
      else if (k === 'r') {
        e.preventDefault()
        reasonRef.current?.focus()
      } else if (k === 'j') selectRef.current(pos + 1)
      else if (k === 'k') selectRef.current(pos - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pos])

  const header = (
    <PageHeader
      title="PoP review"
      description={`${items.length} waiting · oldest first`}
      actions={<span className="self-center text-[13px] text-neutral-500">Shortcuts: A confirm · R reject · J/K next</span>}
    />
  )

  if (!current) {
    return (
      <>
        {header}
        <div className="rounded-lg border border-dashed border-neutral-300 bg-white p-6 text-neutral-600" role="status">
          All caught up. No proofs waiting.{' '}
          <Link href={`/admin/events/${eventId}/registrations`} className="font-medium text-neutral-900 underline">
            Registrations
          </Link>
        </div>
      </>
    )
  }

  const lines = lineItems(current.lineItems)
  const tone = timeLeftTone(current.secondsLeft)

  return (
    <>
      {header}
      <p aria-live="polite" className="sr-only">
        {announce}
      </p>

      <div className="lg:hidden">
        <label htmlFor="queue-select" className="text-[13px] font-medium">
          Proof to review
        </label>
        <select
          id="queue-select"
          className="mt-1 h-10 w-full rounded-md border border-neutral-200 bg-white px-3 text-sm"
          value={current.proofId}
          onChange={(e) => select(items.findIndex((i) => i.proofId === e.target.value))}
        >
          {items.map((i) => (
            <option key={i.proofId} value={i.proofId}>
              {i.reference} · {i.name} · {formatTimeLeft(i.secondsLeft)}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        <ol
          className="hidden w-[280px] shrink-0 overflow-hidden rounded-lg border border-neutral-200 bg-white lg:block"
          aria-label="Proofs waiting"
        >
          {items.map((i, n) => {
            const t = timeLeftTone(i.secondsLeft)
            const sel = i.proofId === current.proofId
            return (
              <li key={i.proofId} className="border-b border-neutral-200 last:border-b-0">
                <button
                  type="button"
                  onClick={() => select(n)}
                  aria-current={sel ? 'true' : undefined}
                  className={cn(
                    'flex w-full flex-col gap-0.5 border-l-[3px] px-3.5 py-3 text-left',
                    sel ? 'border-l-neutral-900 bg-neutral-100' : 'border-l-transparent hover:bg-neutral-50',
                  )}
                >
                  <span className="flex justify-between text-xs text-neutral-500">
                    <span className="font-mono">{i.reference}</span>
                    <span className={cn(t === 'red' && 'font-medium text-red-700', t === 'amber' && 'font-medium text-amber-700')}>
                      {formatTimeLeft(i.secondsLeft)}
                    </span>
                  </span>
                  <span className="text-sm font-semibold">{i.name}</span>
                  <span className={cn('text-xs', i.kind === 'registration' ? 'text-neutral-500' : 'text-amber-800')}>
                    {kindLabel(i.kind, lineItems(i.lineItems).length)}
                  </span>
                  <span className="text-[13px] text-neutral-600">{i.whatsapp}</span>
                </button>
              </li>
            )
          })}
        </ol>

        <ProofPanel key={current.proofId} item={current} />

        <aside className="flex w-full flex-col gap-3 lg:w-[320px] lg:shrink-0">
          <div className="flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4">
            <Pill tone="amberBorder" className="self-start bg-white">
              PoP submitted
            </Pill>
            <Link
              href={`/admin/events/${eventId}/registrations/${current.regNumber}`}
              className="text-lg font-semibold hover:underline"
            >
              {current.name}
            </Link>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              <div>
                <dt className="text-xs text-neutral-500">Reference</dt>
                <dd className="mt-0.5 font-mono font-medium">{current.reference}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">Amount due</dt>
                <dd className="mt-0.5 text-xl font-semibold tabular-nums" data-testid="amount-due">
                  {formatMoney(current.amountDue)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">WhatsApp</dt>
                <dd className="mt-0.5 font-medium">{current.whatsapp}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">Time left</dt>
                <dd className={cn('mt-0.5 font-medium', tone === 'red' && 'text-red-700', tone === 'amber' && 'text-amber-700')}>
                  {formatTimeLeft(current.secondsLeft)}
                </dd>
              </div>
            </dl>
            {lines.length ? (
              <div className="flex flex-col gap-1 border-t border-neutral-100 pt-2.5 text-[13px]">
                {lines.map((l) => (
                  <span key={l.label} className="flex justify-between text-neutral-600">
                    <span>{l.label}</span>
                    <span className="tabular-nums">{formatMoney(l.amount)}</span>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <Button
            className="h-11 w-full bg-green-700 text-sm text-white hover:bg-green-800"
            disabled={pending}
            onClick={() => decide(true)}
            aria-keyshortcuts="A"
          >
            {current.kind === 'registration' ? 'Confirm and issue ticket' : 'Confirm payment'}
          </Button>

          <form
            className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-white p-3"
            onSubmit={(e) => {
              e.preventDefault()
              decide(false)
            }}
          >
            <label htmlFor="reject-reason" className="text-[13px] font-medium">
              Reject with reason
            </label>
            <select
              id="reject-reason"
              ref={reasonRef}
              aria-keyshortcuts="R"
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value)
                setRejectError(null)
              }}
              className="h-10 rounded-md border border-neutral-200 bg-white px-3 text-sm"
            >
              {PRESETS.map((p) => (
                <option key={p}>{p}</option>
              ))}
              <option value={OTHER}>Other…</option>
            </select>
            {preset === OTHER ? (
              <>
                <label htmlFor="reject-other" className="sr-only">
                  Reason
                </label>
                <Input
                  id="reject-other"
                  placeholder="Reason, sent to the attendee"
                  maxLength={300}
                  value={other}
                  onChange={(e) => {
                    setOther(e.target.value)
                    setRejectError(null)
                  }}
                  aria-invalid={!!rejectError}
                />
              </>
            ) : null}
            {rejectError ? <p className="text-[13px] text-red-700">{rejectError}</p> : null}
            <Button type="submit" variant="outline" className="h-10 border-red-200 text-sm text-red-800" disabled={pending}>
              Reject
            </Button>
            <span className="text-xs text-neutral-500">The attendee keeps their remaining time; the deadline isn’t extended.</span>
          </form>

          <div className="flex gap-2 text-[13px]">
            <Button variant="ghost" className="h-8 px-2 text-[13px]" onClick={() => select(pos - 1)} disabled={pos <= 0} aria-keyshortcuts="K">
              ← Previous
            </Button>
            <Button
              variant="ghost"
              className="h-8 px-2 text-[13px]"
              onClick={() => select(pos + 1)}
              disabled={pos >= items.length - 1}
              aria-keyshortcuts="J"
            >
              Next →
            </Button>
          </div>
        </aside>
      </div>
    </>
  )
}

function ProofPanel({ item }: { item: QueueItem }) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(!item.url)
  const [zoom, setZoom] = useState(false)
  const isPdf = item.path.toLowerCase().endsWith('.pdf')

  return (
    <section className="flex min-w-0 flex-[2_1_300px] flex-col rounded-lg border border-neutral-200 bg-white">
      <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3">
        <span className="font-semibold">Proof of payment</span>
        {item.url && !failed ? (
          <Button asChild variant="outline" className="h-8 px-3 text-[13px]">
            <a href={item.url} target="_blank" rel="noreferrer">
              Open full size
            </a>
          </Button>
        ) : null}
      </div>
      <div className="relative m-4 flex h-[480px] items-center justify-center overflow-auto rounded-md bg-neutral-50">
        {failed ? (
          <p className="max-w-xs text-center text-sm text-neutral-600">
            This file couldn’t be loaded. Ask the attendee to upload it again.
          </p>
        ) : isPdf ? (
          <object data={item.url!} type="application/pdf" className="size-full" aria-label={`Proof for ${item.reference}`}>
            <a href={item.url!} target="_blank" rel="noreferrer" className="underline">
              Download
            </a>
          </object>
        ) : (
          <>
            {!loaded ? <Skeleton className="absolute h-[440px] w-[320px]" /> : null}
            {/* eslint-disable-next-line @next/next/no-img-element -- signed storage URL */}
            <img
              ref={(el) => {
                // Server-rendered images can finish loading before React attaches onLoad.
                if (el?.complete && el.naturalWidth > 0) setLoaded(true)
              }}
              src={item.url!}
              alt={`Proof of payment for ${item.reference}`}
              onLoad={() => setLoaded(true)}
              onError={() => setFailed(true)}
              onClick={() => setZoom((z) => !z)}
              className={cn(
                zoom ? 'max-w-none cursor-zoom-out' : 'max-h-full max-w-full cursor-zoom-in object-contain',
                !loaded && 'opacity-0',
              )}
            />
          </>
        )}
      </div>
    </section>
  )
}
