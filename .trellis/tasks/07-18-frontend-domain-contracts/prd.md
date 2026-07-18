# 领域 DTO 与 IPC Mapper 边界

## Goal

将当前 Health、Workspace、Pipeline 的 UI-facing domain contract 与 Tauri IPC/wire payload 分离。React、service contract 和 Mock/Tauri 实现对外只暴露 camelCase domain DTO；snake_case 只能存在于 transport boundary 与 mapper 测试 fixture。

## Requirements

- 新建 Health、Workspace、Pipeline camelCase domain 类型；domain 不 import Tauri API。
- 新建独立 service contracts，禁止把 transport DTO 当作 service 返回类型。
- Tauri Adapter 必须执行 `invoke<WireDto>() -> validate/map -> DomainType`，不得直接 `invoke<DomainType>()`。
- Wire DTO 与请求参数只存在于批准的 Tauri transport boundary。
- Mapper 必须显式逐字段转换并验证对象、数组、字符串、数字、nullable 字段和 Workspace 枚举。
- `App.tsx` 删除本地 Health、Workspace、WorkspaceCatalog、PipelineSummary 定义，并只读取 camelCase domain 字段。
- Mock 与 Tauri Service 对 UI 暴露相同 domain shape；只做类型/边界迁移，不修复 Mock clock、ID、delay 或 scenario fixture。
- Pipeline 的 transport-only `stages_snapshot_json` 不进入 UI domain；Pipeline 状态语义修复和不存在的创建命令留给 A01。
- 不修改 `src-tauri/`，不新增依赖，不拆 App Shell，不新增产品能力。

## Acceptance Criteria

- [ ] `src/App.tsx` 不声明 Health/Workspace/Pipeline DTO，也不存在 snake_case IPC 字段访问。
- [ ] Health、Workspace、Pipeline 拥有独立 camelCase domain contract 和 service contract。
- [ ] Tauri response 使用私有 wire DTO，并经过纯 mapper 与 runtime validation。
- [ ] Mapper 测试覆盖正常 payload、nullable 字段、缺字段、错误类型和非法 Workspace 枚举。
- [ ] Mock 与 Tauri Service 对外返回相同 domain shape，现有 UI 行为保持不变。
- [ ] `ownerTask: "F01"` 的 hardcoding baseline entry 被删除，且没有新增 baseline finding。
- [ ] frontend type-safety 与 directory-structure 规范记录 domain/contract/transport 边界。
- [ ] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。
- [ ] 最终提交为 `refactor(frontend): isolate domain and ipc contracts`，并 ff-only 合入 `master`。

## Non-Goals

- F02 deterministic Mock scenario runtime。
- F03 capability catalog。
- F04 platform ports。
- A01 Pipeline command、状态机或 Stage domain 修复。
- W01 Workspace 业务场景与竞态收口。
- 任何 Rust/SQLite 后端实现。
