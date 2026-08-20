# NonaCode 前端 UI 重设计实施任务书

> 文档版本：v1.0
> 基线：已确认的 `public/overall-ui-preview.html` 交互原型
> 范围：现有全部前端界面与交互视觉重构
> 原则：先完成一个可独立验证的功能模块，再进入下一个模块
> 业务边界：保留现有 domain、contract、service、IPC 和异步状态语义，不在本任务书中新增后端能力

## 1. 目标与交付结果

本次改造的目标是将 NonaCode 统一为简约、清晰、偏专业工具感的桌面工作台：

- 左侧导航负责视图和工作区上下文。
- 顶部栏负责当前路径、健康状态、搜索、主题和设置入口。
- 主内容区根据视图使用工作台、列表详情、编辑器或设置布局。
- Workbench 保留右侧 Tool Dock，用于 Pipeline、Terminal、Jobs、Tunnel。
- 所有加载、空数据、错误、重试、保存中、保存成功、审批、队列暂停和危险操作都有明确界面。
- 窄窗口下侧栏收起、右侧 Dock 抽屉化、双栏页面降级为可切换的主从布局。

本任务书不要求一次性重写 `AppShell.tsx`。每个任务完成后都应保持应用可启动、可测试、可回退。

## 2. 已确认的设计基线

### 2.1 视觉令牌

| 类别 | 规范 |
|---|---|
| 主文字 | `#172033` |
| 次文字 | `#718099` |
| 弱文字 | `#9AA5B8` |
| 画布 | `#F4F6FA` |
| 面板 | `#FFFFFF` |
| 边框 | `#E3E8F0` |
| 主操作 | `#3567E8` |
| 成功 | `#1F9D68` |
| 警告 | `#B87517` |
| 危险 | `#BD5362` |
| 控件圆角 | 6-8px |
| 面板圆角 | 8-10px |
| 阴影 | 低对比度，仅用于工作区级面板 |
| 字体 | 页面使用项目现有无衬线字体，模型 ID、路径、日志使用等宽字体 |

### 2.2 交互基线

- 主操作使用实心按钮；次操作使用描边按钮；危险操作使用危险色文字并要求确认。
- 图标按钮必须有 `aria-label` 和 tooltip/title。
- 面板、列表项、按钮、输入框必须有 hover、focus-visible、disabled 状态。
- 所有异步操作都要显示 pending 状态，并禁止重复提交。
- 错误提示必须靠近出错区域，同时提供 retry 或修复动作。
- 删除、放弃编辑、discard、停止任务、取消 Pipeline、远程 Git 操作必须二次确认。
- 不改变现有异步竞态、revision、cancel、retry 和权限校验逻辑。

## 3. 现有功能映射

| 视图 | 现有入口 | 重设计后的主结构 |
|---|---|---|
| Workbench | `AppShell.tsx` workbench 分支 | 工作区/会话上下文 + Transcript + Composer + Tool Dock |
| Memory | `MemoryWorkspaceView` | Browse / Organizer 双模式 |
| Files | `WorkspaceFilesView` | 文件树 + 文档编辑/预览主从布局 |
| Git | `WorkspaceGitView` | Changes / History + Diff 详情 |
| Skills | `SkillsWorkspaceView` | Library / ClawHub + Skill 详情/编辑 |
| MCP | `McpWorkspaceView` | Hub / Servers + 连接配置/诊断 |
| Settings | `AppShell.tsx` settings 分支 | 左侧设置导航 + 主配置面板 |
| Tool Dock | `RightSidebar.tsx` / `ToolDockView` | Pipelines / Terminal / Jobs / Tunnel |

## 4. 实施规则

### 4.1 任务推进方式

每个任务必须按以下顺序完成：

1. 阅读任务范围和依赖。
2. 只修改任务列出的模块，避免跨任务顺手重构。
3. 先实现默认态，再实现 loading、empty、error、pending 和危险操作态。
4. 运行任务级测试和手工验收路径。
5. 记录截图、测试命令和已知遗留问题。
6. 只有通过当前任务验收，才能开始下一个任务。

### 4.2 每个任务的完成定义

- 页面可从真实导航入口进入。
- 现有 service/controller/domain 回调仍被调用，不能用静态假数据替代业务链路。
- 默认、加载、空、错误、重试、禁用、保存中、保存成功状态均可检查。
- 关键操作有可访问名称，键盘可以到达并触发。
- 不出现文本溢出、按钮挤压、面板重排或滚动锁死。
- 相关测试通过；如果任务改变共享组件，必须补充组件级测试。
- 在桌面宽度 `1440x900` 和窄窗口 `900x900` 各留一张验收截图。

### 4.3 通用验证命令

任务级验证优先使用：

```powershell
pnpm test --run <相关测试文件>
```

阶段完成后运行：

```powershell
pnpm test --run
pnpm build
```

项目没有 `pnpm lint`，不得将其作为验收命令。涉及 Tauri 或安全能力时，继续执行项目已有的 `pnpm check:security`。

## 5. 分阶段任务清单

## Phase 0：设计基础与壳层

### UI-0.1 设计令牌与基础控件

**依赖：** 无

**范围：**

- 在 `src/styles/globals.css` 建立颜色、间距、边框、圆角、阴影和焦点令牌。
- 统一 `.icon-button`、设置按钮、文件操作按钮、表单输入和 segmented control。
- 保持 dark theme 覆盖规则可用。

**验收：**

- 任意已有页面中的按钮、输入框、边框和 focus 状态统一。
- 深色主题切换后无白色文字/背景反差错误。
- 运行现有 `src/styles` 相关测试和 `pnpm build`。

### UI-0.2 AppShell 页面框架

**依赖：** UI-0.1

**范围：**

- 调整 `AppShell.tsx` 的主背景、内容区、通知条和视图容器层级。
- 保留现有 `activeView`、`settingsSection`、`activeMcpSection`、`activeSkillsSection`、`activeMemorySection` 状态。
- 统一每个页面的标题、描述、页面操作区和滚动边界。

**验收：**

- 从侧栏进入 7 个顶层视图均不丢失状态。
- 通知条不覆盖页面操作区，关闭后布局恢复。
- 浏览器刷新和返回工作区后页面仍可用。

### UI-0.3 Sidebar 与 AppHeader

**依赖：** UI-0.2

**范围：**

- 重构 `Sidebar.tsx`、`AppHeader.tsx`、`common.tsx` 的视觉和导航层级。
- 保留侧栏折叠、工作区选择、工作区新增/刷新/删除、会话目录和拖拽分栏。
- 保留 header 搜索、主题、设置入口和 health 状态。

**验收路径：**

1. 折叠/展开侧栏。
2. 切换工作区。
3. 新增、刷新、删除工作区并检查 pending/error。
4. 创建、选择、重命名、置顶、共享、删除会话。
5. 在 header 打开历史搜索和设置。

## Phase 1：Workbench 与协作交互

### UI-1.1 WorkspaceWelcome 与空工作台

**依赖：** UI-0.3

**范围：**

- 重做 `WorkspaceWelcome.tsx`。
- 展示当前工作区、快捷动作、未配置模型引导和无会话状态。
- 保留 quick action 到 composer 的填充行为。

**验收：**

- 无工作区、无会话、模型未配置时分别展示正确空状态。
- 点击快捷动作后 composer 获得对应 prompt 并聚焦。
- 右 Dock 展开或收起时欢迎页不发生遮挡。

### UI-1.2 ConversationCatalog 与 History Search

**依赖：** UI-0.3

**范围：**

- 重做 `ConversationCatalogPanel`、`HistorySearchPanel`、`LocatedHistorySegment`。
- 覆盖分页加载、加载更多、筛选、搜索结果、定位到消息和关闭定位结果。

**验收路径：**

1. 会话目录 loading、empty、error、has-more。
2. 搜索关键词、查看结果、定位到消息。
3. 定位结果关闭后回到原会话位置。
4. 搜索期间切换工作区，旧结果不能污染新工作区。

### UI-1.3 Transcript、Streaming 与 Tool Call

**依赖：** UI-1.2

**范围：**

- 重做 `ChatTranscriptPanel`、`ChatAssistantResponsePanel`、`ChatToolCallPanel`。
- 覆盖普通消息、thinking、usage、流式光标、retry、工具调用批准和工具结果。

**验收路径：**

1. 发送消息后显示 pending 和流式响应。
2. assistant 失败后显示错误、retry 和停止动作。
3. 工具调用显示参数、风险、批准/拒绝和结果。
4. 消息过长、代码块、Markdown、数学公式不破坏布局。

### UI-1.4 Composer、Context 与 Turn Queue

**依赖：** UI-1.3

**范围：**

- 重做 `ChatComposer`、`ChatTurnQueuePanel` 和上下文预算区域。
- 保留模型选择、附件、上下文块、发送、排队、停止、暂停、恢复、移除和压缩上下文。

**验收路径：**

1. 未配置模型时进入 provider settings。
2. 正常发送、排队发送、停止响应。
3. 队列暂停、恢复、移除和 blocked 状态。
4. 上下文接近阈值时提示压缩；压缩期间禁止冲突操作。

### UI-1.5 Tool Dock

**依赖：** UI-1.3

**范围：**

- 重做 `RightSidebar.tsx`、`ToolDockView.tsx` 和四类 Dock surface。
- 保留 Dock 折叠、宽度调整、重排、badge、Pipeline/Terminal/Jobs/Tunnel 切换。

**验收路径：**

1. Dock 展开、收起、调整宽度。
2. Pipeline 列表刷新、创建、选择详情。
3. Terminal 和 Jobs 显示运行中、完成、失败、重试/停止。
4. Tunnel 显示连接、断开、配置和错误。

## Phase 2：Memory

### UI-2.1 Memory Browse

**依赖：** UI-0.2

**范围：**

- 重做 `MemoryWorkspaceView`、`MemoryBrowserView`。
- 覆盖搜索、过滤、列表、详情、body、evidence、aliases、relations、编辑和删除。

**验收：**

- 搜索和过滤不会丢失当前选中项。
- 详情 loading、empty、error、编辑 dirty 和删除确认完整可见。
- mutation 失败后保留用户输入并提供 retry。

### UI-2.2 Memory Organizer

**依赖：** UI-2.1

**范围：**

- 重做 `MemoryOrganizerView`。
- 覆盖规则、配额、立即运行、运行历史、报告、冲突和决策。

**验收：**

- organizer 设置保存前后状态明确。
- 运行中、完成、失败、取消状态可验证。
- 冲突项能够进入处理流程，不用返回列表重新查找。

## Phase 3：Files

### UI-3.1 文件树与文件操作

**依赖：** UI-0.2

**范围：**

- 重做 `WorkspaceFilesView` 的树、选中、创建、重命名、删除、刷新和错误反馈。
- 保留工作区路径边界和服务层校验。

**验收路径：**

1. 文件树 loading、empty、error。
2. 创建文件/目录、重命名、删除确认。
3. 选中节点后详情区正确更新。
4. 删除或刷新后选中项不存在时进入可解释空状态。

### UI-3.2 文档编辑、预览与保存

**依赖：** UI-3.1

**范围：**

- 重做 `WorkspaceDocumentPane`。
- 覆盖 Markdown、代码、图片、dirty、保存中、保存成功、保存失败、回退和 Diff。

**验收路径：**

1. 编辑内容后出现未保存标识。
2. 保存中禁止重复保存，成功后清除 dirty。
3. 保存失败保留草稿并允许重试。
4. 放弃更改必须确认。
5. 图片、Markdown、代码预览均不溢出。

## Phase 4：Git

### UI-4.1 Repository Overview 与 Changes

**依赖：** UI-0.2

**范围：**

- 重做 `WorkspaceGitView` 的分支、Changes、刷新、pull、push、discard 和 review 状态。

**验收路径：**

1. repository loading、无仓库、错误和分支切换。
2. Changes 列表筛选、选中、在 Files 中打开。
3. discard 需要二次确认。
4. pull/push 显示 pending、成功和失败重试。

### UI-4.2 Diff、History 与 Remote Confirmation

**依赖：** UI-4.1

**范围：**

- 覆盖 Diff/hunk 导航、已审阅标记、History、提交和远程操作确认。

**验收：**

- Diff 能在文件列表和 hunk 之间定位。
- 标记已审阅后视觉状态持久且可撤销。
- 远程操作确认框显示目标分支、变更摘要和危险提示。

## Phase 5：Skills

### UI-5.1 Skill Library

**依赖：** UI-0.2

**范围：**

- 重做 `SkillsWorkspaceView` 的 Library、搜索、详情、健康状态和阶段绑定。
- 保留创建、导入、打包、启用/禁用、删除。

**验收路径：**

1. Library loading、empty、error。
2. 搜索和选择 Skill 后详情同步。
3. 创建/导入表单的 field-level validation。
4. 删除和禁用操作有确认与成功反馈。

### UI-5.2 ClawHub Discovery 与安装

**依赖：** UI-5.1

**范围：**

- 重做 ClawHub 搜索、分类、排序、版本、冲突策略和安装流程。

**验收：**

- 搜索、排序、分页和详情加载状态完整。
- 安装冲突显示冲突项和可选策略。
- 安装 pending、成功、失败、重试不重复提交。

## Phase 6：MCP

### UI-6.1 MCP Hub

**依赖：** UI-0.2

**范围：**

- 重做 Hub 发现、搜索、分类、详情和安装。

**验收：**

- Hub loading、empty、error、分类过滤可验证。
- 安装后能连续跳转到 Servers 配置。

### UI-6.2 MCP Servers 与诊断

**依赖：** UI-6.1

**范围：**

- 重做服务器列表、创建/编辑、overview、checks、tools、连接测试和诊断。

**验收路径：**

1. 新建服务器表单校验。
2. 连接中、已连接、待授权、断开、错误状态。
3. 运行诊断、查看检查项、重试。
4. 删除服务器二次确认。

## Phase 7：Settings

### UI-7.1 设置导航与 Providers

**依赖：** UI-0.3

**范围：**

- 将 `SettingsSectionTabs` 视觉改为左侧设置导航 + 主面板。
- 重做 `ProviderModelSettingsView`，采用已确认的供应商、模型列表、详情编辑结构。

**验收路径：**

1. Provider 列表、凭据状态、模型状态和默认模型。
2. 新增/编辑/删除 Provider。
3. 新增/编辑/删除/启停/设默认模型。
4. 模型发现、候选选择、导入预览、导入应用。
5. revision 冲突、mutation 失败、retry 保持现有语义。

### UI-7.2 Agents 与 Delegation

**依赖：** UI-7.1

**范围：**

- 重做 `AgentSettingsView`。
- 覆盖模板、路由、默认模型、delegation 测试、回执和错误状态。

**验收：**

- 模板/路由编辑保存与校验。
- delegation 测试 pending、成功、失败、清理回执。

### UI-7.3 Workflow 与 Execution Coordination

**依赖：** UI-7.1

**范围：**

- 重做 `StageWorkflowView` 和 `ExecutionCoordinationView`。
- Workflow 覆盖阶段 CRUD、排序、模型绑定、恢复默认。
- Execution 覆盖 Policy、Messages、Todos 三个内层 tab。

**验收：**

- 阶段新增、编辑、删除、排序和恢复默认。
- Policy 保存/恢复默认。
- Message 发送、Todo 新增/完成/删除、错误和 retry。

### UI-7.4 Cron、App 与 Tools

**依赖：** UI-7.1

**范围：**

- 重做 `CronTaskView`、`AppSettingsView`、`SystemToolsView`。
- Cron 覆盖任务筛选、schedule/action、编辑、启停、运行历史。
- App 覆盖 theme、language、general、about、updates。
- Tools 覆盖 permissions、hooks、启用/禁用和诊断。

**验收：**

- Cron 新建、编辑、启停、运行记录、失败重试。
- App 设置修改后立即反映到主题/语言或明确显示需重启。
- Tools 权限和 Hook 改动显示风险、pending 和成功状态。

## Phase 8：跨页面体验与响应式

### UI-8.1 统一异步状态与危险操作

**依赖：** Phase 1-7 对应页面完成

**范围：**

- 抽取并统一 LoadingState、EmptyState、ErrorState、RetryButton、ConfirmDialog、SavedIndicator。
- 统一 toast/inline error 的使用边界。

**验收：**

- 所有页面的 loading、empty、error、retry 外观一致。
- 删除、discard、停止、取消、远程操作都使用同一确认模式。
- 错误文案不泄露 credential、token 或私密 payload。

### UI-8.2 窄窗口与键盘可用性

**依赖：** UI-8.1

**范围：**

- 桌面宽度、窄窗口和最小宽度布局。
- 侧栏收起、Dock 抽屉化、列表/详情切换、设置导航滚动。
- 完善 tab、方向键、Home/End、Escape 和 focus return。

**验收视口：**

- `1440x900`
- `1200x800`
- `900x900`
- `680x900`

每个视图都要检查：无横向溢出、主按钮可见、列表可滚动、弹窗不超出视口、焦点不丢失。

## Phase 9：集成验收

### UI-9.1 全视图回归

**依赖：** Phase 8

**范围：**

- 从真实 AppShell 入口逐个验证 Workbench、Memory、Files、Git、Skills、MCP、Settings。
- 验证页面切换时异步请求取消、旧错误清理和当前状态保留。

**验收清单：**

- 顶层视图全部可进入和返回。
- 设置子页全部可切换。
- Workbench 右 Dock 四类 surface 全部可切换。
- 关键 mutation 不重复提交。
- 工作区切换后不显示旧工作区数据。
- 主题和语言设置不破坏布局。

### UI-9.2 自动化与发布门禁

**依赖：** UI-9.1

**必须通过：**

```powershell
pnpm test --run
pnpm check:hardcoding
pnpm check:security
pnpm build
```

若改动 Tauri 相关 UI adapter 或 IPC 载荷，再执行：

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

## 6. 推荐执行顺序

严格按以下顺序推进：

1. UI-0.1 → UI-0.2 → UI-0.3
2. UI-1.1 → UI-1.2 → UI-1.3 → UI-1.4 → UI-1.5
3. UI-2.1 → UI-2.2
4. UI-3.1 → UI-3.2
5. UI-4.1 → UI-4.2
6. UI-5.1 → UI-5.2
7. UI-6.1 → UI-6.2
8. UI-7.1 → UI-7.2 → UI-7.3 → UI-7.4
9. UI-8.1 → UI-8.2
10. UI-9.1 → UI-9.2

如果需要并行开发，只允许并行处理不共享正在修改的基础组件的任务。例如 UI-2.1、UI-3.1、UI-4.1 可以在 UI-0.3 完成后并行，但必须分别完成测试和截图，再合并到集成分支。

## 7. 每个任务的验收记录模板

完成任务时，在对应 PR 或提交说明中记录：

```markdown
### Task UI-x.x

- 修改范围：
- 保留的现有交互：
- 新增/调整的状态：
- 手工验收路径：
- 自动化命令：
- 桌面截图：
- 窄窗口截图：
- 已知遗留问题：
- 是否允许进入下一任务：是 / 否
```

## 8. 明确不在本次 UI 改造中改变的内容

- 不新增 Provider、Agent、MCP、Skill、Memory、Git 或 Pipeline 的后端能力。
- 不修改现有 service contract、domain validator、IPC 命令和数据库结构。
- 不删除现有 Mock fallback。
- 不把静态原型数据直接写入生产组件。
- 不通过一次性重写 `AppShell.tsx` 绕过现有控制器和异步取消逻辑。
- 不在未完成当前任务验收时继续堆叠下一个功能模块。

