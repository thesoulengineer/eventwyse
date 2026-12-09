/** Client-safe copies of the filter labels in lib/audit.ts. */
export const ACTION_GROUP_LABELS = {
  payments: 'Payments',
  registrations: 'Registrations',
  settings: 'Settings',
  people: 'People',
  exports: 'Exports',
} as const

export const WHEN_LABELS = { '7d': 'Last 7 days', '30d': 'Last 30 days', all: 'All time' } as const
