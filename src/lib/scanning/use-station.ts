'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { dbErrorMessage } from '@/lib/errors'
import { readDevice, saveDeviceName, type Device } from './device'
import {
  applyOutcome,
  copyFromSnapshot,
  evaluateScan,
  tokenFor,
  unticketedOutcome,
  type EventCopy,
  type ScanInput,
  type ScanKind,
  type ScanOutcome,
  type Snapshot,
} from './evaluate'
import {
  addDeparture,
  addPending,
  copyKey,
  countPending,
  getCopy,
  listDepartures,
  listPending,
  putCopy,
  removeDeparture,
  removePending,
  type PendingScan,
} from './store'

const SYNC_MS = 30_000
const HEARTBEAT_MS = 15_000
const REFRESH_MS = 5 * 60_000
const BATCH = 200

/** Tone of a result, for the card and the strip flash. */
export type ResultTone = 'ok' | 'already' | 'problem' | 'warning'

export function toneOf(result: ScanOutcome['result']): ResultTone {
  if (result === 'valid' || result === 'included' || result === 'boarded') return 'ok'
  if (result.startsWith('already_')) return 'already'
  if (result === 'no_seat') return 'warning'
  return 'problem'
}

export const FLASH_EVENT = 'sedibeng:scan-flash'

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

/** A failed fetch, not an error raised by the database. */
function isNetworkError(error: { code?: string | null; message?: string | null } | null): boolean {
  if (!error) return false
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  return !error.code && /fetch|network|load failed/i.test(error.message ?? '')
}

function inputOf(p: PendingScan): ScanInput {
  return { id: p.id, kind: p.kind, token: p.token, scannedAt: p.scanned_at, scannerId: p.scanner_id, mealSlotId: p.meal_slot_id, busId: p.bus_id }
}

export type StationOptions = {
  eventId: string
  kind: ScanKind
  busId?: string | null
  mealSlotId?: string | null
  /** Only keep the copy and the queue (the home page): no heartbeat, no timers. */
  passive?: boolean
}

/**
 * One scanning station: the offline copy, online and offline scans, the
 * upload queue, the heartbeat and (for a bus) the departure.
 */
export function useStation({ eventId, kind, busId = null, mealSlotId = null, passive = false }: StationOptions) {
  const [supabase] = useState(() => createClient())
  const key = copyKey(eventId, kind, busId)

  // --- device ---------------------------------------------------------------
  const storedDevice = useSyncExternalStore(
    () => () => {},
    () => readDevice()?.scannerId ?? null,
    () => null,
  )
  const [namedDevice, setNamedDevice] = useState<Device | null>(null)
  const device = useMemo(() => namedDevice ?? (storedDevice ? readDevice() : null), [namedDevice, storedDevice])
  const nameDevice = useCallback((name: string) => setNamedDevice(saveDeviceName(name)), [])
  const scannerId = device?.scannerId ?? null

  // --- connection -------------------------------------------------------------
  const browserOnline = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true)
  const [reachable, setReachable] = useState(true)
  const online = browserOnline && reachable

  // --- copy and queue -----------------------------------------------------------
  const [loaded, setLoaded] = useState<{ key: string; copy: EventCopy | null } | null>(null)
  const copy = loaded?.key === key ? loaded.copy : null
  const copyRef = useRef<EventCopy | null>(null)
  const [pending, setPending] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [last, setLast] = useState<ScanOutcome | null>(null)
  const [recent, setRecent] = useState<ScanOutcome[]>([])
  const syncing = useRef(false)

  const saveCopy = useCallback(
    async (next: EventCopy) => {
      copyRef.current = next
      setLoaded({ key, copy: next })
      await putCopy(key, next)
    },
    [key],
  )

  const refreshPending = useCallback(async () => setPending(await countPending(eventId)), [eventId])

  const sync = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return
    syncing.current = true
    try {
      for (;;) {
        const rows = await listPending(eventId)
        if (rows.length === 0) break
        const batch = rows.slice(0, BATCH)
        const { error } = await supabase.rpc('sync_scans', {
          p_event_id: eventId,
          p_rows: batch.map((r) => ({ id: r.id, kind: r.kind, token: r.token, scanned_at: r.scanned_at, scanner_id: r.scanner_id, meal_slot_id: r.meal_slot_id, bus_id: r.bus_id })),
        })
        if (error) {
          if (isNetworkError(error)) setReachable(false)
          else setProblem(dbErrorMessage(error))
          break
        }
        setReachable(true)
        await removePending(batch.map((r) => r.id))
        if (batch.length < BATCH) break
      }
      for (const d of await listDepartures(eventId)) {
        const { error } = await supabase.rpc('bus_departed', { p_bus_id: d.busId, p_departed_at: d.departedAt })
        if (error && isNetworkError(error)) break
        await removeDeparture(d.busId)
      }
    } finally {
      syncing.current = false
      await refreshPending()
    }
  }, [eventId, supabase, refreshPending])

  const download = useCallback(async () => {
    if (!scannerId || !navigator.onLine) return
    setDownloading(true)
    try {
      await sync()
      const { data, error } = await supabase.rpc('scanner_snapshot', {
        p_event_id: eventId,
        p_scanner_id: scannerId,
        p_station: kind,
        p_bus_id: busId ?? undefined,
      })
      if (error) {
        if (isNetworkError(error)) setReachable(false)
        else if (!copyRef.current) setProblem(dbErrorMessage(error))
        return
      }
      setReachable(true)
      let next = copyFromSnapshot(data as unknown as Snapshot)
      // Scans still waiting to upload stay marked on the fresh copy.
      for (const p of await listPending(eventId)) {
        if (p.kind !== kind) continue
        const input = inputOf(p)
        next = applyOutcome(next, input, evaluateScan(next, input).result)
      }
      // A departure pressed offline stays pressed.
      const waiting = (await listDepartures(eventId)).find((d) => d.busId === busId)
      if (waiting && next.bus && !next.bus.departed_at) next = { ...next, bus: { ...next.bus, departed_at: waiting.departedAt } }
      await saveCopy(next)
    } finally {
      setDownloading(false)
    }
  }, [busId, eventId, kind, scannerId, supabase, sync, saveCopy])

  // Load the stored copy, then fetch a fresh one.
  useEffect(() => {
    if (!scannerId) return
    let live = true
    ;(async () => {
      const stored = await getCopy(key)
      if (!live) return
      copyRef.current = stored
      setLoaded({ key, copy: stored })
      await refreshPending()
      await download()
    })()
    return () => {
      live = false
    }
  }, [key, scannerId, download, refreshPending])

  // Upload every 30 s and when the connection comes back; refresh the copy every 5 min.
  useEffect(() => {
    if (!scannerId || passive) return
    const s = setInterval(() => void sync(), SYNC_MS)
    const r = setInterval(() => void download(), REFRESH_MS)
    const back = () => {
      setReachable(true)
      void sync()
    }
    window.addEventListener('online', back)
    return () => {
      clearInterval(s)
      clearInterval(r)
      window.removeEventListener('online', back)
    }
  }, [scannerId, passive, sync, download])

  // Heartbeat every 15 s with the pending count.
  const pendingRef = useRef(pending)
  useEffect(() => {
    pendingRef.current = pending
  }, [pending])
  useEffect(() => {
    if (!scannerId || passive) return
    const beat = async () => {
      if (!navigator.onLine) return
      const { error } = await supabase.rpc('scanner_heartbeat', {
        p_event_id: eventId,
        p_scanner_id: scannerId,
        p_station: kind,
        p_pending_scans: pendingRef.current,
      })
      setReachable(!error || !isNetworkError(error))
    }
    void beat()
    const h = setInterval(() => void beat(), HEARTBEAT_MS)
    return () => clearInterval(h)
  }, [eventId, kind, scannerId, passive, supabase])

  // --- scanning -------------------------------------------------------------------
  const show = useCallback((out: ScanOutcome) => {
    setProblem(null)
    setLast(out)
    setRecent((r) => [out, ...r].slice(0, 5))
    window.dispatchEvent(new CustomEvent(FLASH_EVENT, { detail: toneOf(out.result) }))
  }, [])

  /** Scan a ticket token, or a typed REG code. */
  const submit = useCallback(
    async (text: string, slotId: string | null = mealSlotId) => {
      if (!scannerId || !text.trim()) return
      if (kind === 'meal' && !slotId) return setProblem('Pick a meal first.')
      const mealSlotId = slotId
      const token = tokenFor(copyRef.current, text)
      const input: ScanInput = { id: crypto.randomUUID(), kind, token, scannedAt: new Date().toISOString(), scannerId, mealSlotId, busId }
      // No ticket to scan (unpaid or cancelled before paying): say so, log nothing.
      const noTicket = unticketedOutcome(copyRef.current, text, kind, input.id, input.scannedAt)
      if (noTicket) return show(noTicket)

      if (navigator.onLine) {
        const { data, error } = await supabase.rpc('scan', {
          p_event_id: eventId,
          p_kind: kind,
          p_token: token,
          p_scanner_id: scannerId,
          p_meal_slot_id: mealSlotId ?? undefined,
          p_bus_id: busId ?? undefined,
          p_scan_id: input.id,
        })
        if (!error) {
          setReachable(true)
          const out = data as unknown as ScanOutcome
          if (copyRef.current) await saveCopy(applyOutcome(copyRef.current, { ...input, scannedAt: out.scanned_at }, out.result))
          return show(out)
        }
        if (!isNetworkError(error)) return setProblem(dbErrorMessage(error))
        setReachable(false)
      }

      const current = copyRef.current
      if (!current) return setProblem('This device has no copy of the event yet. Connect to the internet to download it.')
      const out = evaluateScan(current, input)
      await saveCopy(applyOutcome(current, input, out.result))
      await addPending({
        id: input.id,
        eventId,
        kind,
        token: input.token,
        scanned_at: input.scannedAt,
        scanner_id: scannerId,
        meal_slot_id: mealSlotId,
        bus_id: busId,
      })
      await refreshPending()
      show(out)
    },
    [busId, eventId, kind, mealSlotId, scannerId, supabase, saveCopy, show, refreshPending],
  )

  /** "Bus is leaving": now if online, else queued with the time pressed. */
  const departBus = useCallback(async () => {
    if (!busId) return
    const at = new Date().toISOString()
    let departedAt = at
    let queued = false
    if (navigator.onLine) {
      const { data, error } = await supabase.rpc('bus_departed', { p_bus_id: busId, p_departed_at: at })
      if (!error) departedAt = (data as { departed_at: string }).departed_at
      else if (isNetworkError(error)) queued = true
      else if (!/BUS_ALREADY_DEPARTED/.test(error.message)) return setProblem(dbErrorMessage(error))
    } else queued = true
    if (queued) {
      setReachable(false)
      await addDeparture({ busId, eventId, departedAt: at })
    }
    const current = copyRef.current
    if (current?.bus) await saveCopy({ ...current, bus: { ...current.bus, departed_at: departedAt } })
  }, [busId, eventId, supabase, saveCopy])

  return {
    device,
    nameDevice,
    copy,
    ready: loaded?.key === key,
    online,
    pending,
    problem,
    downloading,
    last,
    recent,
    submit,
    download,
    sync,
    departBus,
  }
}

export type Station = ReturnType<typeof useStation>
