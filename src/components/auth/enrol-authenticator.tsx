'use client'

import { useEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { authErrorMessage } from '@/lib/errors'
import { CodeInput } from './code-input'

type Enrolment = { factorId: string; qr: string; secret: string }

/**
 * "Add an authenticator app": enrol a TOTP factor, show the QR and key, then
 * challenge + verify. On success the session is aal2 and onVerified runs.
 */
export function EnrolAuthenticator({ onVerified }: { onVerified: () => void | Promise<void> }) {
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    // Enrol once per mount (Strict Mode runs effects twice in development).
    if (started.current) return
    started.current = true
    async function start() {
      const supabase = createClient()
      // A half-finished enrolment from an earlier visit blocks a new one: remove it.
      const { data: factors } = await supabase.auth.mfa.listFactors()
      for (const f of factors?.all ?? []) {
        if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id })
      }
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: `Sedibeng Events ${crypto.randomUUID().slice(0, 8)}`,
        issuer: 'Sedibeng Events',
      })
      if (error || !data) {
        console.error('MFA enrol failed', error)
        setError(authErrorMessage(error))
        return
      }
      setEnrolment({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
    }
    start()
  }, [])

  async function verify(value = code) {
    if (!enrolment || value.length !== 6) return
    setBusy(true)
    setError(null)
    const supabase = createClient()
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrolment.factorId, code: value })
    if (error) {
      setBusy(false)
      setCode('')
      setError(authErrorMessage(error))
      return
    }
    await onVerified()
    setBusy(false)
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        verify()
      }}
    >
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Add an authenticator app</h1>
        <p className="text-sm text-neutral-500">
          Scan with Google Authenticator, Microsoft Authenticator or similar. You&apos;ll enter a code each time you sign in.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        {enrolment ? (
          // eslint-disable-next-line @next/next/no-img-element -- Supabase returns the QR as an SVG data URI
          <img src={enrolment.qr} alt="QR code for your authenticator app" width={140} height={140} className="rounded-md border border-neutral-200 bg-white" />
        ) : (
          <div className="size-[140px] animate-pulse rounded-md bg-neutral-100" aria-label="Loading QR code" />
        )}
        {enrolment ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
            <span className="text-neutral-500">Can&apos;t scan? Key:</span>
            <code data-testid="totp-secret" className="font-mono text-[13px] break-all">
              {enrolment.secret}
            </code>
            <Button
              type="button"
              variant="outline"
              className="h-8 w-fit text-[13px]"
              onClick={async () => {
                await navigator.clipboard.writeText(enrolment.secret)
                setCopied(true)
              }}
            >
              <Copy aria-hidden /> {copied ? 'Copied' : 'Copy key'}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <span id="enrol-code-label" className="text-[13px] font-medium">
          6-digit code from the app
        </span>
        <CodeInput
          id="enrol-code"
          labelledBy="enrol-code-label"
          value={code}
          onChange={setCode}
          onComplete={(v) => verify(v)}
          disabled={!enrolment || busy}
          invalid={!!error}
          autoFocus={false}
        />
      </div>
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="h-11 text-sm" disabled={!enrolment || busy || code.length !== 6}>
        {busy ? 'Verifying…' : 'Verify'}
      </Button>
    </form>
  )
}
