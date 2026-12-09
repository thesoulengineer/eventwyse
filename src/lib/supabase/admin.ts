import 'server-only'
import { createClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

/**
 * Service-role client. Server only, and only for what RLS cannot do on the
 * user's behalf: creating invitees' auth users, signing invitees in from an
 * invite link, and deleting a staff member's authenticator after a super
 * admin has called log_authenticator_reset().
 */
export function createAdminClient() {
  return createClient<Database>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}
