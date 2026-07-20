# Mock Terminal Sessions and Background Jobs

## Goal

Deliver two workspace-scoped, deterministic Mock product surfaces inside the existing capability-driven Tool Dock: multiple Terminal sessions and Background Jobs. Users can inspect and manipulate realistic session/job state while the product states clearly that no host command or process is executed.

## Background

- Roadmap task T02 depends on T01 and W01. T01 commit `9eb50fa9513af6faab774d592209dc1298bc8fe9` and W01 commit `3a9d7f0` are both ancestors of the current `master`.
- T01 owns generic Dock tabs, open/close/reorder/collapse/resize behavior. It intentionally registered only `pipelines` and `tools`, leaving Terminal and Background Jobs to T02.
- The approved capability inventory requires multiple Terminal sessions, input/output, resize, exit state, and Background Job list/log/status/stop behavior behind replaceable typed contracts.
- This roadmap remains Mock-first. New Rust commands, PTY/process execution, persistence, and real remote behavior are deferred or excluded.

## Requirements

### R1. Typed replaceable boundaries

- Add UI-facing camelCase Terminal and Background Job domain models with explicit workspace scope, stable IDs, revisions, statuses, output/log sequence, timestamps, dimensions, and exit metadata.
- Expose separate `TerminalService` and `BackgroundJobService` ports. One Mock implementation may share a canonical store, but React must depend only on the ports and domain models.
- Validate every service input and complete returned snapshot at runtime. Mock fixtures, stores, services, and controllers return detached values.
- Capabilities explicitly identify `mock-scenario` and `simulated` behavior so a later native adapter can replace either port without changing the UI.

### R2. Deterministic Terminal sessions

- Keep Terminal state isolated by canonical non-empty workspace path with an independent optimistic revision.
- Support listing multiple sessions, creating a session, selecting it, submitting bounded non-empty input, resizing rows/columns, stopping a running session, and closing a session.
- A session exposes ordered `system | input | stdout | stderr` lines, `running | exited | failed` status, current dimensions, creation/update/exit timestamps, and nullable exit code.
- Fixture-owned command recipes produce deterministic output and optional exit state. Unknown input receives a visible Mock diagnostic. No input invokes a shell, PTY, Tauri command, child process, filesystem, Git, or network operation.
- Creating or stopping a session adds a typed system line. Stop exits with deterministic code 130. Input and mutations on a non-running or stale session fail atomically.

### R3. Deterministic Background Jobs

- Keep Background Job state isolated by workspace with a revision independent from Terminal state.
- Support listing jobs, selecting a job, starting a bounded command as a simulated running job, inspecting ordered logs/status/exit metadata, and stopping a running job.
- Statuses are `running | succeeded | failed | stopped`. Fixtures cover running, successful, and failed history; stop transitions a running job to `stopped` with deterministic code 130.
- Job creation and stop never create or signal a host process. Runtime events and errors contain operation names only, not authored command text or logs.

### R4. Tool Dock integration

- Advance the capability catalog monotonically and register stable `terminal` and `jobs` surface IDs/icons/kinds after `pipelines` and `tools`.
- Both T02 surfaces default closed. Existing T01 users keep their open/order choices, while the Dock opener exposes the new surfaces without forcing them open during reconciliation.
- Preserve all T01 Pipeline and Tools behavior. The Jobs badge reflects the current workspace's running-job count.
- Do not add a Local Tunnel placeholder. T03 remains separate; SSH/SFTP, Gateway, and Remote WebUI remain permanently excluded.

### R5. Scope, races, and recovery

- A shared session-memory Mock store is canonical; Terminal and Job revisions/mutations do not change each other.
- Services use `ScenarioRuntime` clock, IDs, delay, error injection, and event log. No wall-clock time, random ID, or unmanaged delay appears in Mock code.
- A feature controller owns independent Terminal read/mutation and Job read/mutation epochs. Workspace/service replacement clears visible old scope and drops late success/failure without undoing canonical old-scope completion.
- Loading failures expose focused retry. Failed authored Terminal input or Job start remains locally editable for explicit resubmission; content-free stop/close actions can be repeated safely from current state.
- Workspace changes preserve each workspace's canonical session-memory state but never leak sessions, jobs, selections, errors, or pending state between workspaces.

### R6. Operational Dock UI

- Terminal provides compact session navigation, create/close controls, status/dimensions, a locally scrollable transcript, bounded rows/columns controls, and an input form disabled outside running state.
- Background Jobs provides a start form, status-oriented job list, selected job metadata/logs, refresh, and a stop command only for running jobs.
- Both surfaces visibly state Mock/session-only/no-host-execution semantics and render loading, valid empty, error/retry, mutation error/resubmit, long-content, and unavailable-workspace states.
- Icon-only commands use lucide icons with accessible names/tooltips. Nested navigation uses appropriate tabs/list selection semantics; forms have labels, validation messages, and pending locks.
- At 1440x900 and 1024x768, content stays within the 320-560 px Dock, scrolls locally, and causes no document/root overflow or Header/Sidebar overlap.

### R7. Scope and quality gates

- Add an English executable Terminal/Jobs frontend contract and update only directly affected frontend specs.
- Add no package dependency, Tauri/Rust/IPC/database/schema code, persistence, native PTY/process code, filesystem/Git mutation, network call, or global state library.
- Keep the hardcoding guard at zero new and zero stale findings.

## Acceptance Criteria

- [ ] Domain/store/service/controller tests cover complete validation, detached values, workspace isolation, optimistic revisions, independent Terminal/Job revisions, every mutation, invalid/stale inputs, deterministic IDs/time/output, reset during delay, and late-result suppression.
- [ ] Terminal component tests cover loading/error/retry/empty, create/select/input/output, unknown command, resize bounds, stop/exit, close fallback, authored failure/resubmit, long output, and accessible interaction.
- [ ] Background Job component tests cover loading/error/retry/empty, start/select/logs, every fixture status, running count, stop, authored failure/resubmit, long content, and accessible interaction.
- [ ] Capability/Dock tests prove catalog revision monotonicity, stable T02 IDs/icons/kinds, default-closed reconciliation, opener access, badges, and unchanged T01 surfaces/actions.
- [ ] AppShell/composition tests prove workspace replacement isolation, service replacement races, session state restoration, and no calls across Pipeline, Files/Git, Chat, Settings, execution coordination, platform, or native boundaries.
- [ ] Current-worktree browser checks at 1440x900 and 1024x768 exercise both surfaces and assert zero root overflow/overlap.
- [ ] Focused tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, and Mock-backed Tauri debug build all pass.
- [ ] The branch contains exactly one final T02 feature commit, is ff-only merged to `master`, passes post-merge regression, is archived with the feature hash, and records the journal separately.

## Out of Scope

- Real shell parsing, PTY allocation, terminal emulation, ANSI escape rendering, process spawn/signals, environment mutation, or host resize.
- Persistent terminal history, process recovery after app restart, durable layout/preferences, or native notifications.
- Local Tunnel creation/status/stop (T03).
- SSH/SFTP, remote workspace, Gateway, Remote WebUI, synchronization, or reconnect.
- Background Job scheduling/Cron, automatic progress polling, prompt handoff, Agent/Pipeline execution, or tool approval.

## Delivery

- Roadmap ID: T02.
- Branch: `feat/mock-terminal-jobs-ui`.
- Final feature commit: `feat(frontend): add mock terminal and background jobs` with trailer `Task-Id: T02`.
