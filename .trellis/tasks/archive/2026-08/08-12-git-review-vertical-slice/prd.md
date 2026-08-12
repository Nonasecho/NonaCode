# Git Review Vertical Slice (Task 4.3.1)

## Goal

在 Task 4.2.1（SCM 只读后端）基础上，把 GitReview 从 Mock 换成真实 Tauri 后端。对应 `BACKEND_ROADMAP.md` Task 4.3.1。

契约不变（`src/contracts/GitReviewService.ts`）：
- `diff(input)` → 单文件的文本差异（hunks）
- `review(input)` → 审查状态投影（viewed/total/revision）
- `setViewed(input)` → 标记/取消标记某 change 为已查看
- `capabilities` → 描述后端来源

## Background

- Task 4.2.1 已交付 SCM 真实后端（`services/scm/`，gix 0.66）。
- GitReview 与 SCM 共享 repository state 和 gix 后端。
- MockGitReviewService 是薄包装，逻辑在 `MockGitRepositoryStore`（viewed state 纯内存）。
- `gitReview` 槽当前写死 Mock，`scm` gate 的 `gitReview` slot 需更新。

## Confirmed Boundary

### In-scope
- Rust GitReview store：`diff` + `review` + `set_viewed`，gix 真实 diff（多 hunk）。
- viewed state **纯内存**（`Mutex<HashMap>`），重启清空，与 Mock 一致。**不需要 migration。**
- staleness 检查用 `workspace_file_state.revision`（Task 4.1.1）。需要扩展 `ScmStore::load` 报告真实 generation。
- TS adapter（`TauriGitReviewService`）+ IPC DTO + mapper + transport 测试。
- capabilities 类型扩展（`source: 'tauri-git'`）。
- gitReview 复用 `scm` feature key（不新增 feature key）。
- 安全策略更新（`security-capability-policy.json` gitReview slot）。

### Out-of-scope
- 写操作（stage/commit/push）—— 契约里没有。
- viewed state 持久化到 DB —— 纯内存，后续按需再加。
- comments —— `comments: 'deferred'`。

## Requirements

- **R1**：`diff` 在 working-tree 模式读 HEAD blob vs 工作区文件，commit 模式读 parent commit vs 该 commit blob，用 gix 真实 diff 生成 hunks。
- **R2**：`diff` binary 文件 → `binary:true, message, hunks:[]`；超大文件（超 `MAX_GIT_DIFF_RENDER_BYTES/LINES`）→ `truncated:true`。
- **R3**：`diff` 的 additions/deletions 必须从 hunks 累加一致（domain validator 硬性要求）。
- **R4**：`review` 返回 `{ viewedChangeIds, viewedChanges, totalChanges, revision }`，从内存 viewed state 读取。
- **R5**：`setViewed` 更新内存 viewed set + bump revision，返回新 review state。
- **R6**：staleness 检查：working-tree 模式下 `targetId`（= generation）与当前 `workspace_file_state.revision` 不匹配时拒绝（`VALIDATION_ERROR`）。
- **R7**：路径安全 —— 复用 `WorkspacePathScope` / `canonicalize_workspace` / `validate_scope`。
- **R8**：gix 同步调用必须 `spawn_blocking`。
- **R9**：错误模型对齐 —— change 不存在 → `NOT_FOUND`；staleness → `VALIDATION_ERROR`；后端 detail 不透传。

## Acceptance Criteria

- [ ] `pnpm test --run` 全绿
- [ ] `pnpm build` 通过（含 check:security）
- [ ] `cargo fmt --check` / `cargo clippy -D warnings` / `cargo test` 全绿
- [ ] 服务矩阵 gitReview 行 → IPC complete
- [ ] BACKEND_ROADMAP Task 4.3.1 标记已完成

## 已知限制

- **viewed state 纯内存**：重启清空，与 Mock 一致。后续如需持久化可单独开任务（带清理策略避免膨胀）。
- **staged 分区**：沿用 SCM 的限制（Task 4.2.1），working-tree review 的 changes 不含 staged。
- **取消支持**：与 SCM 一致，未实现。

## Dependencies

- Task 4.2.1（已完成）—— SCM 后端、gix 封装、DTO 复用。
- Task 4.1.1（已完成）—— `workspace_file_state.revision`。

## Open Questions

无（所有关键决策已在计划阶段确认）。
