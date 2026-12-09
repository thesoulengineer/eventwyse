import { Suspense } from 'react'
import { AdminSidebar, AdminSidebarSkeleton } from '@/components/admin/admin-sidebar'
import { SabbathStrip } from '@/components/admin/sabbath-strip'

export default function AdminLayout({ children }: LayoutProps<'/admin'>) {
  return (
    <div className="flex min-h-svh flex-wrap bg-neutral-50 text-sm text-neutral-950">
      <nav aria-label="Admin" className="flex shrink-0 basis-full flex-col gap-1 border-b border-neutral-200 bg-white px-3 py-4 md:basis-[220px] md:border-r md:border-b-0">
        <Suspense fallback={<AdminSidebarSkeleton />}>
          <AdminSidebar />
        </Suspense>
      </nav>
      <main className="flex min-w-0 flex-1 basis-[560px] flex-col gap-5 px-7 py-6">{children}</main>
      <SabbathStrip />
    </div>
  )
}
