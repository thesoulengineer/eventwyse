/** 48px strip on the right of every admin page. The symbol is a placeholder until the artwork arrives. */
export function SabbathStrip() {
  return (
    <div className="hidden w-12 shrink-0 flex-col items-center border-l border-neutral-200 bg-neutral-100 pt-4 sm:flex">
      <span role="img" aria-label="Adventist symbol placeholder" className="size-6 rounded border-[1.5px] border-dashed border-neutral-400" />
    </div>
  )
}
