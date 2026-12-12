'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireSuperAdmin } from '@/lib/auth'
import { createClient } from '@/lib/supabase/server'
import { dbErrorMessage } from '@/lib/errors'

export type ChurchResult = { ok: true } | { ok: false; error: string }

const name = z.string().trim().min(1, 'Enter the church name.').max(120, 'Keep the name under 120 characters.')

export async function addChurch(value: string): Promise<ChurchResult> {
  await requireSuperAdmin()
  const parsed = name.safeParse(value)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.from('churches').insert({ name: parsed.data })
  if (error) return { ok: false, error: dbErrorMessage(error) }
  revalidatePath('/admin/churches')
  return { ok: true }
}

export async function renameChurch(id: string, value: string): Promise<ChurchResult> {
  await requireSuperAdmin()
  const parsed = name.safeParse(value)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const supabase = await createClient()
  const { error } = await supabase.from('churches').update({ name: parsed.data }).eq('id', id)
  if (error) return { ok: false, error: dbErrorMessage(error) }
  revalidatePath('/admin/churches')
  return { ok: true }
}

export async function removeChurch(id: string): Promise<ChurchResult> {
  await requireSuperAdmin()
  const supabase = await createClient()
  const { error } = await supabase.from('churches').delete().eq('id', id)
  if (error) return { ok: false, error: dbErrorMessage(error) }
  revalidatePath('/admin/churches')
  return { ok: true }
}
