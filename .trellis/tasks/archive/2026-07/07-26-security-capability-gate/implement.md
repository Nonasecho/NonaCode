# Implementation Plan

- [x] 1. 新增机器可读 security capability policy，登记 exact permissions/plugins、禁止项、accepted risks 和六类 capability owner/evidence。
- [x] 2. 实现 inventory collector 与纯 evaluator；CLI 结构化读取 Tauri JSON、capabilities、package dependencies 和 Cargo metadata，输出稳定 findings。
- [x] 3. 增加 security gate fixture tests，覆盖当前通过以及 wildcard/new permission、fs/shell/http、remote URL、CSP risk drift 的拒绝路径。
- [x] 4. 增加 `pnpm check:security` 并接入 `pnpm build`；确认 hardcoding gate 与 security gate 可独立运行。
- [x] 5. 在 Rust `services/security` 建立 workspace path scope helper，复用现有 `ServiceError`/anyhow 分类，补齐 canonical/root/kind/name/traversal/symlink tests。
- [x] 6. 新增 TypeScript safe error display/redaction helper及测试；迁移本任务触及的高风险错误路径，避免 raw `String(cause)`。
- [x] 7. 把 capability matrix、process/network insertion points、CSP/core accepted-risk lifecycle 写入 backend spec，确保后续纵向切片 pre-dev/check 清单引用。
- [x] 8. 运行 focused gate/helper tests，并检查当前六类服务仍为 Mock、无新 commands/plugins/permissions/features。
- [x] 9. 运行完整 TypeScript/Rust/roadmap/Trellis/whitespace gates，完成独立 security/code review。
- [x] 10. 在 `BACKEND_ROADMAP.md` 标记 Task 0.4.1 完成并把下一任务指向 Task 0.5.1。

## Validation Commands

```powershell
pnpm check:security
pnpm test --run src/test/security-capability-gate.test.ts src/shared/safeErrorMessage.test.ts
pnpm test --run
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-security-capability-gate
git diff --check
```

## Validation Results (2026-07-26)

- `pnpm check:security`: passed.
- Focused frontend tests: 3 files, 44 tests passed.
- `pnpm test --run`: 195 files, 1273 tests passed.
- `pnpm build`: passed; only the pre-existing Vite chunk-size warning remains.
- Rust fmt and clippy (`-D warnings`): passed.
- Rust tests: 33 passed; MSVC emitted linker informational stdout while creating the import library.
- Contract verifier: 40 contract files and 40 `AppServices` slots verified.
- Roadmap verifier: 11 phases, 54 unique tasks, 181.5-357 person-days, and 40 slots verified.
- Independent acceptance/spec reviews completed; missing explicit denial fixtures and seven-section code-spec structure were corrected before final validation.

## Review Gates

- Policy allowlist 与真实 `tauri.conf.json`、capability files、direct package/Cargo dependencies 逐项核对；不以 lockfile transitive HTTP/runtime crate 误判 direct plugin。
- Gate tests 必须通过临时 repo fixture 证明拒绝行为，不只断言当前配置。
- Path authorization 必须基于 canonical OS path 组件，不使用字符串 prefix；root、outside 与 symlink escape 的错误不包含原始路径。
- Command/network matrix 不允许 shell string、未授权 cwd/env、private-network default allow 或无界资源。
- Safe error display 不改变 `AppError.fromUnknown` 的 IPC structured/legacy compatibility；UI helper不输出 raw object/context。
- `src-tauri/src/lib.rs` 的 14 个 commands、`RuntimeConfig.features` 的三个 keys 和六类 Mock composition保持不变。

## Rollback Points

- Gate collector 若产生平台误报：保留 policy与拒绝 tests，临时回退 build hook，修复 collector 后重新启用；不得放宽禁止项。
- Rust helper没有 production consumer，可独立移除；无数据库、用户文件或 migration 回滚。
- Safe error helper按调用点回退，不影响 service state；若文案兼容回归，保留 redaction tests并调整 allowlisted message policy。
