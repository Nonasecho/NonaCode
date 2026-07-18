# Design：前端 Mock 契约层与页面原型

> [!IMPORTANT]
> **Approved Architecture Override（2026-07-18）**
>
> 原七步 rollout 已被 G/F/W/C/A/T/R/M/K/Y/N/S/I phases 替代。设计必须遵循 typed feature APIs、deterministic Mock runtime、capability-driven shell、platform ports 和可替换 Adapter 边界；详细 DAG 见 `mock-first-task-roadmap.md`。下方旧设计仅作历史记录。

Task: `07-17-frontend-mock-contracts`

## 1. 设计结论

前端采用“**Feature UI → Feature Hook/Controller → API Interface → Mock/Tauri Adapter**”结构。组件只消费领域 DTO 和 view state；`invoke()`、Mock fixture、延迟模拟和后端字段映射全部隔离在 adapter 层。

本任务不追求一次性重构整个前端。先建立装配边界，再按 Workspace、Pipeline、Chat、Settings、Memory、Skills 顺序渐进拆分 `App.tsx`。

## 2. 目录边界

```text
src/
├── app/
│   ├── App.tsx
│   ├── createAppServices.ts
│   └── runtimeConfig.ts
├── features/
│   ├── workspace/
│   │   ├── api/{contract,mock,tauri}.ts
│   │   ├── components/
│   │   └── hooks/
│   ├── chat/
│   │   ├── api/{contract,mock}.ts
│   │   ├── components/
│   │   └── fixtures/
│   ├── pipeline/
│   │   ├── api/{contract,mock,tauri}.ts
│   │   ├── components/
│   │   └── fixtures/
│   ├── settings/
│   ├── memory/
│   └── skills/
├── shared/
│   ├── api/AppError.ts
│   ├── events/
│   ├── components/
│   └── utils/
├── main.tsx
└── styles/globals.css
```

首轮可只建立实际会用到的目录，禁止为了“架构漂亮”生成大量空文件。

## 3. 服务装配

```typescript
type DataSource = "mock" | "tauri";

type RuntimeConfig = {
  workspace: DataSource;
  pipeline: DataSource;
  chat: DataSource;
  stageConfig: DataSource;
  memory: DataSource;
  skills: DataSource;
};
```

`createAppServices(config)` 返回所有 feature service。组件通过 React context 或顶层 props 获得 service；本期不引入第三方全局状态库。

默认配置建议：

```text
workspace = tauri
pipeline = tauri
chat = mock
stageConfig = mock
memory = mock
skills = mock
```

浏览器 Vite 模式无法使用 Tauri command 时，装配层自动要求对应 feature 使用 Mock，不在组件内部捕获“找不到 Tauri”后静默降级。

## 4. 契约设计

### 4.1 API Interface

接口按用户操作建模，不按数据库 CRUD 表建模。例如：

```typescript
interface ChatApi {
  loadThread(input: LoadThreadInput): Promise<ChatThreadPage>;
  sendMessage(input: SendMessageInput): Promise<SendMessageResult>;
  searchUserMessages(input: SearchUserMessagesInput): Promise<SearchResultPage>;
  subscribe(listener: (event: ChatEvent) => void): Unsubscribe;
}
```

### 4.2 错误契约

```typescript
type AppErrorCode =
  | "invalid_input"
  | "not_found"
  | "workspace_missing"
  | "conflict"
  | "quota_exceeded"
  | "unsupported"
  | "provider_unavailable"
  | "permission_denied"
  | "internal";
```

UI 只根据 code/retryable 决定交互，不解析后端错误字符串。

### 4.3 状态契约

Pipeline 与 Stage 使用不同状态枚举。前端不得把 `entry_count > 0` 等数据库现象推导为业务状态。

搜索定位必须包含稳定 message ID、segment/cursor 定位信息。Mock DTO 需要提前验证页面能否在未加载完整历史时定位消息。

## 5. Mock 设计

### 5.1 Fixture 与可变状态分离

- fixtures：不可变的初始数据。
- scenario：指定加载、错误、空状态或执行脚本。
- mock store：当前会话内的可变数据。
- adapter：实现与 Tauri Adapter 相同的 API interface。

### 5.2 确定性

- 使用固定 ID 和时间基准。
- 延迟由 scenario 配置，禁止默认随机延迟。
- Pipeline 演进由显式脚本驱动。
- 每个 scenario 可以重置，方便视觉回归和人工验收。

### 5.3 事件抽象

Mock 使用内存 EventTarget/Emitter，Tauri 后续使用 event listener。两者统一转为领域事件：

```text
pipeline.created
pipeline.updated
stage.updated
chat.message.added
chat.message.updated
```

组件不依赖 Tauri event 原始 payload。

## 6. 真实 Tauri Adapter 兼容

### Workspace

直接包装现有 commands，并保留 request epoch/当前路径校验。路径规范化仍由 Rust 负责。

### Pipeline

现有 Rust DTO 使用 snake_case。Tauri Adapter 负责映射为前端 camelCase 领域 DTO，并明确当前能力仅为 Ledger。缺失的详细 Stage/执行字段返回 capability 标记，不能假装真实执行。

### 后续 Adapter

后端任务实现时，以本任务契约为目标；若发现后端约束无法满足，应先修改契约设计并完成兼容评审，而不是让组件直接适配临时响应。

## 7. UI 状态管理

- 继续使用 React local state、context 和 feature hooks。
- service 实例稳定，不在 render 中重复创建。
- server-like state 由 feature hook 管理 loading/error/data/request epoch。
- 跨 feature 的 active workspace ID/path 由 app shell 持有并显式传递。
- 暂不引入 Redux/Zustand/React Query；达到真实跨页面缓存需求时另行决策。

## 8. 渐进拆分策略

1. 提取类型与 Tauri 调用，不改变现有 UI。
2. 拆 Workspace feature，保持真实功能。
3. 拆 Pipeline feature，保持真实 Ledger 功能。
4. 建 Chat Mock 并替换欢迎页中心区域。
5. 增加 Pipeline 完整 Mock 场景与详情。
6. 增加 Settings、Memory、Skills 原型。
7. 页面确认后冻结 DTO v1，后端逐模块对接。

避免一次提交同时做大规模目录重构、视觉改版和行为重写，导致无法控制变量。

## 9. 风险与控制

| 风险 | 控制 |
|---|---|
| Mock 契约脱离后端现实 | 复用现有 Rust DTO 证据；关键 ID、分页、事件在 design 阶段评审 |
| 页面把假能力误显示为真实运行 | 明确 mock/dev 标识；Tauri Adapter 返回 capability |
| App.tsx 拆分引入工作空间竞态回归 | 先移动代码不改行为，保留 request epoch 测试点 |
| Mock 状态随机导致验收不稳定 | 固定 fixture、固定时钟、显式 scenario |
| 过度抽象 | 只为已有或即将展示的 feature 创建接口；不生成空架构 |
| 双套实现长期漂移 | interface + contract fixture；真实 Adapter 接入即删除对应业务 Mock 的默认依赖，但保留演示场景 |

## 10. 分支与原子提交设计

父任务只维护架构契约和集成验收，每个 child task 独占一个本地功能分支。子任务分支内部可以保留实现、测试和评审修复的多个提交；合入前通过 interactive rebase 压缩为一个完整功能提交，然后使用 `git merge --ff-only` 合入 master。

这一模式提供：

- 单个功能可独立 revert；
- master 历史一项功能一条提交；
- 已知 bug 在 feature branch 内修复，不污染 master；
- 测试、实现和 spec 作为同一原子变更交付；
- 后续真实后端 Adapter 可按 feature 替换，不与其他页面修改捆绑。

完整规则见 `branch-workflow.md`，任务依赖和顺序见 `implement.md`。

## 11. 回滚

每个 feature 单独迁移。若拆分后出现回归，可将该 feature 的 UI 重新接回旧 controller，而不撤销其他 feature；不触碰数据库和 Rust schema，因此回滚仅涉及前端文件。
