import { LogOut } from 'lucide-react'
import { getStaff } from '@/lib/auth'
import { ROLE_LABEL } from '@/lib/roles'
import { firstName, initial } from '@/lib/format'
import { signOut } from '@/app/admin/actions'
import { createClient } from '@/lib/supabase/server'
import { isEditable } from '@/lib/phases'
import { EventNav, SidebarNav } from './sidebar-nav'

/** AdminShell sidebar: WORKSPACE, then THIS EVENT (with a switcher) on an event's pages. */
export async function AdminSidebar() {
  const staff = await getStaff()
  const isSuper = staff.role === 'super_admin'
  const items = isSuper
    ? [
        { href: '/admin', label: 'All events', icon: 'events' as const },
        { href: '/admin/people', label: 'Organisers', icon: 'people' as const },
        { href: '/admin/churches', label: 'Churches', icon: 'churches' as const },
        { href: '/admin/audit', label: 'Audit log', icon: 'audit' as const },
      ]
    : [{ href: '/admin', label: 'My events', icon: 'events' as const }]

  // RLS returns only the events this person can manage (all of them for super admins).
  const supabase = await createClient()
  const [{ data: events }, { data: waiting }, { data: packages }, { data: options }] = await Promise.all([
    supabase.from('events').select('id, title, phase, requires_approval, transport_enabled').order('starts_at', { ascending: false }),
    supabase.from('pop_review_queue').select('event_id'),
    supabase.from('meal_packages').select('event_id'),
    supabase.from('accommodation_options').select('event_id'),
  ])
  const meals = new Set((packages ?? []).map((p) => p.event_id))
  const beds = new Set((options ?? []).map((o) => o.event_id))
  const proofs = new Map<string, number>()
  for (const w of waiting ?? []) proofs.set(w.event_id!, (proofs.get(w.event_id!) ?? 0) + 1)

  return (
    <>
      <SidebarFrameTop />
      <SidebarNav items={items} />
      <EventNav
        isSuperAdmin={isSuper}
        events={(events ?? []).map((e) => ({
          id: e.id,
          title: e.title,
          phase: e.phase,
          editable: isEditable(e.phase),
          requiresApproval: e.requires_approval,
          proofsWaiting: proofs.get(e.id) ?? 0,
          meals: meals.has(e.id),
          beds: beds.has(e.id),
          transport: e.transport_enabled,
        }))}
      />
      <div className="mt-auto flex items-center gap-2.5 border-t border-neutral-200 px-2.5 pt-3">
        <span className="flex size-7 items-center justify-center rounded-full bg-neutral-900 text-xs font-semibold text-white">
          {initial(staff.name)}
        </span>
        <span className="flex min-w-0 flex-col text-[13px]">
          <span className="truncate font-semibold">{firstName(staff.name)}</span>
          <span className="text-xs text-neutral-500">{ROLE_LABEL[staff.role]}</span>
        </span>
        <form action={signOut} className="ml-auto">
          <button type="submit" aria-label="Sign out" className="flex size-8 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100">
            <LogOut className="size-4" aria-hidden />
          </button>
        </form>
      </div>
    </>
  )
}

export function SidebarFrameTop() {
  return (
    <>
      <div className="flex flex-col gap-0.5 px-2.5 pt-1 pb-2.5">
        <span className="text-[15px] font-bold">Sedibeng Events</span>
        <span className="text-xs text-neutral-500">Admin</span>
      </div>
      <span className="mt-1 px-2.5 text-[11px] font-semibold tracking-[.06em] text-neutral-500 uppercase">Workspace</span>
    </>
  )
}

export function AdminSidebarSkeleton() {
  return (
    <>
      <SidebarFrameTop />
      {[0, 1, 2].map((i) => (
        <div key={i} className="mx-2.5 my-2 h-4 animate-pulse rounded bg-neutral-100" />
      ))}
    </>
  )
}
