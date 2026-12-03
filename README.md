# Campus Timetable Intelligence

Campus-aware teaching planning with dated recurrence, scoped changes, shared Supabase persistence and immutable timetable publications.

Application: https://goreadyconsulting.github.io/campus-timetable-intelligence/

## Working locally

Use Node.js 24.

```sh
npm ci
npm run dev
```

The frontend uses `public/runtime-config.json`. Editing requires a confirmed version 5 backend response. A disconnected or older backend leaves the last available data readable and disables editing. Browser storage is a cache and a pending-request register, not a shared source of truth.

## Scheduling

- Academic years, terms and teaching weeks define actual occurrence dates. Non-teaching and archived weeks are excluded.
- Series store campus-local day/time, the campus IANA zone, resource IDs and individual student IDs.
- Variants support one occurrence, selected teaching weeks, a date range, this-and-following, cancellation and extra teaching.
- Precedence is single occurrence, week set, date range, following occurrences, then the base series. Same-priority overlapping overrides are rejected.
- A scoped-change preview shows affected weeks and new conflicts. Draft manual edits can retain conflicts; hard constraints block publication.
- Reverting a variant reveals the next applicable override or base. It does not rewrite history.
- Conflict checks compare UTC instants and cover rooms, staff, individual students, campus permissions, room suitability/capacity, availability, teaching hours and weekly staff workload. Directional travel allowances produce warnings.
- Ambiguous or nonexistent local times during daylight-saving transitions are rejected rather than guessed.

The initial 2026/27 calendar is a configurable starter calendar. Confirm institutional term dates, reading weeks, holidays and exams in Academic Calendar before publication. Legacy repeating sessions are migrated to that calendar; original source sheets remain available for reconciliation.

## Shared writes

Supabase project `agcmyvzfjersvwoqwkkc` stores the timetable. `supabase/schema.sql` defines its tables and transactional RPCs. `supabase/functions/cti-api/index.ts` validates changes using the same TypeScript scheduling domain as the frontend; `npm run build:supabase` generates the deployed bundle.

Writes use per-record revisions, a global data revision, server-generated IDs and stable request IDs. PostgreSQL commits records, audits, publications and the receipt in one transaction. Completed receipts deduplicate retries; different payloads cannot reuse an ID. A successful save returns the changed records, so the client updates its confirmed cache without downloading the full dataset again. Reads do not take the write lock. Cached startup checks the shared revision and reuses the confirmed data when it has not changed.

Public whole-dataset save/reset routes are removed. Master records are archived with dependency checks. Audit entries include before/after values and request IDs. Empty shared arrays remain empty.

Publication follows Draft → In Review → Approved → Published. Review changes advance the shared revision. Data edits invalidate approval. Publication validates its selected year, date range and campuses, checks all overlapping resources including other campuses, and stores an immutable snapshot. Exports from publication history use the saved snapshot.

## Deployment

A push to `main` runs regression tests, checks the generated backend bundle, builds the static export and deploys GitHub Pages. Dependencies are pinned in `package-lock.json`.

**Supabase deployment is separate from GitHub Pages.** Follow [the Supabase deployment instructions](docs/supabase-deployment.md). The Apps Script adapter and [legacy workbook deployment instructions](docs/backend-deployment.md) remain available for rollback; the live frontend selects Supabase in `public/runtime-config.json`.

## Validation

```sh
npm run build:backend
npm test
npm run typecheck
GITHUB_PAGES=true npm run build
```

Tests cover scoped changes, precedence, cancellation/revert, timezone conversion, real clashes, availability, capacity, reference checks, imports, scheduling, stale writers, receipts, migration, interrupted-write recovery and immutable publications.

The browser harness is `tests/browser.mjs`. It serves the built export through Playwright routing, uses an isolated in-memory backend and performs no live writes. It checks desktop/mobile flows, scoped edits/reverts, master creation, failed-form retention, navigation and disconnected controls. Install Playwright and its Chromium browser before running:

```sh
npx playwright install chromium
npm run test:browser
```

`CHROMIUM_EXECUTABLE_PATH` and `PLAYWRIGHT_MODULE` can select an existing test runtime. Browser screenshots are temporary verification output, not application assets.

## Location utilisation and realistic sample data

Reports opens on Location utilisation. Choose the academic year, inclusive dates,
campus, location and whether weekends are included. The report uses the working
timetable's resolved occurrences, campus openings, room weekly availability and
dated exceptions. It includes unused physical locations, removes cancellations,
unions overlapping booking intervals, and excludes out-of-availability hours
from the headline measures.

Frequency = unique booked room-hours / available room-hours. Planned occupancy
= room-hour-weighted class size / location capacity using only hours with usable
evidence. Utilisation = frequency × planned occupancy. Partial coverage makes the
last two results provisional; unknown sizes (including zero in the source profile)
and ambiguous overlapping bookings do not count as evidence. Actual attendance is
not available. Physical/virtual classification currently uses labels; combined
room configurations require explicit constituent-room modelling before they can
be safely deduplicated. Campus opening hours are assumed to apply on every selected
day unless room availability rules say otherwise.

The synthetic generator is deliberately local-only and never contacts Supabase.
It was designed around the aggregate characteristics of the institutional session
report (mixed one-off and recurring activity IDs, weekends, online delivery and
date-specific changes). It does not reproduce the original data or infer identities,
actual room capacities or actual enrolment from that workbook.

```sh
npx tsx scripts/generate-demo-data.ts small
npx tsx scripts/generate-demo-data.ts demonstration
npx tsx scripts/generate-demo-data.ts institutional
npx tsx scripts/generate-demo-data.ts demonstration --room-clash
```

These write canonical JSON to ignored `.cache/` paths, with target volumes of
500, 7,500 or 100,000 dated occurrences respectively. No live reset/upload route is
introduced, and no dataset is automatically installed. These fixtures are inputs
for isolated development and load testing, not a claim of demonstrated production
performance. The institutional profile must be profiled for bootstrap, reporting,
conflict checks and browser responsiveness before deployment at that scale.


## Scheduling workstation

The Timetable page now opens in the scheduling workstation, with the original
calendar/list view available alongside it. Search the current week, inspect
student, lecturer and room timelines on a shared axis, and select teaching
weeks to evaluate candidate positions. Candidate checks reuse the existing
constraint engine and query indexed UTC resource intervals. Overlapping classes
and unavailable resources are distinguished; a blank booking timeline is not
a declaration of availability. The grid currently samples hourly start times
and retains each occurrence's resource assignments. Scores favour minimal
time/day changes; they are not global optimisation scores. Multi-week checks
are informational, while a candidate for the currently selected occurrence can
be reviewed in the existing scoped editor. All saves retain the existing
server-side mutation/revision checks.

This release adds no database migration or live data reset. Combined room
components, demand-based teaching group generation, joint teaching, structured
resource suitability, locks, multi-activity optimisation and formal waivers
remain separate future domain work. The resource index is a read-side foundation,
not proof of institutional-scale performance; benchmark independently.


### Source-shaped schedule replica

The Schedule Replica page accepts a pseudonymised CTI JSON or JSON.GZ file
with format `cti-demo-replica-v1`. Each row has 15 fields in order: campus,
activity ID, activity alias, ISO date, local start, local end, subject alias,
planned size, original publication marker, activity type, room alias, staff
alias, scheduler alias, scheduled timestamp, last changed timestamp.
Repeated source rows are retained and distinct dated occurrence IDs generated.
The local replica stays in memory, supports timetable and reports, and cannot
save to the shared database. The source-session report retains provenance and
publication flags. The source does not establish student allocations, individual
resources inside a composite field, or real capacities and availability.
Illustrative capacities are rounded up from the largest observed group size;
illustrative openings are 08:00–21:00 every day. Candidate suitability is
disabled in this mode. No source dataset is bundled or stored on the server.
Shared timetable candidate grids support 5/15/30/60 minute increments.
