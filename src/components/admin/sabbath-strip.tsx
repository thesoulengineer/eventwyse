import { StripFlash } from '@/components/scan/strip-flash'

/**
 * 48px strip on the right of every admin page. The symbol is a placeholder
 * until the artwork arrives. On scanning pages it flashes each result's colour.
 */
export function SabbathStrip() {
  return (
    <div className="relative hidden w-12 shrink-0 flex-col items-center border-l border-neutral-200 bg-neutral-100 pt-4 sm:flex">
      <StripFlash />
      <span role="img" aria-label="Adventist symbol placeholder" className="relative size-6 rounded border-[1.5px] border-dashed border-neutral-400" />
    </div>
  )
}
