# SCM Vertical Slice — Implementation Plan

执行顺序与验证命令。每步独立可验证，出错可回滚。

## Step 1 — 引入 gix 依赖 + 安全策略登记

**文件**：
- `src-tauri/Cargo.toml`（加 gix）
- `scripts/security-capability-policy.json`（rustDependencies / runtimeFeatureKeys / compositionImports / scm gate）

**验证**：
- `cargo check --manifest-path src-tauri/Cargo.toml` 通过
- `pnpm check:security` 通过

## Step 2 — Rust SCM store（核心）

**文件**：
- `src-tauri/src/services/scm/mod.rs`（DTO + ScmStore 结构体）
- `src-tauri/src/services/scm/store.rs`（load / history public 方法 + 测试 harness）
- `src-tauri/src/services/scm/git_ops.rs`（gix 封装：open_repo / read_status / read_branches / read_history）
- `src-tauri/src/services/mod.rs`（加 `pub mod scm;`）

**关键点**：
- DTO 全部 `#[serde(rename_all = "camelCase")]`，字段对齐 `src/domain/workspaceGit.ts`
- `load`/`history` 是同步函数（store 本身不 async，由 command 层 spawn_blocking）
- 复用 `WorkspacePathScope` 做路径校验
- changes 排序键：area order → path → id
- 大仓库上限：changes 5000 / commits 500

**验证**：
- `cargo test -p nonacode --lib services::scm` 全绿
- 测试覆盖：非 git 目录、空 git 仓库、有 staged/unstaged/untracked/conflicted 的仓库、history 降序、跨分支 inspected 视图
- fixture 用 `std::process::Command::new("git")` 在 `tempfile::tempdir()` 里造

## Step 3 — Rust commands + AppState + handler

**文件**：
- `src-tauri/src/commands/scm.rs`（scm_load / scm_history，async + spawn_blocking）
- `src-tauri/src/commands/mod.rs`（加 `pub mod scm;`）
- `src-tauri/src/lib.rs`（AppState 加 scm_store 字段 + 构建 + manage + generate_handler）

**验证**：
- `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` 通过
- `cargo test --manifest-path src-tauri/Cargo.toml` 全绿

## Step 4 — TS feature routing

**文件**：`src/app/runtimeConfig.ts`（RUNTIME_FEATURE_KEYS / features 类型 / createDefaultRuntimeConfig 三处）

**验证**：`pnpm tsc --noEmit` 通过（satisfies 强制完整性）

## Step 5 — TS capabilities 类型扩展

**文件**：`src/domain/workspaceGit.ts`
- `ScmCapabilities.source` → `'mock-scenario' | 'tauri-git'`
- `ScmCapabilities.persistence` → `'memory' | 'filesystem'`
- 加 `tauriScmCapabilities` 常量

**验证**：`pnpm tsc --noEmit` 通过；`pnpm test --run src/domain/workspaceGit` 全绿

## Step 6 — TS IPC DTO + mapper

**文件**：
- `src/adapters/tauri/ipc/scm.ts`（DTO 接口 + Args 包装）
- `src/adapters/tauri/mappers/scmMapper.ts`（mapScmWorkspaceSnapshotIpc / mapGitHistorySnapshotIpc）
- `src/adapters/tauri/mappers/scmMapper.test.ts`（malformed / validator 违规 / 正常映射）

**验证**：`pnpm test --run src/adapters/tauri/mappers/scmMapper` 全绿

## Step 7 — TauriScmService adapter

**文件**：`src/services/TauriScmService.ts`
- `class TauriScmService implements ScmService`
- `load`/`history` → invoke + mapper
- `SCM_ERROR_MESSAGES` + `normalizeScmError`

**验证**：`pnpm tsc --noEmit` 通过

## Step 8 — composition wiring

**文件**：`src/app/createAppServices.ts`
- `scmService` 改为 `isMock(config.features.scm) ? MockScmService : TauriScmService`
- `gitReviewService` 保持不变

**验证**：`pnpm check:security` 通过（feature 三元 AST 解析）

## Step 9 — transport + composition 测试

**文件**：
- `src/services/TauriServices.test.ts`（新增 SCM transport describe 块）
- `src/mocks/fixtures/`（SCM IPC payload 构造器）
- 影响面：`createAppServices.test.ts` / `security-capability-gate.test.ts` / `runtimeConfig.test.ts` / `workspaceGit.test.ts`

**验证**：`pnpm test --run` 全绿

## Step 10 — 质量门禁 + 文档

**命令**（全部必须通过）：
```
pnpm test --run
pnpm build
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

**文档**：`BACKEND_ROADMAP.md`
- Task 4.2.1 状态 → 已完成 + 实际交付说明
- 标注"取消支持未实现（已知限制）"
- 服务矩阵 scm 行 → IPC complete
- 下一步 → Task 4.3.1

## Step 11 — 合并到 master

1. 展示 commit plan，等用户确认
2. 单个 commit 提交到分支
3. checkout master + merge 分支
4. `task.py archive` 归档

## 回滚点

- 任一步骤失败：`git checkout .`（未 commit 的改动）或 `git reset --hard <prev>`
- 合并后发现问题：`git reset --hard HEAD~1`（master 上回退一个 commit）
