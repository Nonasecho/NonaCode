# Frontend Task Registry Reconciliation Follow-Up

## Goal

保持 Mock-first 父任务的正式 child registry 与 approved roadmap 一致，使下一个可执行原子任务明确且依赖可追踪。

## Background

- F02 已由 `07-18-mock-scenario-runtime` 完成；`07-17-mock-scenario-runtime` 是同一 roadmap ID 的旧 planning 目录，不应继续执行。
- Roadmap 的 C01（Mock conversation catalog）是 C02 历史搜索任务的直接依赖，但当前没有正式 C01 task directory。
- 本任务只修改 Trellis task metadata，不修改产品代码、测试或运行时行为。

## Requirements

- 将旧 `07-17-mock-scenario-runtime` 标记为 `superseded`，保留其历史 artifact，不把它当作可执行任务。
- 创建正式 C01 child task，使用 roadmap 规定的 slug/分支 `mock-conversation-catalog-ui` / `feat/mock-conversation-catalog-ui`，并记录依赖 `F02`, `F06`, `W01`。
- 为 C01 写入聚焦于 Mock 会话目录 CRUD、固定和分享状态的 PRD；C01 必须明确不实现 Rust 持久化或真实分享服务。
- 从父任务 children 移除旧重复 F02，保留已完成 F02 任务和新建 C01；C02 保持 planning 且继续声明依赖 C01。
- 所有变更必须在本治理分支以单一最终提交合入 `master`，并使用 `Task-Id: G04` trailer。

## Acceptance Criteria

- [ ] `07-17-mock-scenario-runtime/task.json.status` 为 `superseded`，且旧任务不再出现在可执行 active task 清单中。
- [ ] `07-18-mock-conversation-catalog-ui/task.json` 存在，状态为 `planning`，branch/base branch、roadmap ID C01、依赖和最终提交信息与 roadmap 一致。
- [ ] C01 PRD 具有可测试的会话列表、选择、重命名、删除、固定、分享状态和 reset/error 场景验收标准。
- [ ] 父任务 children 不再包含旧 F02，包含已完成 F02、C01 和 C02，且 `task.py validate` 通过。
- [ ] 变更不包含 `src/` 或 `src-tauri/` 文件，`git diff --check` 通过。

## Out of Scope

- C01 的产品实现、Mock service、UI、测试或构建。
- C02 历史搜索实现；它必须等待 C01 合入 `master` 后再启动。
- F02 运行时代码或既有完成任务的历史提交。

## Final Main Commit

`docs(frontend): reconcile remaining mock task registry`
