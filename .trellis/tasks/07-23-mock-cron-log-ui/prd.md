# Mock Cron logs results failures and prompt handoff

## Goal

Extend the existing N01 Cron Settings surface with a deterministic, session-only
execution simulation that lets a user inspect run history, bounded logs/results,
failure details, retries, and Prompt handoff into the Workbench. The feature must
make the execution boundary visible without executing a shell command, making a
network request, invoking a model, starting a timer, or persisting data.

## Background

- The approved roadmap names N02 as `Mock Cron logs/results/failures/prompt handoff`,
  dependent on N01 and C01 (`.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:169-179`).
- N01 deliberately leaves run identities, accepted execution transactions,
  remaining-run consumption, history, result payloads, failure detail, and Prompt
  handoff to N02 (`.trellis/tasks/archive/2026-07/07-22-mock-cron-task-ui/design.md:301-308`).
- The frontend Cron contract requires Mock/session-only behavior and forbids host
  execution, network/model calls, durable storage, timers, and payload leakage in
  generic events/errors (`.trellis/spec/frontend/cron-task-contract.md:9-14,112-128`).
- N01 currently exposes seeded Bash, disabled unlimited HTTP, and exhausted Prompt
  tasks; the existing store already owns revisions, generation, locks, and reset
  behavior (`src/mocks/fixtures/cronTaskFixtures.ts:11-79`,
  `src/mocks/MockCronTaskStore.ts:65-89`).

## Requirements

### N02-R1: Capability and contract surface

Expose typed Cron run/history contracts. Update only the N02 capabilities
(`logs`, `results`, and `promptHandoff`) from `deferred` to `simulated`; retain
`hostExecution`, `networkAccess`, and `modelExecution` as `disabled`.

### N02-R2: Deterministic accepted runs

The user can manually simulate an enabled, non-exhausted task. Each accepted run
has a runtime-generated identity, attempt number, trigger, timestamps, status, a
bounded log list, and a kind-specific result or failure. Outcomes are deterministic
and authored payloads are never copied into generic logs, errors, or retry state:

- Bash produces a successful Mock result.
- HTTP produces a structured simulated failure without contacting the URL.
- Prompt produces a successful result that is eligible for handoff, while model
  execution remains disabled.

### N02-R3: Remaining-run transaction semantics

For a finite task, each accepted run or retry consumes exactly one remaining run.
The final accepted run canonicalizes the task to `remainingRuns: 0`, disables it,
and clears `nextRunAt`. Unlimited tasks retain `null`. Validation, reset, busy,
and injected infrastructure failures roll back without a run record or consumption.
A simulated action failure is a committed failed run and therefore consumes once.

### N02-R4: History and failure operations

Expose a globally revisioned history snapshot with optional task/status filtering,
stable newest-first ordering, bounded logs, result/failure detail, and retry
metadata. Failed runs have an explicit retry command. Retry creates a new run linked
to the original and re-validates current task revisions; stale or exhausted retries
are rejected without changing history.

### N02-R5: Prompt-to-conversation handoff

For a successful Prompt run, the user can hand off the authored Prompt through the
existing Conversation Catalog and Chat Composer services. If no conversation is
selected, create one with a fixed non-sensitive title; otherwise use the selected
conversation. Accept the Prompt as a normal user message, return workspace,
conversation, message, and run identities, refresh the transcript, and navigate to
Workbench. Do not start assistant streaming. Handoff failures leave the run intact
and use content-free scoped errors.

### N02-R6: Settings UI and state boundaries

Keep Cron in the Settings `cron` tab. Add run controls, task-scoped history,
status/result/failure/log detail, retry, handoff, refresh/loading/empty/error states,
and clear disabled/exhausted messaging to the existing bounded list/detail layout.
Use the existing controller/hook/view separation, Lucide icons, accessible labels,
local wrapping/scrolling for long values, and no global payload-bearing notification.

### N02-R7: Session privacy and lifecycle

Every structurally valid run operation logs exactly one operation-name-only runtime
event. Generic errors and retry descriptors contain no script, URL, headers, body,
Prompt, working directory, or conversation content. Service replacement, reset,
navigation, and stale delayed completions must not update the visible projection.

## Out of Scope

- Real cron scheduling, JavaScript timers, shell processes, HTTP requests, model
  execution, Tauri/Rust/IPC adapters, databases, files, or durable persistence.
- Automatic/background runs, log streaming, assistant response streaming from a
  handoff, editing authored actions from a run record, or a new AppView/Tool Dock
  destination.
- Changes to unrelated Chat, Conversation, Workspace, Pipeline, or Settings
  contracts beyond the typed handoff composition needed by N02.

## Acceptance Criteria

- [x] N02 domain, service, controller, hook, fixture, and presentation contracts
  validate detached run/history snapshots, bounded fields, status filters, retry
  correspondence, and capability values.
- [x] Manual Bash, HTTP, and Prompt simulations produce the documented deterministic
  outcomes; no shell/network/model/timer call occurs and runtime events are only
  operation names.
- [x] Finite/unlimited/exhausted remaining-run behavior, final auto-disable,
  infrastructure rollback, simulated failure commit, reset generation, and stale
  retry behavior are covered by tests.
- [x] UI exposes run history, bounded logs/results/failures, explicit retry, and
  Prompt handoff with loading, empty, retained-error, disabled, and privacy-safe
  feedback states at the existing desktop viewports.
- [x] Prompt handoff reuses Conversation Catalog + Chat Composer, accepts one user
  message, refreshes/selects the conversation, navigates Workbench, and never starts
  assistant streaming.
- [x] Focused Cron tests, hardcoding guard, both TypeScript checks, full Vitest,
  production build, Mock-backed Tauri debug no-bundle, task validation, and
  `git diff --check` pass.
