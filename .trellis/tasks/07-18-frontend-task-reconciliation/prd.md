# Trellis 状态与旧任务重排

## Goal

把已批准的 Mock-first 路线图转换为可信、可增量登记的 Trellis 元数据，修正完成状态、依赖、父子关系和过粗旧任务，不修改产品代码。

## Scope Revision

2026-07-20，用户取消 T04、R01、R02。当前批准任务数为 43，三项不建目录、不进入依赖 DAG/Wave，也不计入 I01；本修订取代 G02 完成时使用的 46 项与 Remote WebUI Wave 4 历史基线。

## Scope

- 正式创建 G01、G02、G03 任务目录。
- 更新父任务治理范围和增量 children 规则。
- 修正已完成前置任务的真实 commit 信息。
- 为 F02、W01、A01、C02 写入 roadmap ID 与依赖。
- 将五个过粗旧任务标记为 superseded，并保留历史正文。
- 暂停 Workspace Catalog 的新增后端扩展。
- 修正 capability inventory 与 roadmap 的 ID/依赖漂移。
- 记录 task.json 自提交 hash 的不可自引用规则。

## Out of Scope

- 不修改 `src/`、`src-tauri/`、`package.json` 或构建配置。
- 不预建未来尚未启动的任务目录。
- 不补产品功能、不修 Adapter、不实现硬编码扫描器。

## Acceptance Criteria

- 所有新增和修改的 `task.json` 均可解析。
- 父任务 children 只包含真实存在、未 superseded 的直接任务。
- 五个旧任务不可再执行旧 branch。
- G03 依赖 G02。
- Approved task count 为 43，`excluded_roadmap_ids` 为 T04、R01、R02，Remote WebUI 不再进入 Wave。
- `git diff --name-only master...HEAD` 不包含 `src/` 或 `src-tauri/`。
- `git diff --check`、`pnpm test --run`、`pnpm build` 通过。

## Final Main Commit

`docs(frontend): reconcile mock-first task metadata`
