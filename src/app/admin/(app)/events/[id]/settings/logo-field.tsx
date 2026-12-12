'use client'

import { useRef, useState } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'
import { eventMediaUrl } from '@/lib/event-form'
import { setEventImage } from '../../actions'

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']

/** Logo upload: saved straight away, separate from Save changes. */
export function LogoField({ eventId, path }: { eventId: string; path: string | null }) {
  const router = useRouter()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const url = eventMediaUrl(path)

  async function save(next: string | null) {
    const r = await setEventImage(eventId, 'logo', next)
    if (!r.ok) return toast.error(r.error)
    toast.success(next ? 'Logo saved.' : 'Logo removed.')
    router.refresh()
  }

  async function upload(file: File) {
    if (!TYPES.includes(file.type)) return toast.error('Use a PNG, JPG, WebP or SVG image.')
    if (file.size > 10 * 1024 * 1024) return toast.error('That image is over 10 MB. Use a smaller one.')
    setBusy(true)
    const ext = file.type === 'image/svg+xml' ? 'svg' : file.type.split('/')[1].replace('jpeg', 'jpg')
    const p = `${eventId}/logo-${Date.now()}.${ext}`
    const { error } = await createClient().storage.from('event-media').upload(p, file, { contentType: file.type })
    if (error) {
      setBusy(false)
      return toast.error('The upload didn’t work. Try again.')
    }
    await save(p)
    setBusy(false)
  }

  return (
    <div className="flex items-center gap-3">
      <div className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-neutral-200 bg-neutral-50 text-xs text-neutral-500">
        {url ? <Image src={url} alt="Event logo" fill unoptimized className="object-contain" /> : 'Logo'}
      </div>
      <Button type="button" variant="outline" className="h-9 px-3 text-[13px]" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Uploading…' : url ? 'Replace logo' : 'Upload logo'}
      </Button>
      {url ? (
        <Button type="button" variant="ghost" className="h-9 px-3 text-[13px]" disabled={busy} onClick={() => void save(null)}>
          Remove
        </Button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-label="Logo file"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void upload(f)
        }}
      />
    </div>
  )
}
