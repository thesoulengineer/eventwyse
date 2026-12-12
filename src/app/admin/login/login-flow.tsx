'use client'

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CodeInput } from '@/components/auth/code-input'
import { EnrolAuthenticator } from '@/components/auth/enrol-authenticator'
import { createClient } from '@/lib/supabase/client'
import { authErrorMessage } from '@/lib/errors'

const NOT_STAFF = 'This account isn’t a staff account. Attendees sign in on the event page.'

const schema = z.object({
  email: z.string().trim().email('Enter your email address.'),
  password: z.string().min(1, 'Enter your password.'),
})
type Values = z.infer<typeof schema>

type Mode = 'checking' | 'password' | 'code' | 'enrol'

/** Only same-site admin and scanning paths are followed after sign-in. */
function safeNext(next: string | null) {
  return next && (next.startsWith('/admin') || next.startsWith('/scan')) && !next.startsWith('//') ? next : '/admin'
}

export function LoginFlow() {
  const params = useSearchParams()
  const next = safeNext(params.get('next'))
  const [mode, setMode] = useState<Mode>(params.get('step') === 'code' ? 'checking' : 'password')
  const [notice, setNotice] = useState<string | null>(params.get('error') === 'not_staff' ? NOT_STAFF : null)

  const [role, setRole] = useState<string | null>(null)
  const go = useCallback(() => {
    // A full navigation, so the server reads the new aal2 cookies.
    // Volunteers land on their scanning stations, never /admin.
    window.location.assign(role === 'checkin' && !next.startsWith('/scan') ? '/scan' : next)
  }, [next, role])

  /** After the password: staff only, then code or authenticator setup. */
  const continueSignedIn = useCallback(async () => {
    const supabase = createClient()
    const { data: role } = await supabase.rpc('my_staff_role')
    if (!role) {
      await supabase.auth.signOut()
      setNotice(NOT_STAFF)
      setMode('password')
      return
    }
    setRole(role)
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
    if (aal?.currentLevel === 'aal2') {
      window.location.assign(role === 'checkin' && !next.startsWith('/scan') ? '/scan' : next)
      return
    }
    setMode(aal?.nextLevel === 'aal2' ? 'code' : 'enrol')
  }, [next])

  useEffect(() => {
    if (mode !== 'checking') return
    const supabase = createClient()
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) continueSignedIn()
      else setMode('password')
    })
  }, [mode, continueSignedIn])

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-6">
      {mode === 'checking' ? (
        <p className="flex items-center gap-2 text-sm text-neutral-500">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Checking your session…
        </p>
      ) : mode === 'password' ? (
        <PasswordStep notice={notice} onSignedIn={() => { setNotice(null); return continueSignedIn() }} />
      ) : mode === 'code' ? (
        <CodeStep onVerified={go} onBack={async () => { await createClient().auth.signOut(); setMode('password') }} />
      ) : (
        <EnrolAuthenticator onVerified={go} />
      )}
    </div>
  )
}

function PasswordStep({ notice, onSignedIn }: { notice: string | null; onSignedIn: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null)
  const [show, setShow] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } })
  const { errors, isSubmitting } = form.formState

  async function onSubmit(values: Values) {
    setError(null)
    const supabase = createClient()
    const { error } = await supabase.auth.signInWithPassword(values)
    if (error) {
      setError(error.status === 400 ? 'Email or password is incorrect.' : authErrorMessage(error))
      return
    }
    await onSignedIn()
  }

  async function forgot() {
    const email = form.getValues('email').trim()
    if (!email) {
      form.setError('email', { message: 'Enter your email, then choose “Forgot password?” again.' })
      return
    }
    await createClient().auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/admin/reset-password`,
    })
    setResetSent(true)
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={form.handleSubmit(onSubmit)} noValidate>
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Sign in</h1>
        <p className="text-sm text-neutral-500">Use the email your invite was sent to.</p>
      </div>
      {notice ? (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {notice}
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email" className="text-[13px]">Email</Label>
        <Input id="email" type="email" autoComplete="username" className="h-10 text-sm" aria-invalid={!!errors.email} {...form.register('email')} />
        {errors.email ? <p className="text-[13px] text-red-700">{errors.email.message}</p> : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="password" className="text-[13px]">Password</Label>
          <button type="button" onClick={forgot} className="text-[13px] text-neutral-600 underline-offset-4 hover:underline">
            Forgot password?
          </button>
        </div>
        <div className="flex">
          <Input
            id="password"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            className="h-10 flex-1 rounded-r-none text-sm"
            aria-invalid={!!errors.password}
            {...form.register('password')}
          />
          <Button type="button" variant="outline" className="h-10 rounded-l-none border-l-0 px-3 text-[13px]" onClick={() => setShow((s) => !s)} aria-pressed={show}>
            {show ? 'Hide' : 'Show'}
          </Button>
        </div>
        {errors.password ? <p className="text-[13px] text-red-700">{errors.password.message}</p> : null}
      </div>
      {resetSent ? (
        <p role="status" className="text-[13px] text-neutral-600">If that email has an account, we sent a link to reset the password.</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-red-700">{error}</p>
      ) : null}
      <Button type="submit" className="h-11 w-full text-sm" disabled={isSubmitting}>
        {isSubmitting ? <Loader2 className="animate-spin" aria-hidden /> : null}
        Sign in
      </Button>
    </form>
  )
}

function CodeStep({ onVerified, onBack }: { onVerified: () => void; onBack: () => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function verify(value = code) {
    if (value.length !== 6 || busy) return
    setBusy(true)
    setError(null)
    const supabase = createClient()
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors()
    const factor = factors?.totp?.[0]
    if (listError || !factor) {
      setBusy(false)
      setError(authErrorMessage(listError))
      return
    }
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: value })
    if (error) {
      setBusy(false)
      setCode('')
      setError(authErrorMessage(error))
      ;(document.querySelector('#login-code') as HTMLInputElement | null)?.focus()
      return
    }
    onVerified()
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); verify() }}>
      <div className="flex flex-col gap-1">
        <h1 id="code-title" className="text-xl font-semibold">Enter your code</h1>
        <p className="text-sm text-neutral-500">Open your authenticator app and type the 6-digit code for Sedibeng Events.</p>
      </div>
      <CodeInput id="login-code" labelledBy="code-title" value={code} onChange={setCode} onComplete={(v) => verify(v)} disabled={busy} invalid={!!error} />
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <Button type="submit" className="h-11 w-full text-sm" disabled={busy || code.length !== 6}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
        Verify and continue
      </Button>
      <div className="flex flex-col items-start gap-2">
        <Button type="button" variant="ghost" className="h-9 px-2 text-sm" onClick={onBack}>
          ← Back
        </Button>
        <p className="text-[13px] text-neutral-500">Lost your phone? Ask your admin to reset your authenticator.</p>
      </div>
    </form>
  )
}
