/**
 * What a scanning device keeps in IndexedDB: the event copies, the scans
 * waiting to upload, and bus departures pressed while offline.
 */
import type { EventCopy, ScanKind } from './evaluate'

export type PendingScan = {
  id: string
  eventId: string
  kind: ScanKind
  token: string
  scanned_at: string
  scanner_id: string
  meal_slot_id: string | null
  bus_id: string | null
}

export type PendingDeparture = { busId: string; eventId: string; departedAt: string }

const DB = 'sedibeng-scan'
const VERSION = 1

let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('copies')) db.createObjectStore('copies')
      if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'id' }).createIndex('event', 'eventId')
      if (!db.objectStoreNames.contains('departures')) db.createObjectStore('departures', { keyPath: 'busId' })
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      opening = null
      reject(req.error)
    }
  })
  return opening
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function store(name: 'copies' | 'queue' | 'departures', mode: IDBTransactionMode) {
  return (await open()).transaction(name, mode).objectStore(name)
}

export function copyKey(eventId: string, kind: ScanKind, busId?: string | null): string {
  return kind === 'board' ? `${eventId}:board:${busId}` : `${eventId}:${kind}`
}

export async function getCopy(key: string): Promise<EventCopy | null> {
  return ((await done((await store('copies', 'readonly')).get(key))) as EventCopy | undefined) ?? null
}

export async function putCopy(key: string, copy: EventCopy): Promise<void> {
  await done((await store('copies', 'readwrite')).put(copy, key))
}

export async function addPending(row: PendingScan): Promise<void> {
  await done((await store('queue', 'readwrite')).put(row))
}

export async function listPending(eventId: string): Promise<PendingScan[]> {
  const rows = (await done((await store('queue', 'readonly')).index('event').getAll(eventId))) as PendingScan[]
  return rows.sort((a, b) => a.scanned_at.localeCompare(b.scanned_at))
}

export async function removePending(ids: string[]): Promise<void> {
  const s = await store('queue', 'readwrite')
  await Promise.all(ids.map((id) => done(s.delete(id))))
}

/** Scans waiting to upload: for one event, or on this device in all. */
export async function countPending(eventId?: string): Promise<number> {
  const s = await store('queue', 'readonly')
  return done(eventId ? s.index('event').count(eventId) : s.count())
}

export async function addDeparture(d: PendingDeparture): Promise<void> {
  await done((await store('departures', 'readwrite')).put(d))
}

export async function listDepartures(eventId: string): Promise<PendingDeparture[]> {
  const all = (await done((await store('departures', 'readonly')).getAll())) as PendingDeparture[]
  return all.filter((d) => d.eventId === eventId)
}

export async function removeDeparture(busId: string): Promise<void> {
  await done((await store('departures', 'readwrite')).delete(busId))
}
