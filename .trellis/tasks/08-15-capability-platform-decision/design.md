# 设计：Task 10.3.1 Capability And Platform Ownership Decision

## Boundary

```text
src/services/TauriPlatformPort.test.ts                # 补齐 directory/confirm 覆盖（R3）
.trellis/tasks/08-15-capability-platform-decision/    # design.md / implement.md（R5）
BACKEND_ROADMAP.md                                    # 10.3.1 完成 + 矩阵 + 下一步（R4/R5）
```

本任务默认**不新增 Rust commands**（R2），不改 Rust 代码；只做决策、测试补齐与文档。

## R1 决策记录：Capability 逐方法审计 → Retained（frontend 层）

判定准则：**"UI icon/catalog 投影 vs 后端数据"** —— 方法只返回代码自有
图标/文案/布局投影、无后端数据、无用户数据、无持久化、无权限边界 → Retained；
只有存在真实数据源或权限边界才需要后端化（需在 decision 中给出证据）。

| 方法 | 消费方 | 数据源 | 权限边界 | 判定 |
|---|---|---|---|---|
| `getQuickActions` | AppShell.tsx → WorkspaceWelcome（快捷动作，点击写入 composer draft） | `quickActionFixture`：title/subtitle/prompt/tone + **Lucide icon 组件** | 无 | Retained |
| `getToolActions` | 无 UI 消费方（仅 contract + Mock + fixture 断言，`MockCapabilityService.test.ts`） | `toolActionFixture`：id/title/subtitle/target + **Lucide icon 组件** | 无 | Retained |
| `getToolDockSurfaceCatalog` | AppShell.tsx → ToolDock（按 revision 防回退 reconcile） | `toolDockSurfaceCatalogFixture`：revision 4 + surfaces（icon key/kind/defaultOrder/defaultOpen/defaultActive） | 无 | Retained |
| `getRecentThreads` | 无 UI 消费方（仅 contract + Mock + fixture） | `recentThreadFixture`：title 列表 | 无 | Retained |
| `getPipelineQuickPrompt` | AppShell.tsx → createPipelineFromPrompt | `pipelineQuickPromptFixture`：prompt 文案 | 无 | Retained |

证据：

- 数据 100% 是代码自有 fixture 投影（`src/mocks/fixtures/capabilityFixtures.ts` +
  `src/domain/toolDock.ts` 校验器），没有任何后端 store、SQLite、用户输入或
  会话数据参与；`getRecentThreads`/`getToolActions` 甚至没有 UI 消费方。
- `QuickAction`/`ToolAction` 的 `icon` 字段是 **LucideIcon React 组件**（fixture
  直接 `import { Box, Wrench, ... } from 'lucide-react'`），本质上不可跨 IPC
  序列化；把这类投影搬进 Rust 需要 icon 键映射层，纯增复杂度、零收益。
- 无权限边界：不访问文件系统、进程、网络、密钥或宿主能力。
- composition 现状：`createAppServices.ts` 中 `capability` 槽固定
  `new MockCapabilityService(runtime)`，**无 feature key**（不在
  `RUNTIME_FEATURE_KEYS` / security policy `runtimeFeatureKeys` 中）。

结论：Capability 五个方法全部 **Retained（frontend/platform 层）**，保持现状；
不新增 Rust commands、不新增 feature key、composition 保持固定 Mock 投影。
若未来 QuickAction/ToolAction 变为真实后端数据（如用户自定义快捷动作持久化），
应先完成 domain/contract 设计，再开后续 contract 变更任务。

## R2 决策记录：Platform → Retained platform adapter（Tauri dialog plugin）

| Port | 消费方 | 实现 | 权限边界 |
|---|---|---|---|
| `directory.pickDirectory` | AppShell.tsx：添加工作空间（`pickDirectory('添加工作空间')`） | `TauriDirectoryPort` → `open({ directory: true, multiple: false, title })` | OS 原生目录选择器；`dialog:allow-open` |
| `confirm.confirm` | AppShell.tsx：删除工作空间/会话、file-tree 删除、pipeline lifecycle 取消等破坏性确认 | `TauriConfirmPort` → `confirmDialog(message)` | OS 原生对话框；`dialog:allow-message` |

证据：

- `TauriPlatformPort` 是 `@tauri-apps/plugin-dialog`（`open` + `confirm`）的薄封装；
  权限边界是 **OS 原生对话框本身**（用户授权发生在宿主 UI），Rust 侧没有任何
  数据转换、校验或授权逻辑可搬运。
- main-window capability 精确授权 `dialog:allow-open` + `dialog:allow-message`
  （`src-tauri/capabilities/default.json`，security gate 钉死，见
  `.trellis/spec/backend/security-capability-gate.md`）。
- composition：`isMock(config.platform) ? new MockPlatformPort() : new TauriPlatformPort()`，
  desktop 默认 Tauri、浏览器回退 Mock（feature-routing 既有机制）。

结论：Platform **Retained platform adapter**，保持现状；custom Rust command 不增加
任何能力（无数据转换、无授权逻辑），纯属"为后端化率制造无意义 IPC"，明确不做。

## R3 Platform plugin 使用测试覆盖（核对/补齐）

既有覆盖（`TauriPlatformPort.test.ts`）：directory 字符串结果 + 取消 null、
confirm=true。补齐分支：

- `open` 返回数组 → 取首个（防御分支）；空数组 → null（视同取消）。
- `confirm` 返回 false → 原样透传。

覆盖后 `open`/`confirm` 两条 dialog 调用路径与全部结果归一分支均有断言
（对话框参数 `{ directory: true, multiple: false, title }` 与消息原样透传）。

## R4/R5 文档与矩阵

- 矩阵：`capability` → **Retained**（frontend 层，UI icon/catalog/fixture 投影，
  无后端数据/权限边界，无 feature key）；`platform` → **Retained platform
  adapter**（Tauri dialog plugin + 精确授权）；"下一步" → Task 10.4.1。
- 当前事实基线同步：固定 Mock 槽仅剩 `capability`（移除已完成的 `appUpdates`）；
  invoke handler 命令数 152 → 155（10.2.1 新增 App Update 3 个）。
- Task 10.3.1 标记完成 + 实际交付；design.md/implement.md 补齐。

## Rollout / Rollback

- 无 schema 变更、无 migration、无 Rust 变更、无 feature key 变更；
  rollback = 不适用（纯决策 + 文档 + 测试）。
- 后续若引入 capability 后端化，按 feature-routing 流程新增 feature key +
  双端测试 + security policy 条目。

## Risks

- `getToolActions`/`getRecentThreads` 保留在契约与 Mock 中（维持 40 槽完整性），
  无 UI 消费方；不为此制造 IPC。
- platform 委托 OS 原生对话框，Rust 侧无法做细粒度策略；如需策略化目录/确认，
  应新增独立 contract 而非扩展现有 dialog 用法（未来决策点，不在本任务）。
