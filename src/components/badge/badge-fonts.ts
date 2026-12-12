import { Noto_Sans, Noto_Sans_Mono } from 'next/font/google'

/** Attendee type (Noto Sans 900, Noto Sans Mono), loaded only where badges render. */
export const badgeSans = Noto_Sans({ subsets: ['latin'], weight: ['700', '900'], variable: '--font-badge-sans' })
export const badgeMono = Noto_Sans_Mono({ subsets: ['latin'], weight: ['700'], variable: '--font-badge-mono' })
export const badgeFontVars = `${badgeSans.variable} ${badgeMono.variable}`
