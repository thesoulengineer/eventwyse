import Link from 'next/link'

export function KpiTile({
  label,
  value,
  sub,
  href,
  tone,
}: {
  label: string
  value: string | number
  sub?: string
  href?: string
  /** amber: something is waiting on staff. */
  tone?: 'amber'
}) {
  const body = (
    <>
      <span className="text-sm font-medium text-neutral-600">{label}</span>
      <span className={`text-[26px] font-semibold tracking-tight tabular-nums ${tone === 'amber' ? 'text-amber-700' : ''}`}>{value}</span>
      {sub ? <span className="text-[13px] text-neutral-500">{sub}</span> : null}
    </>
  )
  const cls = 'flex flex-col gap-1 rounded-lg border border-neutral-200 bg-white p-4'
  return href ? (
    <Link href={href} className={`${cls} transition-colors hover:border-neutral-300`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  )
}
