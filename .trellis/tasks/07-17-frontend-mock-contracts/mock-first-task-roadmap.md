# NonaCode 全功能 Mock-first 前端任务路线图

> 状态：Approved
> 基线日期：2026-07-18
> 批准日期：2026-07-18
> 已批准决策：接受 46 个原子任务；Remote WebUI 保留在 Wave 4。
> 范围：Tauri 桌面应用前端、typed contracts、deterministic Mock adapters、组件测试与桌面冒烟。
> 明确延期：新增 Rust 后端业务能力、数据库功能和真实远程服务接入。

## 1. 强制执行规则

### 1.1 任务粒度

每个任务必须：

- 只交付一个可独立测试的功能；
- 有自己的 PRD、acceptance criteria、Test Gate、branch 和 Final Main Commit；
- 从依赖任务已 ff-only 合入后的最新 `master` 创建分支；
- 分支内允许多次开发、测试和修复提交；
- 合入前压缩为一个原子提交；
- 使用 `git merge --ff-only` 合入；
- 合入后重新执行最小回归；
- 已知问题必须留在分支内解决，不得以 follow-up bug 方式逃避验收。

### 1.2 通用 Test Gate

每个任务至少执行：

```powershell
pnpm test --run
pnpm build
```

涉及桌面交互、Tauri shell、窗口、原生 dialog、terminal、SSH、Gateway 等表面的任务，还必须执行 Mock-backed Tauri desktop smoke。

### 1.3 Mock-first 和可替换要求

- React 页面只能依赖 feature controller/hook 和 typed API；
- 业务功能默认由 Mock Adapter 提供；
- Mock 必须由 scenario runtime 注入 clock、ID、delay、error 和 fixture；
- UI 不得 import Tauri API、数据库 DTO 或 Rust command；
- 后续真实 Adapter 必须能在不修改 UI 的情况下替换；
- 本路线图不新增后端业务实现；当前不匹配的真实 Adapter 应显式标记 `unsupported/deferred`，不得调用不存在的命令。

## 2. 现有任务处理

### 2.1 保留

| 现有任务 | 处理 |
|---|---|
| `07-17-frontend-test-harness` | 已完成，保留；核对 `completedAt` 与实际合入时间 |
| `07-17-frontend-service-composition` | 代码基础已在 master，保留；补记实际 commit/status，集成缺口由新任务处理 |
| `07-17-mock-scenario-runtime` | 保留并按 F02 重写验收范围 |
| `07-17-workspace-api-adapter` | 保留并按 W01 收口，不开发新后端 |
| `07-17-pipeline-api-adapter` | 保留并按 A01 收口，不调用不存在的命令 |
| `07-17-mock-history-search-ui` | 保留并按 C02 修订 |
| `07-17-frontend-mock-contracts` | 继续作为父任务，只做覆盖矩阵与最终集成验收 |

### 2.2 标记为 superseded 后拆分

| 旧任务 | 替代任务 |
|---|---|
| `07-17-mock-chat-thread-ui` | C03、C04、C05、C06、C07 |
| `07-17-mock-pipeline-detail-ui` | A02、A03 |
| `07-17-mock-stage-config-ui` | A04、A06、A07 |
| `07-17-mock-memory-ui` | Y01、Y02、Y03 |
| `07-17-mock-skills-ui` | K01、K02、K03 |

Superseded 规则：旧任务 `status` 设为 `superseded`，清空可执行 branch/parent/commit，在 meta 中保留 former parent、planned branch、替代 roadmap IDs 和日期；PRD/implement 顶部必须显示不可执行 banner，正文仅作历史记录。

父任务 children 采用增量登记：只登记已经存在目录、仍可执行且属于直接子任务的 artifact。禁止预先登记未来任务目录，避免进度统计把缺失 child 误判为完成。

### 2.3 暂停/隔离

- 07-16 后端任务保留为未来真实 Adapter 的 follow-up，不纳入当前 Mock UI 实现；
- `07-17-workspace-catalog-management` 保持 planning，但以 `meta.roadmap_disposition=paused` 暂停执行，不继续新增后端能力；
- Mock-first baseline 已通过 `49069692a885d0e0edc13639a4b7aa0fe974a9d1` ff-only 合入；后续任务必须从最新干净 master 建独立分支。

## 3. 原子任务清单

依赖列中的 ID 表示必须先 ff-only 合入。每个 Final Main Commit 是压缩后的唯一主分支提交信息。

### Phase G — 治理与边界

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| G01 | 公开产品能力清单与原创边界 | `docs/frontend-public-surface-inventory` | test harness, service composition | `docs(frontend): inventory public product surfaces` |
| G02 | Trellis 状态与旧任务重排 | `docs/frontend-task-reconciliation` | G01 | `docs(frontend): reconcile mock-first task metadata` |
| G03 | 业务硬编码门禁 | `test/frontend-hardcoding-guard` | G02 | `test(frontend): enforce business data boundaries` |

**G03 独立验收：**

- 禁止组件 import Tauri API；
- 禁止组件内业务 fixture/menu/stage/model/provider 数组；
- 禁止 Mock Adapter 直接使用 `Date.now/new Date/Math.random/setTimeout`；
- 禁止 IPC DTO 泄漏到 UI；
- 禁止端口、host、分支、工作目录和设备标识在 UI 中散落；
- 提供 allowlist，design token、i18n、typed status、测试 fixture 不误报。

### Phase F — Contract 与 Mock 地基

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| F01 | 领域 DTO 与 IPC mapper 边界 | `refactor/frontend-domain-contracts` | G03 | `refactor(frontend): isolate domain and ipc contracts` |
| F02 | 确定性 Mock scenario runtime | `feat/mock-scenario-runtime` | G03 | `feat(frontend): add deterministic mock scenario runtime` |
| F03 | typed capability catalog | `refactor/frontend-capability-catalog` | F01, F02 | `refactor(frontend): add typed product capability catalogs` |
| F04 | Directory/Confirm/Clipboard/System 平台端口 | `refactor/frontend-platform-ports` | F01, F02 | `refactor(frontend): isolate platform interaction ports` |
| F05 | runtime bootstrap 与 dev 配置单一真源 | `refactor/frontend-runtime-bootstrap` | F01, F03 | `refactor(frontend): centralize runtime bootstrap configuration` |
| F06 | App Shell、导航、feature slots 与错误/通知边界 | `refactor/frontend-app-shell` | F03, F04, F05 | `refactor(frontend): extract capability driven app shell` |

**F02 场景能力：** fixed clock、seeded ID、controlled delay、error injection、reset、step、late result、event log、fixture registry。

### Phase W — Workspace、文件与 Git

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| W01 | Workspace typed API 与 Mock 场景 | `refactor/workspace-api-adapter` | F02, F04, F06 | `refactor(frontend): move workspace behind typed adapter` |
| W02 | Mock 文件树与文件操作表面 | `feat/mock-file-browser-ui` | W01 | `feat(frontend): add mock workspace file browser` |
| W03 | Mock 文本/Markdown/图片/代码预览与编辑 | `feat/mock-workspace-editor-ui` | W02 | `feat(frontend): add mock workspace editor and previews` |
| W04 | Mock Git 分支、状态、diff、历史与审查 | `feat/mock-git-review-ui` | W01, W02 | `feat(frontend): add mock git status and review surfaces` |

**W01 必测场景：** Windows/POSIX 路径、default/managed/history/missing、重复添加、取消选择、切换竞态、迟到结果、失败恢复。

### Phase C — Chat 与历史

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| C01 | Mock 会话目录 CRUD、固定与分享状态 | `feat/mock-conversation-catalog-ui` | F02, F06, W01 | `feat(frontend): add mock conversation catalog flows` |
| C02 | Mock 历史搜索、过滤、导航和迟到结果 | `feat/mock-history-search-ui` | C01 | `feat(frontend): add mock history search and navigation` |
| C03 | Mock Chat 时间线与富文本渲染 | `feat/mock-chat-transcript-ui` | C01, F03 | `feat(frontend): add mock rich chat transcript` |
| C04 | Mock Composer、工作目录、模型、模式与附件 | `feat/mock-chat-composer-context-ui` | C03, W01 | `feat(frontend): add mock chat composer and context controls` |
| C05 | Mock streaming、thinking、usage、停止与重试 | `feat/mock-chat-streaming-ui` | C03, C04 | `feat(frontend): add mock streaming and thinking states` |
| C06 | Mock tool calls、审批、结果与 turn queue | `feat/mock-chat-tool-approval-ui` | C05, F03 | `feat(frontend): add mock tool approval and queue flows` |
| C07 | Mock context budget、compaction 与 checkpoint | `feat/mock-chat-compaction-ui` | C05 | `feat(frontend): add mock chat context compaction flows` |

### Phase A — Pipeline、Model 与 Agent

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| A01 | Pipeline typed API/mapper 与 deferred Tauri 行为 | `refactor/pipeline-api-adapter` | F01, F02, W01 | `refactor(frontend): move pipeline behind typed adapter` |
| A02 | Mock Pipeline 列表、详情与 Stage 时间线 | `feat/mock-pipeline-list-detail-ui` | A01, F06 | `feat(frontend): add mock pipeline list and detail` |
| A03 | Mock Pipeline 审查、拒绝、重试、完成和 apply | `feat/mock-pipeline-lifecycle-ui` | A02 | `feat(frontend): add mock pipeline lifecycle controls` |
| A04 | Mock Provider/Model 配置、凭据状态与导入 | `feat/mock-provider-model-settings` | F03, F06 | `feat(frontend): add mock provider and model settings` |
| A05 | Mock Agent/Subagent 模板、身份与委派 | `feat/mock-agent-settings` | A04, C06 | `feat(frontend): add mock agent and delegation settings` |
| A06 | Mock Stage workflow CRUD、排序与模型绑定 | `feat/mock-stage-workflow-editor` | A04, A05 | `feat(frontend): add mock stage workflow editor` |
| A07 | Mock worktree/apply policy、消息总线与 Todo | `feat/mock-execution-policy-controls` | A03, A05, A06 | `feat(frontend): add mock execution policy controls` |

### Phase T/R — Dock、终端和远程能力

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| T01 | Mock Dock tabs、切换、关闭、排序与尺寸 | `feat/mock-tool-dock-ui` | F03, F06 | `feat(frontend): add mock tool dock interactions` |
| T02 | Mock Terminal sessions 与 Background Jobs | `feat/mock-terminal-jobs-ui` | T01, W01 | `feat(frontend): add mock terminal and background jobs` |
| T03 | Mock Local Tunnel 创建、状态与停止 | `feat/mock-local-tunnel-ui` | T01 | `feat(frontend): add mock local tunnel flows` |
| T04 | Mock SSH connection、terminal、SFTP 与 tunnel | `feat/mock-ssh-sftp-ui` | T01, W02 | `feat(frontend): add mock ssh and sftp surfaces` |
| R01 | Mock Gateway 设置、状态、同步与重连 | `feat/mock-gateway-management-ui` | F06, C01 | `feat(frontend): add mock gateway management flows` |
| R02 | Mock Remote WebUI 会话/工具能力对等 | `feat/mock-remote-webui-parity` | R01, C06, T02, T04 | `feat(frontend): add mock remote session parity` |

R02 排在后期；桌面应用仍是主产品，但不能从总覆盖矩阵中消失。

### Phase M/K — MCP 与 Skills

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| M01 | Mock MCP Hub 浏览、搜索、分类与安装入口 | `feat/mock-mcp-hub-ui` | F03, F06 | `feat(frontend): add mock mcp hub browsing` |
| M02 | Mock MCP Server CRUD、启停、测试、诊断与 tools/list | `feat/mock-mcp-management-ui` | M01, C06 | `feat(frontend): add mock mcp server management` |
| K01 | Mock Skills library、启停、预览、导入与状态 | `feat/mock-skills-library-ui` | F03, F06 | `feat(frontend): add mock skills library management` |
| K02 | Mock ClawHub 搜索、详情、安装、更新与冲突 | `feat/mock-clawhub-install-ui` | K01 | `feat(frontend): add mock clawhub install flows` |
| K03 | Mock Skill 创建、验证、打包与 Stage binding | `feat/mock-skill-authoring-ui` | K01, A06 | `feat(frontend): add mock skill authoring and bindings` |

### Phase Y/N/S — Memory、Cron 与设置

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| Y01 | Mock Memory 列表、过滤、读取与搜索 | `feat/mock-memory-browser-ui` | F02, F06 | `feat(frontend): add mock memory browser` |
| Y02 | Mock Memory write/update/delete/accept/conflict | `feat/mock-memory-mutation-ui` | Y01 | `feat(frontend): add mock memory mutation flows` |
| Y03 | Mock Memory Organizer 设置、历史、apply、配额与清空 | `feat/mock-memory-organizer-ui` | Y02 | `feat(frontend): add mock memory organizer controls` |
| N01 | Mock Cron bash/http/prompt CRUD、启停和剩余次数 | `feat/mock-cron-task-ui` | F02, F06 | `feat(frontend): add mock cron task management` |
| N02 | Mock Cron 日志、结果、失败与 prompt handoff | `feat/mock-cron-log-ui` | N01, C01 | `feat(frontend): add mock cron logs and handoff` |
| S01 | Mock 主题、语言、通用设置、关于与应用更新 | `feat/mock-app-settings-ui` | F05, F06 | `feat(frontend): add mock app settings and updates` |
| S02 | Mock System Tools 与 Hooks 配置 | `feat/mock-system-tools-hooks-ui` | F03, F06, C06 | `feat(frontend): add mock system tools and hooks settings` |

### Phase I — 总体验收

| ID | 任务 | Branch | Depends | Final Main Commit |
|---|---|---|---|---|
| I01 | 公开能力覆盖矩阵、无硬编码门禁和桌面集成验收 | `test/frontend-mock-surface-acceptance` | 全部前置功能 | `test(frontend): verify complete mock product surface` |

I01 只做跨功能验证，不补实现。发现缺陷必须退回对应功能任务/分支，不把多个功能修复塞进集成提交。

## 4. 推荐依赖 DAG

```text
已完成测试基座 + 服务装配
  -> G01 能力清单
  -> G02 元数据收口
  -> G03 硬编码门禁
      -> F01 Domain/IPC 边界
      -> F02 Mock Runtime
          -> F03 Capability Catalog
          -> F04 Platform Ports
              -> F05 Runtime Bootstrap
                  -> F06 App Shell

F06 + F02
  -> Workspace/File/Git
  -> Chat/History
  -> Pipeline/Agent
  -> Dock/Remote
  -> MCP/Skills
  -> Memory/Cron/Settings

所有叶子任务
  -> I01 完整覆盖验收
```

可并行原则：只有依赖相同且文件边界已经由 F06 固定后，才允许并行开发；如果多个任务仍会同时修改 `App.tsx`，说明 Shell 拆分未完成，禁止并行硬冲。

## 5. 实施顺序建议

### Wave 0 — 先止血

G01 -> G02 -> G03 -> F01 -> F02 -> F03 -> F04 -> F05 -> F06

在 Wave 0 完成前，不继续增加新的业务页面。否则只是把更多静态数组和伪按钮继续塞进巨型 `App.tsx`。

### Wave 1 — 核心桌面闭环

W01 -> C01 -> C03 -> C04 -> C05 -> A01 -> A02

目标：工作区、会话、消息、Mock streaming、Pipeline 可形成完整桌面主流程。

### Wave 2 — 编码与执行体验

W02/W03/W04、C02/C06/C07、A03/A04/A05/A06/A07、T01/T02

### Wave 3 — 扩展与本地工具

T03/T04、M01/M02、K01/K02/K03、Y01/Y02/Y03、N01/N02、S01/S02、R01

### Wave 4 — 远程对等与总验收

R02 -> I01

## 6. 已批准的执行动作

用户于 2026-07-18 批准 46 个原子任务，并确认 Remote WebUI 保留在 Wave 4：

1. 先将当前 Mock 接线、规划文档和任务元数据收口为单一基线版本；
2. 基线版本通过测试、构建和 Tauri 桌面冒烟后 ff-only 合入 `master`；
3. G02 创建 G01/G02/G03 正式 Trellis 任务目录；
4. G02 将被拆分的旧任务标记 `superseded` 并记录替代 ID；
5. G02 修正其他已完成任务的状态、日期和实际 commit；
6. G02 ff-only 合入后，每次只激活一个满足依赖的任务；
7. 严格按 branch -> tests -> squash -> ff-only -> master regression 执行；
8. 不在任务整理或元数据任务中混入业务功能实现。
