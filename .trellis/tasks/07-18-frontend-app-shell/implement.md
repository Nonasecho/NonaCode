# Implement：App Shell、导航、feature slots 与错误/通知边界

## Branch

`refactor/frontend-app-shell`

## Steps

- [x] 从最新干净 `master` 创建功能分支。
- [x] 定义 `AppView` 类型和 feature slot 接口。
- [x] 新建 `src/app/AppShell.tsx`，迁移布局结构、导航状态和错误/通知边界。
- [x] 提取内联组件到 `src/components/` 下独立文件。
- [x] 导航按钮获得 `onClick`，切换 active view。
- [x] Skills/MCP 视图渲染占位空状态。
- [x] 移除 MAC 水印和 `.watermark` CSS。
- [x] `App.tsx` 缩减为薄入口（7 行）。
- [x] 更新 `App.test.tsx` 适配新结构。
- [x] 添加 `AppShell.test.tsx` 测试导航切换和占位视图。
- [x] 运行 hardcoding、完整测试、构建和 diff 检查。
- [ ] 压缩为单一提交并 ff-only 合入。

## Scope Guard

- 不实现任何 Wave 1+ 功能页面。
- 不修改 `src-tauri/` Rust 代码。
- 不新增 IPC command。
- 不改变 Mock/Tauri 数据源选择逻辑。
- 不改变 workspace/pipeline 已有交互行为。

## Verification

- **Hardcoding guard**: `pnpm check:hardcoding` → 7 baselined findings, 0 new, 0 stale.
  - 移除 4 条 device-identifier stale baseline（MAC 水印代码已删除）
  - 移除 2 条 workflow-mapping 和 1 条 fixed-branch stale baseline（代码从 App.tsx 移到新组件文件）
  - 添加 3 条 business-collection baseline（AppShell placeholder view config, ownerTask F06, removalCondition: K01/M01 实现真实视图后移除）
  - 更新 workflow-mapping 和 fixed-branch baseline 文件路径到新组件文件
- **Tests**: `pnpm test --run` → 14 files, 88 tests passed（新增 7 条 AppShell 测试）。
- **Build**: `pnpm build` → check:hardcoding + tsc + vite build 全部通过。
- **Diff check**: `git diff --check` → exit 0（仅 CRLF 警告，无 whitespace error）。

### 提取的组件文件

| 文件 | 职责 |
|---|---|
| `src/app/AppShell.tsx` | 导航状态、布局结构、错误/通知边界、PlaceholderView |
| `src/components/Sidebar.tsx` | 左侧栏（导航、workspace 列表、最近会话、本地索引） |
| `src/components/RightSidebar.tsx` | 右侧栏（pipeline 列表、工具操作、PipelineCard 等） |
| `src/components/AppHeader.tsx` | 顶部栏 |
| `src/components/WorkspaceWelcome.tsx` | 欢迎区域 + QuickActionButton |
| `src/components/ChatComposer.tsx` | 底部输入栏 |
| `src/components/common.tsx` | SidebarButton、RailButton、SectionTitle、ToolActionButton |

### App.tsx 行数变化

- Before: 1145 行（单体组件 + 所有子组件内联）
- After: 7 行（薄入口，创建 services + 渲染 AppShell）
