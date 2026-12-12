/**
 * <input type="datetime-local"> values in Africa/Gaborone time.
 * Botswana is UTC+2 all year (no daylight saving), so a fixed offset is exact.
 */
const OFFSET_MS = 2 * 60 * 60 * 1000

/** ISO timestamp → "2027-02-05T16:00" (Gaborone wall time). */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Date(d.getTime() + OFFSET_MS).toISOString().slice(0, 16)
}

/** "2027-02-05T16:00" (Gaborone wall time) → ISO timestamp, or null when blank. */
export function fromLocalInput(value: string | null | undefined): string | null {
  if (!value) return null
  const d = new Date(`${value.length === 16 ? `${value}:00` : value}+02:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** "2027-02-05" date input → start of that day in Gaborone, as ISO. */
export function fromLocalDate(value: string | null | undefined): string | null {
  return value ? fromLocalInput(`${value}T00:00`) : null
}

export function toLocalDate(iso: string | null | undefined): string {
  return toLocalInput(iso).slice(0, 10)
}
