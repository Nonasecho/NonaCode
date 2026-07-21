# Current MCP Server Boundaries

## Authoritative Scope

- `.trellis/tasks/07-17-frontend-mock-contracts/mock-first-task-roadmap.md:159-165`
  assigns M02 Server CRUD, enable/disable, testing, diagnostics, and `tools/list`
  after M01 and C06, with final commit
  `feat(frontend): add mock mcp server management`.
- `.trellis/tasks/07-17-frontend-mock-contracts/liveagent-capability-inventory.md:84-86`
  separates MCP Hub discovery (M01) from MCP Server management (M02).
- `.trellis/tasks/07-17-frontend-mock-contracts/continuation-handoff.md:55-70`
  records M02 as the next of 12 remaining approved tasks.

## Existing M01 Boundary

- `.trellis/spec/frontend/mcp-hub-contract.md:5-15` makes M01 application-scoped,
  session-only, no-network, and explicitly assigns Server CRUD, lifecycle,
  testing, diagnostics, logs, restart, and `tools/list` to M02.
- `src/domain/mcpHub.ts:19-29,84-94` advertises Server management and tool
  discovery as unavailable in the Hub contract.
- `src/features/mcp-hub/McpHubView.tsx:28-60` is the existing MCP Sidebar
  AppView and explicitly says installation does not create/configure a Server.
- An M01 success stores only `installationStatus: installed` and `installedAt`;
  it deliberately has no Server ID or configuration. M02 must not retroactively
  make Hub installation auto-create canonical Server state.

## C06 Tool Boundary

- `src/domain/chatTools.ts:3-50,131-205,207-305` models assistant-owned tool
  execution with approval/running/terminal states, run/attempt identity, strict
  transition validation, and at most one active call per owning response.
- `.trellis/spec/frontend/chat-tool-queue-contract.md:35-75` keeps tool execution
  metadata inside its assistant message and isolates retries/stale callbacks by
  scope and epoch.
- M02 `tools/list` therefore models Server-owned discovery definitions only.
  It must not reuse `ChatToolCallSnapshot`, add assistant messages, request
  approval, execute a tool, or affect the turn queue.

## Reusable Determinism Patterns

- `src/mocks/MockMcpHubStore.ts:33-49,81-156` provides generation tokens,
  optimistic revisions, one active transaction, atomic rollback, and reset
  protection for delayed Mock work.
- `src/features/chat-tools/ChatToolApprovalController.ts:19-149` demonstrates
  per-operation epochs, active-scope guards, stale success/failure suppression,
  and malformed-output rejection.
- M02 should reuse those project patterns while keeping its domain, service,
  canonical state, fixtures, and UI separate from both M01 and C06.

## Product Decision

No user reply arrived during the non-blocking planning window, so the goal run
adopts the recommended complete Mock profile set: `stdio`, `streamable-http`,
and legacy `sse`. This changes only Mock domain/form/fixtures and does not add a
real process or network transport.

Sensitive environment and header values follow the existing status-only
credential rule in `.trellis/spec/frontend/provider-model-settings-contract.md:42-56`:
raw values may exist only in the component-local authored draft and transient
mutation input; canonical snapshots, retry state, events, errors, notifications,
and post-success DOM contain status metadata only.
