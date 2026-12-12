'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { Activity, BedDouble, Bus, CalendarDays, Church, CircleCheck, FileCheck2, FileText, IdCard, LayoutDashboard, List, ListChecks, MessageSquare, ScanLine, Settings, Users, UtensilsCrossed } from 'lucide-react'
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
  transport: Bus,
  catering: UtensilsCrossed,
  accommodation: BedDouble,
  badges: IdCard,
  eventDay: Activity,
  checkIn: ScanLine,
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

type EventOption = {
  id: string
  title: string
  phase: string
  editable: boolean
  requiresApproval: boolean
  proofsWaiting: number
  meals: boolean
  beds: boolean
  transport: boolean
}

const EVENT_PATH = /^\/admin\/events\/([0-9a-f-]{36})(?:\/|$)/

/** THIS EVENT group, shown on an event's pages, with a switcher between events. */
export function EventNav({ events, isSuperAdmin }: { events: EventOption[]; isSuperAdmin: boolean }) {
  const path = usePathname()
  const router = useRouter()
  const id = EVENT_PATH.exec(path)?.[1]
  const current = events.find((e) => e.id === id)
  if (!id || !current) return null
  const base = `/admin/events/${id}`
  const setup = isSuperAdmin && current.editable
  // Event day shows from add_ons_closed (readiness), Check-in once the day is on.
  const dayOn = current.phase === 'event_day' || current.phase === 'wrapped_up'
  const items: Item[] = [
    { href: base, label: 'Overview', icon: 'overview', exact: true },
    ...(dayOn || current.phase === 'add_ons_closed' ? [{ href: `${base}/event-day`, label: 'Event day', icon: 'eventDay' as const }] : []),
    { href: `${base}/review`, label: 'PoP review', icon: 'review', badge: current.proofsWaiting },
    ...(current.requiresApproval ? [{ href: `${base}/approvals`, label: 'Approvals', icon: 'approvals' as const }] : []),
    { href: `${base}/registrations`, label: 'Registrations', icon: 'registrations' },
    // Add-on screens show when the event offers them; super admins also see them while setting up.
    ...(current.transport || setup ? [{ href: `${base}/transport`, label: 'Transport', icon: 'transport' as const }] : []),
    ...(current.meals || setup ? [{ href: `${base}/catering`, label: 'Catering', icon: 'catering' as const }] : []),
    ...(current.beds || setup ? [{ href: `${base}/accommodation`, label: 'Accommodation', icon: 'accommodation' as const }] : []),
    { href: `${base}/messages`, label: 'Messages', icon: 'messages' },
    { href: `${base}/badges`, label: 'Badges', icon: 'badges' },
    ...(dayOn ? [{ href: `${base}/check-in`, label: 'Check-in', icon: 'checkIn' as const }] : []),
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
