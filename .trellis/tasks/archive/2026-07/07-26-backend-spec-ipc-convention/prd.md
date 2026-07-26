# 建立后端规范与 IPC 约定

## Goal

为后续所有 Tauri/Rust vertical slice 建立项目可发现、可执行的 backend spec，统一 Rust module/command、IPC wire、mapper、feature routing 和测试边界，同时锁定 Health、Workspace、Pipeline 现有接口的兼容策略。

## Requirements

- 新增 `.trellis/spec/backend/`，由 `get_context.py --mode packages` 自动识别为 backend layer。
- `index.md` 必须包含 Pre-Development Checklist、Quality Check 和所有子指南链接。
- 明确 Rust 后端结构：AppState/store/command/migration/registration 的责任与依赖方向。
- 新 command response DTO 默认显式 camelCase；所有 payload 仍必须经过 TS IPC DTO 和 runtime mapper，不能直接进入 domain/UI。
- 现有 Health/Pipeline snake_case response 和 Workspace camelCase response 保持兼容；不重命名现有 14 个 commands。
- Task 0.3.1 落地结构化 command error 之前，现有 `Result<T, String>` 作为 legacy；TS 继续归一为 `AppError('IPC_ERROR')`。
- 明确 contract -> domain -> Rust store/command -> IPC DTO/mapper -> Tauri service -> runtime feature routing -> tests 的纵向模板。
- 明确 partial capability：Rust command 存在不等于 contract parity；unsupported methods/capabilities 必须保持显式。
- 规范只能描述当前仓库事实与本任务决定，不得声称 Task 0.3.1/0.4.1/0.6.1 尚未实现的共享基础设施已经存在。

## Constraints

- 不修改产品 TypeScript/Rust 行为。
- 不迁移现有 wire casing，不改变 command names。
- 不新增第三方依赖。
- 不删除或弱化 frontend Tauri boundary 规则。

## Acceptance Criteria

- [x] `get_context.py --mode packages` 输出 `backend, frontend`。
- [x] backend index 包含明确 pre-dev 和 quality check。
- [x] IPC convention 规定新 DTO camelCase、legacy casing 兼容、mapper validation、error 过渡策略。
- [x] Rust structure 规定 thin command、store transaction/validation、AppState ownership、migration registration、no dynamic user SQL。
- [x] vertical slice template 覆盖 contract、Rust、TS boundary、composition、tests、rollout/rollback。
- [x] compatibility decision 明确 Health/Workspace/Pipeline 的现状和禁止破坏项。
- [x] 文档链接有效，Trellis context manifests 通过 validate。
- [x] `pnpm build`、roadmap verifiers 和 `git diff --check` 通过。
