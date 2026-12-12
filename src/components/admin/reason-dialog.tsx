'use client'

import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'

const OTHER = '__other'

/** Pick a preset reason or write one. The reason is sent to the attendee. */
export function ReasonDialog({
  title,
  description,
  presets,
  confirm,
  pending,
  onConfirm,
  onClose,
}: {
  title: string
  description: string
  presets: string[]
  confirm: string
  pending?: boolean
  onConfirm: (reason: string) => void
  onClose: () => void
}) {
  const id = useId()
  const [choice, setChoice] = useState(presets[0])
  const [other, setOther] = useState('')
  const [error, setError] = useState<string | null>(null)
  const reason = choice === OTHER ? other.trim() : choice

  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-w-[440px]">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!reason) return setError('Write the reason.')
            onConfirm(reason)
          }}
        >
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="sr-only">Reason</legend>
            {[...presets, OTHER].map((p) => (
              <label key={p} className="flex items-center gap-2">
                <input type="radio" name={`${id}-reason`} value={p} checked={choice === p} onChange={() => setChoice(p)} />
                {p === OTHER ? 'Other' : p}
              </label>
            ))}
          </fieldset>
          {choice === OTHER ? (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-other`} className="text-[13px] font-medium">
                Reason
              </label>
              <Textarea
                id={`${id}-other`}
                autoFocus
                rows={3}
                maxLength={300}
                value={other}
                onChange={(e) => setOther(e.target.value)}
                aria-invalid={!!error}
              />
              {error ? <p className="text-[13px] text-red-700">{error}</p> : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" className="h-9 px-3.5 text-sm" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" className="h-9 bg-red-700 px-3.5 text-sm text-white hover:bg-red-800" disabled={pending}>
              {pending ? 'Sending…' : confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
