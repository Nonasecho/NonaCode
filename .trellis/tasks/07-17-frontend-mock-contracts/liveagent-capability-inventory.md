# LiveAgent 公开界面能力参考清单（原创实现边界）

> 状态：Approved
> 基线日期：2026-07-18
> 批准日期：2026-07-18
> 范围修订：2026-07-20（SSH/SFTP、Gateway、Remote WebUI 不纳入 NonaCode 当前产品范围）
> 用途：用于约束 NonaCode 前端产品能力覆盖与技术可行性验证，不复制 LiveAgent 源码。

## 1. 原创实现与尊重劳动成果

NonaCode 仅参考 LiveAgent 公开仓库中可观察到的：

- 产品能力名称；
- 页面入口与用户工作流；
- 输入、输出、加载、错误、重试等可见状态；
- Tauri/React/Rust 等技术组合是否可行；
- 公开文档描述的系统边界。

严禁：

- 复制或改写 LiveAgent 组件、Hook、状态管理、CSS、Rust 实现；
- 复制文件结构、组件树、变量名、测试结构或内部协议；
- 复用图标资产、截图素材、品牌文案和视觉数值；
- 通过逐行翻译、机械改名、结构等价 Patch 规避原创要求。

NonaCode 必须从自己的产品模型、typed contracts、Mock scenarios、设计语言和测试用例独立实现。

## 2. “严禁业务硬编码”的边界

### 2.1 禁止散落在组件或控制器中的内容

- 工作空间、会话、消息、Pipeline、Stage、Agent、Provider、Model、Skill、Memory、MCP、Cron 等业务实体；
- 菜单、工具、能力开关、快捷 Prompt、默认 Stage、Provider/Model 列表；
- 分支名、工作目录、设备标识、用户身份、远程主机、端口和 URL；
- 当前时间、随机 ID、延迟、错误概率、状态推进；
- Mock 数据数组、场景数据和测试账号；
- IPC snake_case DTO、数据库 JSON 字符串和 Tauri command payload；
- 同一配置在 Vite、Tauri、组件和测试中的重复定义。

以上内容必须进入以下一种边界：

1. typed domain contract；
2. typed capability catalog；
3. product/runtime config；
4. deterministic Mock fixture/scenario；
5. Adapter 内部协议常量与 mapper；
6. i18n/resource catalog；
7. design token。

### 2.2 可以保留的常量

- TypeScript union/enum 中的协议状态值；
- Adapter 内部且有契约测试的命令名；
- CSS/design token、尺寸、颜色、圆角、动效时长；
- i18n 资源中的纯展示文案和 ARIA 标签；
- 测试 fixture 中的固定时间、路径、ID；
- schema、数据库文件名等存储协议常量。

静态数据不是原罪，**散落、无类型、不可替换、不可控制的业务静态数据才是硬编码**。

## 3. 公开能力覆盖矩阵

参考位置均为 LiveAgent 公开仓库中的文档或源码目录名称，只记录能力，不复制实现。

| 能力域 | 可观察的公开界面/功能 | NonaCode Mock 合同方向 | 规划任务 |
|---|---|---|---|
| Desktop Shell | 自定义标题栏、侧栏、主内容区、右侧 Dock、通知、错误边界、更新入口 | `ShellApi`, `NavigationCatalog`, `NotificationApi`, `UpdateApi` | F06, S01 |
| 会话历史 | 会话列表、搜索、选择、重命名、删除、固定、分享、加载更多 | `ConversationCatalogApi`, `HistorySearchApi` | C01, C02 |
| Chat 时间线 | 用户/助手消息、Markdown、代码、KaTeX、Mermaid、图片、思考区、工具调用 | `ChatThreadApi`, `MessageRendererRegistry` | C03, C05, C06 |
| Composer | 多行输入、模型/模式/工作目录、附件、系统工具、发送/停止、队列 | `ComposerApi`, `AttachmentApi`, `TurnQueueApi` | C04, C05, C06 |
| 上下文管理 | token 使用、history compaction、checkpoint、memory/skills 注入状态 | `ContextBudgetApi`, `CompactionApi` | C07 |
| Provider/Model | Claude/Codex/Gemini/自定义 provider、模型选择、凭据与 Base URL、导入配置 | `ProviderCatalogApi`, `ModelCatalogApi`, `CredentialSettingsApi` | A04 |
| Agent/Subagent | Agent 配置、模板、委派、消息总线、Todo、审批/工具调用状态 | `AgentCatalogApi`, `DelegationApi`, `MessageBusApi`, `TodoApi` | A05, A07, C06 |
| Workspace | 本地工作区、活跃目录、状态、缺失目录、刷新、远程工作区 | `WorkspaceApi` | W01 |
| 文件浏览 | 文件树、刷新、选择、预览、文本/Markdown/图片、代码编辑器 | `FileTreeApi`, `FilePreviewApi`, `WorkspaceEditorApi` | W02, W03 |
| Git | 分支选择、状态、diff、提交历史、代码审查 | `ScmApi`, `GitReviewApi` | W04 |
| Pipeline/Stage | NonaCode 自有的 Pipeline、阶段时间线、审查、重试、apply、模型绑定 | `PipelineApi`, `StageConfigApi`, `ExecutionPolicyApi` | A01, A02, A03, A06, A07 |
| Dock 工具 | 可增删/切换/调整大小的右侧工具标签 | `DockApi`, `ToolSurfaceCatalog` | T01 |
| Terminal | 多终端会话、输入输出、尺寸变化、退出状态 | `TerminalApi` | T02 |
| Background Jobs | 后台进程列表、日志、状态、停止 | `BackgroundJobApi` | T02 |
| Local Tunnel | HTTP 服务暴露、URL、状态、停止 | `TunnelApi` | T03 |
| SSH/SFTP | SSH 终端、连接配置、SFTP 文件浏览和远程工作区 | `SshApi`, `SftpApi` | 不纳入（用户于 2026-07-20 取消） |
| Gateway/Remote | Gateway 状态、启动停止、局域网/公网、同步、重连、远程会话 | `GatewayApi`, `RemoteSessionApi` | 不纳入（用户于 2026-07-20 取消） |
| MCP Hub | MCP 目录浏览、分类、搜索、安装状态 | `McpHubApi` | M01 |
| MCP Servers | Server CRUD、启停、测试、诊断、重启、tools/list | `McpServerApi` | M02 |
| Skills | 本地 Skill 列表、启停、预览、导入、验证、打包、创建 | `SkillLibraryApi` | K01, K03 |
| ClawHub | 搜索、排序、详情、安装、升级、冲突处理 | `ClawHubApi` | K02 |
| Skill Binding | NonaCode Stage 与 Skill 的绑定关系 | `StageSkillBindingApi` | K03 |
| Memory | 列表、读取、搜索、写入、更新、删除、接受、证据与冲突 | `MemoryApi` | Y01, Y02 |
| Memory Organizer | 配置、历史、手动运行、apply、配额、清空 | `MemoryOrganizerApi` | Y03 |
| Cron | bash/http/prompt 定时任务 CRUD、启停、剩余次数、日志 | `CronApi` | N01, N02 |
| Hooks/System Tools | Hooks 配置、系统工具开关、能力说明和权限 | `HookApi`, `SystemToolSettingsApi` | S02 |
| App Settings | 主题、语言、通用设置、关于、版本、更新检查/下载 | `AppSettingsApi`, `UpdateApi` | S01 |

SSH/SFTP 与 Gateway/Remote 仍保留为公开能力参考记录，但属于明确的产品范围排除项；I01 不得将它们报告为缺失覆盖。

## 4. 当前 NonaCode 发现的直接违规

### 必须先修

- `App.tsx` 仍重复定义领域 DTO，页面持有 IPC/数据库形状；
- `App.tsx` 直接使用 Tauri directory dialog 和 `window.confirm`；
- `TauriPipelineService` 调用未注册的 `request_new_pipeline`，真实契约断裂；
- `MockPipelineService` 将 Stage ID 当作 Pipeline Status；
- `main.tsx` 强制 Mock，掩盖真实 Adapter 的 unsupported/contract 状态；
- UI 中存在静态 recent threads、quick prompts、tool actions、默认任务、阶段映射、固定分支名和疑似设备水印；
- Mock 服务直接使用 `Date.now()`、`new Date()`、`setTimeout()`；
- Mock Workspace 固定 POSIX 路径并错误处理 Windows basename；
- Vite/Tauri 端口存在双重定义，开发 host 默认暴露到 `0.0.0.0`；
- Skills、MCP、搜索、主题、设置、附件、联网等入口存在无契约伪按钮。

### 当前允许暂留

- CSS/Tailwind 视觉数值；
- ARIA 和普通展示文案；
- typed union 状态值；
- 测试固定时间；
- Adapter 内经过测试的协议命令名。

## 5. 覆盖完成定义

某项 LiveAgent 参考能力只有同时满足以下条件才算在 NonaCode 中完成：

1. 有 NonaCode 自有 domain contract；
2. 有确定性 Mock Adapter/fixture/scenario；
3. UI 不直接依赖 Tauri、数据库或静态业务数组；
4. happy path、empty、loading、error、retry、race/late-result 至少按适用范围覆盖；
5. UI 行为由组件测试验证；
6. Mock Adapter 有独立契约/行为测试；
7. capability matrix 标记为 covered，或记录为用户明确排除；
8. 后续真实 Adapter 可在不改 UI 的情况下替换；
9. 未复制 LiveAgent 代码、结构、样式或资产；
10. 按一任务一分支、压缩单提交、ff-only 合入。
