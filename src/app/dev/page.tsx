import { Suspense } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { formatDateRange, formatMoney } from '@/lib/format'
import { devSignIn, devSignOut, devSignUp } from './actions'
import { ErrorNote, button, input } from './dev-ui'

export default function DevHome({ searchParams }: PageProps<'/dev'>) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Home searchParams={searchParams} />
    </Suspense>
  )
}

async function Home({ searchParams }: { searchParams: PageProps<'/dev'>['searchParams'] }) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: claims } = await supabase.auth.getClaims()
  const error = typeof sp.error === 'string' ? sp.error : undefined

  if (!claims?.claims) {
    return (
      <div className="space-y-6">
        <ErrorNote message={error} />
        {sp.sent && <p role="status">Check your email for the confirmation link.</p>}
        <form action={devSignUp} className="space-y-2">
          <h1 className="text-lg font-semibold">Sign up</h1>
          <label className="block">Full name<input name="full_name" className={input} required /></label>
          <label className="block">Email<input name="email" type="email" className={input} required /></label>
          <label className="block">Password<input name="password" type="password" minLength={12} className={input} required /></label>
          <button className={button}>Sign up</button>
        </form>
        <form action={devSignIn} className="space-y-2">
          <h2 className="text-lg font-semibold">Sign in</h2>
          <label className="block">Email<input name="email" type="email" className={input} required /></label>
          <label className="block">Password<input name="password" type="password" className={input} required /></label>
          <button className={button}>Sign in</button>
        </form>
      </div>
    )
  }

  const { data: events } = await supabase
    .from('public_events')
    .select('id, title, starts_at, ends_at, price, phase, requires_approval')
    .eq('phase', 'registration_open')
    .order('starts_at')

  return (
    <div className="space-y-4">
      <ErrorNote message={error} />
      <div className="flex items-center gap-3">
        <span>Signed in as {String(claims.claims.email)}</span>
        <form action={devSignOut}><button className="underline">Sign out</button></form>
      </div>
      <h1 className="text-lg font-semibold">Open events</h1>
      <ul className="space-y-2">
        {(events ?? []).map((e) => (
          <li key={e.id!}>
            <Link href={`/dev/events/${e.id}`} className="underline">{e.title}</Link>{' '}
            · {formatDateRange(e.starts_at!, e.ends_at)} · {Number(e.price) > 0 ? formatMoney(e.price) : 'Free'}
            {e.requires_approval ? ' · approval' : ''}
          </li>
        ))}
      </ul>
    </div>
  )
}
