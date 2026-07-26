# Implementation Plan

- [x] 1. 为 `rusqlite` 启用 `backup` feature，并在 `db/mod.rs` 条件注册 test-only recovery module。
- [x] 2. 实现三库 descriptor、version/integrity helper和 v11/v0/v2 programmatic fixture builder。
- [x] 3. 实现 Online Backup API 驱动的 staged backup/restore helper；拒绝 existing target/staging，加入第 N 库 test-only failpoint，保持三库相对布局。
- [x] 4. 增加三库升级测试，验证 chat/memory 代表数据、v12 indexes、config constraints、memory trigram FTS 与 v12/v1/v3 versions。
- [x] 5. 增加 WAL-resident sentinel backup/restore drill、existing target/staging保护、backup/restore mid-copy failpoints和 cross-DB partial failure -> byte-stable backup -> restore -> retry tests。
- [x] 6. 新增七段式 `.trellis/spec/backend/migration-recovery.md`，同步 backend index、rust structure、vertical slice recovery入口。
- [x] 7. 更新 `BACKEND_ROADMAP.md`：Task 0.5.1 完成，下一任务改为 0.6.1；保持任务/合同/slot统计不变。
- [x] 8. 运行 focused Rust tests和独立 recovery/security review，修复 finding。
- [x] 9. 运行 Rust fmt/clippy/test、完整 frontend test/build、security/contract/roadmap/Trellis/whitespace gates。

## Validation Commands

```powershell
cargo test --manifest-path src-tauri/Cargo.toml db::recovery
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm check:security
pnpm test --run
pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-migration-upgrade-recovery-harness
git diff --check
```

## Validation Results (2026-07-26)

- Focused recovery tests: 4 passed.
- Rust fmt and clippy (`-D warnings`): passed.
- Rust full tests: 37 passed; MSVC emitted informational linker stdout while creating the import library.
- Security capability gate: passed.
- Frontend full tests: 195 files, 1273 tests passed.
- Production build: passed; only the pre-existing Vite chunk-size warning remains.
- Contract verifier: 40 contract files and 40 `AppServices` slots verified.
- Roadmap verifier: 11 phases, 54 unique tasks, 181.5-357 person-days, and 40 slots verified.
- Independent code and acceptance reviews completed; config path/index and restore conflict gaps were corrected before final validation.

## Review Gates

- Backup uses SQLite API, not main-file-only `fs::copy`; WAL-committed rows must survive snapshot/restore.
- Final backup/restore directory is published only after all three files pass `quick_check`; existing targets are never overwritten.
- Backup/restore failpoints after the first file prove helper-created staging cleanup and no final publication; preexisting target/staging sentinels remain untouched.
- Test proves actual cross-DB partial commit versions rather than assuming atomic startup.
- Fixtures come from registered migrations and representative SQL, not checked-in SQLite binaries or invented future schema.
- No production command/startup/composition behavior changes; no down migration claim.
- Errors/assertions do not expose absolute temp paths or representative private payload in product logs.

## Rollback Points

- `rusqlite backup` integration若平台不兼容：保留 fixture/upgrade tests与spec，回退 backup helper后改用 SQLite-supported equivalent；不得退回裸复制 WAL 主文件。
- Recovery module是 test-only，可独立移除；没有 migration、数据库版本或用户文件需要回滚。
