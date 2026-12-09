'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

export async function signOut() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/admin/login')
}

/** "Signed in as someone else" on the accept-invite page. */
export async function signOutForInvite() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/admin/accept-invite?error=signed_out')
}
