# Mock MCP Hub Browsing

## Goal

Replace the current MCP placeholder with an original, capability-driven Mock MCP Hub where users can browse a deterministic catalog, filter by category, search, understand installation state, and use a real installation entry. M01 must establish a replaceable `McpHubService` boundary without implementing MCP Server management.

## Background

- Roadmap ID: M01. Dependencies F03 typed capability catalogs and F06 App Shell are complete.
- The current product exposes MCP in both expanded and collapsed sidebar navigation, but AppShell renders only an `即将上线` placeholder and has no MCP domain, service, fixture, controller, hook, or feature view.
- The approved capability inventory assigns MCP directory browsing, categories, search, and installation state to M01.
- M02 separately owns installed Server CRUD, enable/disable, testing, diagnostics, restart, and `tools/list`; K01-K03 own Skills and K02 owns ClawHub.
- The feature remains Mock-first, session-local, deterministic, and replaceable. It adds no Tauri command, Rust/IPC/database schema, network request, package installation, filesystem mutation, process execution, or remote behavior.

## Requirements

### R1. Typed replaceable catalog

- Add stable MCP catalog entry, category, query/filter, installation-status, browse-result, and capability types behind a dedicated `McpHubService` contract.
- Catalog entries expose stable IDs, names, publishers, summaries, tags, category IDs, deterministic order, and installation state/action metadata. Categories expose stable IDs and fixture-authored labels; an `All` choice is a UI filter, not a translated domain category.
- Business entities and category membership live in deterministic fixtures/store/service boundaries, never in React arrays or translated-title comparisons.
- M01 returns one bounded, complete deterministic result whose `total` matches the filtered entries and whose no-continuation metadata is exactly `hasMore: false` plus `nextCursor: null`. It adds no cursor input, load-more control, or pagination UI.
- Runtime validation rejects malformed revisions, duplicate IDs, invalid category references, non-canonical text, invalid status combinations, and inconsistent result metadata before React consumes them.
- Service results and nested collections are detached. Replacing the service must not require changing the view.

### R2. Browse, category, and search workflow

- The MCP view replaces the placeholder and exposes an accessible catalog search plus fixture-owned category filters.
- Initial browse has deterministic ordering and clear summary/status information for every entry.
- Search is trimmed and case-insensitive across entry name, publisher, summary, and tags. Category and query filters compose without reordering canonical results.
- Blank search restores category-only browsing. No-result and truly empty-catalog states are visually distinct.
- Filter/search requests suppress stale success and failure after a newer query, category, service, or navigation scope replaces them.

### R3. Installation entry and state

- Every catalog entry exposes one installation state and only legal actions for that state: `available` has Install, `installing` is busy and non-actionable, and `installed` is a non-action status.
- The installation entry must be a real deterministic Mock interaction rather than a disabled future placeholder.
- Activating installation performs the complete session-local Mock transition `available -> installing -> installed`; the pending state is observable and completion is controlled by `ScenarioRuntime`.
- A successful transition leaves a stable catalog record with `installationStatus: installed`, a ScenarioRuntime timestamp, and one advanced catalog revision. It creates no Server ID, configuration, enablement, diagnostic state, restart state, or discovered tools.
- M01 permits one installation operation at a time. A current injected failure rolls the transient entry back to `available`, keeps the revision unchanged, exposes retry for the same entry, and logs exactly one operation-name-only event for that attempt.
- Stale-revision, repeated, already-installing, already-installed, or concurrent actions return an explicit `VALIDATION_ERROR`, leave state/revision unchanged, and log exactly one operation-name-only event for the rejected service invocation.

### R4. Complete asynchronous states

- Cover initial loading, background refresh, empty catalog, no search result, current error with retry, action pending, action failure with retry, success feedback, and late-result suppression.
- An initial browse failure with no prior result renders a focused no-data error and retry. A current refresh/filter failure after a successful result retains that last result, labels it as retained data, and exposes inline retry. A stale error cannot replace or clear the current request state.
- ScenarioRuntime owns delays, errors, IDs, time, and event logging. M01 code must not use ambient time, randomness, timers, or network calls.

### R5. App Shell integration and non-interference

- Existing expanded/collapsed Sidebar MCP navigation opens the real Hub view and preserves normal navigation semantics.
- MCP local state survives temporary navigation away and back during the AppShell session, but is not persisted across launches.
- MCP browsing/install interactions do not mutate workspace selection, Tool Dock/Terminal/Jobs/Tunnel state, Pipeline, Chat, Files, Git, Settings, Skills, execution coordination, or platform ports.
- `createAppServices` injects an isolated `MockMcpHubService`/store in all-Mock, all-Tauri, and mixed configurations until a real MCP adapter is approved; no fake Tauri MCP adapter or new runtime switch is added.

### R6. Accessibility and responsive presentation

- Search, category selection, refresh/retry, catalog cards/rows, and installation actions have accessible names, visible focus, and status semantics.
- Keyboard users can reach every filter and action without pointer-only behavior.
- Long names, publisher text, summaries, tags, status copy, and errors wrap or truncate locally without document overflow.
- At 1440x900 and 1024x768, Sidebar, Header, catalog controls, results, and feedback remain reachable with zero root horizontal overflow or overlap.

### R7. Documentation and hard boundaries

- Add an English executable MCP Hub frontend contract and synchronize only directly affected frontend specs.
- Remove the MCP placeholder branch/test while preserving Skills placeholder behavior until K01.
- Add no M02 Server CRUD/enable/test/diagnostics/restart/tools-list UI, no ClawHub/Skill behavior, and no excluded SSH/SFTP/Gateway/Remote placeholder.
- Keep the hardcoding guard at zero new and zero stale findings.

## Acceptance Criteria

- [ ] Domain/store tests cover catalog validation, detached clones, stable ordering, composed query/category filtering, installation-state invariants, revision rules, reset, and instance isolation.
- [ ] Catalog tests prove the bounded result is complete, `hasMore` is false, `nextCursor` is null, and no category/search behavior depends on translated display text.
- [ ] Mock service tests cover ScenarioRuntime event/delay/error behavior, detached results, stale mutation protection, and the complete deterministic `available -> installing -> installed` transition.
- [ ] Controller/hook tests cover current and stale browse/search/filter/action success and failure, retry, navigation/service replacement, and session-local state.
- [ ] Component tests cover accessible browse/search/category controls, initial loading, background refresh with retained data, empty/no-result, no-data and retained-data error/retry, available/installing/installed states, installation failure/retry/success, keyboard reachability, and long content.
- [ ] AppShell/composition tests prove real MCP navigation, state restoration, service replaceability, always-Mock MCP injection under all-Mock/all-Tauri/mixed configs, and zero mutation of unrelated product domains.
- [ ] Real-browser checks at 1440x900 and 1024x768 cover browse, category, search/no-result/reset, installation flow, retry, navigation restoration, focus, overflow, and overlap.
- [ ] Focused tests, `pnpm check:hardcoding`, `pnpm test --run`, `pnpm build`, `git diff --check`, task validation, and Mock-backed Tauri debug build pass.

## Out of Scope

- MCP Server configuration forms, CRUD, enable/disable, restart, health tests, diagnostics, logs, tool discovery, or `tools/list` (M02).
- Real registry/network/package-manager access, actual installation, config-file writes, secrets, subprocesses, IPC, Rust, database, or durable persistence.
- Skills library, ClawHub, Skill authoring/package/validation, or Stage-Skill binding (K01-K03).
- Ratings, reviews, publisher accounts, billing, authentication, arbitrary external URLs, or copying LiveAgent code/structure/style/assets.
- SSH/SFTP, Gateway, Remote WebUI, remote workspace, synchronization, or reconnect behavior.

## Notes

- Planned branch: `feat/mock-mcp-hub-ui`.
- Final feature commit: `feat(frontend): add mock mcp hub browsing` with `Task-Id: M01`.
