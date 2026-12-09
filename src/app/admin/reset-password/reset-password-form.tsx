'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'
import { authErrorMessage } from '@/lib/errors'

/** Landing page of Supabase's password-reset email. The browser client exchanges the code in the URL. */
export function ResetPasswordForm() {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (password.length < 12) return setError('Use at least 12 characters.')
    setBusy(true)
    const supabase = createClient()
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) return setError(authErrorMessage(error))
    // Full navigation on purpose: the server must read the new session cookies.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/admin/login?step=code')
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold">Choose a new password</h1>
        <p className="text-sm text-neutral-500">At least 12 characters for staff accounts.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="new-password" className="text-[13px]">New password</Label>
        <Input id="new-password" type="password" autoComplete="new-password" className="h-10 text-sm" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      <Button type="submit" className="h-11 text-sm" disabled={busy}>Save password</Button>
    </form>
  )
}
