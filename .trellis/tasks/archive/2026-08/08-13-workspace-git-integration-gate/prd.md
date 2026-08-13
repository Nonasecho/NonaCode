# Workspace Files And Git Integration Gate (Task 4.4.1)

## Goal

集成验证门禁：验证 FileTree、WorkspaceDocument、SCM、GitReview 四个已交付的真实 Tauri 后端的共享边界和端到端流程。**不写新功能、新命令、新 migration、新 contract。**

## Background

- Task 4.1.1（FileTree + Document）、4.2.1（SCM）、4.3.1（GitReview）已全部完成并合并到 master。
- 四个服务共享真实文件系统 + git 仓库 + 一个 config DB 行（`workspace_file_state.revision`）。
- 本任务照 Task 1.4.1 / 3.3.1 的集成门禁模式：Rust 集成测试（跨 store 端到端）+ 确认现有 TS composition 覆盖。

## Requirements

- **R1**：Rust 集成测试验证 `edit → refresh → SCM load → GitReview diff → setViewed` 端到端流程，四个 store 共享同一个真实 `AppDatabase` + 临时 git repo。
- **R2**：验证跨服务乐观锁粘合：编辑文件 bump `workspace_file_state.revision` → SCM `load` 报告该 revision 作为 generation → GitReview staleness 检查基于它拒绝过期 targetId。
- **R3**：路径一致性：同一规范化 workspace 路径上同时调 WorkspaceFileStore 和 ScmStore 都成功；不匹配的路径被 SCM 拒绝（与 FileTree 的 scope 校验一致）。
- **R4**：逐服务 Mock rollback 已被 `createAppServices.test.ts` 覆盖（fileTree/workspaceDocument/scm 逐键 + gitReview 随 scm 一起 rollback），接受现有覆盖，不新增 TS 测试。

## Acceptance Criteria

- [ ] `cargo test` 全绿（含新集成测试）
- [ ] `cargo fmt --check` / `cargo clippy -D warnings` 通过
- [ ] `pnpm test --run` / `pnpm build`（含 check:security）通过
- [ ] `verify_contracts.mjs` / `verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 4.4.1 标记完成，下一步指向 Task 5.1.1

## 已知限制

- **`.git` 目录位置不限制**：`gix::discover` 向上搜索父目录，若子目录 workspace 共享父级 `.git`，SCM 会读到父级仓库数据。当前不检查 `.git` 是否在 workspace 内，本门禁记录此行为但不修复（如需修复是单独任务）。

## 不在范围

- 无新命令/IPC DTO/migration/capability/contract 变更
- 无生产代码改动（纯测试 + 文档）
