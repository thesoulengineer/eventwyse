import { LogOut } from 'lucide-react'
import { getStaff } from '@/lib/auth'
import { ROLE_LABEL } from '@/lib/roles'
import { firstName, initial } from '@/lib/format'
import { signOut } from '@/app/admin/actions'
import { SidebarNav } from './sidebar-nav'

/**
 * AdminShell sidebar. The THIS EVENT group and the event switcher arrive with
 * the event pages in slice 2; slice 1 has the WORKSPACE group only.
 */
export async function AdminSidebar() {
  const staff = await getStaff()
  const isSuper = staff.role === 'super_admin'
  const items = isSuper
    ? [
        { href: '/admin', label: 'All events', icon: 'events' as const },
        { href: '/admin/people', label: 'Organisers', icon: 'people' as const },
        { href: '/admin/audit', label: 'Audit log', icon: 'audit' as const },
      ]
    : [{ href: '/admin', label: 'My events', icon: 'events' as const }]

  return (
    <>
      <SidebarFrameTop />
      <SidebarNav items={items} />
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
