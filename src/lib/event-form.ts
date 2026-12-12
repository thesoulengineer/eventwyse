import { z } from 'zod'
import { fromLocalInput, toLocalInput } from '@/lib/datetime'
import type { Database } from '@/types/supabase'

export type EventRow = Database['public']['Tables']['events']['Row']

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** "Youth Camp Meeting 2027!" → "youth-camp-meeting-2027" */
export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
}

const required = (msg: string) => z.string().trim().min(1, msg)

/**
 * Step 1 (Basics & payment) and the Settings page share these fields.
 * Inputs stay strings in the form; `toColumns` converts them.
 */
export const basicsSchema = z
  .object({
    title: required('Enter the event name.').max(80, 'Keep the name under 80 characters.'),
    slug: required('Enter a link for the event page.').regex(
      SLUG_PATTERN,
      'Use lowercase letters, numbers and single hyphens.',
    ),
    starts_at: required('Choose when the event starts.'),
    ends_at: required('Choose when the event ends.'),
    capacity: required('Enter how many people can come.'),
    venue: z.string().max(200, 'Keep the venue under 200 characters.'),
    registration_closes_at: z.string(),
    description: z.string().max(2000, 'Keep the description under 2,000 characters.'),
    cover_path: z.string().nullable(),
    paid: z.boolean(),
    price: z.string(),
    time_to_pay_hours: z.string(),
    bank_name: z.string().max(100),
    bank_account: z.string().max(40),
    requires_approval: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    const starts = v.starts_at ? new Date(v.starts_at).getTime() : NaN
    if (v.ends_at && v.starts_at && new Date(v.ends_at).getTime() <= starts) issue('ends_at', 'Ends must be after Starts.')
    if (v.registration_closes_at && v.starts_at && new Date(v.registration_closes_at).getTime() > starts)
      issue('registration_closes_at', 'Registration must close before the event starts.')
    if (v.capacity && !/^\d+$/.test(v.capacity.trim())) issue('capacity', 'Enter a whole number.')
    else if (v.capacity && Number(v.capacity) < 1) issue('capacity', 'Capacity must be at least 1.')
    else if (Number(v.capacity) > 100000) issue('capacity', 'That’s more than we can take.')
    if (v.paid) {
      const price = v.price.trim()
      if (!price) issue('price', 'Enter the price.')
      else if (!/^\d+(\.\d{1,2})?$/.test(price)) issue('price', 'Enter an amount like 350 or 350.00.')
      else if (Number(price) <= 0) issue('price', 'The price must be more than 0. Turn off Paid event for a free event.')
      const hours = v.time_to_pay_hours.trim()
      if (!/^\d+$/.test(hours) || Number(hours) < 1 || Number(hours) > 336)
        issue('time_to_pay_hours', 'Enter between 1 and 336 hours.')
      if (!v.bank_name.trim()) issue('bank_name', 'Enter the bank name. Paid events need it.')
      if (!v.bank_account.trim()) issue('bank_account', 'Enter the account number. Paid events need it.')
    }
  })

export type BasicsValues = z.input<typeof basicsSchema>

export function emptyBasics(): BasicsValues {
  return {
    title: '',
    slug: '',
    starts_at: '',
    ends_at: '',
    capacity: '',
    venue: '',
    registration_closes_at: '',
    description: '',
    cover_path: null,
    paid: false,
    price: '',
    time_to_pay_hours: '48',
    bank_name: '',
    bank_account: '',
    requires_approval: false,
  }
}

export function basicsFromEvent(e: EventRow): BasicsValues {
  return {
    title: e.title,
    slug: e.slug,
    starts_at: toLocalInput(e.starts_at),
    ends_at: toLocalInput(e.ends_at),
    capacity: String(e.capacity),
    venue: e.venue ?? '',
    registration_closes_at: toLocalInput(e.registration_closes_at),
    description: e.description ?? '',
    cover_path: e.cover_path,
    paid: Number(e.price) > 0,
    price: Number(e.price) > 0 ? Number(e.price).toFixed(2) : '',
    time_to_pay_hours: String(e.time_to_pay_hours),
    bank_name: e.bank_name ?? '',
    bank_account: e.bank_account ?? '',
    requires_approval: e.requires_approval,
  }
}

/** Form values → event columns. Payment fields are only included when `payment` is true. */
export function toColumns(v: BasicsValues, { payment }: { payment: boolean }) {
  const base = {
    title: v.title.trim(),
    slug: v.slug.trim(),
    starts_at: fromLocalInput(v.starts_at)!,
    ends_at: fromLocalInput(v.ends_at),
    capacity: Number(v.capacity),
    venue: v.venue.trim() || null,
    registration_closes_at: fromLocalInput(v.registration_closes_at),
    description: v.description.trim() || null,
    cover_path: v.cover_path,
  }
  if (!payment) return base
  return {
    ...base,
    price: v.paid ? Number(v.price) : 0,
    time_to_pay_hours: v.paid ? Number(v.time_to_pay_hours) : 48,
    bank_name: v.bank_name.trim() || null,
    bank_account: v.bank_account.trim() || null,
    requires_approval: v.requires_approval,
  }
}

export const PAYMENT_FIELDS = ['paid', 'price', 'time_to_pay_hours', 'bank_name', 'bank_account', 'requires_approval'] as const

export function eventMediaUrl(path: string | null | undefined): string | null {
  if (!path) return null
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/event-media/${path}`
}
