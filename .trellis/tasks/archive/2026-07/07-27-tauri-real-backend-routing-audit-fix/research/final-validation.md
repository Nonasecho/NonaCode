# Final Validation Evidence

## Automated Gates

Executed on 2026-07-27/28 from `fix/tauri-runtime-routing-audit`:

| Command | Result |
|---|---|
| `pnpm test --run` | Passed: 201 files, 1393 tests |
| `pnpm check:hardcoding` | Passed: 1 baselined finding, 0 new, 0 stale |
| `pnpm check:security` | Passed |
| `pnpm build` | Passed: TypeScript checks and Vite production build; only the existing large-chunk warning remained |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | Passed |
| `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | Passed |
| `cargo test --manifest-path src-tauri/Cargo.toml` | Passed: 107 tests |
| `node .trellis/scripts/verify_contracts.mjs` | Passed: 40 contract files and 40 `AppServices` slots |
| `node .trellis/scripts/verify_backend_roadmap.mjs` | Passed: 11 phases, 54 unique tasks, 40 `AppServices` slots |
| `py -3 ./.trellis/scripts/task.py validate 07-27-tauri-real-backend-routing-audit-fix` | Passed: both context manifests valid |
| `git diff --check` | Passed |

Focused evidence also passed for the Tauri v2 runtime/composition boundary, AppShell (109 tests), Tauri transports/platform adapter, Pipeline scope/atomic rollback/idempotent start, Conversation/History Search/Workspace, and Provider preview parity/redaction. Five legacy/malformed-v13 migration tests prove row/`rowid` preservation and fail-closed schema/tokenizer/options handling without advancing `user_version`; recovery tests prove workspace reconciliation and History Search after deleting the original source data directory.

## Independent Review Resolution

- Added `dialog:allow-message` to the main-window capability, executable policy, security fixtures, and Tauri-generated capability inventory; `dialog:allow-open` remains the only directory-picker permission.
- Tightened v14 to accept only the full code-owned current or legacy FTS DDL, including column order, indexed/`UNINDEXED` attributes, table options, and trigram tokenizer. Missing columns, wrong index attributes, extra options, and non-trigram schemas fail closed at v13.
- Made legacy `start_pipeline` idempotent for `dispatched` and `running`, preventing the composite create result from being demoted back to `dispatched`; terminal restart still conflicts.
- Recovery fixtures now use a real absolute workspace path, assert reconciled keys in all three fact tables, perform a real History Search hit, and prove restored databases no longer depend on the original source directory.
- A broader terminal-state mutation model for `finish_stage_entry`, `finish_pipeline`, and `increment_retry` remains part of Task 6.4.1. It is not reclassified as completed lifecycle parity in this corrective task.

## Real Tauri Runtime Smoke

1. Read-only preflight found real database versions 13/2/3 and zero persisted matches for `/mock/workspace`, `Mock Project`, or the three Pipeline fixture titles.
2. The first `pnpm tauri dev --no-watch` launch reached the real databases but failed during workspace initialization because the physical v13 `chatHistoryMessageFts` table lacked `cwd_key`. The database version alone had hidden an old-schema drift caused by an earlier in-place edit to migration 004.
3. Chat-history v14 was added as a schema-inspecting, transactional FTS rebuild. Focused legacy-v13 and recovery tests passed before retrying the desktop launch.
4. The second `pnpm tauri dev --no-watch` launch kept the branch-built `target/debug/nonacode.exe` process running. The real chat-history database reached v14, `PRAGMA quick_check` returned `ok`, and `chatHistoryMessageFts` exposed `cwd_key`.
5. Only processes started by the smoke were stopped. The NonaCode app/Tauri/Vite processes and port 1420 listener were confirmed absent afterward.

The host has no repository-provided desktop UI driver. No claim is made that automation visually captured the header or exercised the native picker. Picker cancellation and temporary-directory add/relaunch/remove remain manual UI observations; automated adapter, composition, AppShell, Rust persistence, and non-deletion tests cover those code paths without mutating a real workspace catalog.

## Delivery Boundary

- `src-tauri/Cargo.toml` remains a pre-existing line-ending/stat-only worktree entry with no content diff and is excluded from staging.
- No Provider credential, conversation, workspace catalog entry, or user directory was changed during smoke.
- No remote push is authorized or performed.
- Independent review is complete with no unresolved blocker in scope. Delivery uses one task-owned `fix(...)` work commit fast-forwarded into local `master`; no push is performed, and the pre-existing Cargo stat-only state remains excluded.
