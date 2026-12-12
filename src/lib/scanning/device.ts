/**
 * This browser's scanner identity: an id made on first use and a name the
 * person types once ("Scanner 1"). scanner_id = name + first 4 characters of
 * the id, so two laptops both called "Scanner 1" stay apart.
 */
const ID_KEY = 'sedibeng.scanner.id'
const NAME_KEY = 'sedibeng.scanner.name'

export type Device = { id: string; name: string; scannerId: string }

export function readDevice(): Device | null {
  if (typeof localStorage === 'undefined') return null
  const name = localStorage.getItem(NAME_KEY)
  if (!name) return null
  return { id: deviceId(), name, scannerId: scannerIdFor(name, deviceId()) }
}

export function saveDeviceName(name: string): Device {
  const clean = name.trim().slice(0, 40) || 'Scanner 1'
  localStorage.setItem(NAME_KEY, clean)
  const id = deviceId()
  return { id, name: clean, scannerId: scannerIdFor(clean, id) }
}

function deviceId(): string {
  let id = localStorage.getItem(ID_KEY)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(ID_KEY, id)
  }
  return id
}

function scannerIdFor(name: string, id: string): string {
  return `${name} · ${id.slice(0, 4)}`
}

/** "Scanner 1 · a1b2" → "Scanner 1", for display. */
export function scannerName(scannerId: string | null | undefined): string {
  return (scannerId ?? '').replace(/ · [0-9a-f]{4}$/, '') || 'a scanner'
}
