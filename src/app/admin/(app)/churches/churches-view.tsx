'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
import { addChurch, removeChurch, renameChurch } from './actions'

type Church = { id: string; name: string }

export function ChurchesView({ churches }: { churches: Church[] }) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string; name: string; error?: string } | null>(null)
  const [query, setQuery] = useState('')
  const [pending, start] = useTransition()
  const q = query.trim().toLowerCase()
  const rows = churches.filter((c) => !q || c.name.toLowerCase().includes(q))

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <form
        className="flex flex-col gap-1.5 rounded-lg border border-neutral-200 bg-white p-4"
        onSubmit={(e) => {
          e.preventDefault()
          start(async () => {
            const r = await addChurch(name)
            if (!r.ok) return setError(r.error)
            setError(null)
            toast.success(`${name.trim()} added.`)
            setName('')
          })
        }}
      >
        <label htmlFor="church-name" className="text-sm font-medium">
          Add a church
        </label>
        <div className="flex gap-2">
          <Input
            id="church-name"
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!!error}
            aria-describedby={error ? 'church-name-error' : undefined}
          />
          <Button type="submit" className="h-9 px-3.5 text-sm" disabled={pending}>
            Add
          </Button>
        </div>
        {error ? (
          <p id="church-name-error" className="text-[13px] text-red-700">
            {error}
          </p>
        ) : null}
      </form>

      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] text-neutral-500">
          {churches.length} church{churches.length === 1 ? '' : 'es'}
        </span>
        <label htmlFor="church-search" className="sr-only">
          Search churches
        </label>
        <Input id="church-search" placeholder="Search churches…" value={query} onChange={(e) => setQuery(e.target.value)} className="h-9 w-56 bg-white" />
      </div>

      {churches.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-300 bg-white p-5 text-neutral-600">
          No churches yet. Attendees type their church until you add some.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white" aria-label="Churches">
          {rows.map((c) =>
            editing?.id === c.id ? (
              <li key={c.id} className="flex flex-col gap-1 px-4 py-2.5">
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    start(async () => {
                      const r = await renameChurch(c.id, editing.name)
                      if (!r.ok) return setEditing({ ...editing, error: r.error })
                      setEditing(null)
                      toast.success('Church renamed.')
                    })
                  }}
                >
                  <label htmlFor={`rename-${c.id}`} className="sr-only">
                    New name for {c.name}
                  </label>
                  <Input
                    id={`rename-${c.id}`}
                    autoFocus
                    maxLength={120}
                    value={editing.name}
                    onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                    onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                    aria-invalid={!!editing.error}
                  />
                  <Button type="submit" className="h-9 px-3 text-[13px]" disabled={pending}>
                    Save
                  </Button>
                  <Button type="button" variant="ghost" className="h-9 px-3 text-[13px]" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                </form>
                {editing.error ? <p className="text-[13px] text-red-700">{editing.error}</p> : null}
              </li>
            ) : (
              <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                <span>{c.name}</span>
                <span className="flex gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 px-2.5 text-[13px]"
                    onClick={() => setEditing({ id: c.id, name: c.name })}
                    aria-label={`Rename ${c.name}`}
                  >
                    Rename
                  </Button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button type="button" variant="ghost" className="h-8 px-2.5 text-[13px] text-red-700" aria-label={`Remove ${c.name}`}>
                        Remove
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remove {c.name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                          It comes off the list attendees pick from. People who already chose it keep it on their registration.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Keep it</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-red-700 hover:bg-red-800"
                          onClick={() =>
                            start(async () => {
                              const r = await removeChurch(c.id)
                              if (!r.ok) toast.error(r.error)
                              else toast.success(`${c.name} removed.`)
                            })
                          }
                        >
                          Remove
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </span>
              </li>
            ),
          )}
          {rows.length === 0 ? <li className="px-4 py-3 text-[13px] text-neutral-600">No churches match “{query.trim()}”.</li> : null}
        </ul>
      )}
    </div>
  )
}
