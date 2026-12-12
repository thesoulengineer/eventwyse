'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { CalendarDays, Church, CircleCheck, FileCheck2, FileText, LayoutDashboard, List, ListChecks, MessageSquare, Settings, Users } from 'lucide-react'
import { cn } from '@/lib/utils'

const ICONS = {
  events: CalendarDays,
  people: Users,
  audit: FileText,
  churches: Church,
  overview: LayoutDashboard,
  settings: Settings,
  form: ListChecks,
  review: FileCheck2,
  approvals: CircleCheck,
  registrations: List,
  messages: MessageSquare,
}

type Item = { href: string; label: string; icon: keyof typeof ICONS; exact?: boolean; badge?: number }

export function SidebarNav({ items }: { items: Item[] }) {
  const path = usePathname()
  return (
    <>
      {items.map((item) => {
        const Icon = ICONS[item.icon]
        const active = item.href === '/admin' || item.exact ? path === item.href : path.startsWith(item.href)
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex min-h-9 items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950',
              active && 'bg-neutral-100 font-semibold text-neutral-950',
            )}
          >
            <Icon className="size-4" aria-hidden />
            {item.label}
            {item.badge ? (
              <span className="ml-auto rounded-full bg-amber-100 px-2 text-xs font-semibold text-amber-800">
                {item.badge}
                <span className="sr-only"> waiting</span>
              </span>
            ) : null}
          </Link>
        )
      })}
    </>
  )
}

type EventOption = { id: string; title: string; editable: boolean; requiresApproval: boolean; proofsWaiting: number }

const EVENT_PATH = /^\/admin\/events\/([0-9a-f-]{36})(?:\/|$)/

/** THIS EVENT group, shown on an event's pages, with a switcher between events. */
export function EventNav({ events, isSuperAdmin }: { events: EventOption[]; isSuperAdmin: boolean }) {
  const path = usePathname()
  const router = useRouter()
  const id = EVENT_PATH.exec(path)?.[1]
  const current = events.find((e) => e.id === id)
  if (!id || !current) return null
  const base = `/admin/events/${id}`
  const items: Item[] = [
    { href: base, label: 'Overview', icon: 'overview', exact: true },
    { href: `${base}/review`, label: 'PoP review', icon: 'review', badge: current.proofsWaiting },
    ...(current.requiresApproval ? [{ href: `${base}/approvals`, label: 'Approvals', icon: 'approvals' as const }] : []),
    { href: `${base}/registrations`, label: 'Registrations', icon: 'registrations' },
    { href: `${base}/messages`, label: 'Messages', icon: 'messages' },
    ...(isSuperAdmin && current.editable ? [{ href: `${base}/setup/2`, label: 'Registration form', icon: 'form' as const }] : []),
    { href: `${base}/settings`, label: 'Settings', icon: 'settings' },
  ]
  return (
    <>
      <span className="mt-4 px-2.5 text-[11px] font-semibold tracking-[.06em] text-neutral-500 uppercase">This event</span>
      <label htmlFor="event-switcher" className="sr-only">
        Switch event
      </label>
      <select
        id="event-switcher"
        value={id}
        onChange={(e) => router.push(`/admin/events/${e.target.value}`)}
        className="mx-1 my-1 h-9 truncate rounded-md border border-neutral-200 bg-white px-2 text-[13px] font-medium"
      >
        {events.map((e) => (
          <option key={e.id} value={e.id}>
            {e.title}
          </option>
        ))}
      </select>
      <SidebarNav items={items} />
    </>
  )
}
