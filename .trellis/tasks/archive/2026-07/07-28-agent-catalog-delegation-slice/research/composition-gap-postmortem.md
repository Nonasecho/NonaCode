# Composition Gap Postmortem

## Symptom

The Agent Catalog backend, IPC commands, and TypeScript Tauri adapters existed, but the Agent settings page still displayed seeded Mock state and additions were not durable.

## Root Cause

`createAppServices` remained the authoritative runtime boundary and still assigned both `agentCatalog` and `delegation` to one `MockAgentSettingsService`. No `RuntimeConfig.features.agentCatalog` or `RuntimeConfig.features.delegation` key selected the new adapters. Consequently, the UI never called the new Rust commands; backend implementation tests could pass while product behavior remained unchanged.

The earlier completion description conflated implementation availability with composition activation. It did not require evidence from the actual dependency-injection slot used by `AppShell`.

## Prevention

- Treat each roadmap backend task as an end-to-end vertical slice: store, command registration, mapper, Tauri service, runtime feature key, composition selection, UI capability, and rollback tests.
- Never mark an `AppServices` slot `IPC complete` from Rust or transport evidence alone.
- Require composition tests for desktop default, browser fallback, and independent Mock rollback.
- When two contracts share one aggregate, test both mixed-source directions even if fixtures currently share IDs and revisions; fail closed rather than infer coherence from coincidental data.
- Keep downstream Mock consumers on private Mock stores until their owner task instead of silently copying or bridging real state.
- Update `BACKEND_ROADMAP.md` counts only after the selected application service is proven by composition tests.

## Task 2.2.1 Application

Agent Catalog and Delegation receive separate runtime keys and Tauri services. If their effective sources differ, Delegation is replaced with a no-call validation failure because it cannot safely validate a route against a catalog from another aggregate. Both capabilities remain simulated for delegation/execution; only catalog persistence changes from `session-only` to `config`.
