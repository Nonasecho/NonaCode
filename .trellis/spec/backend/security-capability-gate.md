# Security And Capability Gate

## Scenario: Security capability gate

### 1. Scope / Trigger

Task 0.4.1 establishes the default-deny boundary that applies before any real filesystem, Git, process, network, tunnel, MCP, or Hook execution is composed into the desktop app. This scenario is mandatory whenever a change touches Tauri config/capabilities, direct Tauri dependencies, runtime feature routes, high-risk service composition, workspace path authorization, process/network insertion points, or user-visible native errors.

The executable policy lives in:

- `scripts/security-capability-policy.json` - exact approved inventory, accepted risks, disabled service gates, prerequisites, and named denial evidence.
- `scripts/security-capability-gate.mjs` - structured inventory collection and deterministic policy evaluation.
- `src/test/security-capability-gate.test.ts` - temporary-repository rejection fixtures.

Run `pnpm check:security`. The command is also part of `pnpm build`.

### 2. Signatures

```text
collectSecurityInventory(root, options = {}) -> SecurityInventory
evaluateSecurityInventory(inventory, policy) -> SecurityFinding[]
runSecurityCapabilityGate(options) -> { findings, inventory }

WorkspacePathScope::new(raw_root: impl AsRef<Path>) -> anyhow::Result<WorkspacePathScope>
WorkspacePathScope::resolve_existing(raw_path, expected_kind) -> anyhow::Result<PathBuf>
WorkspacePathScope::resolve_mutation_target(raw_path, expected_kind) -> anyhow::Result<PathBuf>
WorkspacePathScope::resolve_new_child(raw_parent, name: &str) -> anyhow::Result<PathBuf>

safeErrorMessage(
  cause: unknown,
  fallback: string,
  displayableCodes?: readonly AppErrorCode[],
) -> string
```

The gate CLI accepts `--root <repo>`, `--report text|json`, and the test-only/deterministic input `--cargo-metadata-file <json>`. Unknown arguments and unsupported report formats fail closed.

### 3. Contracts

The gate reads Tauri config/capability/package JSON with `JSON.parse`, direct Rust dependencies with `cargo metadata --no-deps --format-version 1`, and RuntimeConfig/composition TypeScript with the compiler AST. It has no environment-variable contract.

`security-capability-policy.json` must contain:

- `version` and `tauri.capabilities` with exact file, identifier, window, and permission sets.
- The current main-window permission set is exactly `core:default`, `dialog:allow-message`, and `dialog:allow-open`; dialog `confirm()` uses the non-deprecated message command permission.
- Exact `javascriptDependencies`, `rustDependencies`, `runtimeFeatureKeys`, and `compositionImports`.
- `forbiddenPermissionPrefixes`, `forbiddenPluginNames`, CSP expected state, and permission-to-risk mappings.
- Each `acceptedRisks[id]` with non-empty `ownerTask`, `reason`, and measurable `removalCondition`.
- All six `serviceGates` with `enabled: false`, non-empty service slots, exact constructor/module mappings, owner tasks, prerequisites, and denial-test names.

Each finding is `{ rule: string, file: string, detail: string }`, sorted by file/rule/detail. `detail` contains only code-owned configuration identifiers, never file contents or secret values. Text mode exits `0` only with no findings; findings and collection/configuration failures exit `1`. JSON mode emits `{ findings, inventory }` and uses the same exit contract.

Inventory rules are exact and default-deny:

- Non-string permission objects fail until identifier and allow/deny scopes are explicitly represented in policy.
- Wildcard, fs, shell, and HTTP permissions are denied.
- New Tauri JavaScript/Rust dependencies, including npm aliases, are denied; fs/shell/http plugins remain forbidden.
- Remote capability URLs, `webviews`, `local`, `platforms`, and other unreviewed capability fields are denied.
- Runtime feature keys, Tauri composition imports, and high-risk service constructor/module pairs are exact-allowlisted.
- Low-risk config-backed routes such as Agent Catalog/Delegation still require exact feature/import review. Their addition does not authorize filesystem, process, network, plugin, permission, or workspace-write capability.

`WorkspacePathScope` requires absolute UTF-8 paths, canonicalizes existing paths, checks containment with component-aware `Path::strip_prefix`, derives new targets from an authorized canonical parent plus one validated child name, and rejects root mutation. It is prevalidation, not a durable authorization token: real consumers must bind validation to the syscall with directory handles/open-at or no-follow semantics where available, `create_new`, revalidation after open, and atomic operation-specific helpers.

Process execution uses executable + argv, never a user-authored shell command string. Workspace cwd uses `WorkspacePathScope`. Env/header names are code-owned and their values never enter snapshots, events, retry state, errors, or tracing. Network consumers parse URLs, reject credentials/disallowed schemes/private destinations/cross-policy redirects, and define timeout, size, concurrency, cancellation, and cleanup limits. Task 0.7.1 lifecycle and Task 6.2.1 authorization remain prerequisites.

IPC normalization and UI display are separate. `AppError.fromUnknown` retains structured/legacy transport compatibility; `safeErrorMessage` displays only allowlisted `AppError` codes with non-sensitive messages. Context and arbitrary unknown/native/string/object/proxy failures use a fixed caller-owned fallback. A secret-bearing adapter projects requests onto a closed DTO, preserves only a validated error code, replaces the message with a code-owned constant, and drops context. A UI surface that requires unconditional redaction passes an empty displayable-code list so even a future allowlisted `AppError` cannot pierce the fallback. Tracing contains only code-owned operation/resource/field/status/count values.

Current accepted risks are `SEC-CSP-NULL` (`csp: null`) and `SEC-CORE-DEFAULT` (`core:default`), both owned by Task 10.5.1 (release gate) after Task 0.8.1 completed compile/test-level verification on 2026-07-26; packaged-runtime removal evidence remains outstanding. A passing gate proves reviewed-state stability, not that either state is secure.

| Gate | Slots | Owner tasks |
|---|---|---|
| File tree | `fileTree`, `workspaceDocument` | Task 4.1.1 |
| SCM | `scm`, `gitReview` | Tasks 4.2.1, 4.3.1 |
| Terminal | `terminal`, `backgroundJobs` | Task 9.1.1 |
| Tunnel | `tunnel` | Task 9.2.1 |
| MCP | `mcpHub`, `mcpServer` | Tasks 8.1.1, 8.2.1, 8.2.2 |
| Hook | `hooks`, `systemToolSettings` | Task 9.3.1 |

Policy metadata never enables a service. Until prerequisites and named denial evidence exist in executable tests, capability reporting remains unavailable/disabled and composition remains Mock.

### 4. Validation & Error Matrix

| Condition | Required result | Assertion |
|---|---|---|
| Capability file/id/window/permission drift | `capability-*-set` or `capability-identifier` finding; exit 1 | Finding names the config file without dumping contents |
| Permission contains `*` | `wildcard-permission`; exit 1 | Fixture covers wildcard independently |
| Permission starts `fs:`, `shell:`, or `http:` | `forbidden-permission`; exit 1 | One fixture per prefix |
| Permission entry is an object | `unsupported-permission-entry`; exit 1 | Scoped object is not silently flattened |
| Remote URL or unreviewed capability field | `remote-capability-url` or `unreviewed-capability-field`; exit 1 | Remote/webview fixtures fail |
| Direct or npm-aliased forbidden plugin | `forbidden-tauri-plugin`; exit 1 | fs/shell/http and npm alias fixtures fail |
| CSP or accepted-risk record drifts | `csp-policy-drift`, `missing-risk-record`, or `invalid-risk-record`; exit 1 | Owner/reason/removal condition are mandatory |
| Runtime route/import/implementation drifts | runtime/composition finding; exit 1 | Reviewed Agent routes/imports are exact; disabled high-risk slot cannot use a real constructor |
| Path is relative, traversing, outside root, or an escaping symlink/junction | `ServiceError::Validation` | Public error does not expose the raw path |
| Existing path is absent | `ServiceError::NotFound` | Resource is a code-owned label |
| Entry kind/name/root mutation is invalid | `ServiceError::Validation` | No syscall occurs through an invalid target |
| New child already exists | `ServiceError::Conflict` | Existing entry is not overwritten |
| Filesystem permission/I/O fails | anyhow source retained for `CommandError` classification | Raw OS chain is not returned over IPC |
| Error is unknown or message/code is not displayable | Caller-owned fallback | No raw stringify or context output |
| Message resembles token/header/payload/command/path content | Caller-owned fallback | Sensitive substring is absent from UI text |
| Secret-bearing request has unknown top-level/nested properties | Explicit closed DTO projection | Undeclared `secret`/`sourceText`/private fields never reach `invoke` |
| Secret-bearing structured/legacy error contains private text | Preserve validated code only; fixed message and no context | Adapter and UI output contain no backend text |

### 5. Good/Base/Bad Cases

- Good: current exact capability/dependency/runtime/composition inventory passes, all six service gates stay disabled, and only approved Mock implementations are composed.
- Base: a reviewed future permission/plugin change adds an owner, exact policy entry, risk/rollback evidence, and named rejection tests in the same change before enablement.
- Bad: regenerating the allowlist to accept drift; adding wildcard/fs/shell/http/remote capability; enabling a real high-risk constructor without prerequisites; using lexical path prefixes; passing a user string to a shell; displaying `String(cause)`.

### 6. Tests Required

- Real-repo gate: assert `pnpm check:security` exits 0 and produces no findings.
- Temporary-repo fixtures: assert non-zero status and the exact rule for wildcard, each fs/shell/http permission and plugin, object permission, npm alias, remote URL, unreviewed field, CSP/risk drift, runtime route/import drift, and non-Mock composition.
- Path scope unit tests: assert canonical in-root success; relative/outside/traversal/root/kind/name/conflict rejection; platform-supported symlink/junction escape; not-found and permission/I/O classification at the first real consumer; operation-bound race/no-follow behavior when mutation is introduced.
- Error helper/unit boundary tests: assert allowlisted safe `AppError` messages display on ordinary surfaces; native/string/object/proxy and token/credential/header/payload/command/path-like messages return the fixed fallback; secret/authored-content surfaces reject message/context passthrough even for an otherwise displayable code, strip undeclared request properties, and cover Agent instructions/descriptions/roles/labels/task summaries.
- Integration checks: assert the current `tauri::generate_handler!` command inventory, RuntimeConfig keys, service slots, Mock composition, contract verifier, roadmap verifier, TypeScript build/tests, and Rust fmt/clippy/tests remain green.

### 7. Wrong vs Correct

Wrong:

```ts
setError(String(cause));
```

Correct:

```ts
setError(safeErrorMessage(cause, 'Unable to complete the operation.'));
```

Wrong:

```rust
if candidate.to_string_lossy().starts_with(root.to_string_lossy().as_ref()) {
    operate(candidate)?;
}
```

Correct:

```rust
let scope = WorkspacePathScope::new(root)?;
let target = scope.resolve_existing(candidate, FsEntryKind::File)?;
// The real consumer must still bind authorization to the open/read syscall.
operate_with_no_follow_or_revalidation(target)?;
```

Changing the policy is a security review, not routine baseline regeneration. A new permission, plugin, capability field, feature route, or implementation must update policy, tests, risk ownership, and rollout/rollback evidence together.

## Quality Check

- [ ] `pnpm check:security` passes against the real repository.
- [ ] Every newly supported shape and every denial branch has a fixture with an exact assertion; current-state pass alone is insufficient.
- [ ] High-risk slots still resolve to policy-approved Mock constructors while disabled.
- [ ] Accepted-risk records retain owner, reason, and measurable removal condition.
- [ ] Path consumers bind authorization to the operation and cover traversal, outside root, symlink/junction escape, root mutation, race handling, and permission errors.
- [ ] Process/network consumers cover shell injection, cwd/env policy, private destinations, redirects, limits, cancellation, and cleanup.
- [ ] Errors/events/traces contain no secret, private payload, authored command/env/header value, absolute path, or raw cause; secret-bearing request DTOs are closed projections and their UI fallbacks cannot display structured backend messages.
