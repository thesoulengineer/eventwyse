import Link from 'next/link'
import { notFound } from 'next/navigation'

/**
 * Bare attendee test pages (slice 3 harness). Only with NEXT_PUBLIC_DEV_PAGES=1.
 * The real attendee design replaces them in a later slice.
 */
export default function DevLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NEXT_PUBLIC_DEV_PAGES !== '1') notFound()
  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 p-6 text-sm">
      <nav className="flex gap-4 border-b pb-3">
        <strong>Dev test pages</strong>
        <Link href="/dev" className="underline">Events</Link>
        <Link href="/dev/registrations" className="underline">My registrations</Link>
      </nav>
      {children}
    </main>
  )
}
