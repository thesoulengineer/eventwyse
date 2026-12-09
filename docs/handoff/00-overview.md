# 00 — Overview, design system and shared components

Design canvas: https://claude.ai/artifact/9UiJGD571Uya1aRK7SKGgb
Admin boards are in the right-hand area, rows **Admin 1–7**. Attendee boards are on the left (built later).

## Who uses the admin

| Role | DB `staff_role` | Sees | Can do | Signs in with |
|---|---|---|---|---|
| Super admin | `super_admin` | All events, Organisers, Audit log | Everything, incl. create events, payment details, invite people, change roles | Email + password + authenticator code |
| Organiser | `organiser` | Only events they're assigned to in `event_staff` ("My events") | Review PoPs, approve, cancel, message, export, move the phase forward, manage buses and message templates. Event settings **except payment** once slice 2 adds `update_event_settings`. | Same |
| Volunteer | `checkin` | Only their assigned events at `/scan` (later slice) | Scan only. Per-station limits are added in slice 1. | Same |
| Attendee | `null` | Their own registrations | Register, pay, upload proofs | Email + password |

A person has one staff role across the workspace; `event_staff` says which events they work on. Every staff permission needs an `aal2` session (see `db-contract.md`).

## Event phases

`Draft → Registration open → Registration closed → Add-ons closed → Event day → Wrapped up`
(DB enum `event_phase`: `draft`, `registration_open`, `registration_closed`, `add_ons_closed`, `event_day`, `wrapped_up`.)

Each change is a deliberate action with a confirmation (board **PhaseConfirm**) and calls `set_event_phase`. The database already has all six phases. What each phase allows is in `db-contract.md`.

## Registration statuses and their badge colours

| Status (DB value) | Label | Background | Text | Border | Notes |
|---|---|---|---|---|---|
| `registered` | Registered | neutral-100 `#F5F5F5` | neutral-700 `#404040` | neutral-200 | Internal: confirmed in the same call, so screens should never see it. Keep the style as a fallback. |
| `pending_approval` | Pending approval | white | neutral-700 | neutral-400 `#A3A3A3` | |
| `awaiting_payment` | Awaiting payment | amber-100 `#FEF3C7` | amber-800 `#92400E` | amber-200 `#FDE68A` | |
| `pop_submitted` | PoP submitted | white | amber-800 | amber-500 `#F59E0B` | Outline style: "needs you" |
| `confirmed` | Confirmed | green-100 `#DCFCE7` | green-800 `#166534` | green-200 `#BBF7D0` | **Confirmed is always green** |
| (proof `rejected`) | PoP rejected | red-100 `#FEE2E2` | red-800 `#991B1B` | red-200 `#FECACA` | `proofs.status`, shown on records; the payment itself goes back to awaiting payment |
| `expired` | Expired | neutral-800 `#262626` | white | neutral-800 | |
| `cancelled` | Cancelled | neutral-100 | neutral-500 `#737373` | neutral-200 | Label struck through |

These are registration statuses. Payments (`payments.status`) use the same look: `awaiting_payment` and `pop_submitted` as above, `accepted` like Confirmed (label "Paid"), `expired` and `cancelled` as above. Add-on payments (`REG-0417-M` and so on) have their own status while the registration stays Confirmed.

Build one `<StatusBadge status=…/>` component and use it everywhere. Badge: pill (`rounded-full`), `px-2 py-0.5`, `text-xs font-medium`, never wraps.

## Design tokens (admin)

The preset buFywKm already gives these; this table maps the mockups onto them so nobody hard-codes hex values.

| Token (shadcn / Tailwind) | Value | Used for |
|---|---|---|
| page background | neutral-50 `#FAFAFA` | Area behind cards (set `--background` to neutral-50 for `/admin` only) |
| `--card` | white | Cards, tables, sidebar |
| `--border` | neutral-200 `#E5E5E5` | All 1px borders, table row dividers use neutral-100 `#F0F0F0` |
| `--primary` | neutral-900 `#171717` | Primary buttons, selected tab, active toggles |
| `--foreground` | neutral-950 `#0A0A0A` | Body text |
| `--muted-foreground` | neutral-500 `#737373` | Help text, sub-labels, timestamps |
| secondary text | neutral-600 `#525252` | Inactive nav items, secondary values |
| success | green-700 `#15803D` | Confirm / Approve buttons (filled) |
| destructive | red-700 `#B42318` text on red-50, red-200 border | Reject, Decline, Cancel registration (outline style) |
| font | Inter 400/500/600/700 | Everything in admin |
| `text-sm` 14px | Body, inputs, buttons, table cells | |
| `text-xs` 12–13px | Labels (13px/500), help text, badges | |
| page title | 22px / 600 / tracking -0.01em | `<h1>` in page header |
| section title | 15px / 600 | Card headings |
| KPI number | 24–28px / 700, tabular numbers | Overview tiles, counts |
| radius | `--radius` 0.375rem (6px) buttons/inputs; cards `rounded-lg` (8px) | |
| control height | 40px (`h-10`) buttons and inputs; 32px compact buttons in table rows; 44–52px for primary actions on phone screens | |
| spacing | page padding 24px/28px; gap between page sections 20px; card padding 16px; gap inside forms 12px | |

## App shell (every `/admin` page)

Boards: any Admin board (e.g. **Overview**).

```
┌──────────┬───────────────────────────────────────────────┬──┐
│ Sidebar  │ Page header (title, subtitle, actions)        │S │
│ 220px    │ Content (cards, tables)                       │a │
│          │                                               │b │
│          │                                               │48│
└──────────┴───────────────────────────────────────────────┴──┘
```

**Sidebar** (220px, white, right border):
1. Brand: "Sedibeng Events" (15px/700) + role line ("Admin" / "Organiser", 12px muted).
2. Group label **WORKSPACE** (11px/600, uppercase, letter-spacing .06em, muted):
   - Super admin: All events · Organisers · Audit log
   - Organiser: My events
3. Divider, then the **event switcher**: a button showing the current event name (13px/600) and dates (12px muted) with an up/down chevron. Opens a Command/Popover list of events the user can see. Selecting one keeps the same sub-page if it exists.
4. Group label **THIS EVENT**: Overview · Event day · PoP review · Approvals · Registrations · Transport · Catering · Accommodation · Messages · Badges · Check-in · Settings.
   - Items for features not built yet are hidden, not disabled.
   - "PoP review" shows a count pill (amber-100 bg, amber-800 text) when proofs are waiting.
   - "Approvals" shows a count pill when registrations wait; hide the item when the event doesn't require approval (`events.requires_approval`).
   - Volunteers (`checkin`) never get `/admin`; send them to `/scan`.
5. Footer (top border): avatar initial, name, role, sign-out icon button (`aria-label="Sign out"`).

Nav item: 36px tall, 10px horizontal padding, icon 16px (Lucide: calendar, users, file-text, layout-grid, radio, square-check, circle-check, list, bus, utensils, bed, message-square, id-card, scan-line, settings). Active item: neutral-100 bg, 600 weight, `aria-current="page"`. Inactive: neutral-600, 500 weight.

**Sabbath strip** (right edge, 48px, neutral-100, left border): a 24px dashed square placeholder for the Adventist symbol, `role="img" aria-label="Adventist symbol"`. During Sabbath (sunset Friday to sunset Saturday, Gaborone) it shows a small "Sabbath" label; on scanner screens it flashes green/red with scan results (later slice). It's decoration plus status, never interactive.

**Page header**: title (h1), one muted subtitle line, actions right-aligned, wraps on narrow screens.

**Responsive**: designed at 1280px. Below 1024px the sidebar becomes a Sheet opened from a top-bar menu button; the Sabbath strip becomes a 4px top border. Organisers also get dedicated phone screens for PoP review and attendee record (board row **Admin 7**, slice 3 stretch).

## Shared components to build first

| Component | Based on | Notes |
|---|---|---|
| `AdminShell` | layout.tsx | Sidebar + header slot + Sabbath strip; reads `my_staff_role()` and the current event from the URL `/admin/events/[eventId]/…` |
| `PageHeader` | — | title, subtitle, actions |
| `StatusBadge` | Badge | Table above |
| `KpiTile` | Card | label, big number, one muted line; whole tile is a link when it has a destination |
| `DataTable` | TanStack Table + shadcn Table | sticky header, row hover neutral-50, 1px neutral-100 dividers, empty state slot, loading skeleton rows (5), pagination at 50 |
| `FilterTabs` | ToggleGroup | segmented control with counts, e.g. "All 5 · Open 2 · Draft 1" |
| `ConfirmDialog` | AlertDialog | title, bullet list of consequences, optional checkbox, destructive or primary confirm |
| `ReasonDialog` | Dialog | for Reject/Decline: preset reasons (Select) + free text; confirm disabled until a reason exists |
| `Money` | — | `P1,250.00`, tabular numbers |
| `RelativeTime` | — | "12m", "2h ago", "Yesterday 17:30"; full timestamp in a Tooltip |
| `Toast` | Sonner | success after every action ("Ticket sent", "Registration approved") |

## Global states

- **Loading:** skeletons shaped like the content (table rows, KPI tiles). Never a full-page spinner after the first load.
- **Empty:** every list has a written empty state (each spec gives the copy).
- **Errors:** RPC errors show as a toast with the mapped message from `errors.ts`; form field errors show under the field in red-700 13px. Network failure: toast "Couldn't reach the server. Check your connection and try again." with a Retry action.
- **Permissions:** a page the user can't access shows "You don't have access to this event" with a link to their events. Don't reveal whether the event exists.

## Accessibility (all admin screens)

- Skip link to main content. One `<h1>` per page. Sidebar is `<nav aria-label="Admin">`.
- Every icon-only button has an `aria-label`. Status is never shown by colour alone (badges always have text).
- Focus ring: shadcn default ring on all interactive elements; never remove outlines.
- Tables use real `<th scope="col">`; row actions are buttons with the row name in the label ("Open Onkemetse Molefe").
- Toasts are announced via `aria-live="polite"`; errors that block a form use `role="alert"`.
- Keyboard shortcuts (PoP review) are listed on screen and never the only way to act.
- Minimum target 32px in dense tables, 40px elsewhere, 44px+ on phone screens.

## Motion

Keep it minimal: shadcn defaults for Dialog/Sheet/Popover (≈150–200ms ease-out), toast slide-in, KPI numbers do not animate. Respect `prefers-reduced-motion`.
