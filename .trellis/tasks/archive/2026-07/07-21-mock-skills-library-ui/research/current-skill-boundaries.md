# Current Skill Boundaries Before K01

## Authoritative Scope

- `mock-first-task-roadmap.md` defines K01 as Skill library, enablement, preview,
  import, and status on `feat/mock-skills-library-ui` with F03/F06 dependencies.
- K02 owns all ClawHub search/detail/install/update/conflict work.
- K03 owns creation, active validation, packaging, and Stage binding.
- `liveagent-capability-inventory.md` requires a NonaCode-owned typed domain,
  deterministic Mock adapter/fixture, replaceable UI, component/service tests,
  and no copied source, structure, style, or assets.
- The parent PRD defers real SkillsManager/ClawHub installation and all new Rust,
  database, and backend capability.

## Current Product Surface

- `src/components/Sidebar.tsx` already exposes one `skills` AppView in expanded
  and collapsed navigation.
- `src/app/AppShell.tsx` defines `AppView` with `skills`, but routes it to a local
  `PlaceholderView` showing `Skills` and `即将上线`.
- `src/app/AppShell.test.tsx` has placeholder/navigation assertions that must be
  replaced with real surface and restoration coverage.
- No Skill domain, service contract, fixture, store, controller, hook, or view
  exists under `src/`.
- Chat context and composer mention Skills only as a deferred injection source or
  `$` reference hint. K01 must not change those separate domains.

## Reusable Local Patterns

- M01/M02 establish the current feature stack: domain validation and cloning,
  typed service port, fixture factory, canonical Mock store, runtime-backed Mock
  service, controller epochs/correspondence checks, AppShell-scoped hook, feature
  view, service composition, and focused tests.
- `ScenarioRuntime` is the required source for delay, failure, clock, IDs, reset,
  and operation-only events.
- `PlatformPort.directory.pickDirectory` is the approved UI boundary for local
  directory selection. K01 can select an import source through this port but
  must not inspect or mutate it.
- `createAppServices` supports fresh isolated compositions and runtime-mode
  selection. K01 remains Mock-backed in Mock, Tauri, and mixed configurations
  until a real adapter is approved.

## Planning Consequences

- Preserve the existing AppView and Sidebar; replace only the placeholder.
- Keep K01 canonical state application-scoped and session-only.
- Model stored health/status separately from K03 active validation.
- Model import as a deterministic candidate transaction whose selected path is
  transient, never canonical or echoed.
- Keep catalog revision separate from per-Skill enablement revision so unrelated
  target operations do not invalidate one another.
- Validate empty/loading/error/retry/race states and responsive containment at
  the same quality bar used by M01/M02.
