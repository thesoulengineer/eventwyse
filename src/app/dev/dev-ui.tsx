/** Minimal, unstyled-ish pieces for the dev pages. */
export function ErrorNote({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p role="alert" className="border border-red-300 bg-red-50 p-2 text-red-800">
      {message}
    </p>
  )
}

export const input = 'block w-full border border-neutral-300 px-2 py-1'
export const button = 'border border-neutral-900 bg-neutral-900 px-3 py-1 text-white'
