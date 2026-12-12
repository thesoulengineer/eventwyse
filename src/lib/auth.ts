import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import type { StaffRole } from '@/lib/roles'

export type Staff = {
  id: string
  email: string
  name: string
  role: StaffRole
}

/**
 * The signed-in staff member, for admin pages. Sends anyone else to sign-in:
 * no session, a session without the authenticator code (aal1), or an
 * attendee account. Database permissions check aal2 again on every call.
 */
export const getStaff = cache(async (): Promise<Staff> => {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims) redirect('/admin/login')
  if (claims.aal !== 'aal2') redirect('/admin/login?step=code')

  const { data: role } = await supabase.rpc('my_staff_role')
  if (!role) redirect('/admin/login?error=not_staff')
  // Volunteers scan at /scan; the admin pages are not for them.
  if (role === 'checkin') redirect('/scan')

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, email')
    .eq('id', claims.sub)
    .single()

  return {
    id: claims.sub,
    email: profile?.email ?? (claims.email as string) ?? '',
    name: profile?.full_name || profile?.email || 'Staff',
    role,
  }
})

/** For super-admin-only pages and actions. */
export async function requireSuperAdmin(): Promise<Staff> {
  const staff = await getStaff()
  if (staff.role !== 'super_admin') redirect('/admin')
  return staff
}

/**
 * The signed-in staff member, for the /scan pages: any staff role, with the
 * authenticator code done.
 */
export const getScanStaff = cache(async (): Promise<Staff> => {
  const supabase = await createClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims) redirect('/admin/login?next=/scan')
  if (claims.aal !== 'aal2') redirect('/admin/login?step=code&next=/scan')

  const { data: role } = await supabase.rpc('my_staff_role')
  if (!role) redirect('/admin/login?error=not_staff')

  const { data: profile } = await supabase.from('profiles').select('full_name, email').eq('id', claims.sub).single()
  return {
    id: claims.sub,
    email: profile?.email ?? (claims.email as string) ?? '',
    name: profile?.full_name || profile?.email || 'Staff',
    role,
  }
})
