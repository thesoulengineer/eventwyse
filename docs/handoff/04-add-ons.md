# Slice 4 — Add-ons: catering, beds, transport, badges

Canvas rows **Admin 2** (CateringSetup, StaySetup, AddBus) and **Admin 4** (Catering, Transport, Accommodation, Badges, plus the Badge component).

When this slice is done, a super admin can set up meals, beds and buses for an event, attendees can buy them, and organisers can run them: kitchen numbers, room lists, seat plans and manifests, and printed badges. That is everything needed before Event Day (slice 5).

Most of the database already exists (migrations 11 and 14). This slice is mostly screens, plus a few small additions for decisions D10–D14 below.

## Who can do what

The rules come from RLS and are not changed by this slice:

| | Super admin | Organiser (assigned) |
|---|---|---|
| Meal slots and packages, accommodation options and blocks, `events.bus_price`, `transport_enabled`, `add_ons_close_at` | Write directly, until Event Day | Read only |
| Buses, held seats | Write directly, until Event Day | Write directly, until Event Day |
| Assign, move and unassign beds and seats | Yes | Yes |
| Exports (kitchen, room list, manifest), badges | Yes | Yes |

Where an organiser sees a setup form they can't change, show it disabled with the note "Only an admin can change prices and packages.", the same pattern as payment details in Settings.

"Until Event Day" is `private.event_editable`. After that, the setup forms are read-only for everyone with the note "Setup is locked on Event Day. Use the help desk for changes."

## Database work

**Already built (v2):**
- **Meals:** `meal_slots` (event, day, meal `breakfast/lunch/supper`, unique per event), `meal_packages` (name unique per event, price ≥ 0, sort_order), `meal_package_slots` (package ↔ slot, same event enforced: `SLOT_EVENT_MISMATCH`). `meal_package_marker(p_package_id)` gives `B L S`. `meal_headcounts(p_event_id)` gives per slot: headcount and dietary totals (jsonb, from the question marked `is_dietary`), confirmed registrations only.
- **Beds:** `accommodation_options` (price, optional capacity, `gender_rule` `none/women/men/same_gender`), `accommodation_blocks` (a room or dorm: capacity, `gender` for same-gender rooms, set on first bed), `bed_assignments`. `accommodation_availability`, `assign_bed(p_registration_id, p_block_id, p_bed_number)`, `unassign_bed`, `auto_assign_beds(p_event_id)` → count, `beds_waiting(p_event_id)`, `room_list(p_event_id)`. Beds are assigned automatically when a registration is confirmed.
- **Buses:** `buses` (name unique per event, plate, rows 4–20, seats_left/right 1–3, `seat_count` generated, departs_at, pickup_point, conductor_name/phone), `bus_held_seats`, `seat_assignments` (one seat per registration, `boarded_at`). `pick_seat` (owner, once, bus paid), `move_seat`, `unassign_seat`, `bus_seat_map(p_bus_id)` → seat_number, state, `bus_manifest(p_bus_id)`.
- **Add-on purchases after paying:** `request_add_on_change(...)` with references `-M`, `-B`, `-A`; they go through PoP review (slice 3 already shows the kind).
- Deleting a package or option that a registration or payment points to fails with `23503` (`on delete restrict`). Deleting a bus with seats assigned cascades the seats away, so the app must refuse it first (see Transport).

**Built** in `20261214000001_slice4_add_ons.sql`, with pgTAP `13_add_ons.sql`:
1. **Conductor invite (D14).** `invite_conductor(p_bus_id, p_email)`: managers of the bus's event. Creates a `checkin` invite for that event with the single station `board:<bus_id>`, through the same table and token scheme as `create_staff_invite` (returns the same columns, including `token`). If the email already belongs to a `checkin` staff member, add the station to their existing `event_staff` row instead and return `has_account = true`, no token. If it belongs to an organiser or super admin: `ALREADY_STAFF`. Audits `staff.invited` with `bus_id`.
2. **Badge role (D10).** Enum `badge_role` (`attendee`, `leader`, `volunteer`, `speaker`); `registrations.badge_role` default `attendee`; `set_badge_role(p_registration_id, p_role)` for managers, audited `registration.badge_role_changed`.
3. **Seat rules (D13).** Three event columns, all `boolean not null default true`, written by super admins directly and by managers through `update_event_settings` (add the three keys):
   - `seat_self_pick`: attendees pick their own seat. Off → `pick_seat` raises `SEAT_PICKING_OFF` ("Your organiser will give you a seat."); staff seat people with `move_seat`.
   - `seat_holds_on`: held seats are kept for leaders. Off → `pick_seat` ignores `bus_held_seats` and `bus_seat_map` shows held seats as `free` to attendees (staff still see `held`). The holds stay stored, so turning it back on restores the ones nobody has taken.
   - `seat_changes_staff_only`: after picking, only organisers change a seat. Off → `pick_seat` lets the owner move to another free seat (the old one is released), until `add_ons_close_at` (`ADD_ONS_CLOSED`); audited `seat.changed`. On → `SEAT_ALREADY_CHOSEN` as today.
   These change `pick_seat` and `bus_seat_map` behaviour only, not their signatures.
4. **No badge columns for printing or text** (D11, D12): badges carry name, role, church and barcode, nothing else from the registration.
5. **Read helpers**, managers only, so screens make one call each:
   - `catering_summary(p_event_id)` → jsonb: `eating` (confirmed with a package that has ≥ 1 meal), `meals_to_serve` (sum of headcounts), `meal_income` (sum of `meals_paid` on confirmed registrations), `upgrades_waiting` (meal payments in `pop_submitted`), `packages` (name, marker, meal count, sold).
   - `accommodation_summary(p_event_id)` → jsonb: per option booked / capacity, per block assigned / capacity with its gender, beds waiting count.
   - `transport_summary(p_event_id)` → per bus: seat_count, taken, held, free, booked_without_seat (confirmed with `wants_bus` and no seat).
   - `badge_list(p_event_id)` → confirmed registrations: id, reg_number, full_name, home_church, badge_role, ticket_token.
6. **New error codes:** `SEAT_PICKING_OFF` (above). Add `ALREADY_STAFF` copy for the conductor case: "{email} already has a staff account. Assign them from Organisers."

Seed (`supabase/seed.sql`, local only): Youth Camp already has slots, 4 packages, 2 buses with held seats, 4 options and blocks. Add: seat assignments for half the confirmed bus riders, a few `badge_role` values (2 leaders, 1 speaker) and one bed waiting.

## Sidebar

Add to the event group, in the order the overview gives (`00-overview.md`): Overview · PoP review · Approvals · Registrations · **Transport** · **Catering** · **Accommodation** · Messages · **Badges** · Registration form · Settings.

- **Catering** only if the event has a package; **Accommodation** only if it has an option; **Transport** only if `transport_enabled`. **Badges** always.
- Super admins also see the item while the event has none yet if the event is editable, so they can reach setup from there ("Set up meals" empty state below).

## Wizard step 3: Catering — board **CateringSetup**

Replaces the "Coming soon" placeholder. Super admins only (the wizard already is).

**Header:** "Catering", "Step 3 of 5 · meal packages attendees can add". ← Back · Continue →. Stepper as in steps 1, 2 and 5, with ✓ on completed steps.

**Switch "Offer meals at this event"**, hint "Attendees pick a package when they register. Meals are only sold with a ticket."
- Turning it on with no packages creates the default set: the event's slots (below) and four packages, **Full board** (every slot), **2 meals a day** (breakfast + supper), **1 meal a day** (lunch, and supper on the first day), **No meals** (none, P0). Prices empty until set.
- Turning it off deletes the event's packages and slots, after a confirm ("Remove all meal packages?"). If any registration has a package, the switch is disabled with "Attendees have already booked meals."

**Meal slots** come from the event's days (Gaborone dates from `starts_at` to `ends_at`) × breakfast, lunch, supper. On first use, create all slots except breakfast and lunch on the first day and supper on the last day (the board's "arrive for supper, leave after lunch"). In the grid, a super admin clicks a header cell to toggle a slot on or off for the whole event; slots off are the grey "no meal served" cells. If the event dates change later, show a warning on this step listing slots outside the new dates, with "Remove them".

**Packages**, left column: a list of cards (name, price), the selected one outlined; "+ Add package". Right: the selected package's
- **Package name** and **Price** (BWP), saved on blur;
- **Meals included** grid: rows Breakfast / Lunch / Supper, a column per day, ✓ (dark) when included, — when not, grey when the slot doesn't exist. Click toggles. Header "{n} meals included". A grey cell (no meal served that day) can be clicked to serve it; **Stop serving** (a slot picker and button under the grid) removes a slot from every package, so the kitchen numbers drop it.
- Delete package (with confirm). Refused with "Attendees have booked this package. Rename it instead." on `23503`.
- Order by drag or ↑/↓, writing `sort_order`.

**Add-ons close** date: this is `events.add_ons_close_at`, the same field step 4 and Settings show (the board's "Package changes close"). Hint: "After this, the kitchen numbers are final."

**Note** under it, static: "Attendees can move to a bigger package until add-ons close. They pay the difference and upload a new proof. No refunds for moving down."

**Validation:** a paid package needs a price (P0 is allowed only for a package with no meals); package names unique (`meal_packages_unique_name` → "There's already a package with that name.").

## Wizard step 4: Stay & travel — board **StaySetup**

**Header:** "Stay & travel", "Step 4 of 5 · beds and buses are paid add-ons".

**Card "Offer accommodation"** with a switch, hint "Attendees choose a bed type when they register. Full types can't be picked."
- **Table "Bed options":** Option · Price · Beds · Who · Edit. "Beds" is the capacity, or "No limit". "Who" from `gender_rule`: Women only · Men only · Same gender per room · Anyone.
- **+ Add option / Edit** opens a Sheet: Name, Price, Who (radio), Limit beds (switch + number), and **Rooms and dorms** (the blocks): a list of name + beds, "+ Add room", and "Add several…" (prefix, from, to, beds each → e.g. "Room 1"…"Room 10", 4 beds each). An option with no blocks never gets beds assigned (camping, not staying); say so under the list. For a limited option, warn when the blocks hold fewer beds than the limit.
- Turning the switch on adds a starting set at P0 with no rooms: **Dorm bed · women**, **Dorm bed · men** and **Not staying**. Once there are options everyone must pick one, so keep a free one.
- Turning the switch off deletes options, after a confirm; disabled once someone has booked one.

**Card "Offer transport"** with a switch (`transport_enabled`), hint "A return bus seat, paid with the rest. Seat picking opens once it's paid."
- **Seat price (return)**: `events.bus_price`.
- **Buses:** one row each, "{name} · {layout name} {left}+{right} · {seats} seats", then "{pickup} · {time}", and Edit. "+ Add bus" opens AddBus. Layout name: "Commuter" for 13×(2+3), "Coach" for 15×(2+2), otherwise "Custom".

**Add-ons close** date (same field as step 3), with "One deadline for meals, beds and the bus. After it, numbers are final and no more add-on payments are accepted."

## Add bus / Edit bus — board **AddBus**

Route `/admin/events/[id]/transport/buses/new` and `/…/buses/[busId]`. Managers. Breadcrumb "Transport / Add bus". Header actions: Cancel · **Add bus** (or **Save bus**).

**Left column**
- **Bus:** Name (default "Bus {n+1}"), Registration plate. "Shows on tickets and the manifest."
- **Layout:** radio cards **Commuter bus** "65 seats · 2+3 · 13 rows", **Coach** "60 seats · 2+2 · 15 rows", **Custom** "Set rows and seats yourself". Custom shows steppers: Rows (4–20), Seats left of aisle (1–3), Seats right of aisle (1–3). Changing the layout clears held seats.
- **Trip:** Departs (date and time, Gaborone), Pickup point, Conductor, Conductor phone ("Shown to attendees on this bus."). Hint under Conductor: "Takes the roll call and boards attendees."
- **Invite the conductor as a volunteer for this bus only** (checkbox, on by default), hint "They get the {bus} roll call on their phone and nothing else." When on: **Conductor email** (required). Saving calls `invite_conductor` after the bus is saved. Show the invite link to copy when one is returned (email can't go out on the hosted app until Resend is set up), or "Added {email} to this bus." for an existing volunteer.

**Right column: seat plan.** "Seat plan", "{total} seats · {left}+{right} · {rows} rows", "Tap seats to hold them for leaders ({n} held)." Drawn vertically: "↑ Front" at the top, the driver box at the front right (right-hand drive), row numbers in the aisle, "Back" at the bottom. Seats are numbered left to right, front to back. A held seat is outlined and dashed; tapping toggles `bus_held_seats`. Legend: Seat · Held for leaders · Driver. Each seat is a button with `aria-label` "Seat {n}" / "Seat {n}, held for leaders" and `aria-pressed`.

**Editing a bus with people on it:** seats already taken show filled and can't be held. Changing the layout so seats disappear fails with `LAYOUT_CUTS_SEATS`: show "Someone is in a seat this change would remove. Move them first." Delete bus (Edit only): refused while anyone has a seat on it, "Move or unassign everyone on this bus first."

## Transport — board **Transport**

Route `/admin/events/[id]/transport`. Managers.

**Header:** "Transport", "Buses, seats and who's on which bus." Actions: **Download manifest** (CSV of the selected bus: Seat, Ref, Name, WhatsApp, Boarded) · **+ Add bus**.

**Bus cards** (one per bus, selectable): name, "{free} of {seats} free", a fill bar, "Departs {time} · {pickup}". Selected card outlined. Under the cards, if any: "{n} paid for the bus but haven't picked a seat." with a link that filters the manifest to them.

**Seat rules** card:
- Seat price (return) and Add-on payments close: the event fields, disabled for organisers.
- Three switches (D13), saved on change through `update_event_settings`, enabled for managers until Event Day:
  - **Attendees pick their own seat**, hint "Opens once their bus payment is confirmed." (`seat_self_pick`). Off: "You give everyone a seat from the No seat yet tab."
  - **Hold seats for leaders**, hint "{n} seats held across {buses} buses. Set them on each bus's seat plan." (`seat_holds_on`)
  - **Seat changes after picking**, hint "Organisers only" when on, "Attendees can change until add-ons close" when off (`seat_changes_staff_only`).

**Manifest** for the selected bus: "{bus} manifest", "Conductor {name} · {phone}", link "See seat plan" (opens the bus page). Table: Seat · Name · WhatsApp · Boarding · Actions. Boarding is "On board" (green pill) from `boarded_at`, else "—" (filled by scanning in slice 5). **Move** opens a dialog: bus select + the seat plan with free seats enabled; calls `move_seat`. **Unassign** in the row menu calls `unassign_seat` with a confirm. A second tab **No seat yet** lists confirmed riders without a seat, each with **Assign seat** (`move_seat` works for a first assignment too, as staff).

**Empty:** "No buses yet." with "+ Add bus". If transport is off: "This event doesn't offer transport." and, for super admins, a link to step 4.

## Catering — board **Catering**

Route `/admin/events/[id]/catering`. Managers.

**Header:** "Catering", "Kitchen numbers for confirmed attendees. Changes close {add_ons_close_at}." Actions: **Export for caterer** (CSV, one row per slot: Day, Meal, Headcount, then one column per dietary answer). The board's "Start meal service" belongs to slice 5: leave it out.

**Tiles** (from `catering_summary`): **Eating with us** "{n}", "Confirmed with a meal package" · **Meals to serve** "{n}", "Across the event" · **Meal income** "{P}", "Confirmed payments only" · **Upgrades waiting** "{n}", "Proof to review" (links to PoP review).

**Headcount per meal**, "Confirmed only · unpaid holds not counted": rows Breakfast / Lunch / Supper, a column per day, each cell the headcount with the dietary breakdown underneath ("8 veg · 2 no nuts", from the dietary question's options, abbreviated as the caterer sees them); "—" where no slot. On long events (more than 4 days) the table scrolls sideways with the meal column sticky.

**Packages sold:** name, which meals ("All 6 meals", "Breakfast + supper", derived from the package's slots), sold count.

**Dietary needs:** one row per answer of the dietary question with its count; free-text answers grouped as "Other (see export)". If no question is marked dietary: "No dietary question on this event's form." with, for super admins, a link to step 2.

**Empty:** "No meal packages yet." For super admins: "Set up meals" → step 3.

## Accommodation — board **Accommodation**

Route `/admin/events/[id]/accommodation`. Managers.

**Header:** "Accommodation", "Paid add-on · beds held with the seat, confirmed with payment · add-ons close {date}". Actions: **Export room list** (CSV from `room_list`: Option, Room, Bed, Ref, Name, Gender, WhatsApp) · **Assign beds automatically** (`auto_assign_beds`; toast "{n} beds assigned" or "Everyone already has a bed.").

**Tiles:** **Beds booked** "{n}", "of {total} beds" · one tile per gender-limited option, e.g. **Women's dorms** "{booked} / {capacity}", "{left} left" · **Waiting for a bed** "{n}", "Paid, not yet assigned".

**Options attendees can book** (table): Option · Price · Booked (bar + "57 / 80", or "{n} · no limit") · Edit. Edit opens the same Sheet as step 4, read-only for organisers.

**Blocks and rooms:** each block with its fill bar and "assigned / capacity", grouped by option; for same-gender rooms, the gender once the first bed is taken. Clicking a block opens its bed list (bed number, name, Unassign). Note: "Dorms and shared rooms are filled by gender from the registration. Capacity stops bookings when a type is full."

**Waiting for a bed** (`beds_waiting`): name, option booked, **Assign** → dialog: room select (only blocks of their option, with free beds, matching gender), bed number select (free beds); calls `assign_bed`. Errors `BED_TAKEN` → "Someone just took that one. Pick another.", `ACCOMMODATION_GENDER`.

**Empty:** "No accommodation options yet." For super admins: link to step 4.

## Badges — boards **Badges** and **Badge**

Route `/admin/events/[id]/badges`. Managers.

**Header:** "Badges", "Print name badges for confirmed attendees." Actions: **Print {n} badges** (primary). The board's "Download PDF" is the browser's own Save as PDF from the print dialog: don't build a PDF generator.

**Print settings** card: **Paper** select (4×6 in, one per page · A4, 4 per page · Letter, 4 per page) · **Which** select (Everyone confirmed · Selected only). "Only confirmed registrations get a badge." No printed tracking (D11): the board's "Printed" column and "Not printed yet" filter are left out.

**Table** (`badge_list`): Select · Name · Ref · Church · Role. Role is a select (Attendee, Leader, Volunteer, Speaker) calling `set_badge_role`. Search by name or ref, filter by role.

**Preview** card: "Role sets the colour", one badge per role.

**Printing:** a print-only route `/admin/events/[id]/badges/print?paper=…&ids=…` renders the badges with `@page` size for the paper and page breaks, then calls `window.print()`.

**The badge (board Badge)**, 4×6 in portrait. It's printed for attendees, so it uses the attendee palette and type from `06-later-slices.md` (slice 6 style), confined to the badge itself; the admin page around it stays plain. Per D12 it carries only:
- A band at the top in the role colour with the event title in caps, dates and venue (event data, the same on every badge): Attendee Trumpet Gold `#FFC83D` (ink text), Leader Hymnal Blue `#2747D9` (white text), Volunteer Vesper Red `#E5482A` (ink text), Speaker ink `#121212` (parchment text).
- Role in caps and the home church.
- The name, large, wrapping to two lines at most (shrink to fit).
- Code 128 barcode of `registrations.ticket_token` (`bwip-js`), with the REG code printed under it in mono.
- Left out from the board: seat number, district, meal marks, verse. Meals and seats are checked when the barcode is scanned (slice 5), not read off the badge.
- The church symbol placeholder stays a placeholder until there's an asset.

## Decisions (settled 12 Dec 2026)

- **D10 Badge roles:** organisers set each confirmed person's role (Attendee, Leader, Volunteer, Speaker) on the Badges screen; `registrations.badge_role`, default Attendee. Staff who never registered get no badge in v1.
- **D11 Printed tracking:** none. Staff print everyone or a selection.
- **D12 Badge content:** name, role, church and barcode, under a band in the role colour with the event name, dates and venue. No seat, district, meal marks or verse; meals are validated at the scan.
- **D13 Seat rules:** the three Transport switches are real event settings (`seat_self_pick`, `seat_holds_on`, `seat_changes_staff_only`, all on by default) and `pick_seat` respects them.
- **D14 Conductor invites:** an event's organisers can invite a conductor as a volunteer limited to one bus of their event (`invite_conductor`).

## Done when

- A super admin sets up an event's meals (slots, four packages with prices), two accommodation options with rooms, and two buses with held seats, all through the wizard, and publishes.
- An attendee (through `/dev`) books Full board, a dorm bed and the bus; once confirmed they have a bed assigned automatically and can pick a seat; a meal upgrade goes through PoP review and Catering's numbers move.
- Catering's headcounts and dietary counts match `meal_headcounts`; the caterer export opens correctly in Excel.
- Accommodation: someone waiting gets a bed by Assign and by "Assign beds automatically"; the room list exports.
- Transport: the manifest matches `bus_manifest`; Move puts someone in another seat; a layout change that would cut a taken seat is refused with the friendly message. Each seat switch changes what an attendee can do: self-pick off refuses picking, holds off frees held seats, changes allowed lets an attendee re-pick until add-ons close.
- An organiser invites a conductor from AddBus; the conductor accepts and has only that bus's station.
- Badges print on 4×6 and on A4 (4 per page) from Chrome; the barcode scans as the ticket token; the colour follows the role an organiser set.
- An organiser sees the setup forms read-only and can't change prices.
- pgTAP covers the new functions, including refusals; Playwright covers setup → booking → assignment → badge print preview.
