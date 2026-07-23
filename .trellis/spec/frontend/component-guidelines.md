# Component Guidelines

## Current Pattern

- Components are React function components.
- Styling uses Tailwind utility classes.
- Icons use `lucide-react`.
- The current root surface is a dense desktop app shell, not a marketing page.
- Tauri IPC data is rendered defensively with loading and error states.
- The app shell baseline is a light desktop Agent workspace: collapsible left workspace sidebar, centered welcome state, quick actions, bottom composer, and collapsible right tool sidebar.
- The bottom Chat composer is a fixed-height operational surface with a locally scrollable context strip, typed menus, segmented Agent/Plan/Ask modes, attachment chips, and visible loading/error states.
- Workspace rows are real selection controls: the selected path drives header context, Pipeline Ledger results, and new task creation.

## Rules

- Keep components focused on one view or reusable UI unit.
- Use typed props when extracting components from `App.tsx`.
- Keep text sizes appropriate for app panels and tool surfaces.
- Use lucide icons for sidebar items, toolbar buttons, action cards, and composer controls.
- Do not expose a global "select model" button in the main chat header. Per-message read-only model selection belongs inside the Chat composer; provider/model CRUD and credentials belong to settings tasks.
- Keep composer cwd/mode/attachment options in fixture/service configuration. Model options/default come from the shared Provider/Model store projection. Render them generically; do not put business option arrays in JSX.
- Provider settings replaces Chat/composer and hides the Pipeline right sidebar. Keep Provider navigation, selected detail, credential status, Models, and import preview in bounded local panes while retaining the workspace sidebar/header.
- Settings components own selection and form/dialog drafts only. They must not parse import JSON, infer credential status/default fallback, retain a credential for generic retry, or construct Provider/Model business arrays.
- Settings uses one Header route with `Provider 与 Model`, `Agent 与委派`, `Stage 与工作流`, and `执行与协作` tabs; it adds no Sidebar destination. Switching tabs keeps the header/sidebar shell and cancels only the section being left.
- Agent settings keeps template navigation/detail in bounded local panes and routes/delegation in unframed sections. It renders typed templates/routes/Model options, owns only selection and authored drafts, uses explicit destructive confirmation, and keeps long values locally wrapped or scrollable.
- Agent capability and receipt copy must say Mock/simulated, session-only, and non-executing. A delegation test must not imply a Model call, Agent run, transcript/queue/tool item, Pipeline, worktree/apply, Message Bus/Todo, or persisted setting.
- `agent | plan | ask` remain Composer modes, not Agent identities. A05 template controls must not change Composer mode semantics.
- Stage settings keeps ordered Stage navigation and selected detail in bounded local panes. React owns only selection, drafts, and confirmations; defaults, Model options, ordering, and mutations come from typed domain/service output.
- Use up/down lucide icon controls with boundary-disabled states for Stage reorder. Remove and restore defaults require explicit in-view confirmation; Escape cancels create/edit/confirmation state while idle.
- Stage capability copy must say Mock, session-only, and non-executing. Empty, all-disabled, and all-optional workflows remain editable configuration and must not be presented as execution-ready.
- Long Stage workspace paths, IDs, labels, descriptions, Models, and errors wrap or scroll locally. The Settings root must not gain horizontal overflow at 1024x768 or 1440x900.
- Execution coordination uses local ARIA `策略 | 消息 | Todo` tabs. React owns only Stage selection, filters, confirmations, and authored drafts; policy legality, current Agent/Stage projection, Todo transitions, and retry eligibility come from typed domain/controller output.
- A07 copy must say Mock, session-only, and non-executing. Lock only the active domain's repeated operations, require confirmation for restore/remove, retain failed authored Message/Todo/Policy drafts locally, and wrap long paths, identities, messages, Todos, revisions, and errors inside bounded panes.
- Credential copy must state that A04 records Mock status only. Raw credential/import values must not appear in snapshot text, errors, notifications, or post-success DOM.
- Keep fixed bottom-surface menus and the composer inside the center viewport. Narrow layouts may scroll the context strip horizontally, but must not increase root width.
- Both sidebars must have clear panel-toggle controls using `PanelLeft*` / `PanelRight*` style icons, not bare arrows.
- Tool Dock expand/collapse, opener, tab, reorder, and resize controls belong inside the Dock; the main app header must not render a duplicate right-sidebar toggle.
- The capability-driven Tool Dock keeps the T01 Pipeline and Tools surfaces, default-closed T02 Terminal and Background Jobs surfaces, and the default-closed T03 Local Tunnel surface. Files and Git remain first-class views reached by callbacks, not embedded Dock copies.
- Terminal and Background Jobs copy must say Mock, session-only, and no host execution. Components own only stable selection and authored drafts; recipes, status legality, revisions, output/logs, and running counts come from typed state.
- Terminal navigation supports create/select/close, bounded resize, input, and stop. Jobs supports start/select/log inspection and stop only while running. Failed authored input/commands remain locally editable for explicit resubmission.
- Clear authored Terminal/Job drafts when `workspacePath` changes. Require a complete snapshot and lock same-domain reads against mutations so loading controls never appear enabled while their hook would reject the action.
- Both T02 surfaces render unavailable, loading, read error/retry, empty, mutation error, every terminal/job status, and long-content states. Session rails, job lists, transcripts, logs, paths, IDs, and commands remain inside bounded local overflow at 1024x768 and 1440x900.
- Local Tunnel copy must say Mock, session-only, no host execution, and no network exposure. The component owns only the local-port draft; records, status legality, revisions, IDs, timestamps, and public URLs come from typed Tunnel state.
- Local Tunnel renders unavailable, loading, read error/retry, empty, port validation, mutation error/resubmit, active, stopped, failed, pending, and long-content states. Stop is visible only for an active record, and the inspection-only `.invalid` URL must never be presented as reachable.
- Clear the Tunnel port draft on workspace replacement and only after an accepted create. Lock refresh and mutation in the same domain, retain a failed authored port for explicit resubmission, and keep all dynamic values inside bounded local overflow.
- MCP Hub copy must say Mock/session-only/no network/no package download/no MCP Server creation. Render fixture-backed categories and validated complete results; React owns only query/category intent and presentation state, never catalog arrays, translated-category comparisons, revisions, or installation legality.
- MCP Hub renders initial loading, background refresh, empty/no-result, no-data and retained-data error/retry, available/installing/installed, action failure/retry, visible success, and one global pending lock. Long catalog content and errors stay inside local wrapping/scrolling at 1024x768 and 1440x900.
- An installed Hub entry may open a source-prefilled Server form, but Hub installation never submits or auto-creates a Server. Available/installing entries expose no configuration action.
- MCP Server management copy must say Mock, session-only, and no host/network execution or persistence. React owns selection, detail tabs, confirmations, and authored create/edit drafts only; transport unions, revisions, lifecycle legality, diagnostics, and tools come from validated state.
- Sensitive environment/header values remain transient component-local fields and become status-only metadata after success. Create/update drafts are explicit resubmission state, not generic retry input. `tools/list` renders discovery metadata and never invokes C06 chat tools.
- MCP Server management covers loading/empty/retained-error/retry, CRUD validation, delete confirmation, lifecycle pending/failure/retry, test/diagnostic outcomes, no-tools/tools, service replacement, keyboard/focus/live regions, and long local overflow. Duplicate same-target actions remain locked.
- MCP is one Sidebar AppView with mounted Hub and Servers panels, not a Tool Dock surface. M01 Hub does not own M02 Server CRUD/lifecycle/tools.
- Skills is one application-scoped Mock AppView with mounted `Library | ClawHub` tabs. Library owns K01 filters, stored health, enablement, preview/private import plus K03 create, active validation, in-memory package artifact, confirmed deletion, and the current workspace's typed Stage-binding controls. ClawHub owns K02 search/sort/detail, version-aware install/update, and conflict policies. Neither panel performs filesystem/network/host package execution or persistence.
- Skills renders Library and ClawHub initial/background loading, valid empty/no-match, retained read/detail errors, create form/cancel/Escape, validation reports, package metadata, deletion protection, Stage binding availability, per-target pending/failure/retry, conflict confirmation, success/blocked outcomes, and service replacement. Long names, slugs, publishers, descriptions, IDs, versions, tags, timestamps, diagnostics, artifact metadata, Stage labels, errors, and Markdown stay inside local wrapping/scrolling at 1024x768 and 1440x900.
- Memory is a first-class Sidebar AppView with mounted Browse and Organizer modes. Browse renders domain-owned scope/type/write-type catalogs, review state, deterministic match excerpts, confidence/evidence/aliases, and separate supersedes/conflict groups in a bounded master/detail surface.
- Keep create/edit fields component-local in one labelled modal. Identity is editable only during create; edit submits only authored content/evidence/relations. Preserve a failed draft and same-workspace navigation draft, clear it on accepted submit/cancel or `draftResetVersion`, and confirm delete through `ConfirmPort`.
- Conflict checkboxes list only visible legal targets and do not imply merge/winner/accept semantics. Keep replacement search/filter intents available during pagination, lock only conflicting mutations, and keep dialogs plus long slugs/body/evidence/relations inside local wrapping/scrolling at 1024x768 and 1440x900.
- Organizer renders domain-owned settings/schedule/scope/mode/status/action/risk/apply/quota presentation, live Provider/Model options, quota, Run Now, filtered history, report decisions, apply, history clear, and Memory clear. Components own only drafts, filters, selection, and confirmation entry; they never define workflow maps, mutate the store, imply a real LLM/timer/persistence boundary, or replay a committed apply after read reconciliation fails.
- Cron is the fifth Settings section. `CronTaskView` renders domain-owned task kind/method/status/schedule/remaining-run presentation plus N02 run status/trigger/result/failure/log/retry/handoff presentation in one bounded list/detail/editor layout; React owns only selection/filter intent and authored create/edit forms. Copy must say Mock/session-only/UTC simulation and must not imply a timer, shell, network, model, persistence, assistant stream, or durable handoff.
- Cron forms cover Bash script/working directory, HTTP method/URL/headers/body, Prompt text/working directory, finite/unlimited remaining runs, and optional initial enablement. Failed authored create/update stays local for explicit resubmission; delete uses `ConfirmPort`; exhausted enablement/run remains visibly disabled. Long values and errors wrap or scroll locally at 1024x768 and 1440x900, and `data-testid="cron-task-view"` is the current-worktree browser marker. The detail action group is full-width and wrapping below `xl`; it must not clip destructive controls or create a horizontal scrollbar in the detail pane.
- Application Settings is the sixth Settings section and stays inside the existing Header/workspace shell. Theme radios, language select, and general checkboxes dispatch typed callbacks; about/update metadata is rendered from validated snapshots, never JSX business fixtures. Update check/download controls remain Mock/session-only and never imply install or restart. Retained read errors expose a retry button that is disabled while the same domain is pending; long metadata and errors wrap inside the bounded local scroll region.
- Mounted tabpanels whose children use `flex-1` must make the active panel a bounded
  flex container and the inactive panel explicitly `hidden`:

  ```tsx
  <div
    className={`${active ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col`}
    hidden={!active}
  >
    {children}
  </div>
  ```

  Omitting active `flex` lets child content expand past the workspace and focus-scroll
  an `overflow-hidden` ancestor. Applying `flex` unconditionally overrides the browser's
  default `[hidden]` display rule. Tests must assert the active/inactive display classes;
  browser evidence must keep tabs and headers visible with panel bounds inside the workspace.
- Pipeline summaries are accessible selection controls. Selected state, adapter capability, detail loading/error/retry, and the ordered Stage timeline stay inside the active Pipeline Dock surface.
- Render Pipeline status/Stage/outcome/source copy through typed presentation catalogs. Missing Tauri ledger fields must say they were not recorded and must never be replaced with invented provider/model/execution data.
- Render lifecycle phase/action/capability copy through the Pipeline presentation helpers and the validated `availableActions` list. Components must not infer legal actions from Pipeline status or hardcode Stage order.
- `PipelinePanel` owns only the inline rejection form. The form requires a trimmed reason, exposes the 500-character bound, supports submit/cancel, announces validation, and disables all lifecycle controls while confirmation or mutation is pending.
- Mock lifecycle UI distinguishes loading, unavailable, no-action, pending, mutation error/retry, rejected, completed/apply-ready, and applied receipt states. Tauri ledger mode has no enabled lifecycle mutation control.
- Mock Apply copy must explicitly state that no workspace, Git, or real worktree write occurred. Apply confirmation and service mutation remain AppShell responsibilities.
- Long Pipeline cwd, model, run ID, and Stage summary values wrap or scroll locally without increasing root width.
- Long rejection reasons and Apply receipts use bounded local overflow inside the scrollable Pipeline Dock surface. The Dock defaults to 420 px, stays within 320-560 px and the viewport maximum, and preserves its width through collapse/expand.
- The Files view replaces Chat/composer and hides the Pipeline right sidebar. Keep its recursive tree and metadata/document panes locally scrollable; root stays expanded and long POSIX/Windows paths use `break-all`.
- File browser components own expansion and form state only. AppShell owns the validated snapshot, selected path, loading, mutation, and error projection.
- File delete uses the injected confirmation port. A cancelled confirmation must not call the service, and all repeat mutation/refresh actions stay disabled while busy.
- File documents render through `WorkspaceDocumentPane`: text/Markdown/code share explicit dirty/save/revert state, Markdown uses the shared strict renderer, code uses a bounded textarea/gutter, and image/unsupported content remains read-only.
- Ctrl/Cmd+S is intercepted only for a dirty editable selected document. Editors, images, long lines, preview tables/diagrams, and paths must overflow locally without increasing root width.
- The Git view replaces Chat/composer and hides the Pipeline right sidebar. Keep branch/status/history navigation and unified diff detail in bounded local panes; it is not a checkout or generic Dock surface.
- Render Git status/area/repository/target copy through `workspaceGit` presentation helpers. Branch names, authors, commits, paths, status arrays, and diff content come from validated service results, never JSX fixtures.
- Git branch selection must visibly say it changes read-only inspection context only. Binary, oversized, conflict, rename, delete, clean, no-repository, loading, and retry states remain explicit.
- Unified diff line numbers and long content use local horizontal/vertical scrolling. At 1024x768 and 1440x900, the app root must not gain horizontal overflow.
- Do not nest decorative cards inside cards.
- Ensure long filesystem paths use wrapping such as `break-all`.

## Anti-Patterns

- Do not introduce a component library before repeated UI patterns exist.
- Do not build landing-page hero sections for app workflows.
- Do not render IPC errors without a visible error state.
- Do not manually draw SVG icons when a lucide icon exists.
