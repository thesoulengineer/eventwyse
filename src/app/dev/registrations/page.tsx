import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import { formatDateTime, formatMoney } from '@/lib/format'
import { devCancel, devSubmitProof } from '../actions'
import { ErrorNote, button } from '../dev-ui'

export default function DevRegistrations({ searchParams }: PageProps<'/dev/registrations'>) {
  return (
    <Suspense fallback={<p>Loading…</p>}>
      <List searchParams={searchParams} />
    </Suspense>
  )
}

async function List({ searchParams }: { searchParams: PageProps<'/dev/registrations'>['searchParams'] }) {
  const sp = await searchParams
  const supabase = await createClient()
  const { data: claims } = await supabase.auth.getClaims()
  if (!claims?.claims) return <p>Sign in first.</p>

  const { data: regs } = await supabase
    .from('registrations')
    .select('id, reg_number, status, events(title, bank_name, bank_account), payments(id, kind, reference, amount_due, status, due_at, proofs(id, status, rejection_reason, uploaded_at))')
    .eq('user_id', claims.claims.sub)
    .order('created_at', { ascending: false })

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold">My registrations</h1>
      <ErrorNote message={typeof sp.error === 'string' ? sp.error : undefined} />
      {sp.submitted && <p role="status">Proof submitted.</p>}
      {(regs ?? []).map((r) => {
        const event = r.events as unknown as { title: string; bank_name: string | null; bank_account: string | null }
        return (
          <section key={r.id} className="space-y-2 border p-3" data-testid="dev-registration">
            <h2 className="font-semibold">{event.title}</h2>
            <p>Status: <strong data-testid="dev-status">{r.status}</strong></p>
            {r.payments.map((p) => (
              <div key={p.id} className="space-y-1 border-t pt-2">
                <p>{p.reference} · {p.kind} · {formatMoney(p.amount_due)} · {p.status}
                  {p.due_at ? ` · due ${formatDateTime(p.due_at)}` : ''}</p>
                {p.status === 'awaiting_payment' && (
                  <>
                    <p>Pay to {event.bank_name} {event.bank_account}, reference {p.reference}.</p>
                    <form action={devSubmitProof.bind(null, p.id)} className="flex items-center gap-2">
                      <input type="file" name="file" accept="image/*,application/pdf" aria-label="Proof of payment" />
                      <button className={button}>Upload proof</button>
                    </form>
                  </>
                )}
                <ul>
                  {p.proofs.map((pr) => (
                    <li key={pr.id}>Proof {formatDateTime(pr.uploaded_at)}: {pr.status}{pr.rejection_reason ? ` (${pr.rejection_reason})` : ''}</li>
                  ))}
                </ul>
              </div>
            ))}
            {!['cancelled', 'expired'].includes(r.status) && (
              <form action={devCancel.bind(null, r.id)}><button className="underline">Cancel registration</button></form>
            )}
          </section>
        )
      })}
    </div>
  )
}
