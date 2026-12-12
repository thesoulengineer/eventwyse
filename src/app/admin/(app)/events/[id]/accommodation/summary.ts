import type { Json } from '@/types/supabase'
import type { GenderRule } from '@/lib/add-ons'
import type { OptionRow } from './option-sheet'

export type BlockRow = {
  id: string
  option_id: string
  name: string
  capacity: number
  gender: 'female' | 'male' | null
  assigned: number
}

type Summary = {
  options: (Omit<OptionRow, 'blocks'> & { confirmed: number; beds: number; gender_rule: GenderRule })[]
  blocks: BlockRow[]
  waiting: number
}

/** accommodation_summary's jsonb, typed. */
export function parseSummary(raw: Json | null): Summary {
  const s = (raw ?? {}) as Partial<Summary>
  return {
    options: (s.options ?? []).map((o) => ({ ...o, price: Number(o.price) })),
    blocks: s.blocks ?? [],
    waiting: s.waiting ?? 0,
  }
}

/** Options with their rooms, for the option table and sheet. */
export function optionRows(raw: Json | null): OptionRow[] {
  const s = parseSummary(raw)
  return s.options.map((o) => ({
    id: o.id,
    name: o.name,
    price: o.price,
    capacity: o.capacity,
    gender_rule: o.gender_rule,
    booked: o.booked,
    blocks: s.blocks.filter((b) => b.option_id === o.id).map((b) => ({ id: b.id, name: b.name, capacity: b.capacity, assigned: b.assigned })),
  }))
}
