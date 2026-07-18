# Design: Mock Conversation Catalog Flows

## Boundaries

The feature keeps conversation data behind a replaceable domain service:

```text
AppShell -> ConversationCatalogController -> ConversationCatalogService
                                      -> MockConversationCatalogService -> typed fixtures
                                      -> future Tauri adapter (out of scope)
```

- `src/domain/conversation.ts` owns camelCase summaries, page cursors, share state, and mutation results.
- `src/contracts/ConversationCatalogService.ts` owns list/select/create/rename/delete/pin/share operations.
- `src/mocks/fixtures/conversationFixtures.ts` owns deterministic workspace-scoped seed data and default titles.
- `src/services/MockConversationCatalogService.ts` owns isolated in-memory stores, stable sorting, pagination, runtime delay/error injection, and reset.
- `src/features/conversations/ConversationCatalogController.ts` owns active workspace consistency and request epochs; stale fulfilled or rejected requests return no-op results.
- `src/features/conversations/ConversationCatalogPanel.tsx` renders the sidebar catalog and emits typed actions. It does not know about runtime, workspace services, or Tauri.
- `src/app/AppShell.tsx` composes the service/controller, owns loading/error/mutation state, confirmation, and refresh after mutations.

## Domain and Service Contract

Conversation identity is scoped by `workspacePath` plus `conversationId`. A list page carries an opaque offset cursor and `nextCursor`; mutation methods return fresh domain objects. Delete returns the deterministic fallback selected by the service after removing the target.

```text
list({ workspacePath, cursor?, limit? }) -> ConversationPage
select({ workspacePath, conversationId }) -> ConversationSummary
create({ workspacePath, title? }) -> ConversationSummary
rename({ workspacePath, conversationId, title }) -> ConversationSummary
delete({ workspacePath, conversationId }) -> ConversationDeleteResult
setPinned({ workspacePath, conversationId, pinned }) -> ConversationSummary
setShared({ workspacePath, conversationId, shared }) -> ConversationSummary
```

The service returns cloned values. It sorts pinned conversations first, then `updatedAt` descending, and never mutates a different workspace store. `MockConversationCatalogService.reset()` restores fixture state; `ScenarioRuntime` supplies the clock, IDs, delay, events, and injected failures.

## UI Flow

The expanded left sidebar replaces the static recent-thread list with a conversation catalog panel. It provides:

- loading, empty, error/retry, list, and load-more states;
- a plus action for deterministic conversation creation;
- row selection and active styling;
- an overflow menu for rename, pin/unpin, share/unshare, and delete;
- inline rename with explicit save/cancel icon buttons;
- accessible labels and live feedback for mutations.

The panel is a bounded, scrollable surface with stable row dimensions so long titles do not shift the sidebar. Delete confirmation uses the existing `ConfirmPort`; no browser `confirm()` call is introduced.

## Race Handling

`ConversationCatalogController.setActiveWorkspacePath()` increments its epoch when the workspace changes. Every list, select, or mutation captures the epoch and path. A response or error that no longer matches returns `null` and cannot update AppShell state. AppShell clears the visible catalog and active conversation before starting the new workspace load.

## Compatibility and Rollback

- Existing Workspace and Pipeline services remain unchanged except for AppServices composition adding the Mock catalog service.
- Existing capability fixtures remain available for later features; C01 removes only the static recent-thread rendering from the sidebar.
- No Rust files, IPC commands, schema, or global state library change.
- Rollback is a single feature commit reverting the domain/contract/service/controller/panel/AppShell composition changes.

## Verification

- Service tests cover deterministic fixtures, pagination/sorting, every mutation, error injection, reset, and workspace isolation.
- Controller tests cover stale fulfillment/rejection, path validation, and mutation delegation.
- Panel/AppShell tests cover loading, empty, error/retry, keyboard-accessible actions, and state updates.
- Full gates: `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, and `git diff --check`.
