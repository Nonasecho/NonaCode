# Task 1.4.1 Verification Report

Date: 2026-07-27

## Acceptance Evidence

- Rust shared-source gate: `services::chat_history_integration_tests::conversation_transcript_and_search_share_one_migrated_database` passes on a single migrated in-memory connection.
- Locator regression: the integration fixture uses FTS `message_index = 0` and persisted message `sequence = 1`; search returns sequence 1 and `load_segment` resolves the target.
- Transcript assertions cover order, role, content, timestamps, workspace/conversation scope, and assistant snapshot fields.
- Delete assertions cover API invisibility and zero residual rows in conversation, segment, message FTS, segment FTS, index, share, and active-selection tables.
- Composition tests cover independent Tauri selection, single-key Mock rollback, and browser fallback for Conversation Catalog, Chat Transcript, and History Search.

## Final Commands

| Command | Result |
|---|---|
| `pnpm test --run` | PASS: 198 files, 1363 tests |
| `pnpm build` | PASS: hardcoding guard, security gate, TypeScript checks, Vite build |
| `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` | PASS |
| `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` | PASS |
| `cargo test --manifest-path src-tauri/Cargo.toml` | PASS after locator fix: 87 tests |
| `node .trellis/scripts/verify_contracts.mjs` (twice) | PASS: 40 contracts / 40 slots; archived artifact unchanged both runs |
| `node .trellis/scripts/verify_backend_roadmap.mjs` | PASS: 11 phases / 54 tasks / 40 slots |
| `py -3 ./.trellis/scripts/task.py validate 07-27-chat-history-integration-gate` | PASS: implement 6 entries / check 5 entries |
| `git diff --check` | PASS; only autocrlf informational warnings |

## Review Loop

- First independent review found a production locator bug: FTS position was used as domain sequence, and the initial fixture masked it. The store now reads persisted sequence when a segment exists; the fixture separates index 0 from sequence 1.
- First review also found missing transcript content/scope assertions; these are now explicit.
- Process review found verifier archive-path and ghost-directory edge cases; verifier resolution is archive-aware, content-stable, and fail-closed. Both empty ghost directories were verified and removed non-recursively.
- Final independent code recheck reported no findings. Residual performance risk is bounded N+1 segment reads/JSON parses for up to 50 search results; this is accepted for correctness and can be optimized without changing the contract.

## Non-Blocking Warnings

- Vite reports existing chunks larger than 500 kB.
- Windows Rust linking emits an informational import-library message during tests.
