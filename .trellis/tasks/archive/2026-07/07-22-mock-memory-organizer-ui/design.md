# Y03 Memory Organizer Design

## 1. Boundaries And Ownership

Y03 adds `MemoryOrganizerService` beside the unchanged browse and mutation ports.
The application composes all three services over the same `MockMemoryStore`.
Organizer React code receives typed state/actions only and remains replaceable by
a future real adapter.

The canonical Mock Memory store owns atomic state that must change together:
entry membership/revisions, catalog revision, Organizer settings revision, run
history/revisions, apply status, operation locks, and reset generation. Keeping
these in one store prevents a Memory batch from committing while its run report
rolls back or resets independently.

## 2. Domain Contracts

Create `src/domain/memoryOrganizer.ts` for protocol constants, DTOs, validators,
correspondence checks, quota ladder derivation, and explicit clone helpers.
Keep authored inputs separate from canonical reports.

Core shapes:

- `MemoryOrganizerSettings`: revision, enabled, model reference, frequency,
  local time, weekday, target scope, mode, and next-run timestamp.
- `MemoryQuotaSummary`: catalog revision, generated timestamp, per-scope rows,
  tightest scope, and ladder level.
- `MemoryOrganizerRunSummary/Detail`: run revision, trigger/status/phase, settings
  snapshot, catalog snapshot, metrics, notes, rejection buckets, and decisions.
- `MemoryOrganizerDecision`: stable decision ID, action, risk, reason, source and
  target slugs/revisions, eligibility/default selection/acknowledgement, and
  apply state.
- Inputs/results for settings update, run, history list/read/clear, apply, quota,
  and clear Memory. All mutation inputs carry expected revisions.

The service exposes read and mutation operations through one dedicated port
because history/report reads and run/apply coordination share an epoch and
transaction domain. It does not widen Y01/Y02 interfaces.

## 3. Canonical Store And Fixtures

Extend `MockMemoryStore` with Organizer state and transaction methods. A single
membership lock remains authoritative for create/delete/clear and any apply batch
that changes membership. Target locks cover every source/target touched by an
Organizer batch. Settings and run locks prevent duplicate settings/run/apply
intents. Reset increments the existing generation and reloads entry plus Organizer
fixtures together.

`memoryOrganizerFixtures.ts` supplies deterministic settings and history, including
a scheduled applied run, a failed run, and report decisions/rejection notes. It
contains no component-owned business arrays. Quota rows derive from current entry
state; fixture metadata may supply archived counts only.

Manual plan generation is deterministic and independently authored. It uses the
canonical snapshot to produce representative keep, merge-into, delete,
mark-review, and rewrite-hint decisions without invoking an LLM. Decision payloads
carry the complete post-merge target draft so apply does not reconstruct content
from display strings.

## 4. Run And Apply Transactions

Run Now flow:

1. Validate settings, Model availability, active workspace, and no active run.
2. Lock the run slot and capture settings/catalog/entry revisions plus quota.
3. Await deterministic runtime delay; abort on injected error or reset generation.
4. Build clusters/decisions and gate eligibility/default selection.
5. Commit one completed manual report; canonical Memory remains unchanged.

Apply flow:

1. Confirm destructive selections in the hook.
2. Validate run revision, decision IDs, acknowledgement, catalog revision, and all
   affected entry revisions before acquiring the transaction.
3. Acquire membership/target/run locks and revalidate inside the transaction.
4. Apply merge target writes before source deletes; accept marks review; direct
   deletes remove targets and preserve Y02 missing inbound traces.
5. Validate the complete candidate state, then commit entries and the run report
   together. Increment catalog once if membership changed and each surviving
   affected entry revision once.
6. On any error or reset, commit neither side. Applied decisions cannot reapply.

Exact retry stores only run/decision IDs and expected revisions. The hook rebuilds
and validates the current descriptor before retry.

## 5. Quota And Clear

Quota is a store projection. Ordinary non-daily entries count toward a 500-entry
limit per global/project scope; daily is excluded. The tightest row yields the
normal/notice/degraded/critical/exhausted ladder.

Confirmed canonical clear uses the membership lock, clears every entry in one
candidate transaction, increments catalog once, and invalidates unapplied run
decisions. Organizer settings and run history remain. Confirmed history clear
removes completed runs only and reports retained active count.

## 6. Controller, Hook, And UI

Add `MemoryOrganizerController` with validated service/result correspondence,
request epochs, cancellation, workspace binding, and service replacement.
`useMemoryOrganizerState` owns settings, quota, history list/detail, status filter,
selection, pending/error/success, retained retry, confirmation, and reconciliation
with canonical reads.

Add a Memory workspace wrapper with a stable `browse | organizer` tab state. Keep
both feature state trees mounted across mode and app navigation changes. The
Organizer view uses an unframed responsive work surface:

- quiet settings controls and Run Now command;
- quota summary and warning band;
- filterable run list with stable selection;
- report metrics, decisions with checkboxes, notes, and Apply Selected;
- explicit history-clear and Memory-clear commands with confirmation.

At wide desktop, settings/quota and history/report can share columns. At narrow
desktop they stack with local scrolling and no root overflow. Controls use existing
Lucide icons, labels, focus visibility, live status, and stable dimensions.

## 7. Composition, Reset, And Compatibility

`createAppServices` creates one canonical Memory store and injects it into browser,
mutation, and organizer services. AppShell creates both Memory hooks and renders
the workspace wrapper. Mock reset must reset the shared store exactly once and
cancel all controller epochs before reloading, so delayed Y01/Y02/Y03 operations
cannot project old state.

Y01/Y02 public contracts and behavior remain unchanged. Organizer operations
refresh browse/detail only after canonical success; read failure retains usable
data. The Rust adapter remains explicitly absent rather than calling nonexistent
commands.

## 8. Trade-Offs And Rollback

- A deterministic planner demonstrates the complete UI/state contract without
  claiming real semantic intelligence. Real LLM planning is a future adapter.
- Organizer state lives in the canonical Mock store to guarantee batch/report
  atomicity, at the cost of a larger store; separate ports keep consumer coupling
  bounded.
- Scheduled history and next-run calculation are modeled, but no host timer runs.
  This preserves the Mock/no-host boundary while covering visible configuration.
- The feature remains one final commit and can be reverted without changing the
  Y01/Y02 port shapes.
