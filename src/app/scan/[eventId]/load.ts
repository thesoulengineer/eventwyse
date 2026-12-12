import 'server-only'
import { createClient } from '@/lib/supabase/server'
import type { ScanEvent } from '@/lib/scanning/stations'

/** The event as my_scan_stations() gives it to this person, or null. */
export async function loadScanEvent(eventId: string): Promise<ScanEvent | null> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('my_scan_stations')
  if (error) throw new Error(error.message)
  return ((data ?? []) as unknown as ScanEvent[]).find((e) => e.event_id === eventId) ?? null
}
