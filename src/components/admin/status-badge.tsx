import { Pill } from './pill'
import { STATUS_LABEL, STATUS_TONE, type RegistrationStatus } from '@/lib/registrations'

export function StatusBadge({ status }: { status: RegistrationStatus }) {
  return <Pill tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Pill>
}
