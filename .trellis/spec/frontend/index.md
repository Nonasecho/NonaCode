# Frontend Development Guidelines

The product frontend now exists under `src/` as a React 19 + TypeScript + Vite application styled with Tailwind CSS.

## Current Scope

- Entry: `src/main.tsx`.
- Root component: `src/App.tsx`.
- Global CSS/Tailwind entry: `src/styles/globals.css`.
- Build tooling: `package.json`, `vite.config.ts`, `tsconfig.json`, `tailwind.config.js`, `postcss.config.js`.
- Tauri IPC uses `@tauri-apps/api/core` `invoke`.
- `src/App.tsx` currently invokes `health_check`, workspace-scoped `query_active_pipelines`, `create_pipeline`, `start_pipeline`, and `append_stage_entry`.
- The selected workspace path is local React state and is the shared source for header context, active Pipeline Ledger filtering, and new pipeline `cwd`.
- Provider/Model settings are a Mock-only session-memory surface. One canonical store supplies settings, Composer, Turn Queue, and Streaming; there is no A04 Provider IPC or secret persistence.
- Agent/Subagent settings and delegation tests are Mock-only, session-memory, and non-executing. They consume the same canonical A04 Model store and add no Agent runtime or persistence.
- Stage workflows are workspace-scoped Mock session configuration. They consume the canonical A04 Model store, remain separate from Pipeline history, and add no execution or persistence.
- Execution coordination is workspace-scoped Mock session state. It projects canonical A05 Agent and A06 Stage identities while keeping Policy, Message Bus, and Todo revisions independent and non-executing.
- Local Tunnel is a workspace-scoped Mock session surface. It owns one current validated record per workspace, inspection-only `.invalid` URLs, and no host execution or network exposure.
- MCP Hub and MCP Server management are application-scoped Mock session surfaces. Hub owns deterministic discovery and simulated installation; Servers own explicit CRUD, lifecycle, checks, diagnostics, and tool discovery. Neither performs host/network work or persistence.
- Skills is an application-scoped Mock workspace with a canonical K01/K03 library and sibling K02 ClawHub catalog. K03 adds simulated authoring, active validation, in-memory package artifacts, confirmed deletion, and a typed bridge to workspace Stage bindings. All remain session-only with no filesystem/network/host package execution or persistence.
- Memory is a workspace-aware Mock browser, mutation, and Organizer surface over one canonical global plus project store. Y01 owns deterministic browse/read, Y02 adds ordinary mutations through a separate port, and Y03 adds settings, dynamic quota, deterministic run/history/review/apply, history clear, and canonical Memory clear through `MemoryOrganizerService`; storage, persistence, Tauri, and IPC remain absent.
- Cron is an application-scoped Mock Settings surface for five-field UTC bash/http/prompt task configuration, finite/unlimited remaining runs, revisioned CRUD, enablement, and N02 session-only run history. N01/N02 register no timer and perform no host/network/model execution; N02 simulates bounded logs/results/failures, finite-run consumption, retry, and Prompt handoff through Conversation Catalog + Chat Composer without assistant streaming or persistence.
- Application Settings is an application-scoped Mock Settings surface over one canonical store and separate settings/update ports. S01 adds revisioned theme/language/general preferences, immutable about metadata, deterministic update check/download, root document projection, and no OS/network/persistence/install boundary.

## Guidelines Index

| Guide | Description | Status |
|-------|-------------|--------|
| [Directory Structure](./directory-structure.md) | React/Vite source layout | Active |
| [Component Guidelines](./component-guidelines.md) | Component and Tailwind conventions | Active |
| [Hook Guidelines](./hook-guidelines.md) | React hook usage | Active |
| [State Management](./state-management.md) | Local component state and IPC data | Active |
| [Quality Guidelines](./quality-guidelines.md) | Build/type-check commands | Active |
| [Type Safety](./type-safety.md) | Strict TypeScript and IPC payload typing | Active |
| [Tool Dock Contract](./tool-dock-contract.md) | Typed surface catalog, session-local tabs, accessibility, and bounded sizing | Active |
| [Terminal Sessions and Background Jobs Contract](./terminal-jobs-contract.md) | Workspace-scoped deterministic sessions/jobs, independent revisions, races, and no-host-execution boundary | Active |
| [Local Tunnel Contract](./local-tunnel-contract.md) | Workspace-scoped deterministic Tunnel create/status/stop, revision/epoch races, and no-host-execution boundary | Active |
| [MCP Hub Contract](./mcp-hub-contract.md) | Application-scoped deterministic catalog browse/search/category/install, revisions, races, and no-Server boundary | Active |
| [MCP Server Management Contract](./mcp-server-management-contract.md) | Application-scoped deterministic Server CRUD, lifecycle/checks/diagnostics/tools, revisions, redaction, and no-host boundary | Active |
| [Skill Library Contract](./skill-library-contract.md) | Canonical K01/K03 library, authoring/validation/artifacts/deletion, Stage binding bridge, revisions, privacy, and no-host boundary | Active |
| [ClawHub Contract](./clawhub-contract.md) | Application-scoped catalog/detail/install/update/conflict flows over the canonical Skill library | Active |
| [Memory Browser Contract](./memory-browser-contract.md) | Workspace-aware browse/read plus separate Mock mutation port, revisions, conflict traces, retries, and stale-result handling | Active |
| [Memory Organizer Contract](./memory-organizer-contract.md) | Separate Mock Organizer port, live Model projection, settings, quota, runs/history, atomic apply, clears, reset, and mounted UI state | Active |
| [Cron Task and Run Management Contract](./cron-task-contract.md) | Application-scoped UTC task configuration plus deterministic Mock run history/retry/handoff, revisions, privacy, Settings integration, and no-host-execution boundary | Active |
| [Application Settings and Update Contract](./app-settings-contract.md) | Application-scoped theme/language/general/about plus deterministic Mock update flow, independent revisions, lifecycle locks, document projection, and no-host boundary | Active |
| [Pipeline Ledger Contract](./pipeline-ledger-contract.md) | Typed ledger commands, mapping, workflow, and race handling | Active |
| [Pipeline List and Detail Contract](./pipeline-list-detail-contract.md) | Adapter capability, Mock fixtures, selection races, and Stage timeline | Active |
| [Pipeline Lifecycle Contract](./pipeline-lifecycle-contract.md) | Mock review/reject/retry/complete/apply state, atomic projections, and no-write Apply boundary | Active |
| [Workspace File Tree Contract](./file-tree-contract.md) | Path/tree invariants, Mock mutations, request epochs, and Files view | Active |
| [Workspace Document and Editor Contract](./workspace-document-contract.md) | Shared tree/document store, revisions, drafts, strict previews, and explicit save | Active |
| [Workspace Git Status and Review Contract](./workspace-git-review-contract.md) | Mock repository baselines, branch inspection, status/history/diff, viewed progress, and races | Active |
| [Conversation Catalog Contract](./conversation-catalog-contract.md) | Workspace-scoped Mock catalog, pagination, mutations, and race handling | Active |
| [History Search Contract](./history-search-contract.md) | User-only search, cursor pages, locator segments, and stale-result handling | Active |
| [Chat Transcript Contract](./chat-transcript-contract.md) | Workspace/conversation message pages, canonical fixtures, rich rendering, and race handling | Active |
| [Provider and Model Settings Contract](./provider-model-settings-contract.md) | Revisioned Mock catalog, status-only credentials, redacted import, shared Composer/Queue/Streaming projection, and settings navigation | Active |
| [Agent and Delegation Settings Contract](./agent-settings-contract.md) | Revisioned Mock Agent templates/routes, shared Model projection, Settings tabs, and stateless non-executing delegation receipts | Active |
| [Stage Workflow Contract](./stage-workflow-contract.md) | Workspace-scoped Mock Stage CRUD/order, shared Model fallback, Settings integration, and non-executing concurrency boundaries | Active |
| [Execution Coordination Contract](./execution-coordination-contract.md) | Workspace Policy, simulated Message Bus and Todo state, canonical Agent/Stage captures, concurrency, and non-interference | Active |
| [Chat Composer Contract](./chat-composer-contract.md) | Scoped draft/context, shared Mock message source, user send, and Pipeline separation | Active |
| [Chat Streaming Contract](./chat-streaming-contract.md) | Assistant snapshots, thinking/usage, stop/retry, scope isolation, and live follow | Active |
| [Chat Tool Approval and Turn Queue Contract](./chat-tool-queue-contract.md) | Structured tool activity, one-shot approval, deterministic results, FIFO queued turns, and scope recovery | Active |
| [Chat Context and Compaction Contract](./chat-context-compaction-contract.md) | Typed context budget, source injection, automatic/manual compaction, checkpoints, and idle-boundary ordering | Active |

## Pre-Development Checklist

- Read the active task artifact first.
- Keep frontend source under `src/`.
- Read `tool-dock-contract.md` before changing Dock surface catalogs, the Dock reducer/hook/view, `RightSidebar`, or AppShell Dock integration.
- Read `terminal-jobs-contract.md` before changing Terminal/Job DTOs, fixtures/store/services/controller/hook, Dock surfaces, running badges, or no-host-execution behavior.
- Read `local-tunnel-contract.md` before changing Tunnel DTOs, fixtures/store/service/controller/hook, the Tunnel Dock surface, active badges, or Mock-only no-network behavior.
- Read `mcp-hub-contract.md` before changing MCP catalog DTOs, fixtures/store/service/controller/hook/view, AppShell MCP routing, installation transitions, or the Mock-only no-Server boundary.
- Read `mcp-server-management-contract.md` before changing MCP Server DTOs, fixtures/store/service/controller/hook/view, Hub/Servers navigation, source intent, lifecycle/checks, diagnostics, or `tools/list`.
- Read `skill-library-contract.md` before changing Skill library DTOs, fixtures/store/service/controller/hook/view, enablement, stored health, preview, directory import, privacy, or Skills AppShell routing.
- Read `clawhub-contract.md` before changing ClawHub DTOs, fixtures/store/service/controller/hook/view, Skills workspace tabs, internal Skill registry transactions, conflict handling, or K01/K02 refresh wiring.
- Read `memory-browser-contract.md` before changing Y01/Y02 Memory DTOs, browse/mutation fixtures/store/services/controllers/hook/view, relationship visibility, pagination, Sidebar routing, or shared Memory composition.
- Read `memory-organizer-contract.md` before changing Organizer DTOs/presentation, Model projection, shared store transactions, Organizer service/controller/hook/view, Memory workspace tabs, quota/run/apply/clear behavior, or reset wiring.
- Read `cron-task-contract.md` before changing Cron DTOs/parser/forms/presentation, fixtures/store/service/controller/hook/view, Settings integration, target revisions, remaining runs, or the N01/N02 execution boundary.
- Read `app-settings-contract.md` before changing application setting/update DTOs, fixtures/store/services/controller/hook/view, root theme/language projection, Settings App routing, retry state, or the S01 no-host boundary.
- Type Tauri IPC responses locally or in a feature-local type module before calling `invoke<T>()`.
- Read `pipeline-ledger-contract.md` before changing Pipeline Ledger contracts, adapters, or UI controllers.
- Read `pipeline-list-detail-contract.md` before changing Pipeline capability metadata, Mock Pipeline fixtures, selected detail state, or Stage timeline rendering.
- Read `pipeline-lifecycle-contract.md` before changing lifecycle phases/actions, Mock transitions, lifecycle epochs, AppShell lifecycle state, rejection/apply controls, or Apply isolation.
- Read `file-tree-contract.md` before changing file-tree paths/nodes, Mock file fixtures/service, file request epochs, Files navigation, or file browser UI state.
- Read `workspace-document-contract.md` before changing document DTOs/fixtures/store/service/controller, Files previews/editors, stable-node drafts, or explicit save behavior.
- Read `workspace-git-review-contract.md` before changing Git/SCM DTOs, fixtures/store/services/controller, Git navigation/status/history/diff/review state, or shared saved-file projection.
- Read `conversation-catalog-contract.md` before changing conversation list/mutation contracts, fixtures, controllers, or sidebar behavior.
- Read `history-search-contract.md` before changing history query/filter/cursor/locator contracts or search UI state.
- Read `chat-transcript-contract.md` before changing Chat message identity, transcript pagination, rich message rendering, or C02 locator content rendering.
- Read `provider-model-settings-contract.md` before changing Provider/Model DTOs, fixtures/store/service/controller, settings navigation/UI, credential status, import, or shared model availability.
- Read `agent-settings-contract.md` before changing Agent/Subagent DTOs, templates/routes, shared Model projection, delegation tests, or Settings section tabs.
- Read `stage-workflow-contract.md` before changing Stage workflow DTOs, fixtures/store/service/controller, Model binding, Settings Stage UI, or Stage AppShell state.
- Read `execution-coordination-contract.md` before changing execution policy, Message Bus, Todo, A05/A06 identity captures, the fourth Settings section, or A07 AppShell state.
- Read `chat-composer-contract.md` before changing composer configuration/context, draft scope, attachment validation, user-message acceptance, or transcript/search refresh wiring.
- Read `chat-streaming-contract.md` before changing assistant lifecycle metadata, stream fixtures/service/controller, stop/retry, composer response locks, or live transcript follow behavior.
- Read `chat-tool-queue-contract.md` before changing assistant tool activity, approval decisions, tool-aware scope following, queued-turn canonicalization, FIFO drain, or queue/composer layout behavior.
- Read `chat-context-compaction-contract.md` before changing context budget/source DTOs, queue token projection, compaction/checkpoint transitions, terminal-to-drain ordering, or checkpoint markers.
- Run `pnpm build` after TypeScript or UI changes.
- If package scripts or supply-chain policy changes, update `pnpm-workspace.yaml` and this spec.

## Language

All project spec documentation should stay in English.
