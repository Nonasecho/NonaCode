# S01 Technical Design

## 1. Boundaries and ownership

src/domain/appSettings.ts owns application settings, general preference,
about, update, validation, cloning, presentation labels, mutation factories,
and safe retry projections. src/contracts/AppSettingsService.ts and
src/contracts/AppUpdateService.ts are replaceable domain-only ports.

MockAppSettingsStore is the one canonical session-memory owner for the
settings snapshot and update snapshot. MockAppSettingsService owns settings
reads/mutations; MockAppUpdateService owns update reads/check/download. Both
share the same ScenarioRuntime and store so reset, revision, and delayed
operations are deterministic and isolated.

AppSettingsController validates all service results and owns independent
epochs for settings reads, settings mutations, update reads, update checks, and
downloads. useAppSettingsState owns the AppShell-mounted projection and
content-free pending/error/retry state. AppSettingsView owns only tab-local
selection and form presentation.

## 2. Data flow

~~~text
ScenarioRuntime
  -> MockAppSettingsStore
      -> MockAppSettingsService / MockAppUpdateService
          -> AppSettingsController
              -> useAppSettingsState
                  -> AppShell + AppSettingsView
~~~

The settings snapshot contains the effective theme resolved from the preference
using a fixed Mock system theme (light). The UI effect applies only the
validated effective value to document.documentElement.dataset.appTheme and
document.documentElement.style.colorScheme.

## 3. Settings transaction model

Every mutation carries expectedRevision. The store validates the complete
current snapshot, applies one exhaustive mutation to a detached copy, bumps the
revision once, revalidates, and commits atomically. The safe retry projection
contains only the mutation kind, value, and expected revision; no generic
payload or fixture object is retained.

The general preference variants are explicit (set-restore-last-session,
set-desktop-notifications, set-confirm-before-quit) so future additions
cannot silently bypass validation. About metadata is immutable and copied into
every complete snapshot.

## 4. Update transaction model

The fixture starts at 0.1.0 with a deterministic 0.2.0 Mock release. A
check validates the current update revision, delays through the runtime,
optionally throws an injected appUpdate.check error, then commits
available or up-to-date with a bounded timestamp. Download accepts only an
available release, delays through the runtime, optionally throws
appUpdate.download, then commits ready with bounded progress and timestamp.
No operation starts until the prior command completes; no background timer is
registered. An explicit refresh reloads the detached snapshot.

## 5. UI and AppShell integration

SettingsSectionTabs adds the stable app section at the end of the canonical
order and preserves roving keyboard behavior. AppShell:

1. creates controllers/hooks from services.appSettings and
   services.appUpdates;
2. cancels the active settings section when switching away;
3. loads the App snapshot only when activeView is settings and
   settingsSection is app;
4. renders the mounted view with a bounded flex/hidden tabpanel;
5. applies the validated theme marker through an effect.

No AppShell notification includes raw update notes or authored settings values;
the view receives typed, bounded data and displays a scoped error string.

## 6. Failure and reset behavior

- malformed input or stale revision: VALIDATION_ERROR, no commit;
- injected runtime failure: canonical snapshots unchanged, current UI keeps
  data and exposes a retryable content-free operation;
- service/view replacement: controller epochs are cancelled, old projection and
  retry state are cleared, and late results are ignored;
- navigation away: visible reads are cancelled while canonical session state
  remains available for the next explicit App-tab refresh.

## 7. Verification mapping

Domain/fixture/store tests cover bounds, detached clones, atomic revision and
update transition invariants. Service/controller tests cover delay/error
injection, event privacy, stale epochs, and result validation. Hook/view tests
cover each control, pending/error/retry state, active theme marker, and bounded
tabpanel. AppShell tests cover lazy loading, navigation cancellation, shared
service composition, and preservation of unrelated settings sections.
