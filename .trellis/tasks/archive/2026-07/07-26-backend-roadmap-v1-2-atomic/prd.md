# 后端路线图准确性纠正与可执行化

## Goal

将 `BACKEND_ROADMAP.md` 重建为基于当前仓库事实的唯一执行计划，并完成第一个前置任务：生成可重复验证的 40 契约/40 `AppServices` 槽位基线。

## Requirements

- 以 `src/contracts/*.ts`、`src/app/createAppServices.ts`、`src/app/runtimeConfig.ts`、`src-tauri/src/lib.rs` 和现有 migrations 为事实来源。
- 文档只描述现有契约能力；不得新增仓库中不存在的 service、method、table 或 migration。
- 恰好保留 Phase 0-10，共 11 个阶段；Task ID 唯一，依赖只指向已定义的前置任务。
- 任务按可独立交付的纵向能力拆分，包含 Rust store/command、TS IPC/mapper、composition wiring 与测试；不将技术层机械拆成无法独立交付的 Trellis 任务。
- 40 个 `AppServices` 槽必须恰好覆盖一次，并区分 IPC complete、IPC partial、Mock-only、platform/frontend retained。
- 估时由任务明细机械汇总，风险缓冲单独列出。
- 执行指南遵循 Trellis：不自动切换或推送 `master`，不引用不存在的 `pnpm lint`，Rust 命令显式指定 `src-tauri/Cargo.toml`。
- migration 采用实施时分配的“下一空闲编号”，不预占未来编号；记录三库当前版本、真实表名、升级与恢复要求。
- Contract verifier 必须使用 TypeScript AST，正确处理多行方法签名，并验证 40 个契约文件和 40 个服务槽。

## Out Of Scope

- 本任务不实现 Phase 1-10 的业务后端。
- 不修改现有 TypeScript contract、domain model 或 Rust runtime behavior。
- 不删除 Mock；Mock 继续作为浏览器/测试替身和逐服务回退路径。
- 不提交、不推送、不合并分支，除非用户在 Trellis 提交门禁中另行确认。

## Acceptance Criteria

- [ ] `BACKEND_ROADMAP.md` 不含重复 Phase、重复 Task ID、悬空依赖或旧版拼接段。
- [ ] 文档任务中的契约方法与当前 40 个 contract 一致。
- [ ] 服务矩阵恰好覆盖 40 个 `AppServices` 槽。
- [ ] Health、Workspace、Pipeline、Platform 的当前状态描述与代码一致。
- [ ] 当前数据库版本、路径和表名与 migrations 一致。
- [ ] 阶段/总任务数与估时汇总可由脚本复算且完全一致。
- [ ] `.trellis/scripts/verify_contracts.mjs` 成功生成稳定的 contract baseline。
- [ ] `.trellis/scripts/verify_backend_roadmap.mjs` 验证阶段、任务、依赖、估时和槽位覆盖。
- [ ] 相关验证命令全部通过。

## Source Facts

- 40 个 contract 文件，对应 40 个 `AppServices` 槽。
- IPC complete：Health、Workspace。
- IPC partial：Pipeline；create/query/ledger 已有，lifecycle query/mutation 显式 unsupported。
- Platform 使用 Tauri dialog plugin/window port，不是 Rust command 服务。
- 其余槽当前由 Mock 提供；部分槽共享同一 Mock store/service。
- SQLite：`chat-history.sqlite3` v12、`config.sqlite3` v1、`memory/memory-index.sqlite3` v3。
