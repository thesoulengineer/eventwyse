'use client'

import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { EnrolAuthenticator } from '@/components/auth/enrol-authenticator'
import { createClient } from '@/lib/supabase/client'
import { authErrorMessage, dbErrorMessage } from '@/lib/errors'
import { cn } from '@/lib/utils'

const schema = z.object({
  fullName: z.string().trim().min(2, 'Enter your name.'),
  password: z.string().min(12, 'Use at least 12 characters.'),
})
type Values = z.infer<typeof schema>

export function AcceptInviteFlow({
  email,
  inviterName,
  roleLabel,
  eventTitles,
  defaultName,
}: {
  email: string
  inviterName: string
  roleLabel: string
  eventTitles: string[]
  defaultName: string
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [acceptError, setAcceptError] = useState<string | null>(null)

  async function accept() {
    const { error } = await createClient().rpc('accept_staff_invite')
    if (error) {
      setAcceptError(dbErrorMessage(error, { inviter: inviterName }))
      return
    }
    setStep(3)
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">You&apos;re invited to Sedibeng Events</h1>
        <p className="text-sm text-neutral-600">
          {inviterName} added you as <b>{roleLabel}</b>
          {eventTitles.length ? ` for ${eventTitles.join(', ')}` : ''}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-1.5" aria-label={`Step ${step} of 3`} role="img">
        {[1, 2, 3].map((i) => (
          <span key={i} className={cn('h-1 rounded-full', i <= step ? 'bg-neutral-900' : 'bg-neutral-200')} />
        ))}
      </div>
      <div className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-6">
        {step === 1 ? (
          <AccountStep email={email} defaultName={defaultName} onDone={() => setStep(2)} />
        ) : step === 2 ? (
          <>
            <EnrolAuthenticator onVerified={accept} />
            {acceptError ? <p role="alert" className="text-sm text-red-700">{acceptError}</p> : null}
          </>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-xl font-semibold">You&apos;re all set</h2>
              <p className="text-sm text-neutral-600">
                You&apos;ll sign in with your email, your password and a code from your authenticator app.
              </p>
            </div>
            <p className="rounded-md border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">
              If you lose your phone, ask your admin to reset your authenticator.
            </p>
            {/* Full navigation on purpose: the server must read the new aal2 session cookies. */}
            {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
            <Button className="h-11 text-sm" onClick={() => window.location.assign('/admin')}>
              Go to my events
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

function AccountStep({ email, defaultName, onDone }: { email: string; defaultName: string; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { fullName: defaultName, password: '' } })
  const { errors, isSubmitting } = form.formState

  async function onSubmit(values: Values) {
    setError(null)
    const supabase = createClient()
    const { data, error } = await supabase.auth.updateUser({ password: values.password, data: { full_name: values.fullName } })
    if (error) return setError(authErrorMessage(error))
    const { error: profileError } = await supabase.from('profiles').update({ full_name: values.fullName }).eq('id', data.user.id)
    if (profileError) return setError(dbErrorMessage(profileError))
    onDone()
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={form.handleSubmit(onSubmit)} noValidate>
      <h2 className="text-xl font-semibold">Set up your account</h2>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="invite-email" className="text-[13px]">Email</Label>
        <Input id="invite-email" value={email} readOnly autoComplete="username" className="h-10 bg-neutral-50 text-sm" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="full-name" className="text-[13px]">Your name</Label>
        <Input id="full-name" autoComplete="name" className="h-10 text-sm" aria-invalid={!!errors.fullName} {...form.register('fullName')} />
        {errors.fullName ? <p className="text-[13px] text-red-700">{errors.fullName.message}</p> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="new-password" className="text-[13px]">Password</Label>
        <Input id="new-password" type="password" autoComplete="new-password" className="h-10 text-sm" aria-invalid={!!errors.password} aria-describedby="password-help" {...form.register('password')} />
        <p id="password-help" className={cn('text-[13px]', errors.password ? 'text-red-700' : 'text-neutral-500')}>
          {errors.password?.message ?? 'At least 12 characters for staff accounts.'}
        </p>
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <Button type="submit" className="h-11 text-sm" disabled={isSubmitting}>
        {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
        Continue
      </Button>
    </form>
  )
}
