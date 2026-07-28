# Provider Agent Skill Integration Gate (Task 2.4.1)

## Goal

Verify that the three shared config roots — Provider Model Settings, Agent Catalog/Delegation, and Skill Library — coexist correctly in a single composition and that each service can independently roll back to Mock while the others remain real. This is the Phase 2 integration gate; it adds no new contract methods, Rust commands, or migrations.

## Confirmed Boundary

- In-scope services: `providerModelSettings`, `agentCatalog`, `delegation`, `skillLibrary`. The Stage Workflow that reads provider + skill stores stays Mock-only and is out of scope (its real store arrives in Task 6.1.1).
- No new contracts, commands, IPC DTOs, migrations, or capability changes. The gate is a composition/test-only deliverable.
- Existing composition already wires: provider→agent (model catalog revision sharing), agent↔delegation (source-mismatch fail-closed), provider→stage→skill (Mock), skill↔clawhub (Mock store), and per-feature rollback for all ten feature keys.
- The Tauri routes for all four services are IPC-complete as of Tasks 2.1.1, 2.2.1, 2.3.1–2.3.3.

## Requirements

### R1. Three real routes coexist in one composition

- A Tauri composition with `providerModelSettings`, `agentCatalog`, `delegation`, and `skillLibrary` all set to `tauri` instantiates the four Tauri service classes without cross-contamination: each has its own capability projection and none reuses another's adapter.
- The composition does not hydrate the real Skill catalog from the Mock ClawHub/Stage stores, and the real Skill route does not advertise stage binding.

### R2. Provider → Agent → Skill workflow fixture (Mock source)

- The existing fixture proving `providerModelSettings` mutation flows into `agentCatalog` model-binding status and into `delegation.testDelegation` receipts continues to pass unchanged.
- The existing fixture proving `providerModelSettings` mutation flows into Stage Workflow `effectiveModelId` (which reads the shared skill store) continues to pass unchanged.

### R3. Independent per-feature rollback

- Rolling back any one of `providerModelSettings`, `agentCatalog`, `delegation`, `skillLibrary` to Mock while the others stay Tauri is already covered by the composition test's per-key rollback block; the gate confirms these four keys are present in that block and asserts the source-mismatch delegation behavior when agentCatalog and delegation diverge.

### R4. Roadmap and evidence

- Mark Task 2.4.1 completed in BACKEND_ROADMAP.md only after the gate test is green alongside the full quality commands.

## Acceptance Criteria

- [ ] A composition test asserts all four Tauri routes coexist without sharing adapters or leaking Mock store state into the real Skill catalog.
- [ ] The existing provider→agent→delegation and provider→stage→skill Mock fixtures still pass.
- [ ] Per-feature rollback for providerModelSettings/agentCatalog/delegation/skillLibrary is asserted (existing coverage accepted).
- [ ] `pnpm test --run`, `pnpm build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, contract verifier, and roadmap verifier pass.
- [ ] BACKEND_ROADMAP.md records Task 2.4.1 as completed and points to Task 3.1.1 as the next implementation task.

## Out Of Scope

- New Rust commands, migrations, IPC DTOs, or capability values.
- StageWorkflow real persistence (Task 6.1.1), ClawHub real integration (Task 8.3.1).
- End-to-end Tauri IPC execution (these routes are exercised at the composition/contract level, not via live invoke in unit tests).
