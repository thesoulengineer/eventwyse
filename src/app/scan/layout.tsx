import { SabbathStrip } from '@/components/admin/sabbath-strip'

/** Volunteer stations: a plain page (no admin sidebar) with the Sabbath strip. */
export default function ScanLayout({ children }: LayoutProps<'/scan'>) {
  return (
    <div className="flex min-h-svh bg-neutral-50 text-sm text-neutral-950">
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      <SabbathStrip />
    </div>
  )
}
