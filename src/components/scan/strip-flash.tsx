'use client'

import { useEffect, useState } from 'react'
import { FLASH_EVENT, type ResultTone } from '@/lib/scanning/use-station'

const COLOUR: Record<ResultTone, string> = {
  ok: '#15803D',
  already: '#262626',
  problem: '#DC2626',
  warning: '#F59E0B',
}

/** Fills the Sabbath strip with a scan's colour for 1.2 s, then back to grey. */
export function StripFlash() {
  const [flash, setFlash] = useState<{ tone: ResultTone; n: number } | null>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const on = (e: Event) => {
      const tone = (e as CustomEvent<ResultTone>).detail
      setFlash((f) => ({ tone, n: (f?.n ?? 0) + 1 }))
      clearTimeout(timer)
      timer = setTimeout(() => setFlash(null), 1200)
    }
    window.addEventListener(FLASH_EVENT, on)
    return () => {
      window.removeEventListener(FLASH_EVENT, on)
      clearTimeout(timer)
    }
  }, [])
  if (!flash) return null
  return <div key={flash.n} data-flash={flash.tone} aria-hidden className="absolute inset-0" style={{ background: COLOUR[flash.tone] }} />
}
