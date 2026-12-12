import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { formatMoney } from '@/lib/format'
import { devHoldSeat } from '../../actions'
import { ErrorNote, button, input } from '../../dev-ui'

export default function DevRegister(props: PageProps<'/dev/events/[id]'>) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <Register {...props} />
    </Suspense>
  )
}

async function Register({ params, searchParams }: PageProps<'/dev/events/[id]'>) {
  const { id } = await params
  const sp = await searchParams
  const supabase = await createClient()
  const [{ data: event }, { data: questions }, { data: packages }, { data: options }, { data: churches }, { data: profile }] =
    await Promise.all([
      supabase.from('public_events').select('*').eq('id', id).single(),
      supabase.from('event_questions').select('*').eq('event_id', id).order('sort_order'),
      supabase.from('meal_packages').select('id, name, price').eq('event_id', id).order('sort_order'),
      supabase.from('accommodation_options').select('id, name, price, gender_rule').eq('event_id', id).order('sort_order'),
      supabase.from('churches').select('name').order('name'),
      supabase.from('profiles').select('full_name, whatsapp, date_of_birth, gender, home_church').maybeSingle(),
    ])
  if (!event) return <p>Event not found.</p>

  return (
    <form action={devHoldSeat.bind(null, id)} className="space-y-3">
      <h1 className="text-lg font-semibold">{event.title}</h1>
      <ErrorNote message={typeof sp.error === 'string' ? sp.error : undefined} />

      <fieldset className="space-y-2 border p-3">
        <legend>Your details</legend>
        <label className="block">Full name<input name="full_name" defaultValue={profile?.full_name ?? ''} className={input} /></label>
        <label className="block">WhatsApp<input name="whatsapp" defaultValue={profile?.whatsapp ?? ''} className={input} /></label>
        <label className="block">Date of birth<input name="date_of_birth" type="date" defaultValue={profile?.date_of_birth ?? ''} className={input} /></label>
        <label className="block">Gender
          <select name="gender" defaultValue={profile?.gender ?? ''} className={input}>
            <option value="">Choose</option><option value="female">Female</option><option value="male">Male</option>
          </select>
        </label>
        <label className="block">Home church
          <select name="home_church" defaultValue={profile?.home_church ?? ''} className={input}>
            <option value="">—</option>
            {(churches ?? []).map((c) => <option key={c.name}>{c.name}</option>)}
            <option value="__other">Not listed</option>
          </select>
        </label>
        <label className="block">Church (if not listed)<input name="home_church_other" className={input} /></label>
        <label className="block">Guardian name (under 18)<input name="guardian_name" className={input} /></label>
        <label className="block">Guardian phone (under 18)<input name="guardian_phone" className={input} /></label>
      </fieldset>

      {!!questions?.length && (
        <fieldset className="space-y-2 border p-3">
          <legend>Questions</legend>
          {questions.map((q) => {
            const name = `q_${q.id}`
            const opts = (q.options as string[] | null) ?? []
            const label = `${q.label}${q.required ? ' *' : ''}`
            if (q.type === 'file') return <p key={q.id}>{label} (file questions aren’t supported here)</p>
            if (q.type === 'single_choice')
              return (
                <label key={q.id} className="block">{label}
                  <select name={name} className={input}><option value="">—</option>{opts.map((o) => <option key={o}>{o}</option>)}</select>
                </label>
              )
            if (q.type === 'multiple_choice')
              return (
                <div key={q.id}>{label}
                  {opts.map((o) => <label key={o} className="block"><input type="checkbox" name={name} value={o} /> {o}</label>)}
                </div>
              )
            if (q.type === 'yes_no')
              return (
                <label key={q.id} className="block">{label}
                  <select name={name} className={input}><option value="">—</option><option value="yes">Yes</option><option value="no">No</option></select>
                </label>
              )
            const type = q.type === 'date' ? 'date' : q.type === 'number' ? 'number' : 'text'
            return <label key={q.id} className="block">{label}<input name={name} type={type} className={input} /></label>
          })}
        </fieldset>
      )}

      {(!!packages?.length || event.transport_enabled || !!options?.length) && (
        <fieldset className="space-y-2 border p-3">
          <legend>Add-ons</legend>
          {!!packages?.length && (
            <label className="block">Meal package
              <select name="meal_package_id" className={input}>
                {packages.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatMoney(p.price)}</option>)}
              </select>
            </label>
          )}
          {event.transport_enabled && (
            <label className="block"><input type="checkbox" name="wants_bus" /> Bus · {formatMoney(event.bus_price)}</label>
          )}
          {!!options?.length && (
            <label className="block">Accommodation
              <select name="accommodation_option_id" className={input} defaultValue={options[options.length - 1].id}>
                {options.map((o) => <option key={o.id} value={o.id}>{o.name} · {formatMoney(o.price)}</option>)}
              </select>
            </label>
          )}
        </fieldset>
      )}

      <button className={button}>Hold my seat</button>
    </form>
  )
}
