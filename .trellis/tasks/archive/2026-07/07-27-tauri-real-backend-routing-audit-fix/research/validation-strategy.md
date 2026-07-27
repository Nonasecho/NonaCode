# Validation And Real Tauri Smoke Strategy

## Automated Evidence

1. Runtime adapter/config/composition tests model the actual Tauri v2 marker and browser fallback.
2. UI tests cover native-port delegation, workspace add/cancel/pending state, Health replacement races, empty real-shaped catalogs, and unavailable chat writer behavior.
3. Rust tests cover active-workspace isolation, atomic rollback, upgraded FTS repair/search, Unicode snippet offsets, deterministic ordering, conversation display paths, and Provider preview parity.
4. Full repository gates cover strict TypeScript, hardcoding, security inventory, all frontend/Rust tests, contract/roadmap consistency, task validity, and whitespace.

## Desktop Runtime Smoke

- Launch the branch through Tauri dev or the built desktop binary; do not use a browser Vite page as evidence.
- Confirm `globalThis.isTauri === true` while `window.__TAURI__` remains absent.
- Confirm the header reports the real database versions (currently 14/2/3), not the 1/1/1 Mock fixture.
- Confirm workspace/conversation/pipeline lists reflect SQLite state and do not contain fixture-only values unless they are truly persisted.
- Click add workspace and verify the native dialog opens. First cancel. Then, where UI automation is reliable, add a newly created temporary directory, refresh/relaunch, verify it remains selected, remove it, and verify the directory still exists.
- Open Provider settings and verify persisted/source-neutral presentation without submitting a secret.
- Confirm a real conversation can be created/read, while message write controls clearly remain unavailable until Task 5.1.1.

## Safety

- Use a dedicated temporary workspace directory and remove only its catalog entry. Do not delete user directories or database files.
- Do not mutate Provider credentials or existing conversations during smoke.
- Stop only processes started by this task. If another dev server/app instance owns the configured port, reuse or choose a non-conflicting route without terminating user work.
- Record screenshots/logs outside the commit or in task research only when they contain no absolute private paths or user content.

## Runtime Evidence And Limitation

- The first `pnpm tauri dev --no-watch` attempt reached the real v13 databases and exposed a startup panic: the existing `chatHistoryMessageFts` physical schema lacked `cwd_key` even though its `user_version` was 13. This invalidated the original no-migration assumption and led to the forward v14 repair.
- After the v14 repair, the same command kept the branch-built `target/debug/nonacode.exe` process running. The real chat-history database reached v14, `PRAGMA quick_check` returned `ok`, and `chatHistoryMessageFts` exposed `cwd_key`; the task-started app/Tauri/Vite processes and port 1420 listener were then removed.
- Read-only inspection found zero real rows matching `/mock/workspace`, `Mock Project`, or the three Pipeline fixture titles. The real databases were 14/2/3 after migration.
- This host has no repository-provided desktop UI driver. DOM/header capture, native picker cancel, and temporary-directory add/relaunch/remove remain manual UI observations; no workspace, Provider credential, or conversation was mutated during automated smoke.
