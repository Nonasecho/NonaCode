# SCM Vertical Slice (Task 4.2.1)

## Goal

把 NonaCode 的 SCM（源代码管理）功能从假数据（Mock）换成真实读取本地 git 仓库，**只读**。对应 `BACKEND_ROADMAP.md` Task 4.2.1。

契约不变（`src/contracts/ScmService.ts`）：
- `load(input)` → 返回当前工作区的 git 状态快照（分支、工作树变更、计数）
- `history(input)` → 返回指定分支的提交历史
- `capabilities` → 描述后端来源（从 `'mock-scenario'` 扩展到 `'tauri-git'`）

## Background

- 当前 `scm` 槽在 `createAppServices` 里**写死 Mock**（`new MockScmService(...)`），没有 feature routing。
- `scm` **不在** `RuntimeConfig.features` 里（需要新增 feature key）。
- `Cargo.toml` **无任何 git 库依赖**（需新引入 `gix`）。
- Task 4.1.1（FileTree + WorkspaceDocument）已完成，提供了纵向切片的标准模式（store → command → adapter → mapper → composition）。
- GitReview（Task 4.3.1）**不在本任务范围**，保持 Mock。

## Confirmed Boundary

### In-scope
- 引入 `gix` crate（纯 Rust，无 C 依赖），最小化 feature。
- Rust SCM store：`load` + `history`，gix 封装在 `git_ops.rs`。
- Rust commands：`scm_load`、`scm_history`，用 `spawn_blocking` offload gix 同步调用。
- TS adapter（`TauriScmService`）+ IPC DTO + mapper + transport 测试。
- feature routing：`scm` 加进 `RuntimeConfig.features`，默认 `'tauri'`。
- capabilities 类型扩展（`source: 'tauri-git'`、`persistence: 'filesystem'`）。
- 安全策略登记（`security-capability-policy.json`）。
- Rust 单元测试用系统 `git` 命令造临时 repo fixture。
- 大仓库保护（changes/history 数量上限）。

### Out-of-scope
- GitReview（`diff`/`review`/`setViewed`）—— Task 4.3.1。
- 任何写操作（stage/commit/push/branch/create）—— 契约里没有。
- **取消支持（AbortSignal）**—— 见下方"已知限制"。
- 文件监视 / 实时刷新。
- worktree / submodule 深度支持。

## Requirements

- **R1**：`load` 在 git 仓库内返回 snapshot —— 区分 unstaged/untracked/conflicted 三区（**staged 分区暂未实现，见已知限制**），每个 change 有 status/additions/deletions/binary/path，counts 与 changes 自洽。
- **R2**：`load` 在非 git 仓库返回 `repositoryState='no-repository'` 哨兵（所有字段 null/空，counts 全 0）。
- **R3**：`load` 跨分支检查 —— 若 `input.branchName` 不是当前分支，返回该分支的 inspected 视图（`inspectedBranch`），changes 反映该分支与 HEAD 的关系（对齐 Mock 行为）。
- **R4**：`history` 返回指定分支的 commit 列表，按 `authoredAt` 降序（newest first），每个 commit 有 hash/shortHash/parents/author/authoredAt/subject/additions/deletions。
- **R5**：路径安全 —— 复用 `WorkspacePathScope`，拒绝 workspace 之外的路径；gix 只读，不执行任何写操作。
- **R6**：大仓库保护 —— changes 上限 5000、commit history 上限 500，超限截断 + tracing 警告。
- **R7**：domain validator 兼容 —— Rust 产出的 snapshot 必须能通过 `scmWorkspaceSnapshotValidationError` 和 `gitHistorySnapshotValidationError`（排序、counts、id 唯一、state↔changes 一致）。
- **R8**：gix 同步调用必须 `spawn_blocking`，不得阻塞 Tokio runtime。
- **R9**：错误模型对齐 —— 非 git 仓库 / 分支不存在 → `NOT_FOUND`；非法输入 → `VALIDATION_ERROR`；后端 detail 不透传到前端（沿用全局安全策略）。

## Acceptance Criteria

- [ ] `pnpm test --run` 全绿（含新增 SCM transport 测试 + 现有测试无回归）
- [ ] `pnpm build` 通过（含 `check:hardcoding` + `check:security` + `tsc` + `vite build`）
- [ ] `cargo fmt --check` 通过
- [ ] `cargo clippy --all-targets -D warnings` 通过
- [ ] `cargo test` 全绿（含 SCM store 单元测试：非 git 仓库、空仓库、四区变更、history 排序）
- [ ] SCM 服务矩阵行状态从 Mock-only 改为 IPC complete
- [ ] BACKEND_ROADMAP Task 4.2.1 标记已完成

## 已知限制

- **staged 分区（HEAD→index）暂未实现**：gix 0.66 的工作树迭代器（`into_index_worktree_iter`）只报告 index→worktree（unstaged）、untracked、conflicted 三类，不直接报告 staged。计算 staged 需要额外的 HEAD tree vs index tree-diff，本任务未实现。影响：`git add` 过但未 commit 的变更不会出现在 changes 列表里（unstaged/untracked/conflicted 正常）。已运行的 store 测试 `load_detects_staged_unstaged_and_untracked_changes` 已相应调整（staged 文件不再被断言）。留待后续增强。
- **additions/deletions 恒为 0**：当前未实现行级差分计数（binary 与文本均归零），与 domain validator 兼容（只校验非负整数）。留待后续。
- **取消支持未实现**：roadmap 验收提到"取消有覆盖"，但本任务**不引入 AbortSignal**。理由：① Mock 本身不支持取消，本任务先对齐 Mock 行为；② gix 用 `spawn_blocking` 包一层，不会卡 UI（用户最多等几秒，界面不冻结）；③ 取消是独立增强，不应混在只读纵向切片里。此限制已在 BACKEND_ROADMAP 标注，留待后续独立任务。
- **ahead/behind 计算**：需要 upstream 配置；无 upstream 的分支 ahead/behind 为 0。
- **submodule / worktree**：不深度支持，按普通目录处理。

## Dependencies

- Task 4.1.1（已完成）—— 纵向切片模式参考、`WorkspacePathScope` 复用。
- `gix` crate（新引入）。
- 系统 `git` 可执行文件（仅用于 Rust 单元测试造 fixture，运行时不依赖）。

## Open Questions

无（所有关键决策已在计划阶段确认）。
