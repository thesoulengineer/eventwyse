'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { CalendarDays, FileText, Users } from 'lucide-react'
import { cn } from '@/lib/utils'

type Item = { href: string; label: string; icon: 'events' | 'people' | 'audit' }

const ICONS = { events: CalendarDays, people: Users, audit: FileText }

export function SidebarNav({ items }: { items: Item[] }) {
  const path = usePathname()
  return (
    <>
      {items.map((item) => {
        const Icon = ICONS[item.icon]
        const active = item.href === '/admin' ? path === '/admin' : path.startsWith(item.href)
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
          </Link>
        )
      })}
    </>
  )
}
