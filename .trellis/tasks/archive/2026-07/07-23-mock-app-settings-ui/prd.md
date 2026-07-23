# Mock App Settings and Updates

## Goal

Deliver the S01 application-settings surface named by the approved 43-task
roadmap: theme, language, general preferences, about/version information, and a
deterministic Mock update check/download flow. The surface remains session-only
and replaceable; it must not claim to change the host operating system, contact
an update server, install an application, or persist configuration.

## Background

- The roadmap lists S01 as Mock 主题、语言、通用设置、关于与应用更新,
  dependent on F05 and F06, with final commit
  feat(frontend): add mock app settings and updates.
- The public capability inventory names AppSettingsApi and UpdateApi as the
  source capability, while the current Settings shell has Provider, Agent,
  Stage, Execution, and Cron sections.
- F05 provides deterministic ScenarioRuntime and F06 owns the capability-driven
  AppShell/navigation boundary. S01 must consume those seams rather than adding
  a second global store or a direct browser/Tauri adapter.

## Requirements

### S01-R1: Typed application settings contract

Add a camelCase domain contract for:

- system | light | dark theme preference, with a deterministic effective
  theme projection;
- zh-CN | en-US language preference;
- bounded general preferences for startup restore, desktop notifications, and
  close confirmation;
- immutable about metadata (product name, current version, channel, build,
  license, and Mock/session-only capability copy).

Every snapshot is complete, detached, revisioned, and validated. Mutations are
exhaustive and optimistic-revision based; invalid or stale mutations leave the
canonical snapshot unchanged.

### S01-R2: Deterministic update contract

Add a separate AppUpdateService port over the same Mock store. It exposes a
complete update snapshot and explicit checkForUpdates and downloadUpdate
commands. The fixture deterministically starts with an available Mock release,
uses ScenarioRuntime for clock/delay/error injection, and transitions through
check/download without network, filesystem, process, Tauri, or install work.
Update events contain operation names only. Download progress/results contain
bounded release metadata and never authored payloads.

### S01-R3: Settings UI

Add an 应用 Settings tab while retaining the existing Header/workspace shell.
The view must expose:

- theme selection with visible active/effective state;
- language selection;
- general preference toggles;
- about/version metadata and an explicit Mock boundary;
- update status, refresh/check, download, success, loading, empty/up-to-date,
  retained-data error, retry, and unavailable/failed states.

All controls use typed callbacks, Lucide icons, accessible names, stable pending
locks, and bounded local overflow. Long metadata and errors must wrap at 1440x900
and 1024x768 without root horizontal overflow or overlap.

### S01-R4: State and lifecycle boundaries

Use controller/hook/view separation. AppShell mounts the hook once, activates
visible reads only for settings/app, cancels visible work on tab/view/service
replacement, suppresses stale completions, and preserves canonical session
settings while temporarily navigating away. Failed authored settings mutations
retain only a content-free revision-bound retry descriptor. No notification or
generic error may contain a secret, raw update payload, or arbitrary fixture
object.

Changing the accepted theme updates the document root data-app-theme and
color-scheme through a small UI effect. It must not introduce a theme library,
persist a preference, or mutate unrelated feature state. Language is a typed
session preference; full product translation is out of scope.

### S01-R5: Composition and compatibility

createAppServices creates one MockAppSettingsStore, one settings service,
and one update service sharing the existing ScenarioRuntime. Mock and Tauri
runtime configurations continue to expose the same ports; no new Rust command
or IPC DTO is added. Existing Settings sections and Composer/Workspace/Pipeline
behavior remain unchanged.

## Out of Scope

- OS theme synchronization, system locale detection, native startup/notification
  changes, keychain/config-file/database writes, network update manifests,
  cryptographic verification, package installation, restart, rollback, or
  background timers.
- Translating every existing product label, redesigning AppShell, adding a new
  top-level AppView, or implementing S02 System Tools/Hooks.

## Acceptance Criteria

- [ ] Domain, fixture, store, service, controller, hook, and view contracts
  validate complete detached snapshots, bounds, revisions, update transitions,
  and capability literals.
- [ ] Theme, language, and general mutations commit atomically; stale/error
  cases preserve state and expose a safe explicit retry.
- [ ] Mock update check/download scenarios are deterministic, operation events
  are content-free, and no network/Tauri/timer/install call occurs.
- [ ] AppShell exposes the new Settings tab and keeps existing sections and
  navigation stable; accepted theme changes update the root theme marker.
- [ ] UI covers loading, empty/up-to-date, available, downloading/ready,
  failure/retry, disabled/pending, and service-replacement/late-result states.
- [ ] Focused tests, hardcoding guard, both TypeScript checks, full Vitest,
  production build, Mock-backed Tauri debug no-bundle, task validation, browser
  geometry checks, and git diff --check pass.
