# S02 Technical Design

## 1. Boundaries and ownership

`src/domain/systemTools.ts` owns the system-tool and Hook DTOs, exhaustive
permission/enabled mutations, bounds, cloning, validation, capability copy, and
presentation labels. `SystemToolSettingsService` and `HookService` are
replaceable domain-only ports.

`MockSystemToolsStore` is the single application-scoped session-memory owner.
It keeps independent system-tool and Hook snapshots/revisions and applies
atomic optimistic transactions. `MockSystemToolSettingsService` and
`MockHookService` share the store and `ScenarioRuntime`; neither invokes a
platform port or owns React state.

`SystemToolsController` validates complete service results and owns independent
epochs for system-tool read, system-tool mutation, Hook read, and Hook
mutation. `useSystemToolsState` owns AppShell-mounted projection, cancellation,
safe retry descriptors, and feedback. `SystemToolsView` owns only its local
sub-tab and presentation state.

## 2. Data flow

```text
ScenarioRuntime
  -> MockSystemToolsStore
      -> MockSystemToolSettingsService / MockHookService
          -> SystemToolsController
              -> useSystemToolsState
                  -> AppShell + SystemToolsView
```

The system-tool snapshot and Hook snapshot are independent domains. A policy
change is a session configuration projection only; it is not connected to the
C06 approval controller or any executor. A Hook toggle is descriptive state and
does not register or run a callback.

## 3. Domain and transaction model

System-tool IDs and Hook IDs are closed unions. Each snapshot has a positive
revision, complete entries, exact capabilities, and detached nested arrays.
Permission mutations accept one stable tool ID, one permission, and the current
expected revision. Hook mutations accept one stable Hook ID and an enabled
boolean. Reset mutations restore fixture defaults in one revision transaction.

The store validates before runtime logging/delay, checks the expected revision,
clones the relevant domain, applies one exhaustive mutation, bumps only that
domain revision, revalidates, and commits. An injected failure leaves both
canonical domains untouched. Events contain operation names only; no authored
value or fixture payload is retained in retry/error state.

## 4. Controller, hook, and replacement behavior

The controller rejects malformed or mismatched snapshots as `IPC_ERROR` and
suppresses obsolete completions by epoch. The hook exposes independent loading,
retained-data error, mutation pending, feedback, and exact retry state for each
domain. A same-domain read/action is locked; a system-tool failure never disables
Hook controls and vice versa.

Leaving `settings/tools` cancels visible callbacks but preserves detached
canonical session state. Replacing either service identity clears both domains,
invalidates every epoch, resets local sub-tab/feedback/retry state, and starts
fresh independent loads. A retry is valid only while its service identity and
captured revision still correspond.

## 5. Settings/AppShell integration

`settingsNavigation.ts` appends stable section ID `tools`. `SettingsSectionTabs`
adds a Lucide tool/settings tab and keeps roving keyboard behavior. AppShell
creates the controller/hook from `services.systemToolSettings` and
`services.hooks`, cancels the section when navigating away, lazily loads it only
while `activeView === 'settings' && settingsSection === 'tools'`, and renders a
bounded hidden/inactive panel. Existing App Settings remains the preceding
section and all unrelated navigation is untouched.

## 6. Failure and reset behavior

- malformed input or stale revision: `VALIDATION_ERROR`, no commit;
- injected runtime failure: canonical state unchanged, retained data stays
  visible, and a content-free revision-bound retry is offered;
- reset confirmation cancellation: no service call or revision change;
- service/view replacement: old projection and transient state clear, epochs
  cancel, and late results are ignored;
- policy changes never alter C06 tool-call snapshots, pending decisions, or
  Composer/queue state.

## 7. Verification mapping

Domain/fixture/store tests cover bounds, detached clones, permissions, Hook
transitions, independent revisions, reset, privacy, delay, and error rollback.
Service/controller tests cover result validation, correspondence, epochs,
pending locks, retained errors, safe retry, cancellation, replacement, and
operation-name-only events. Hook/view/AppShell tests cover every control,
sub-tab, reset cancellation, active-only loads, marker, navigation preservation,
and unrelated-domain non-interference. Browser checks exercise both sub-tabs,
all mutation types, exact viewports, and zero geometry/application errors.
