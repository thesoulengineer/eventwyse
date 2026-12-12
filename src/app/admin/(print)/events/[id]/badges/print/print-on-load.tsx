'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'

/** Opens the print dialog once fonts are ready; the button prints again. */
export function PrintOnLoad({ disabled }: { disabled: boolean }) {
  useEffect(() => {
    if (disabled) return
    let done = false
    document.fonts.ready.then(() => {
      if (!done) window.print()
    })
    return () => {
      done = true
    }
  }, [disabled])
  return (
    <Button size="sm" onClick={() => window.print()} disabled={disabled}>
      Print
    </Button>
  )
}
