'use client'

import { useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { GENDER_RULE_LABEL, type GenderRule } from '@/lib/add-ons'
import { deleteOption, saveOption } from '../add-on-actions'

export type OptionRow = {
  id: string
  name: string
  price: number
  capacity: number | null
  gender_rule: GenderRule
  booked: number
  blocks: { id: string; name: string; capacity: number; assigned: number }[]
}

type Block = { key: string; id: string | null; name: string; capacity: string; assigned: number }

const RULES: GenderRule[] = ['women', 'men', 'same_gender', 'none']

let seq = 0
const key = () => `new-${++seq}`

/** Add or edit a bed option and its rooms. Read-only for organisers. */
export function OptionSheet({
  eventId,
  option,
  readOnly,
  trigger,
}: {
  eventId: string
  option: OptionRow | null
  readOnly: boolean
  trigger: ReactNode
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [name, setName] = useState(option?.name ?? '')
  const [price, setPrice] = useState(String(option?.price ?? '0'))
  const [rule, setRule] = useState<GenderRule>(option?.gender_rule ?? 'none')
  const [limited, setLimited] = useState(option?.capacity != null)
  const [capacity, setCapacity] = useState(String(option?.capacity ?? ''))
  const [blocks, setBlocks] = useState<Block[]>(
    (option?.blocks ?? []).map((b) => ({ key: b.id, id: b.id, name: b.name, capacity: String(b.capacity), assigned: b.assigned })),
  )
  const [several, setSeveral] = useState({ prefix: 'Room', from: '1', to: '10', beds: '4' })
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)

  const beds = blocks.reduce((n, b) => n + (Number(b.capacity) || 0), 0)
  const cap = Number(capacity) || 0

  function addSeveral() {
    const from = Number(several.from)
    const to = Number(several.to)
    if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from > 99) {
      setError({ field: 'blocks', text: 'Enter a range of up to 100 rooms, like 1 to 10.' })
      return
    }
    const added = Array.from({ length: to - from + 1 }, (_, i) => ({
      key: key(),
      id: null,
      name: `${several.prefix.trim() || 'Room'} ${from + i}`,
      capacity: several.beds,
      assigned: 0,
    }))
    setBlocks((b) => [...b, ...added])
    setError(null)
  }

  function save() {
    start(async () => {
      const r = await saveOption(eventId, {
        id: option?.id ?? null,
        name,
        price,
        gender_rule: rule,
        capacity: limited ? capacity : null,
        blocks: blocks.map((b) => ({ id: b.id, name: b.name, capacity: b.capacity })),
      })
      if (!r.ok) {
        setError({ field: r.field, text: r.error })
        return
      }
      toast.success(option ? 'Option saved.' : 'Option added.')
      setOpen(false)
      router.refresh()
    })
  }

  function remove() {
    if (!option) return
    start(async () => {
      const r = await deleteOption(eventId, option.id)
      if (!r.ok) {
        setError({ text: r.error })
        return
      }
      toast.success('Option deleted.')
      setOpen(false)
      router.refresh()
    })
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{option ? option.name : 'Add bed option'}</SheetTitle>
          <SheetDescription>{readOnly ? 'Only an admin can change prices and options.' : 'What attendees can book, and the rooms it fills.'}</SheetDescription>
        </SheetHeader>
        <fieldset disabled={readOnly || pending} className="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Name
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Dorm bed · women" aria-invalid={error?.field === 'name' || undefined} />
            </label>
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Price
              <span className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-neutral-500">P</span>
                <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} className="pl-7 tabular-nums" aria-invalid={error?.field === 'price' || undefined} />
              </span>
            </label>
          </div>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-sm font-medium">Who</legend>
            <RadioGroup value={rule} onValueChange={(v) => setRule(v as GenderRule)} className="grid gap-2 sm:grid-cols-2">
              {RULES.map((r) => (
                <label key={r} className="flex min-h-10 items-center gap-2 rounded-md border border-neutral-200 px-3 text-sm">
                  <RadioGroupItem value={r} /> {GENDER_RULE_LABEL[r]}
                </label>
              ))}
            </RadioGroup>
            {rule === 'same_gender' ? (
              <span className="text-[13px] text-neutral-500">Each room takes the gender of the first person given a bed in it.</span>
            ) : null}
          </fieldset>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="limit-beds" className="text-sm font-medium">
                Limit bookings
              </label>
              <Switch id="limit-beds" checked={limited} onCheckedChange={setLimited} />
            </div>
            {limited ? (
              <label className="flex items-center gap-2 text-sm">
                <Input inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} className="w-24" aria-label="Most bookings" aria-invalid={error?.field === 'capacity' || undefined} />
                bookings at most
              </label>
            ) : (
              <span className="text-[13px] text-neutral-500">No limit: anyone can book it.</span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-medium">Rooms and dorms</span>
            <span className="text-[13px] text-neutral-500">
              {blocks.length
                ? `${blocks.length} room${blocks.length === 1 ? '' : 's'} · ${beds} beds. Beds are given out from these when a booking is confirmed.`
                : 'No rooms: nobody is given a bed (camping, or not staying).'}
            </span>
            {limited && blocks.length && beds < cap ? (
              <span role="status" className="text-[13px] text-amber-800">
                The rooms hold {beds} beds but up to {cap} can book. Add rooms or lower the limit.
              </span>
            ) : null}
            <ul className="flex flex-col gap-1.5" aria-label="Rooms">
              {blocks.map((b, i) => (
                <li key={b.key} className="flex items-center gap-2">
                  <Input
                    value={b.name}
                    onChange={(e) => setBlocks((all) => all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    aria-label={`Room ${i + 1} name`}
                    className="flex-1"
                  />
                  <Input
                    inputMode="numeric"
                    value={b.capacity}
                    onChange={(e) => setBlocks((all) => all.map((x, j) => (j === i ? { ...x, capacity: e.target.value } : x)))}
                    aria-label={`${b.name || `Room ${i + 1}`} beds`}
                    className="w-20"
                  />
                  <span className="w-10 text-xs text-neutral-500">beds</span>
                  <button
                    type="button"
                    aria-label={`Remove ${b.name || `room ${i + 1}`}`}
                    disabled={b.assigned > 0}
                    title={b.assigned ? 'Someone has a bed here' : undefined}
                    onClick={() => setBlocks((all) => all.filter((_, j) => j !== i))}
                    className="flex size-8 items-center justify-center rounded text-neutral-500 hover:bg-neutral-100 disabled:opacity-30"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            {!readOnly ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="self-start"
                  onClick={() => setBlocks((b) => [...b, { key: key(), id: null, name: `Room ${b.length + 1}`, capacity: '4', assigned: 0 }])}
                >
                  <Plus className="size-4" aria-hidden /> Add room
                </Button>
                <fieldset className="flex flex-wrap items-end gap-2 rounded-md bg-neutral-50 p-3">
                  <legend className="sr-only">Add several rooms</legend>
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    Name
                    <Input value={several.prefix} onChange={(e) => setSeveral({ ...several, prefix: e.target.value })} className="h-8 w-24" />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    From
                    <Input inputMode="numeric" value={several.from} onChange={(e) => setSeveral({ ...several, from: e.target.value })} className="h-8 w-14" />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    To
                    <Input inputMode="numeric" value={several.to} onChange={(e) => setSeveral({ ...several, to: e.target.value })} className="h-8 w-14" />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-medium">
                    Beds each
                    <Input inputMode="numeric" value={several.beds} onChange={(e) => setSeveral({ ...several, beds: e.target.value })} className="h-8 w-16" />
                  </label>
                  <Button type="button" variant="outline" size="sm" onClick={addSeveral}>
                    Add several…
                  </Button>
                </fieldset>
              </>
            ) : null}
          </div>

          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error.text}
            </p>
          ) : null}
        </fieldset>
        {!readOnly ? (
          <SheetFooter className="flex-row justify-between border-t border-neutral-200">
            {option ? (
              <Button variant="ghost" className="text-red-700 hover:text-red-800" disabled={pending || option.booked > 0} onClick={remove} title={option.booked ? 'Attendees have booked this option' : undefined}>
                Delete
              </Button>
            ) : (
              <span />
            )}
            <span className="flex gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={save} disabled={pending}>
                {option ? 'Save option' : 'Add option'}
              </Button>
            </span>
          </SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
