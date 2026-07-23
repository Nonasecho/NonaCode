# N01 Planning Evidence

## Authoritative Project Scope

- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:15-44`
  requires one independently testable feature, Mock-first typed boundaries,
  deterministic runtime sources, tests/build, and no new backend behavior.
- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:169-177`
  assigns CRUD/enable/remaining runs to N01 and logs/results/failures/prompt
  handoff to N02.
- `.trellis/tasks/07-17-frontend-mock-contracts/liveagent-capability-inventory.md:91`
  names the public Cron capability as bash/http/prompt task CRUD, enablement,
  remaining executions, and logs behind a `CronApi` direction.
- `.trellis/tasks/07-17-frontend-mock-contracts/liveagent-capability-inventory.md:120-133`
  defines completion as an original domain contract, deterministic Mock
  adapter/fixture/scenario, typed UI boundary, state/error/race tests, replaceable
  adapter, capability coverage, and atomic ff-only delivery.

## Current Repository Facts

- `src/app/createAppServices.ts` has no Cron service slot or composition.
- `src/app/AppShell.tsx` and `src/domain/settingsNavigation.ts` have no Cron view or
  Settings section.
- Repository-wide Cron searches found no hidden domain, adapter, feature, fixture,
  or test implementation.
- `src/mocks/scenarioRuntime.ts` already supplies fixed clock, seeded IDs,
  controlled delay, injected errors, reset/step, and operation events.
- MCP Server management is the closest repository-owned revisioned CRUD and
  enable/disable pattern. Memory Organizer is the closest deterministic visible
  schedule projection. Terminal/Background Jobs supply privacy precedents for
  authored command data but are not Cron contracts.

## Public Observable Workflow Research

The approved parent inventory permits reference to public capability names,
entry points, visible inputs/outputs, and visible states while prohibiting copied
implementation or structure.

- Public repository: `https://github.com/Stack-Cairn/LiveAgent`
- Observable Settings paths on the public `main` tree:
  - `crates/agent-gui/src/pages/settings/CronSection.tsx`
  - `crates/agent-gui/src/pages/settings/CronTaskModal.tsx`
- The public form visibly exposes a task name, cron expression, remaining
  executions, description, and bash/http/prompt type selection. Bash exposes a
  script/workdir concept, HTTP exposes request data, and prompt exposes authored
  prompt/workdir concepts.

NonaCode uses those product-level observations only. Its contract names, action
shape, store transactions, state hook, component layout, styling, fixtures, and
tests are independently designed from local project patterns.

## Decisions

1. Cron is a Settings section, matching the observable entry point and avoiding
   an unrelated Tool Dock or Sidebar product category.
2. The schedule input is a standard five-field expression. A proven parser is
   isolated behind a Cron-owned wrapper; no parser or scheduler is hand-written.
3. `remainingRuns` is `number | null`, matching finite/unlimited visible intent.
   N01 does not decrement it because execution belongs to N02.
4. Cron is application-scoped, with optional action workdir fields. Workspace
   changes do not alter catalog membership.
5. Bash script, HTTP request fields, and prompt text are canonical authored task
   configuration, but never runtime event/error/notification payloads.
6. N01 has no run/log/result/failure/handoff placeholders. N02 extends the same
   task identities and revisions after N01 is merged.

## Verification Implications

- Tests must prove all three kinds, finite/unlimited/exhausted states, parser
  validation, deterministic next-run projection, revision/lock/reset behavior,
  private-content non-leakage, and Settings integration.
- Browser evidence must exercise the actual current worktree at 1440x900 and
  1024x768 with geometry, accessible-name, and application-error checks.
- Full gates include hardcoding, both TypeScript projects, full Vitest, production
  build, Mock-backed Tauri debug no-bundle, task validation, and diff hygiene.
