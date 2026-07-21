# Mock MCP Server 管理、启停、测试、诊断与工具列表

## Goal

Deliver an original, replaceable Mock MCP Server management surface inside the
existing MCP application view. Users must be able to manage Server
configurations, control their simulated lifecycle, inspect deterministic health
and diagnostic results, restart them, and browse validated `tools/list`
definitions without any real network, process, filesystem, Tauri, or backend
operation.

## Background and Confirmed Facts

- The approved M02 roadmap scope is Server CRUD, enable/disable, testing,
  diagnostics, restart, and `tools/list`; M01 and C06 are complete dependencies.
- M01 owns Hub catalog discovery and the session-local
  `available -> installing -> installed` transition. An installed Hub entry has
  no Server ID, configuration, lifecycle, diagnostics, or tools projection.
- MCP is one application-scoped Sidebar view. M02 should extend that product
  area rather than add a Tool Dock surface or a second top-level capability.
- C06 chat tool calls are execution/approval/result activity owned by an
  assistant message. M02 `tools/list` is discovery metadata owned by an MCP
  Server and must not create chat tool calls, approvals, transcript rows, or
  queue activity.
- The feature remains deterministic, Mock-first, session-only, and replaceable.
  `ScenarioRuntime` is the only source of IDs, timestamps, delay, injected
  failure, reset generation, and operation events.
- `T04`, `R01`, and `R02` remain excluded. M02 must add no SSH/SFTP, Gateway,
  Remote WebUI, remote workspace, or reconnect placeholder.

## Requirements

### R1. Typed Boundary and Canonical State

- Add a framework-independent MCP Server domain, a typed service port, fixture
  factory, canonical Mock store/service, controller, AppShell-scoped hook, and
  management view.
- Server state is application-scoped and session-only. Every composition owns
  one fresh Hub store and one independent Server store; the Server store receives
  only a detached current-read callback for installed-source validation. Mock,
  Tauri, and mixed runtime configurations use the Mock boundary until a real
  adapter is explicitly approved.
- State and responses have explicit revisions, stable IDs, bounded text and
  collections, exhaustive statuses, detached nested values, and atomic
  validation before commit.

### R2. Server Inventory and CRUD

- Render deterministic fixture Servers plus an explicit valid empty state.
- Support creating, selecting, editing, and deleting a Server configuration.
  Create/edit forms retain authored input after validation or service failure
  and clear only after an accepted canonical result.
- The authoring form supports three explicit profiles: `stdio` (command,
  arguments, optional working directory, environment entries),
  `streamable-http` (URL and header entries), and legacy `sse` (URL and header
  entries). Transport-specific fields form a discriminated union and never
  coexist in one canonical configuration.
- Sensitive environment/header values are transient mutation input only.
  Canonical snapshots expose entry names plus status-only metadata; secret
  values, suffixes, digests, or masked derivatives never enter returned state,
  runtime events, errors, notifications, generic retry, DOM text after success,
  or persisted files.
- A Server may optionally reference one installed M01 catalog entry by stable
  entry ID. The Hub installation record remains independent and is never
  mutated by Server CRUD.
- An installed Hub card exposes `Configure Server`, which switches to the
  Server surface with the source entry preselected but does not submit or
  auto-create a Server. Available or transiently installing entries never expose
  this action, and mutation-time validation rejects a source that is no longer
  installed or has no installation timestamp.
- Unknown IDs, duplicate names where disallowed, stale revisions, illegal
  status changes, and malformed configuration fail atomically.

### R3. Lifecycle Controls

- Support explicit enable, disable, and restart actions with observable pending
  state and typed success/failure feedback.
- Lifecycle legality is domain-owned. A disabled Server cannot restart or
  expose `tools/list` until enabled and running. Connection test and diagnostics
  remain available while disabled so a configuration can be checked before
  enablement.
- Create produces a disabled Server. Configuration edit and delete require a
  disabled Server; restart requires a running Server.
- Operations are isolated per Server: one Server's pending/failure state must
  not lock unrelated Servers. A second operation on the same Server is rejected
  without canonical mutation.
- Delete participates in the same target lock as update/lifecycle/test/
  diagnostics, so it cannot remove a Server while another operation for that
  Server is in flight.
- Reset, deletion, selection change, navigation, or service replacement must
  suppress obsolete completion and prevent delayed work from committing into
  replacement state.

### R4. Connection Test and Diagnostics

- A connection test is a deterministic Mock operation with an observable
  pending state and a typed receipt. Business-level healthy/unhealthy outcomes
  are data; injected runtime/service failures remain retryable errors.
- Diagnostics expose bounded, fixture-backed checks with stable IDs, severity,
  summary, detail, and runtime timestamps. They contain no live host data,
  secrets, raw environment values, or invented network telemetry.
- The latest accepted test/diagnostic result is retained per Server until a
  lifecycle/configuration change invalidates it according to the domain rules.

### R5. Restart and `tools/list`

- Restart is a real simulated lifecycle transition, not an alias for refresh.
  Success advances canonical state exactly once; current failure leaves a valid
  retryable Server state.
- `tools/list` returns a bounded complete snapshot of validated tool definitions
  for the selected enabled Server. Tool IDs/names/order are stable and unique;
  descriptions and input schemas are detached fixture data.
- Tool discovery never invokes a tool and never mutates C06 chat state. Stale or
  non-corresponding Server/tool results are rejected as boundary errors.

### R6. Product Surface and Interaction States

- Keep MCP as one Sidebar AppView and provide clear local navigation between
  Hub discovery and Server management while preserving each surface's session
  state across temporary navigation.
- Cover loading, empty, success, no-data and retained-data error/retry, selected
  Server replacement, create/edit validation, delete confirmation, operation
  pending/failure/retry/success, no tools, discovered tools, and long content.
- Controls require accessible names, labels, focus behavior, keyboard
  submission/cancel paths, live status/alert semantics, and disabled duplicate
  actions.
- Local section switches preserve authored Server drafts; a Server-service
  replacement clears them together with the old projection and pending intent.
- At 1440x900 and 1024x768, dynamic IDs, configuration values, diagnostics,
  schemas, timestamps, and errors wrap or scroll locally with zero root
  horizontal overflow and no Header/Sidebar overlap.

### R7. Deterministic Runtime and Privacy

- Every well-formed service invocation logs exactly one operation-name-only
  event, including stale-revision or illegal-state business rejection. Input
  that fails shape validation is rejected before event logging. Events must not
  include Server names, endpoints, commands, arguments,
  environment values, tool definitions, diagnostic copy, or error copy.
- No ambient time, randomness, timers, network request, package manager,
  subprocess, shell/PTY, filesystem/config write, secret persistence, IPC,
  Rust command, database, or durable persistence is permitted.
- Keep the hardcoding guard at zero new and zero stale findings.

## Acceptance Criteria

- [x] M02 has typed domain/service/fixture/store/service/controller/hook/view
  boundaries with contract and behavior tests.
- [x] Users can list, select, create, edit, and delete deterministic Mock Server
  configurations; invalid or stale requests commit nothing.
- [x] Enable, disable, restart, connection test, diagnostics, and `tools/list`
  have observable pending, accepted, failure, retry, stale-result, reset, and
  service-replacement coverage.
- [x] M01 Hub state remains independent, while an installed Hub entry may be
  referenced when authoring a Server without auto-creating one.
- [x] `tools/list` displays validated definitions only and causes no C06 chat
  execution, approval, transcript, or queue mutation.
- [x] The existing MCP AppView exposes both Hub and Server management, preserves
  local state across navigation, and does not change unrelated services.
- [x] Mock/Tauri/mixed compositions all inject the Mock MCP Server boundary; no
  unsupported real command is called or advertised.
- [x] Focused tests, hardcoding gate, full `pnpm test --run`, `pnpm build`, task
  validation, `git diff --check`, Mock-backed Tauri debug build, and Chrome
  checks at 1440x900 and 1024x768 pass.

## Out of Scope

- Real MCP transport, handshake, connection, process spawning, package
  execution, config-file discovery/write, credential storage, network probing,
  or durable Server persistence.
- Chat tool invocation, approval, result rendering, turn-queue changes, or
  automatic execution of discovered MCP tools.
- Hub catalog/category/search/install changes beyond the minimum local
  navigation or installed-entry reference needed by M02.
- Skills, ClawHub, Stage-Skill binding, SSH/SFTP, Gateway, Remote WebUI, remote
  workspace, or reconnect behavior.

## Notes

- Planning evidence is recorded under `research/`.
- This is a complex task and requires `design.md` plus `implement.md` before
  activation.
