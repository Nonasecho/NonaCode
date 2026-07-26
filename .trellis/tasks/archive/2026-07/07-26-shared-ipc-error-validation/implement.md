# Implementation Plan

- [x] 1. 在 `commands/error.rs` 建立 typed code、safe envelope、constructors、typed `anyhow` fallback 与 serialization/classification tests。
- [x] 2. 将 Health、Workspace、Ledger 的 14 个 registered commands 迁移到 `CommandResult`，对已知 validation/conflict guard 显式分类。
- [x] 3. 扩展 `AppErrorCode` 与 `AppError.fromUnknown` 的 structured/legacy 双格式解析，并补齐 shared type tests。
- [x] 4. 新增 fresh IPC payload fixtures 和 mapper error assertion helper；Workspace mapper 统一使用 `expectEnum`。
- [x] 5. 重构/扩充 Health、Workspace、Pipeline mapper tests，覆盖 scalar、enum、nullability、array/object 和 nested failures。
- [x] 6. 扩充 Tauri transport tests，覆盖 structured/legacy rejection、code/context preservation 和 conflict short-circuit。
- [x] 7. 运行 focused tests，修复失败并检查无 command/casing/capability 回归。
- [x] 8. 运行完整 TypeScript/Rust/roadmap/Trellis/whitespace gates，并进行独立 code review。
- [x] 9. 评估并更新 backend spec；在 `BACKEND_ROADMAP.md` 标记 Task 0.3.1，更新下一任务指针。

## Validation Commands

```powershell
pnpm test --run src/shared/types.test.ts src/adapters/tauri/mappers/healthMapper.test.ts src/adapters/tauri/mappers/workspaceMapper.test.ts src/adapters/tauri/mappers/pipelineMapper.test.ts src/services/TauriServices.test.ts
pnpm test --run
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-shared-ipc-error-validation
git diff --check
```

## Review Gates

- Rust error JSON 与 TypeScript allowlist 字面量逐项核对。
- 所有 `src-tauri/src/commands/*.rs` 搜索确认无 `Result<..., String>`、`err.to_string()` 或 raw error formatting。
- 所有既有 invoke command 名、argument keys、response mappers 和 Pipeline capability assertions 保持不变。
- 测试 fixture 仅位于 `src/test/`，不进入生产 import graph。

## Rollback Point

如果 Rust structured rejection 与当前 Tauri runtime 不兼容，回退 commands 的 `CommandResult` 迁移；保留 `AppError.fromUnknown` 双格式能力、mapper harness 和 fixture。无数据库或用户数据恢复步骤。
