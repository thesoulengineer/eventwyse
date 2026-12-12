import 'server-only'
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'

/** The event, as the signed-in staff member can see it. 404 when it isn't theirs. */
export const loadEvent = cache(async (id: string) => {
  if (!z.uuid().safeParse(id).success) notFound()
  const supabase = await createClient()
  const { data } = await supabase.from('events').select('*').eq('id', id).maybeSingle()
  if (!data) notFound()
  return data
})
