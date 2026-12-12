/** Formatting rules from CLAUDE.md: money is BWP as P1,250.00; dates in Africa/Gaborone. */
export const TIME_ZONE = 'Africa/Gaborone'

const money = new Intl.NumberFormat('en-BW', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function formatMoney(amount: number | string | null | undefined): string {
  const n = Number(amount ?? 0)
  return `${n < 0 ? '-' : ''}P${money.format(Math.abs(n))}`
}

function parts(date: Date) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]))
  return { day: p.day, month: p.month, year: p.year, time: `${p.hour}:${p.minute}` }
}

/** "12 Dec 2026" */
export function formatDate(value: string | Date): string {
  const p = parts(new Date(value))
  return `${p.day} ${p.month} ${p.year}`
}

/** Event dates: "12–15 Dec 2026", "30 Dec 2026 – 2 Jan 2027" or a single day. */
export function formatDateRange(start: string, end?: string | null): string {
  const a = parts(new Date(start))
  if (!end) return `${Number(a.day)} ${a.month} ${a.year}`
  const b = parts(new Date(end))
  if (a.year !== b.year) return `${Number(a.day)} ${a.month} ${a.year} – ${Number(b.day)} ${b.month} ${b.year}`
  if (a.month !== b.month) return `${Number(a.day)} ${a.month} – ${Number(b.day)} ${b.month} ${b.year}`
  if (a.day !== b.day) return `${Number(a.day)}–${Number(b.day)} ${a.month} ${a.year}`
  return `${Number(a.day)} ${a.month} ${a.year}`
}

function dayKey(d: Date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(d)
}

/** Audit-log style: "Today 09:52", "Yesterday 17:30", "03 Dec 21:14" (year added when not this year). */
export function formatWhen(value: string | Date, now: Date = new Date()): string {
  const d = new Date(value)
  const p = parts(d)
  const yesterday = new Date(now.getTime() - 86_400_000)
  if (dayKey(d) === dayKey(now)) return `Today ${p.time}`
  if (dayKey(d) === dayKey(yesterday)) return `Yesterday ${p.time}`
  const sameYear = parts(now).year === p.year
  return `${p.day} ${p.month}${sameYear ? '' : ` ${p.year}`} ${p.time}`
}

/** "Now", "5 min ago", "2h ago", "Yesterday", "3 days ago", then the date. */
export function formatRelative(value: string | Date | null | undefined, now: Date = new Date()): string {
  if (!value) return '—'
  const d = new Date(value)
  const mins = Math.floor((now.getTime() - d.getTime()) / 60_000)
  if (mins < 2) return 'Now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (dayKey(d) === dayKey(now)) return `${hours}h ago`
  if (dayKey(d) === dayKey(new Date(now.getTime() - 86_400_000))) return 'Yesterday'
  const days = Math.floor(hours / 24)
  if (days < 7) return `${Math.max(days, 2)} days ago`
  return formatDate(d)
}

/** "7h", "2d", "35m": how long something has been waiting. */
export function formatAge(value: string | Date, now: Date = new Date()): string {
  const mins = Math.max(0, Math.floor((now.getTime() - new Date(value).getTime()) / 60_000))
  if (mins < 60) return `${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 48) return `${hours}h`
  return `${Math.floor(hours / 24)}d`
}

export function initial(name: string | null | undefined): string {
  return (name ?? '').trim().charAt(0).toUpperCase() || '?'
}

export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? ''
}

/** "14 Jan 2027, 18:00" (Botswana time). */
export function formatDateTime(value: string | Date): string {
  const p = parts(new Date(value))
  return `${Number(p.day)} ${p.month} ${p.year}, ${p.time}`
}

/** "Fri 05 Feb, 13:00" (Botswana time): bus departures. */
export function formatTime(value: string | Date): string {
  const d = new Date(value)
  const weekday = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, weekday: 'short' }).format(d)
  const p = parts(d)
  return `${weekday} ${p.day} ${p.month}, ${p.time}`
}
