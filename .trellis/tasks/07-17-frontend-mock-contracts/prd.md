# 前端 Mock 契约层与页面原型

> [!IMPORTANT]
> **Approved Scope Override（2026-07-18）**
>
> 本父任务的权威范围已扩展为“全功能前端 Mock-first 产品表面”。完整能力边界以 `liveagent-capability-inventory.md` 为准；当前 43 项原子任务、依赖和 Wave 以 `mock-first-task-roadmap.md` 为准。最初批准的 46 项中，T04、R01、R02 已于 2026-07-20 由用户取消，不建档、不实现，也不计入 I01。下方旧七功能描述仅作为历史背景；发生冲突时必须服从 Approved inventory/roadmap。当前阶段不新增 Rust 后端业务能力。

## Parent

`07-16-multi-model-agent-app`（多模型协作式 Agent 应用）

## Background

当前产品已具备 React/Tauri 桌面骨架、工作空间目录和 Pipeline Ledger，但聊天、历史搜索、阶段编排、Memory、Skills 等核心产品交互尚未定型。若继续让页面组件直接调用 Tauri `invoke()` 并等待后端能力逐项完成，页面形态和后端契约会互相牵制，任何交互调整都可能要求同时修改 TypeScript、Rust command 和数据库映射。

本任务采用 **Contract-first + Mock Adapter + 渐进式真实后端替换**：页面只依赖稳定的前端领域接口；Mock 与 Tauri 是接口的两种实现。先用场景化 Mock 确认最终 UI 和状态行为，后续按 feature 将 Mock Adapter 替换为真实 Tauri Adapter，而不重写页面组件。

## Goal

建立可维护的前端 feature 边界、共享领域 DTO、Mock/Tauri Adapter 和场景化 Mock 数据，并用它们完成核心页面原型。现有真实 Workspace 与 Pipeline Ledger 能继续工作；未实现的 Chat、Search、Stage Config、Memory、Skills 使用 Mock 数据驱动。

## Requirements

### R1 前端领域契约

- 为 Workspace、Chat、History Search、Pipeline、Stage Config、Memory、Skills 定义显式 TypeScript DTO 和 API interface。
- 页面 DTO 不直接等同于 SQLite 表结构；Rust 后端以后通过 command DTO 适配页面契约。
- ID、状态枚举、空值、分页 cursor、错误代码和实时事件必须显式类型化。
- 不允许在组件中使用未经边界校验的 `unknown as Type`。

### R2 Mock/Tauri Adapter

- 页面和 hooks 只能依赖 feature API interface，不直接调用 `invoke()`。
- 每个已接入后端的 feature 提供 Tauri Adapter；未完成后端的 feature 提供 Mock Adapter。
- 支持按 feature 选择数据源，而不是要求整个应用一次性切换 Mock/真实模式。
- 环境配置只在应用装配层读取，不在展示组件中分散判断 `mockMode`。

### R3 场景化 Mock

- Mock 数据不得直接硬编码在页面组件中。
- 至少覆盖 loading、empty、success、error、retry 和并发/状态切换场景。
- Pipeline Mock 支持随时间推进阶段、失败、审计打回、重试和完成。
- Chat Mock 支持长历史、流式响应、工具调用、搜索结果与定位。
- Memory 和 Skills Mock 支持冲突、空状态、安装/写入中和失败状态。
- Mock 延迟和错误必须可重复，避免随机行为导致视觉验收不稳定。

### R4 页面原型范围

- 保留左侧工作空间、中间对话、右侧任务与工具的三栏主结构。
- 完成真实消息列表形态、composer、历史搜索入口和搜索结果定位反馈。
- 完成 Pipeline 列表、详情、阶段时间线、provider/model、worktree/apply policy 和失败重试状态展示。
- 完成 Workspace 阶段模型设置页面原型。
- 完成 Memory 列表/搜索/详情原型。
- 完成 Skills 已安装列表、ClawHub 搜索、安装状态和阶段绑定原型。
- 本任务确认前端效果和交互，不要求以上模块具备真实后端业务能力。

### R5 现有真实能力兼容

- Workspace 默认继续使用现有 Tauri commands，除非显式切换到 Workspace Mock 场景。
- Pipeline Ledger 查询与创建可继续使用现有 Tauri commands；页面扩展字段由适配层提供兼容映射或在 Mock 场景中完整展示。
- 现有工作空间切换竞态保护不能因拆分组件而退化。
- 不修改现有数据库 schema，不新增模型调用或 Rust Agent runtime。

### R6 可替换性

- 将某个 feature 从 Mock 切换为 Tauri 时，页面组件和展示状态不需要修改。
- Tauri Adapter 缺少后端能力时必须显式返回 unsupported/capability 状态，不得伪造成功。
- 每个接口应有契约级测试或最小 compile-time fixture，确保 Mock/Tauri 返回相同 DTO。

## Acceptance Criteria

- [ ] `src/App.tsx` 不再定义所有领域 DTO、Mock 数据和直接 IPC 调用。
- [ ] `invoke()` 集中在 Tauri Adapter 中，页面组件和 hooks 不直接调用。
- [ ] Workspace 和 Pipeline 至少各有一个真实 Tauri Adapter。
- [ ] Chat、Search、Stage Config、Memory、Skills 至少各有一个 Mock Adapter。
- [ ] 可在应用装配层按 feature 配置 `mock` 或 `tauri` 数据源。
- [ ] Pipeline Mock 可以稳定演示 queued → running → review rejected → retry → completed。
- [ ] 页面可以演示空、加载、错误、长内容和多任务并行状态。
- [ ] 历史搜索 Mock 结果可以触发消息滚动定位和高亮反馈。
- [ ] 页面确认后，将任一 Mock Adapter 替换为符合契约的 Tauri Adapter无需修改展示组件。
- [ ] TypeScript 类型检查和前端构建通过；真实 Tauri 模式下现有 Workspace/Pipeline 功能不回归。

## Out of Scope

- History/Record Rust Store 和搜索 IPC。
- Memory Rust CRUD、reconcile 和归档。
- Provider、模型调用和 Streaming 后端。
- Subagent、Worktree、apply policy 的实际执行。
- SkillsManager 和 ClawHub 的真实安装。
- 大规模引入 Redux、Zustand、React Query 或其他全局状态库。
- 数据库迁移和后端 schema 调整。

## Delivery and Git History Requirements

- 本任务必须拆为可独立验收的 child task，父任务不直接混合实现多个功能。
- 每个 child task 使用独立本地功能分支，分支名写入 child `task.json.branch`。
- 分支内允许多次开发、测试和修复提交；所有已知问题必须在分支内闭环。
- child 的代码、测试和必要 spec 全部通过后，将分支提交压缩为一个功能提交，再 fast-forward 合入 master。
- master 对每个 child 最终只保留一个原子功能提交；不得将多个 child 压缩成一个提交。
- 具体命令、回滚和完成定义见 `branch-workflow.md`。

## Dependencies and Follow-up

- 本任务可先于后端核心任务实施，并为它们提供稳定 DTO 目标。
- `workspace-single-thread-search` 后续实现 Chat/Search Tauri Adapter。
- `tiered-memory-architecture` 后续实现 Memory Tauri Adapter。
- `staged-multi-model-workflow` 后续实现 Stage Config、Pipeline Runtime 和事件 Adapter。
- `skills-clawhub-integration` 后续实现 Skills Tauri Adapter。
