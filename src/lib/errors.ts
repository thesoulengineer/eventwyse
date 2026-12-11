/**
 * Database error codes → UI copy. The one place this mapping lives (CLAUDE.md rule 4).
 * Functions raise exceptions whose message is a code; `detail` is a readable fallback.
 * The table is in docs/handoff/db-contract.md: keep the two in step.
 */
export const ERROR_COPY: Record<string, string> = {
  NOT_AUTHENTICATED: "Please sign in again.",
  FORBIDDEN: "You don’t have permission to do that.",
  EVENT_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  REGISTRATION_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  PAYMENT_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  PROOF_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  PROFILE_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  BUS_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  BLOCK_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  CASE_NOT_FOUND: "We couldn’t find that. It may have been removed.",
  EVENT_PHASE: "That isn’t possible in this phase of the event.",
  INVALID_PHASE_CHANGE: "An event moves one phase at a time. Refresh and try again.",
  REGISTRATION_CLOSED: "Registration for this event is closed.",
  ADD_ONS_CLOSED: "Meals, beds and the bus can’t be changed any more.",
  EVENT_FULL: "This event is full.",
  ALREADY_REGISTERED: "You’re already registered for this event.",
  EMAIL_NOT_VERIFIED: "Verify your email address first. We sent you a link.",
  NAME_REQUIRED: "Enter your full name.",
  INVALID_WHATSAPP: "Enter the number in international format, e.g. +267 71 234 567.",
  INVALID_DATE_OF_BIRTH: "Enter a valid date of birth.",
  GENDER_REQUIRED: "Choose female or male.",
  ANSWER_REQUIRED: "Answer this question.",
  INVALID_ANSWER: "Check your answers and try again.",
  INVALID_ANSWERS: "Check your answers and try again.",
  UNKNOWN_QUESTION: "Check your answers and try again.",
  MEAL_PACKAGE_REQUIRED: "Choose a meal package.",
  ACCOMMODATION_REQUIRED: "Choose where you’ll stay.",
  ACCOMMODATION_FULL: "That accommodation is full. Pick another option.",
  ACCOMMODATION_GENDER: "That accommodation is for another group. Pick another option.",
  INVALID_MEAL_PACKAGE: "That option isn’t available for this event.",
  INVALID_ACCOMMODATION: "That option isn’t available for this event.",
  INVALID_ADD_ON: "That option isn’t available for this event.",
  NO_TRANSPORT: "That option isn’t available for this event.",
  INVALID_BUS: "That option isn’t available for this event.",
  INVALID_MEAL_SLOT: "That option isn’t available for this event.",
  NO_CHANGE: "Nothing changed.",
  PAYMENT_PENDING: "Finish the payment that’s already open first.",
  INVALID_STATUS: "This has changed since you opened it. Refresh to see where it stands.",
  DECISION_REQUIRED: "Choose approve or reject.",
  REASON_REQUIRED: "Add a reason. It’s sent to the attendee.",
  PROOF_ALREADY_REVIEWED: "Someone else already reviewed this proof.",
  PAYMENT_DEADLINE_PASSED: "The payment deadline has passed.",
  INVALID_STORAGE_PATH: "Upload the file again, then submit.",
  FILE_NOT_FOUND: "Upload the file again, then submit.",
  SEAT_TAKEN: "Someone just took that one. Pick another.",
  BED_TAKEN: "Someone just took that one. Pick another.",
  SEAT_NOT_FOUND: "That seat isn’t available.",
  SEAT_HELD: "That seat isn’t available.",
  BED_NOT_FOUND: "That seat isn’t available.",
  BUS_SEATING_DISABLED: "That seat isn’t available.",
  SEAT_ALREADY_CHOSEN: "You’ve already chosen your seat. Ask an organiser to move it.",
  BUS_NOT_BOOKED: "Add the bus to your registration first.",
  LAYOUT_CUTS_SEATS: "Someone is already in a seat or bed this change would remove. Move them first.",
  CAPACITY_CUTS_BEDS: "Someone is already in a seat or bed this change would remove. Move them first.",
  BUS_EVENT_FIXED: "Something went wrong. Try again.",
  SLOT_EVENT_MISMATCH: "Something went wrong. Try again.",
  INVALID_SHOW_IF: "Something went wrong. Try again.",
  WALK_INS_NOT_ALLOWED: "This event doesn’t take walk-ins.",
  CASE_ALREADY_RESOLVED: "This case is already resolved.",
  SCANNER_ID_REQUIRED: "This scanner isn’t set up. Reload the scanner page.",
  ROLE_CHANGE_FORBIDDEN: "You can’t change your own admin role.",
  CANNOT_DEMOTE_SELF: "You can’t change your own admin role.",
  INVALID_PAYLOAD: "Something went wrong. Try again.",
  INVALID_SEAT_COUNT: "Something went wrong. Try again.",
  USE_DEDICATED_ACTION: "Something went wrong. Try again.",
  ALREADY_STAFF: "{email} already has a staff account. Use Edit to change their access.",
  EVENT_REQUIRED: "Choose at least one event.",
  STATION_REQUIRED: "Choose at least one station.",
  INVITE_INVALID: "This invite has expired or was already used. Ask {inviter} to send a new one.",
  INVALID_EMAIL: "Enter a valid email address.",
  ROLE_REQUIRED: "Choose a role.",
  INVALID_STATION: "That station isn’t available for the chosen events.",
  NOT_STAFF: "This person doesn’t have staff access.",
  CANNOT_RESET_SELF: "Ask another super admin to reset your authenticator.",
}

/** Supabase auth error codes used on the sign-in and invite screens. */
export const AUTH_ERROR_COPY: Record<string, string> = {
  invalid_credentials: 'Email or password is incorrect.',
  mfa_verification_failed: "That code didn’t work. Codes change every 30 seconds.",
  mfa_challenge_expired: 'That took too long. Enter a fresh code.',
  over_request_rate_limit: 'Too many tries. Wait a minute and try again.',
  over_email_send_rate_limit: 'Too many emails sent. Wait a minute, then try again.',
  weak_password: 'Use at least 12 characters.',
  same_password: 'Choose a password you have not used here before.',
  email_not_confirmed: 'Confirm your email address first. Check your inbox for the link.',
}

const FALLBACK = 'Something went wrong. Try again.'

type DbError = { message?: string | null; details?: string | null; code?: string | null }

/** UI copy for a PostgREST error from an RPC. `vars` fills {placeholders}. */
export function dbErrorMessage(error: DbError | null | undefined, vars: Record<string, string> = {}): string {
  if (!error) return FALLBACK
  const code = (error.message ?? '').trim()
  const copy = ERROR_COPY[code]
  if (!copy) {
    console.error('Unmapped database error', error)
    return FALLBACK
  }
  return copy.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? (k === 'inviter' ? 'your admin' : k))
}

/** The code of a PostgREST error, if it is one of ours. */
export function dbErrorCode(error: DbError | null | undefined): string | null {
  const code = (error?.message ?? '').trim()
  return code in ERROR_COPY ? code : null
}

/** UI copy for a Supabase Auth error. */
export function authErrorMessage(error: { code?: string; status?: number } | null | undefined): string {
  if (!error) return FALLBACK
  if (error.code && AUTH_ERROR_COPY[error.code]) return AUTH_ERROR_COPY[error.code]
  if (error.status === 429) return AUTH_ERROR_COPY.over_request_rate_limit
  return FALLBACK
}
