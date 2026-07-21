# Mock ClawHub Search, Install, and Conflict Flows

## Goal

Deliver an original, replaceable Mock ClawHub surface inside the existing Skills
application view. Users can browse and search a deterministic catalog, sort and
inspect package details and published versions, install or update a selected
version into the canonical K01 Skill library, and resolve name conflicts through
explicit policies without network, filesystem, package, Tauri, or backend work.

## Background and Confirmed Facts

- The approved K02 roadmap scope is ClawHub search, sort, detail, install,
  update, and conflict handling. K01 is complete at `master@e3b1da8` and owns the
  application-scoped canonical Skill library.
- The public-surface inventory requires a NonaCode-owned domain contract,
  deterministic fixtures and Mock adapter, replaceable UI boundary, and
  applicable loading, empty, error, retry, and late-result coverage.
- The approved historical product decision defines version-aware installation
  by slug and conflict policies `fail`, `backup`, and `overwrite`. `backup` is
  the default; `overwrite` requires explicit confirmation.
- K01 deliberately excludes ClawHub and exposes no registry provenance. K02 may
  extend the Skill source union and internal store transactions, but ClawHub UI
  must not own a second installed-Skill truth.
- K03 exclusively owns Skill creation/editing, active validation, packaging,
  deletion, and Stage binding. Real SkillsManager/ClawHub integration remains
  deferred.

## Requirements

### R1. Typed Boundary and Canonical Ownership

- Add a framework-independent ClawHub domain, typed service port, deterministic
  fixture/store/service/controller/hook/view stack, and Skills workspace tab.
- Catalog entries have stable bounded IDs/slugs, name, publisher, summary,
  description, tags, published versions, latest version, release timestamp,
  download projection, sort order, and detached Markdown detail.
- Browse/detail projections derive installation state from the injected K01
  `MockSkillLibraryStore`: `not-installed`, `installed`, `update-available`,
  `conflict`, or `protected-conflict`. There is no duplicate installed catalog.
- State is application-scoped and session-only. Every app composition owns one
  fresh ClawHub catalog and shares exactly one fresh Skill store between K01 and
  K02 for Mock, Tauri, and mixed runtime configurations.
- Capabilities state fixture catalog/detail, simulated install/update/conflict,
  canonical library sync, and disabled network/filesystem/package execution.

### R2. Search, Sort, and Detail

- Users can browse a bounded complete catalog, search trimmed case-folded name,
  slug, publisher, summary, and tags, and sort by relevance, recent update,
  download projection, or name through typed domain options.
- Search and sort preserve deterministic tie-breaking. No cursor, load-more,
  external URL, rating, review, account, or billing surface is added.
- Selecting an entry loads detached detail with description, versions, tags,
  release metadata, Markdown source, installed version, and conflict reason.
- Initial/background loading, valid empty catalog, no match, retained browse and
  detail errors, retry, selection replacement, long content, and stale/late
  browse/detail results are independently testable.

### R3. Version-aware Install and Update

- A not-installed entry can install any published target version. Success adds
  one disabled, ready, user-controlled `clawhub` Skill and matching preview to
  the K01 store, advances library membership once, and becomes visible when the
  user returns to Library.
- An installed ClawHub entry with a newer selected version can update the same
  stable Skill. Success advances only that Skill revision, preserves its
  installed timestamp and enablement intent, replaces bounded metadata/preview,
  and does not change library membership.
- Same-version requests, unavailable versions, missing/stale targets, duplicate
  operations, and illegal action/status combinations are rejected atomically.
- New membership operations serialize with K01 directory import. Updates and
  K01 enablement share the same per-Skill lock; unrelated existing Skills may
  mutate concurrently.
- Accepted canonical operations may finish after navigation. A library-change
  signal refreshes K01 immediately if Library is active and on the next entry if
  it is inactive. Reset or service replacement suppresses obsolete projection.

### R4. Conflict Policies

- A same-name non-ClawHub Skill is a conflict; an always-on target is a protected
  conflict that no policy may replace.
- `fail` performs no Skill mutation and returns an explicit blocked outcome.
  `backup` simulates replacement with a path-free `backup-recorded` outcome but
  performs no real backup. `overwrite` replaces only after
  `PlatformPort.confirm`; cancellation calls no mutation service.
- Resolved replacement preserves the stable target Skill ID, advances its Skill
  revision once, changes its source to `clawhub`, installs the selected metadata
  and preview, and disables it for explicit review. Library membership remains
  unchanged.
- Policy selection and outcome are visible and typed. Generic retry may retain
  target/action/version/policy IDs only; no content or path enters retry state.

### R5. Determinism, Events, and Failure Recovery

- `ScenarioRuntime` is the only source of operation IDs, generated Skill IDs,
  timestamps, controlled delay, injected failure, reset generation, and events.
- Every structurally valid invocation logs exactly one operation-name-only
  event: `clawHub.browse`, `clawHub.detail`, `clawHub.install`, or
  `clawHub.update`. Structurally invalid input logs none.
- Events contain no query, sort, entry/Skill identity, slug, publisher, version,
  tags, Markdown, conflict policy, error copy, or fixture payload.
- Current mutation failure rolls back both ClawHub and Skill-store locks, retains
  the last valid catalog/detail/library, and exposes explicit safe retry.
- No ambient time/randomness/timer, network request, package manager, filesystem
  read/write, subprocess, IPC, Rust command, database, or persistence is added.

### R6. Skills Workspace Integration

- Preserve the existing `skills` AppView and add keyboard-operable `Library` and
  `ClawHub` tabs. Both panels remain mounted so temporary tab/navigation changes
  retain filters, selection, target version, and safe non-sensitive intent.
- K01 continues to own local enablement, preview, import, and health. K02 owns
  registry discovery and mutations only; K03 controls do not appear.
- Service replacement clears the old ClawHub projection, selection, pending,
  errors, retry, conflict intent, target version, feedback, and library-change
  signal while leaving unrelated product services untouched.

### R7. Accessibility, Layout, and Quality

- Use a bounded responsive catalog/detail workspace with stable controls,
  accessible labels, tab/list keyboard behavior, visible focus, status/alert
  feedback, disabled duplicate actions, and explicit destructive confirmation.
- At 1440x900 and 1024x768, names, slugs, publishers, summaries, descriptions,
  tags, versions, timestamps, Markdown, outcomes, and errors stay locally
  wrapped/scrolled with zero root horizontal overflow and no Header/Sidebar
  overlap.
- The hardcoding guard remains at zero new and zero stale findings.

## Acceptance Criteria

- [x] K02 has typed domain/service/fixture/store/service/controller/hook/view
  boundaries with contract and behavior tests.
- [x] Users can browse, search, sort, select, refresh, and inspect deterministic
  ClawHub entries across loading, empty, no-match, retained-error/retry,
  replacement, stale-result, and long-content states.
- [x] Version-aware install adds one canonical K01 `clawhub` Skill and preview;
  update mutates the same Skill revision without changing membership.
- [x] Conflict states cover fail, backup, confirmed overwrite, canceled
  overwrite, protected target, injected failure, safe retry, and stale/reset
  rejection without claiming real backup or package work.
- [x] Skills `Library | ClawHub` navigation preserves state and refreshes K01
  after accepted K02 mutations, including completion after navigation.
- [x] Mock/Tauri/mixed composition shares one fresh Skill store with K02 while
  keeping ClawHub independent of workspace, MCP, Chat, K03, and every other
  canonical store.
- [x] Focused tests, hardcoding guard, full tests, production build, task
  validation, `git diff --check`, Mock-backed Tauri debug build, and current-
  worktree Chrome checks at 1440x900 and 1024x768 pass.

## Out of Scope

- Real ClawHub/registry/network requests, package download/extraction/execution,
  filesystem backup/overwrite, durable install state, IPC, Rust, or database work.
- Skill authoring/editing, active validation, packaging/export, deletion, or
  Stage/workspace binding (K03).
- Ratings, reviews, publisher accounts, authentication, billing, arbitrary
  external links, pagination/load-more, or registry publishing.
- MCP Hub/Server changes, Chat `$` references, context injection, execution-time
  Skill routing, or excluded SSH/SFTP/Gateway/Remote behavior.

## Notes

- Planning evidence belongs under `research/` and must not copy external source,
  structure, styling, assets, or brand text.
- This is a complex cross-feature task and requires `design.md` plus
  `implement.md` before activation.
