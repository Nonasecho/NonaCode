# Application Settings and Update Contract

## Scenario: Mock application settings and update flow

### 1. Scope / Trigger

- Trigger: S01 adds an application-scoped contract spanning domain validation,
  two replaceable service ports, one canonical Mock store, controller/hook state,
  Settings navigation, and document theme/language projection.
- The surface is session-only and always Mock-backed in both browser and Tauri
  composition. It must not access OS settings, locale APIs, notifications,
  network, filesystem, persistence, an installer, restart, or background timers.
- The stable Settings section ID is `app`; its panel ID is
  `settings-panel-app` and its current-worktree marker is
  `data-testid="app-settings-view" data-app-settings-version="s01"`.

### 2. Signatures

```typescript
interface AppSettingsService {
  loadSettings(): Promise<AppSettingsSnapshot>;
  mutateSettings(input: AppSettingsMutationInput): Promise<AppSettingsSnapshot>;
}

interface AppUpdateService {
  loadUpdate(): Promise<AppUpdateSnapshot>;
  checkForUpdates(input: { expectedRevision: number }): Promise<AppUpdateSnapshot>;
  downloadUpdate(input: { expectedRevision: number }): Promise<AppUpdateSnapshot>;
}
```

`AppSettingsMutationInput` is an exhaustive discriminated union:

```typescript
type AppSettingsMutationInput =
  | { action: 'set-theme'; theme: 'system' | 'light' | 'dark'; expectedRevision: number }
  | { action: 'set-language'; language: 'zh-CN' | 'en-US'; expectedRevision: number }
  | { action: 'set-restore-last-session'; enabled: boolean; expectedRevision: number }
  | { action: 'set-desktop-notifications'; enabled: boolean; expectedRevision: number }
  | { action: 'set-confirm-before-quit'; enabled: boolean; expectedRevision: number };
```

### 3. Contracts

- `AppSettingsSnapshot` is complete and detached. It has a positive `revision`,
  exact `theme | language | general | about` fields, and exact simulated
  capabilities for `theme`, `language`, `general`, and `about`.
- `effectiveTheme` is always `resolveAppTheme(theme)`. The deterministic Mock
  system theme is `light`; S01 does not inspect `prefers-color-scheme`.
- `about` contains bounded product name, display version, release
  channel, build, license, and explicit Mock/session-only boundary copy. It is
  immutable through the service contract.
- `AppUpdateSnapshot` has an independent positive revision and exact simulated
  `check` and `download` capabilities. It contains current/latest versions,
  `available | up-to-date | ready`, nullable bounded release metadata, canonical
  ISO timestamps, and integer progress in `0..100`.
- `available` requires a higher latest version, release metadata, progress `0`,
  and no download timestamp. `up-to-date` requires no release, progress `0`, and
  no download timestamp. `ready` requires a higher latest version, matching
  release metadata, progress `100`, and a download timestamp.
- `createAppServices` constructs exactly one `MockAppSettingsStore`; the settings
  and update services share it and the existing `ScenarioRuntime`. Settings and
  update revisions remain independent.
- Runtime events contain operation names only:
  `appSettings.load`, `appSettings.mutate`, `appUpdate.load`, `appUpdate.check`,
  and `appUpdate.download`.
- An accepted theme writes only `document.documentElement.dataset.appTheme` and
  inline `colorScheme`. An accepted language writes only the root `lang` value.
  Clearing an incompatible service projection restores the document defaults.

### 4. Validation & Error Matrix

| Condition | Required result |
|---|---|
| Malformed input or non-positive revision | `VALIDATION_ERROR` before runtime logging/delay; canonical state unchanged |
| Stale optimistic revision | `VALIDATION_ERROR`; canonical state unchanged |
| Injected runtime failure | Canonical state unchanged; UI uses bounded fallback copy and a content-free revision-bound retry |
| Malformed service snapshot/result revision | Controller throws `IPC_ERROR`; React never receives the value |
| Settings read fails while update read succeeds | Settings error/retry is visible; update status/actions remain usable |
| Same-domain read or mutation/action is pending | The conflicting operation returns `false` and makes no service call |
| Settings tab/view becomes inactive | Visible epochs and transient pending/error/retry state are cancelled; canonical store state remains |
| Settings/update service identity changes | Both old projections clear immediately; stale completions are ignored; replacement loads independently |
| Download requested outside `available` | `VALIDATION_ERROR`; update snapshot is unchanged |

### 5. Good / Base / Bad Cases

- Good: load both domains, change theme/language/general settings one revision at
  a time, check the deterministic release, download it to `ready`, navigate to
  another Settings section, and return to the same canonical session state.
- Base: `system` resolves to light, language is `zh-CN`, general preferences come
  from the fixture, and update `0.2.0` is available over current `0.1.0`.
- Bad: return `ready` with progress below `100`, no `downloadedAt`, a malformed
  timestamp, mismatched release version, or current version not below latest;
  validation must reject it before projection.
- Bad: retry a stale authored mutation after another snapshot revision commits;
  the retry descriptor must clear instead of replaying the old value.

### 6. Tests Required

- Domain/fixture: exact capabilities, complete nested clones, theme resolution,
  bounded metadata, canonical timestamps, and every update status invariant.
- Store/services: detached reads, atomic optimistic revisions, independent
  settings/update revisions, check/download transitions, reset, injected-error
  rollback, and operation-name-only event logs.
- Controller/hook: malformed output rejection, result revision correspondence,
  independent reads, same-domain pending locks, safe retry, cancellation,
  service replacement, retained-data errors, and late success/failure suppression.
- View/AppShell: every typed control, loading/retained error/retry, available and
  ready update states, `app` tab keyboard order, lazy loading, root theme/language
  projection, and preservation of unrelated Settings/Workbench state.
- Final browser checks: exact 1440x900 and 1024x768 viewports, S01 marker,
  keyboard entry, dark palette across App and Cron, language/general mutations,
  update check/download, zero root horizontal overflow, overlap, unnamed control,
  overflowing button, console/page/request, and non-favicon HTTP errors.

### 7. Wrong vs Correct

#### Wrong

```typescript
// Allows a retained read retry to race a mutation and can project an old revision.
async function refreshSettings() {
  return controller.loadSettings();
}
```

#### Correct

```typescript
async function refreshSettings(): Promise<boolean> {
  if (!activeRef.current || settingsMutationTokenRef.current || settingsLoadTokenRef.current) {
    return false;
  }
  // Start one tokened read; validate its epoch before committing the detached snapshot.
  return true;
}
```

The same mutual exclusion applies between update reads and update check/download
actions. Settings and update remain independent from each other, so a failure or
pending operation in one domain must not disable the other domain.
