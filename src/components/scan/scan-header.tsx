'use client'

import { useRef, useState, type ReactNode } from 'react'
import { LogOut } from 'lucide-react'
import { signOut } from '@/app/admin/actions'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { countPending } from '@/lib/scanning/store'

/** The volunteer pages' plain header (not the admin layout). */
export function ScanHeader({ subtitle, pill, userName }: { subtitle: string; pill?: ReactNode; userName: string }) {
  const form = useRef<HTMLFormElement>(null)
  const [waiting, setWaiting] = useState(0)
  const confirmed = useRef(false)
  const submit = () => {
    confirmed.current = true
    form.current?.requestSubmit()
  }
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-neutral-200 bg-white px-4 py-3">
      <div className="flex min-w-0 flex-col">
        <span className="text-[15px] font-bold">Sedibeng Events</span>
        <span className="truncate text-xs text-neutral-500">{subtitle}</span>
      </div>
      <div className="ml-auto flex items-center gap-3">
        {pill}
        <span className="text-[13px] font-medium">{userName}</span>
        <form
          ref={form}
          action={signOut}
          onSubmit={async (e) => {
            if (confirmed.current) return
            e.preventDefault()
            const n = await countPending().catch(() => 0)
            if (n === 0) submit()
            else setWaiting(n)
          }}
        >
          <button type="submit" className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-neutral-600 hover:bg-neutral-100">
            <LogOut className="size-4" aria-hidden /> Sign out
          </button>
        </form>
      </div>
      <AlertDialog open={waiting > 0} onOpenChange={(o) => !o && setWaiting(0)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {waiting} {waiting === 1 ? 'scan hasn’t' : 'scans haven’t'} uploaded. Sign out anyway?
            </AlertDialogTitle>
            <AlertDialogDescription>
              They stay on this device and upload the next time someone opens a scanner here with the internet on.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Stay signed in</AlertDialogCancel>
            <AlertDialogAction onClick={submit}>Sign out anyway</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </header>
  )
}
