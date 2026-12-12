'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Pill } from '@/components/admin/pill'
import { findByName, type EventCopy } from '@/lib/scanning/evaluate'
import { formatClock } from '@/lib/scanning/labels'
import type { Station } from '@/lib/scanning/use-station'

/**
 * The scan box: stays focused so a USB scanner can type a code and press
 * Enter. Typing a REG code works too. On phones, the camera button reads
 * Code 128 and QR codes.
 */
export function ScanBox({
  station,
  label = 'Scan a ticket or type the reference',
  camera = false,
  paused = false,
}: {
  station: Station
  label?: string
  camera?: boolean
  /** A dialog is open: don't steal the focus. */
  paused?: boolean
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (paused || cameraOpen) return
    ref.current?.focus()
    const keep = setInterval(() => {
      const active = document.activeElement
      if (!active || active === document.body) ref.current?.focus()
    }, 1000)
    return () => clearInterval(keep)
  }, [paused, cameraOpen])

  async function send(text: string) {
    if (!text.trim() || busy) return
    setBusy(true)
    try {
      await station.submit(text)
    } finally {
      setBusy(false)
      setValue('')
      ref.current?.focus()
    }
  }

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        void send(value)
      }}
    >
      <Label htmlFor="scan-box">{label}</Label>
      <div className="flex gap-2">
        <Input
          id="scan-box"
          ref={ref}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="REG-0417 or scan"
          className="h-12 font-mono text-lg"
          disabled={!station.device}
        />
        <Button type="submit" className="h-12 px-5" disabled={busy || !value.trim()}>
          Check
        </Button>
        {camera ? (
          <Button type="button" variant="outline" className="h-12" onClick={() => setCameraOpen(true)}>
            <Camera className="size-4" aria-hidden /> Scan with camera
          </Button>
        ) : null}
      </div>
      {station.problem ? (
        <p role="alert" className="text-sm text-red-700">
          {station.problem}
        </p>
      ) : null}
      {camera ? (
        <CameraDialog
          open={cameraOpen}
          onOpenChange={setCameraOpen}
          onCode={(code) => {
            setCameraOpen(false)
            void send(code)
          }}
        />
      ) : null}
    </form>
  )
}

type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
type DetectorCtor = new (opts: { formats: string[] }) => Detector

/** Camera reading: BarcodeDetector where the browser has it, else @zxing/browser. */
function CameraDialog({ open, onOpenChange, onCode }: { open: boolean; onOpenChange: (o: boolean) => void; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState<string | null>(null)
  const onCodeRef = useRef(onCode)
  useEffect(() => {
    onCodeRef.current = onCode
  }, [onCode])

  useEffect(() => {
    if (!open) return
    let stopped = false
    let stop: () => void = () => {}
    const start = async () => {
      const el = video.current
      if (!el) return
      try {
        const Native = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
        if (Native) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
          stop = () => stream.getTracks().forEach((t) => t.stop())
          el.srcObject = stream
          await el.play()
          const detector = new Native({ formats: ['code_128', 'qr_code'] })
          const tick = async () => {
            if (stopped) return
            const found = await detector.detect(el).catch(() => [])
            if (found[0]?.rawValue) return onCodeRef.current(found[0].rawValue)
            requestAnimationFrame(() => void tick())
          }
          void tick()
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          const reader = new BrowserMultiFormatReader()
          const controls = await reader.decodeFromVideoDevice(undefined, el, (result) => {
            if (result && !stopped) onCodeRef.current(result.getText())
          })
          stop = () => controls.stop()
        }
      } catch {
        setError('The camera isn’t available. Allow camera access, or type the reference.')
      }
    }
    void start()
    return () => {
      stopped = true
      stop()
    }
  }, [open])

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setError(null)
        onOpenChange(o)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Scan with camera</DialogTitle>
          <DialogDescription>Point the camera at the barcode on the badge or ticket.</DialogDescription>
        </DialogHeader>
        <video ref={video} className="aspect-[4/3] w-full rounded-md bg-neutral-900 object-cover" muted playsInline />
        {error ? <p className="text-sm text-red-700">{error}</p> : null}
      </DialogContent>
    </Dialog>
  )
}

/** "Find by name": a search over the offline copy. Picking a person scans their token. */
export function FindByName({
  station,
  trigger = 'Find by name',
  onOpenChange,
}: {
  station: Station
  trigger?: string
  onOpenChange?: (open: boolean) => void
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const people = findByName(station.copy, q)
  const change = (o: boolean) => {
    setOpen(o)
    if (!o) setQ('')
    onOpenChange?.(o)
  }
  return (
    <>
      <Button type="button" variant="outline" onClick={() => change(true)}>
        <Search className="size-4" aria-hidden /> {trigger}
      </Button>
      <Dialog open={open} onOpenChange={change}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Find by name</DialogTitle>
            <DialogDescription>Searches this device’s copy of the event. Picking someone scans their ticket.</DialogDescription>
          </DialogHeader>
          <Label htmlFor="find-name" className="sr-only">
            Name or REG code
          </Label>
          <Input id="find-name" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or REG code" autoFocus />
          <ul className="flex max-h-72 flex-col overflow-auto">
            {people.map((p) => (
              <li key={p.key}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left hover:bg-neutral-100"
                  onClick={() => {
                    change(false)
                    void station.submit(p.scan)
                  }}
                >
                  <span className="flex flex-col">
                    <span className="font-medium">{p.full_name}</span>
                    <span className="text-xs text-neutral-500">{p.reg_number}</span>
                  </span>
                  {p.status !== 'confirmed' ? <Pill tone={p.status === 'cancelled' ? 'red' : 'amber'}>{p.status.replace(/_/g, ' ')}</Pill> : null}
                </button>
              </li>
            ))}
            {q.trim().length >= 2 && people.length === 0 ? <li className="px-2 py-3 text-sm text-neutral-500">Nobody by that name on this device.</li> : null}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** "Online", "Offline · {n} to upload" or "Offline mode". */
export function ConnectionPill({ station, offlineLabel }: { station: Station; offlineLabel?: string }) {
  if (station.online)
    return (
      <Pill tone="green">
        Online{station.pending ? ` · uploading ${station.pending}` : ''}
      </Pill>
    )
  return (
    <Pill tone="amber">
      {station.pending ? `Offline · ${station.pending} to upload` : (offlineLabel ?? 'Offline mode')}
    </Pill>
  )
}

/** While offline with an old copy: other scanners' scans aren't here. */
export function StaleCopyNote({ station, now }: { station: Station; now: number }) {
  const at = station.copy?.generatedAt
  if (station.online || !at || now - new Date(at).getTime() < 30 * 60_000) return null
  return <p className="text-[13px] text-amber-800">Other scanners’ scans since {formatClock(at)} aren’t on this device.</p>
}

/** First use: name this device ("Scanner 1"). */
export function DeviceNameDialog({ station }: { station: Station }) {
  const [name, setName] = useState('Scanner 1')
  return (
    <Dialog open={!station.device}>
      <DialogContent showCloseButton={false}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            station.nameDevice(name)
          }}
        >
          <DialogHeader>
            <DialogTitle>Name this device</DialogTitle>
            <DialogDescription>Organisers see this name next to every scan, so give each laptop or phone its own.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="device-name">Device name</Label>
            <Input id="device-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!name.trim()}>
              Start scanning
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** "{count} of {total} {checked in}" with a bar. */
export function CountBar({ count, total, label }: { count: number; total: number; label: string }) {
  const pct = total ? Math.min(100, Math.round((count / total) * 100)) : 0
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium" data-testid="count">
        <span className="tabular-nums">{count}</span> of <span className="tabular-nums">{total}</span> {label}
      </span>
      <div className="h-2 overflow-hidden rounded-full bg-neutral-200" aria-hidden>
        <div className="h-full rounded-full bg-neutral-900 transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export type { EventCopy }
