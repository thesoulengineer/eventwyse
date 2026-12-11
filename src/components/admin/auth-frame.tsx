import type { ReactNode } from 'react'
import { SabbathStrip } from './sabbath-strip'

/** Centred column used by sign-in and accept-invite (no sidebar). */
export function AuthFrame({ children, width = 400 }: { children: ReactNode; width?: number }) {
  return (
    <div className="flex min-h-svh bg-neutral-50 text-neutral-950">
      <main className="flex flex-1 justify-center px-4 py-12">
        <div className="flex w-full flex-col gap-6" style={{ maxWidth: width }}>
          {children}
        </div>
      </main>
      <SabbathStrip />
    </div>
  )
}

export function Brand({ subtitle }: { subtitle: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-10 items-center justify-center rounded-md bg-neutral-900 text-base font-bold text-white">S</span>
      <span className="flex flex-col">
        <span className="font-semibold">Sedibeng Events</span>
        <span className="text-sm text-neutral-500">{subtitle}</span>
      </span>
    </div>
  )
}
