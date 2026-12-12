'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { setAddOnsClose } from '../../add-on-actions'

/** events.add_ons_close_at as a date (the end of that day, Gaborone). Shared by steps 3 and 4. */
export function AddOnsClose({ eventId, initial, hint, disabled }: { eventId: string; initial: string; hint: string; disabled?: boolean }) {
  const router = useRouter()
  const [value, setValue] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function save(next: string) {
    if (next === initial) return
    start(async () => {
      const r = await setAddOnsClose(eventId, next || null)
      setError(r.ok ? null : r.error)
      if (r.ok) toast.success('Saved.')
      router.refresh()
    })
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="add-ons-close" className="text-sm font-medium">
        Add-ons close
      </label>
      <Input
        id="add-ons-close"
        type="date"
        value={value}
        disabled={disabled || pending}
        onChange={(e) => setValue(e.target.value)}
        onBlur={(e) => save(e.target.value)}
        aria-describedby="add-ons-close-hint"
        aria-invalid={error ? true : undefined}
        className="w-48"
      />
      <span id="add-ons-close-hint" className="text-[13px] text-neutral-500">
        {hint}
      </span>
      {error ? (
        <span role="alert" className="text-sm text-red-700">
          {error}
        </span>
      ) : null}
    </div>
  )
}
