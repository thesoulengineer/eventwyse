/** Print-only pages: no admin shell. */
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-svh bg-neutral-200 print:bg-white">{children}</div>
}
