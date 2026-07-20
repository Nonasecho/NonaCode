# Terminal Sessions and Background Jobs Frontend Contract

## 1. Scope / Trigger

Use this contract whenever frontend code changes workspace-scoped Terminal sessions, Background Jobs, their service ports, deterministic Mock state, controller/hook projection, or the `terminal` / `jobs` Tool Dock surfaces.

T02 is Mock-only and session-only. It never starts, signals, resizes, or reconnects a host process; invokes Tauri; reads or writes the filesystem or Git; uses the network or database; or persists state. Local Tunnel belongs to T03. SSH/SFTP, Gateway, and Remote WebUI are excluded.

## 2. Signatures

```typescript
type ProcessOutputKind = 'system' | 'input' | 'stdout' | 'stderr';
type TerminalSessionStatus = 'running' | 'exited' | 'failed';
type BackgroundJobStatus = 'running' | 'succeeded' | 'failed' | 'stopped';

interface TerminalWorkspaceSnapshot {
  workspacePath: string;
  revision: number;
  capabilities: {
    adapter: 'mock-scenario';
    execution: 'simulated';
    persistence: 'session-only';
    hostExecution: 'disabled';
    scope: 'workspace';
  };
  sessions: TerminalSession[];
}

interface BackgroundJobWorkspaceSnapshot {
  workspacePath: string;
  revision: number;
  capabilities: TerminalWorkspaceSnapshot['capabilities'];
  jobs: BackgroundJob[];
}

interface TerminalService {
  loadSessions(input: LoadTerminalSessionsInput): Promise<TerminalWorkspaceSnapshot>;
  createSession(input: CreateTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
  submitInput(input: SubmitTerminalInputInput): Promise<TerminalWorkspaceSnapshot>;
  resizeSession(input: ResizeTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
  stopSession(input: StopTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
  closeSession(input: CloseTerminalSessionInput): Promise<TerminalWorkspaceSnapshot>;
}

interface BackgroundJobService {
  loadJobs(input: LoadBackgroundJobsInput): Promise<BackgroundJobWorkspaceSnapshot>;
  startJob(input: StartBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot>;
  stopJob(input: StopBackgroundJobInput): Promise<BackgroundJobWorkspaceSnapshot>;
}
```

Every mutation contains a canonical `workspacePath` and positive `expectedRevision`. Entity mutations also contain a stable session/job ID. Authored Terminal input and Job commands are trimmed, non-empty, single-line, and bounded to 512 characters.

## 3. Contracts

### Domain and Canonical Store

`src/domain/terminalJobs.ts` owns all DTOs, bounds, construction helpers, validation, detached cloning, status presentation, and running-job projection. Complete snapshots validate capability literals, workspace scope, positive revisions, unique bounded identities, contiguous output sequence, ordered timestamps, dimensions, capacity, and status/exit metadata consistency.

`MockTerminalJobsStore` is the only canonical state owner. It keys state by canonical workspace path and keeps Terminal and Job revisions independent. A mutation follows validate -> detached clone -> exhaustive transition -> complete validation -> commit -> detached return. Revision mismatch, missing identity, illegal status, invalid dimensions, and capacity failure commit nothing.

Fixtures provide multiple Terminal sessions plus running, succeeded, and failed Jobs for `/mock/workspace`; another workspace starts valid and empty. Terminal recipes are fixture-owned. Unknown input appends a visible Mock diagnostic and remains running. Terminal stop and Job stop use deterministic exit code 130. Creating, submitting, resizing, stopping, closing, or starting never touches a host process.

### Runtime, Service, and Controller

`MockTerminalJobsService` implements the two separate ports over one shared store. `ScenarioRuntime` is the sole clock, ID, delay, injected-error, and event source. Runtime events contain operation names only; authored commands and output/log text must not enter events, generic errors, or notifications.

The service captures store generation before delay. A reset during flight invalidates the operation before commit. Service inputs and complete current results are validated, and all returned values are detached.

`TerminalJobsController` owns four independent epochs: Terminal read, Terminal mutation, Job read, and Job mutation. It validates active scope before a call, drops obsolete success and failure, then validates the complete current-scope result and mutation correspondence. An obsolete Mock operation may complete canonically in its original workspace, but it cannot update the replacement UI.

### Hook and UI Projection

`useTerminalJobsState` is mounted in AppShell above Tool Dock surface selection. Workspace or service replacement clears old visible snapshots, selections, errors, and pending state before independently loading Terminal and Jobs. Selection is retained only while the entity still exists. Terminal and Job pending/error state never locks or clears the other domain.

Authored Terminal input and Job commands remain component-local. Failure preserves the draft for explicit resubmission; only successful acceptance clears it. Content-free stop/close actions are repeated from the latest snapshot rather than retained as authored retry data.

Changing `workspacePath` clears component-local drafts and validation errors before the replacement scope becomes editable. A loaded complete snapshot is required before create/start or entity mutation is enabled. Reads and mutations for the same domain are mutually locked in the UI so an in-flight refresh cannot overwrite a newer mutation projection.

The two Dock surfaces render unavailable, loading, focused read error/retry, valid empty, mutation error/resubmit, every status, and long-content states. Session/job navigation has stable selection semantics, icon-only commands have accessible names and tooltips, forms have labels and pending locks, and transcript/log panes use bounded local overflow.

### Tool Dock Integration

Tool Dock catalog revision 3 appends stable `terminal` and `jobs` surfaces after `pipelines` and `tools`, followed by the T03 `tunnel` surface. All three are default closed. Revision-zero initialization opens only the original T01 defaults, while reconciliation preserves the user's open/order choices and leaves T02/T03 surfaces discoverable through the existing opener.

`RightSidebar` adapts `terminal` and `jobs` to the shared hook state. The Jobs badge is the running count from the current validated workspace snapshot. Dock actions do not mutate Terminal/Job state, and Terminal/Job actions do not cross Pipeline, Files/Git, Chat, Settings, execution coordination, platform, or native boundaries.

## 4. Validation and Error Matrix

| Condition | Result |
|---|---|
| Empty/untrimmed/oversized workspace, ID, input, or command | `VALIDATION_ERROR`; no service/store mutation |
| Multiline authored command or output/log line | `VALIDATION_ERROR`; no mutation |
| Duplicate ID, non-contiguous sequence, unordered time, invalid dimensions/capability/status/exit metadata | Complete snapshot/state rejection |
| Stale optimistic revision, missing entity, or mutation on a non-running entity | Atomic failure; prior snapshot remains canonical |
| Unknown Terminal input | Append input plus Mock stderr diagnostic; session remains running |
| Terminal or Job stop | Exit/stopped metadata uses current runtime time and code 130 |
| Runtime reset during delay | Generation mismatch rejects before canonical commit |
| Workspace/service replacement during a request | Clear old projection and ignore obsolete success/failure |
| Authored submit/start failure | Keep component draft and expose explicit resubmit |
| Missing/unavailable workspace | Render unavailable state and make no service call |

## 5. Good / Base / Bad Cases

- Good: mutate Terminal in one workspace, switch to an empty workspace, return, and recover the first workspace's detached session-memory state without changing the Job revision.
- Good: start and stop a simulated Job, show code 130, update the running badge, and record operation names without recording the command.
- Base: show a valid empty surface, create the first session/job, close the final Terminal session, and select a stable fallback after closing another session.
- Bad: call a shell/PTY/process/Tauri API, persist state, put command recipes in JSX, share one optimistic revision, log authored content, or retain an old workspace snapshot after replacement.

## 6. Tests Required

- Domain/store/service: complete invalid-shape matrix, detached values, workspace isolation, independent revisions, every mutation, stale/illegal inputs, deterministic IDs/time/output, runtime event privacy, reset during delay, and atomic failures.
- Controller/hook: four-epoch independence, workspace/service replacement, obsolete success/failure suppression, canonical restoration, selection reconciliation, focused retries, and independent pending/error state.
- Components: loading/error/retry/empty/unavailable, create/start/select, known and unknown output, resize bounds, every status, stop code 130, close fallback, authored failure/resubmit, accessible controls, and long local overflow.
- Dock/AppShell: revision-3 catalog (including the T02 revision-2 migration), stable IDs/icons/kinds, default-closed migration, opener access, running badge, T01 preservation, and no unrelated service calls.
- Gates: focused Vitest, `pnpm check:hardcoding`, full Vitest, `pnpm build`, `git diff --check`, task validation, Mock-backed Tauri debug build, and current-worktree browser checks at 1440x900 and 1024x768.

## 7. Wrong vs Correct

Wrong: expose authored content to the runtime event log and allow a mutation before a complete scope snapshot exists.

```typescript
runtime.logEvent(`background-jobs.start:${input.command}`);
const canStart = workspaceAvailable && mutationPending === null;
```

Correct: record only the typed operation and require the current read boundary to be settled.

```typescript
runtime.logEvent('background-jobs.start-job');
const canStart = Boolean(
  workspaceAvailable && jobsSnapshot && !jobsLoading && mutationPending === null,
);
```
