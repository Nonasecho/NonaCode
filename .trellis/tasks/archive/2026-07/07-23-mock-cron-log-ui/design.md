# N02 Technical Design

## 1. Boundaries and ownership

N02 remains a frontend Mock-first feature. `src/domain/cronRun.ts` owns run
unions, bounds, validation, cloning, input factories, deterministic outcome
projection, and handoff receipt types. `src/domain/cronRunPresentation.ts` owns
status, trigger, result, and failure labels. `src/contracts/CronRunService.ts`
defines the typed service boundary. The existing `cronTask.ts` remains the owner
of task identity, task revisions, capabilities, and schedule projection.

`MockCronTaskStore` remains the canonical owner of task state. It gains a run
history state and run transactions so task revision/remaining-run consumption and
run insertion commit atomically. A separate `MockCronRunStore` is intentionally
not introduced: two stores cannot safely coordinate the final finite run or reset
generation. `MockCronRunService` is a sibling service that shares this store with
`MockCronTaskService`.

The service receives the existing `ConversationCatalogService` and
`ChatComposerService` only for Prompt handoff. It does not receive or call the
streaming service.

## 2. Data flow

1. `createAppServices` creates one `MockCronTaskStore`, one task service, and one
   run service. The same runtime, conversation catalog, and chat message store are
   reused for the composition.
2. `CronRunController` validates detached service output and correspondence.
3. `useCronRunState` owns active-scope epochs, selected task/status filter,
   load/error/pending/retry projection, and handoff receipt. It never stores an
   authored script, URL, header, body, Prompt, or working directory in retry state.
4. `CronTaskView` receives both task and run state and renders a bounded timeline
   beneath the selected task. It keeps authored form fields local as N01 does.
5. `AppShell` observes an accepted handoff receipt, refreshes the conversation
   catalog, selects/creates the returned conversation, switches to Workbench, and
   increments the existing transcript refresh version.

## 3. Run transaction model

`CronRunInput` contains only `taskId`, expected catalog/task revisions, and a
`trigger` (`manual` or `retry`) plus an optional original run ID. `beginRun`
validates the current task, rejects disabled/exhausted targets, captures the store
generation and target lock, and returns a transaction. The service logs
`cronRun.run` or `cronRun.retry`, waits through `ScenarioRuntimeLike.delay`, and
checks the injected infrastructure failure hook. Any thrown infrastructure/reset
failure calls `rollback` and leaves both task and history unchanged.

The deterministic outcome projector is action-kind based and never reads an
authored value into its public result:

| Action | Status | Public result/failure |
|---|---|---|
| Bash | `succeeded` | generic completion result with bounded exit/duration fields |
| HTTP | `failed` | `SIMULATED_HTTP_FAILURE`, retryable, no URL/status body leakage |
| Prompt | `succeeded` | accepted-for-handoff result, no assistant execution |

`completeRun` increments the history revision, appends a detached run, and for a
finite task decrements once while advancing that task revision. A transition from
one remaining run to zero also disables the task and clears `nextRunAt`. Unlimited
tasks keep `null`. A committed simulated failure follows exactly the same
consumption rules. Retry is a new transaction linked with `retryOf`; it never
mutates the original record.

History reads return a detached, newest-first snapshot with a global revision and
optional `taskId`/`status` filters. Logs are capped at a small domain constant and
contain only fixed Mock messages plus timestamps/levels. Run result and failure
validation rejects authored payload fields and malformed correspondence.

## 4. Prompt handoff

`MockCronRunService.handoff` accepts a successful Prompt run ID, workspace path,
optional conversation ID, and expected history revision. It verifies the run is
still successful and eligible, then:

1. creates a conversation with the fixed title `Cron Prompt handoff` when the ID is
   null, or selects the supplied conversation;
2. loads Chat Composer configuration for that scope;
3. sends the run's authored Prompt through `ChatComposerService.sendMessage` using
   the configuration's default context;
4. records only returned workspace/conversation/message IDs in a detached handoff
   receipt and marks the run as handed off.

No streaming service is called. Catalog/composer failures leave the run's prior
   status and history intact; errors are mapped to content-free `AppError` values.
   A second handoff of the same run is rejected as a validation conflict.

## 5. UI and compatibility

The existing Settings Cron tab remains the only route. `CronRunView` is kept as a
small presentation section inside `CronTaskView` rather than a new AppView. Run
controls use icon+text buttons with Lucide icons and stable disabled states. A
failed run exposes retry; a successful Prompt run exposes handoff. The timeline
uses local `max-height`/overflow panes and wraps dynamic text so the root layout
does not grow at 1440x900 or 1024x768.

`CronTaskCapabilities.logs`, `.results`, and `.promptHandoff` become `simulated`.
All host/network/model capabilities remain disabled. Existing N01 task mutation
contracts and Settings navigation IDs remain unchanged. `AppServices` adds a
`cronRuns` field; Mock and mixed/Tauri compositions still use Mock services.

## 6. Failure, reset, and rollback

- malformed inputs: no runtime event and no store mutation;
- stale revision, busy target, disabled/exhausted task: content-free validation
  failure and no run record;
- injected service/runtime failure or reset during delay: rollback transaction;
- simulated HTTP action failure: committed failed run and one consumption;
- failed handoff: run remains successful and eligible, with no partial receipt;
- service replacement/navigation: hook increments its epoch, cancels controller
  work, clears incompatible projection, and ignores late completions.

The entire feature can be reverted as Cron domain/store/service/UI/composition
files plus its tests; no migration or persistent data is required.

## 7. Verification mapping

Domain/store/service/controller tests cover every transaction and privacy rule.
Hook/view tests cover active-only loading, filters, retry, handoff, reset, and all
visual states. Composition tests assert a shared store and no streaming call.
Final gates follow the parent continuation: focused Cron suite, hardcoding, both
TypeScript projects, full Vitest, build, Tauri debug no-bundle, task validation,
`git diff --check`, and fresh Chrome geometry checks.
