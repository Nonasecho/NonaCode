# App Shell、导航、feature slots 与错误/通知边界

## Goal

从 1145 行的巨型 `App.tsx` 提取 AppShell 架构，建立导航状态、feature slot 模式和错误/通知边界，使后续 Wave 1+ 任务只需在 slot 中填入功能页面，不再同时修改 `App.tsx`。

## Requirements

- 新建 `src/app/AppShell.tsx`，持有导航状态（`AppView`）、布局结构和错误/通知边界。
- 定义 `AppView` 类型（`'workbench' | 'skills' | 'mcp'`）和 `FeatureSlot` 接口，后续任务通过 slot 接口注册视图。
- 左侧栏导航按钮（Skills、MCP、工作台）获得 `onClick` 事件，切换 active view。
- 工作台视图保留当前已有内容（workspace 列表、welcome、composer、right sidebar）。
- Skills 和 MCP 视图渲染为带图标的占位空状态（"即将上线"），不实现实际功能页面。
- 移除 `App.tsx:749-752` 的 MAC 地址水印 `E0:BE:03:5D:8E:F7, WV23627`（G03 禁止设备标识散落在 UI）。
- 提取 `App.tsx` 中的内联组件到独立文件，降低 `App.tsx` 行数：
  - `src/components/Sidebar.tsx` — 左侧栏（含导航、workspace 列表、最近会话、本地索引）
  - `src/components/RightSidebar.tsx` — 右侧栏（pipeline 列表、工具操作）
  - `src/components/AppHeader.tsx` — 顶部栏
  - `src/components/WorkspaceWelcome.tsx` — 欢迎区域
  - `src/components/ChatComposer.tsx` — 底部输入栏
  - `src/components/PipelineCard.tsx` — Pipeline 卡片
  - `src/components/common.tsx` — 共享小组件（SidebarButton、RailButton、SectionTitle、QuickActionButton、ToolActionButton、EmptyPipelineState、PipelineStatusPill 等）
- `App.tsx` 缩减为薄入口：创建 services + 渲染 `<AppShell>`。
- `AppShell` 持有 `AppServices` 引用和 `AppView` 状态，向子组件传递数据。
- 错误/通知边界：`AppShell` 捕获 workspace/pipeline/capability 错误并集中展示，子组件不再各自管理 error state。

## Acceptance Criteria

- [x] `App.tsx` 不再超过 60 行，只做 services 创建和 `<AppShell>` 渲染。
- [x] `src/app/AppShell.tsx` 导出 `AppShell` 组件和 `AppView` 类型。
- [x] 左侧栏 Skills/MCP/工作台 导航按钮可点击切换 active view。
- [x] Skills 和 MCP 视图显示占位空状态，不实现功能页面。
- [x] MAC 地址水印 `E0:BE:03:5D:8E:F7` 从代码中移除。
- [x] `.watermark` CSS 类从 `globals.css` 移除。
- [x] workspace 添加/选择/移除/刷新交互保留且功能不变。
- [x] pipeline 创建/刷新交互保留且功能不变。
- [x] 快捷操作卡片点击可填充 composer prompt。
- [x] `pnpm check:hardcoding`、`pnpm test --run`、`pnpm build`、`git diff --check` 全部通过。
- [ ] 最终提交为 `refactor(frontend): extract capability driven app shell`，并 ff-only 合入 `master`。

## Non-Goals

- 不实现 Skills 页面内容（K01）。
- 不实现 MCP 页面内容（M01）。
- 不实现 Chat 时间线（C03）。
- 不实现任何 Wave 1+ 功能页面。
- 不新增 IPC 命令或 Rust 后端逻辑。
- 不改变 Mock/Tauri 数据源选择逻辑。
