'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import Image from 'next/image'
import { Controller, useForm, useWatch, type FieldPath } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Check, ImagePlus, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { PageHeader } from '@/components/admin/page-header'
import { WizardStepper } from '@/components/admin/wizard-stepper'
import { createClient } from '@/lib/supabase/client'
import { basicsSchema, eventMediaUrl, slugify, SLUG_PATTERN, type BasicsValues } from '@/lib/event-form'
import { formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'
import { checkSlug, saveBasics } from './actions'

type Mode = 'wizard' | 'settings'
type SaveState = 'idle' | 'saving' | 'saved' | 'error'

const SITE_HOST = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://eventwyse.vercel.app').host
  } catch {
    return 'eventwyse.vercel.app'
  }
})()

export function BasicsForm({
  mode,
  eventId: initialId,
  initial,
  slugLocked,
  canEditPayment,
  subtitle,
  registrations = 0,
  children,
}: {
  mode: Mode
  eventId: string | null
  initial: BasicsValues
  slugLocked: boolean
  canEditPayment: boolean
  /** Settings: the event name. */
  subtitle?: string
  /** Settings: active registrations, for the price-change note. */
  registrations?: number
  /** Settings: extra cards (branding and organisers). */
  children?: ReactNode
}) {
  const router = useRouter()
  const [eventId, setEventId] = useState(initialId)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [slugTouched, setSlugTouched] = useState(Boolean(initialId))
  const [slugStatus, setSlugStatus] = useState<'checking' | 'available' | 'taken' | null>(null)
  const [busy, setBusy] = useState(false)
  const savedSlug = useRef(initial.slug)

  const form = useForm<BasicsValues>({
    resolver: zodResolver(basicsSchema),
    defaultValues: initial,
    mode: 'onTouched',
  })
  const { register, control, formState, setValue, setError, getValues, reset } = form
  const errors = formState.errors
  const [paid, slug, description, price] = useWatch({ control, name: ['paid', 'slug', 'description', 'price'] })

  // ---- saving ----------------------------------------------------------------------------------
  const save = useCallback(
    async (values: BasicsValues, { quiet }: { quiet: boolean }) => {
      setSaveState('saving')
      const r = await saveBasics(eventId, values)
      if (!r.ok) {
        setSaveState('error')
        if (r.field && r.field in values) setError(r.field as FieldPath<BasicsValues>, { message: r.error }, { shouldFocus: !quiet })
        else if (!quiet) toast.error(r.error)
        return null
      }
      if (!eventId) {
        setEventId(r.data.id)
        // Keep the page mounted (and the cursor where it is) while the URL catches up.
        window.history.replaceState(null, '', `/admin/events/${r.data.id}/setup/1`)
      }
      savedSlug.current = values.slug
      reset(values, { keepValues: true, keepErrors: true })
      setSaveState('saved')
      return r.data.id
    },
    [eventId, reset, setError],
  )

  // Wizard: autosave 2 seconds after typing stops, when the form is valid.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const slugStatusRef = useRef(slugStatus)
  useEffect(() => {
    slugStatusRef.current = slugStatus
  }, [slugStatus])
  useEffect(() => {
    if (mode !== 'wizard') return
    const unsubscribe = form.subscribe({
      formState: { values: true },
      callback: () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        const values = getValues()
        if (!basicsSchema.safeParse(values).success || slugStatusRef.current === 'taken') return
        void save(values, { quiet: true })
      }, 2000)
      },
    })
    return () => {
      unsubscribe()
      if (timer.current) clearTimeout(timer.current)
    }
  }, [mode, form, getValues, save])

  // "Leave site?" while there are unsaved changes.
  const dirty = formState.isDirty
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  // ---- slug ------------------------------------------------------------------------------------
  const titleField = register('title', {
    onChange: (e) => {
      if (!slugTouched && !slugLocked) setValue('slug', slugify(e.target.value), { shouldDirty: true })
    },
  })

  useEffect(() => {
    if (slugLocked || !canEditPayment) return
    if (!slug || !SLUG_PATTERN.test(slug) || slug === savedSlug.current) {
      const t = setTimeout(() => setSlugStatus(null), 0)
      return () => clearTimeout(t)
    }
    let live = true
    const t = setTimeout(async () => {
      setSlugStatus('checking')
      const ok = await checkSlug(slug, eventId)
      if (live) setSlugStatus(ok === null ? null : ok ? 'available' : 'taken')
    }, 400)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [slug, slugLocked, canEditPayment, eventId])

  // ---- actions ---------------------------------------------------------------------------------
  const submit = (after: (id: string) => void) =>
    form.handleSubmit(async (values) => {
      if (slugStatus === 'taken') {
        setError('slug', { message: 'That link is taken. Try another.' }, { shouldFocus: true })
        return
      }
      if (timer.current) clearTimeout(timer.current)
      setBusy(true)
      const id = await save(values, { quiet: false })
      setBusy(false)
      if (id) after(id)
    })

  const onContinue = () => submit((id) => router.push(`/admin/events/${id}/setup/2`))()
  const onSaveDraft = () => submit(() => toast.success('Draft saved.'))()
  const onSaveSettings = () =>
    submit(() => {
      toast.success('Settings saved')
      router.refresh()
    })()

  const priceChanged = mode === 'settings' && canEditPayment && registrations > 0 && formState.dirtyFields.price && price !== initial.price

  const header =
    mode === 'wizard' ? (
      <PageHeader
        title="New event"
        description={`Step 1 of 5 · ${saveState === 'saving' ? 'saving…' : eventId ? 'saved as draft' : 'not saved yet'}`}
        actions={
          <>
            <Button type="button" variant="outline" className="h-10 px-3.5 text-sm" onClick={onSaveDraft} disabled={busy}>
              Save draft
            </Button>
            <Button type="button" className="h-10 px-3.5 text-sm" onClick={onContinue} disabled={busy}>
              Continue to form →
            </Button>
          </>
        }
      />
    ) : (
      <PageHeader
        title="Settings"
        description={subtitle}
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              className="h-10 px-3.5 text-sm"
              disabled={!dirty || busy}
              onClick={() => {
                reset(initial)
                setSlugStatus(null)
              }}
            >
              Discard
            </Button>
            <Button type="button" className="h-10 px-3.5 text-sm" disabled={!dirty || busy} onClick={onSaveSettings}>
              Save changes
            </Button>
          </>
        }
      />
    )

  const fieldsLocked = !canEditPayment
  const body = (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void (mode === 'wizard' ? onContinue() : onSaveSettings())
      }}
      className="grid min-w-0 items-start gap-5 min-[1100px]:grid-cols-2"
    >
      <Section title={mode === 'wizard' ? 'Basics' : 'Event'} description="What attendees see on the event page.">
        <Row>
          <Field id="title" label="Event name" error={errors.title?.message}>
            <Input id="title" maxLength={80} {...titleField} aria-invalid={!!errors.title} aria-describedby={errors.title ? 'title-error' : undefined} />
          </Field>
        </Row>
        <Row>
          <Field
            id="slug"
            label="Public link"
            error={errors.slug?.message ?? (slugStatus === 'taken' ? 'Taken. Try another link.' : undefined)}
            hint={
              slugLocked
                ? 'Changing the link would break links already shared.'
                : slugStatus === 'available'
                  ? undefined
                  : 'Lowercase letters, numbers and hyphens.'
            }
          >
            <div className="flex items-center">
              <span className="flex h-9 items-center rounded-l-md border border-r-0 border-neutral-200 bg-neutral-50 px-2.5 text-[13px] text-neutral-500">
                {SITE_HOST}/
              </span>
              <Input
                id="slug"
                className="rounded-l-none"
                readOnly={slugLocked || fieldsLocked}
                aria-readonly={slugLocked || fieldsLocked}
                aria-invalid={!!errors.slug || slugStatus === 'taken'}
                aria-describedby="slug-hint slug-error slug-status"
                {...register('slug', { onChange: () => setSlugTouched(true) })}
              />
            </div>
            <span id="slug-status" aria-live="polite" className="text-[13px]">
              {slugStatus === 'available' ? (
                <span className="inline-flex items-center gap-1 text-green-700">
                  <Check className="size-3.5" aria-hidden /> available
                </span>
              ) : slugStatus === 'checking' ? (
                <span className="text-neutral-500">Checking…</span>
              ) : null}
            </span>
          </Field>
        </Row>
        <Row cols={2}>
          <Field id="starts_at" label="Starts" error={errors.starts_at?.message}>
            <Input id="starts_at" type="datetime-local" {...register('starts_at')} aria-invalid={!!errors.starts_at} />
          </Field>
          <Field id="ends_at" label="Ends" error={errors.ends_at?.message}>
            <Input id="ends_at" type="datetime-local" {...register('ends_at')} aria-invalid={!!errors.ends_at} />
          </Field>
        </Row>
        <Row cols={2}>
          <Field id="capacity" label="Capacity" error={errors.capacity?.message}>
            <Input id="capacity" inputMode="numeric" {...register('capacity')} aria-invalid={!!errors.capacity} />
          </Field>
          <Field id="venue" label="Venue" error={errors.venue?.message}>
            <Input id="venue" {...register('venue')} aria-invalid={!!errors.venue} />
          </Field>
        </Row>
        <Row>
          <Field id="registration_closes_at" label="Registration closes" error={errors.registration_closes_at?.message} hint="Optional. Must be before the event starts.">
            <Input
              id="registration_closes_at"
              type="datetime-local"
              {...register('registration_closes_at')}
              aria-invalid={!!errors.registration_closes_at}
            />
          </Field>
        </Row>
        <Row>
          <Field id="description" label="Description" error={errors.description?.message} hint={`${(description ?? '').length.toLocaleString('en')} / 2,000`}>
            <Textarea id="description" rows={4} maxLength={2000} {...register('description')} aria-invalid={!!errors.description} />
          </Field>
        </Row>
        <Controller
          control={control}
          name="cover_path"
          render={({ field }) => <CoverField eventId={eventId} value={field.value} onChange={field.onChange} />}
        />
      </Section>

      <div className="flex flex-col gap-5">
        <Section
          title="Payment"
          description={mode === 'wizard' ? 'Leave off for free events.' : 'Bank details shown to attendees after they register.'}
          note={
            fieldsLocked ? (
              <span className="inline-flex items-center gap-1.5 text-[13px] text-neutral-600">
                <Lock className="size-3.5" aria-hidden /> Only an admin can change payment details.
              </span>
            ) : null
          }
        >
          <Controller
            control={control}
            name="paid"
            render={({ field }) => (
              <Toggle
                id="paid"
                label="Paid event"
                hint="Attendees upload proof of payment."
                checked={field.value}
                onChange={field.onChange}
                disabled={fieldsLocked}
              />
            )}
          />
          {paid ? (
            <>
              <Row cols={2}>
                <Field id="price" label="Price (BWP)" error={errors.price?.message} locked={fieldsLocked}>
                  <Input id="price" inputMode="decimal" disabled={fieldsLocked} {...register('price')} aria-invalid={!!errors.price} />
                </Field>
                <Field id="time_to_pay_hours" label="Time to pay (hours)" error={errors.time_to_pay_hours?.message} locked={fieldsLocked}>
                  <Input
                    id="time_to_pay_hours"
                    inputMode="numeric"
                    disabled={fieldsLocked}
                    {...register('time_to_pay_hours')}
                    aria-invalid={!!errors.time_to_pay_hours}
                  />
                </Field>
              </Row>
              {priceChanged ? (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-[13px] text-amber-900" role="status">
                  Applies to new registrations only. {registrations} existing registration{registrations === 1 ? '' : 's'} keep{' '}
                  {formatMoney(initial.price || 0)}.
                </p>
              ) : null}
              <Row cols={2}>
                <Field id="bank_name" label="Bank" error={errors.bank_name?.message} locked={fieldsLocked}>
                  <Input id="bank_name" disabled={fieldsLocked} {...register('bank_name')} aria-invalid={!!errors.bank_name} />
                </Field>
                <Field
                  id="bank_account"
                  label="Account number"
                  error={errors.bank_account?.message}
                  hint="Shown to attendees after they register."
                  locked={fieldsLocked}
                >
                  <Input id="bank_account" disabled={fieldsLocked} {...register('bank_account')} aria-invalid={!!errors.bank_account} />
                </Field>
              </Row>
            </>
          ) : null}
          <Controller
            control={control}
            name="requires_approval"
            render={({ field }) => (
              <Toggle
                id="requires_approval"
                label="Approve each registration"
                hint="Free events only: each registration waits as Pending approval until you approve it. Paid registrations go straight to payment."
                checked={field.value}
                onChange={field.onChange}
                disabled={fieldsLocked}
              />
            )}
          />
        </Section>
        {children}
      </div>
      <button type="submit" hidden />
    </form>
  )

  return (
    <>
      {header}
      {mode === 'wizard' ? (
        <div className="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
          <WizardStepper current={1} eventId={eventId} />
          {body}
        </div>
      ) : (
        body
      )}
    </>
  )
}

// ---- cover image -------------------------------------------------------------------------------

const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp']

function CoverField({ eventId, value, onChange }: { eventId: string | null; value: string | null; onChange: (v: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = eventMediaUrl(value)

  async function upload(file: File) {
    setError(null)
    if (!COVER_TYPES.includes(file.type)) return setError('Use a JPG, PNG or WebP image.')
    if (file.size > 10 * 1024 * 1024) return setError('That image is over 10 MB. Use a smaller one.')
    if (!eventId) return
    setUploading(true)
    const ext = file.type.split('/')[1].replace('jpeg', 'jpg')
    const path = `${eventId}/cover-${Date.now()}.${ext}`
    const { error: e } = await createClient().storage.from('event-media').upload(path, file, { contentType: file.type })
    setUploading(false)
    if (e) return setError('The upload didn’t work. Try again.')
    onChange(path)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">Cover</span>
      {url ? (
        <div className="flex flex-col gap-2">
          <div className="relative aspect-video overflow-hidden rounded-md border border-neutral-200 bg-neutral-100">
            <Image src={url} alt="Event cover" fill unoptimized className="object-cover" />
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="h-8 px-3 text-[13px]" onClick={() => input.current?.click()} disabled={uploading}>
              Replace
            </Button>
            <Button type="button" variant="outline" className="h-8 px-3 text-[13px]" onClick={() => onChange(null)}>
              Remove
            </Button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={!eventId || uploading}
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const f = e.dataTransfer.files[0]
            if (f) void upload(f)
          }}
          className="flex aspect-[16/5] flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-neutral-300 bg-neutral-50 text-[13px] text-neutral-600 hover:border-neutral-400 disabled:cursor-not-allowed disabled:opacity-70"
        >
          <ImagePlus className="size-5" aria-hidden />
          <span className="font-medium text-neutral-800">{uploading ? 'Uploading…' : 'Upload cover image'}</span>
          <span>{eventId ? 'JPG, PNG or WebP, up to 10 MB' : 'Save the draft first to add a cover.'}</span>
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept={COVER_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-label="Cover image file"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void upload(f)
        }}
      />
      {error ? (
        <p role="alert" className="text-[13px] text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  )
}

// ---- layout bits -------------------------------------------------------------------------------

export function Section({
  title,
  description,
  note,
  action,
  children,
}: {
  title: string
  description?: string
  note?: ReactNode
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex min-w-0 flex-col gap-4 self-start rounded-lg border border-neutral-200 bg-white p-5" aria-label={title}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          {description ? <p className="text-[13px] text-neutral-500">{description}</p> : null}
          {note}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function Row({ cols = 1, children }: { cols?: 1 | 2; children: ReactNode }) {
  return <div className={cn('grid gap-4', cols === 2 && 'sm:grid-cols-2')}>{children}</div>
}

function Field({
  id,
  label,
  error,
  hint,
  locked,
  children,
}: {
  id: string
  label: string
  error?: string
  hint?: string
  locked?: boolean
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="inline-flex items-center gap-1.5 text-sm font-medium">
        {label}
        {locked ? <Lock className="size-3 text-neutral-500" aria-label="Locked" /> : null}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-[13px] text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[13px] text-neutral-500">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function Toggle({
  id,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  id: string
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex flex-col gap-0.5">
        <label id={`${id}-label`} htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {hint ? (
          <span id={`${id}-desc`} className="text-[13px] text-neutral-500">
            {hint}
          </span>
        ) : null}
      </span>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} aria-describedby={hint ? `${id}-desc` : undefined} />
    </div>
  )
}

