import Link from 'next/link'

/** Attendee pages come in a later slice. */
export default function Home() {
  return (
    <main className="mx-auto flex max-w-md flex-1 flex-col justify-center gap-3 p-8">
      <h1 className="text-2xl font-semibold">Sedibeng Events</h1>
      <p className="text-neutral-600">Event pages are coming soon.</p>
      <Link href="/admin/login" className="text-sm underline underline-offset-4">Organiser sign-in</Link>
    </main>
  )
}
