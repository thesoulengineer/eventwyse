import Link from 'next/link'
import { ScanHeader } from '@/components/scan/scan-header'

export function NotAllowed({ userName }: { userName: string }) {
  return (
    <>
      <ScanHeader subtitle="Volunteer" userName={userName} />
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-3 p-6">
        <h1 className="text-xl font-semibold">Not your station</h1>
        <p className="text-neutral-600">You aren’t set up for this station. Ask an organiser.</p>
        <Link href="/scan?home=1" className="font-medium underline">
          Back to your stations
        </Link>
      </main>
    </>
  )
}
