# Design：工作空间目录管理

Task: `07-17-workspace-catalog-management`

## 1. 设计结论

NonaCode 采用“**显式目录清单 + 历史 cwd 补全 + 隐藏/缺失路径状态 + 持久活跃选择**”模型，复刻当前 LiveAgent 的可观察产品行为，但使用原创的类型化 SQLite schema 和 IPC。

工作空间不是磁盘扫描结果，也不是 React 常量。`config.sqlite3` 保存用户管理状态，`chat-history.sqlite3` 保存事实历史；列表查询在运行时合并两者。

## 2. 数据边界

### 2.1 数据库职责

| 数据库 | 职责 |
|---|---|
| `~/.nonacode/config.sqlite3` | 显式工作空间、活跃路径、隐藏路径、最近打开时间和缺失状态 |
| `~/.nonacode/chat-history.sqlite3` | 对话与 Pipeline Ledger 的事实数据；本任务只读取 distinct `chatHistory.cwd` 作为历史项目候选 |
| `~/.nonacode/memory/memory-index.sqlite3` | 不参与工作空间清单；项目 Memory 继续按 cwd 派生 scope |

不读取或导入 `~/.liveagent`。对当前 LiveAgent 的运行时核实只用于规划行为契约。

### 2.2 Config schema

新增独立 config migration：`src-tauri/src/db/migrations/config/001_workspace_catalog.sql`。

#### `workspace_project`

| 字段 | 类型 | 约束/用途 |
|---|---|---|
| `id` | TEXT | PK；默认项目固定为 `default-project`，普通项目使用 UUID v4 |
| `name` | TEXT | NOT NULL；默认取目录 basename |
| `path` | TEXT | NOT NULL；规范化后的可读绝对路径 |
| `path_key` | TEXT | NOT NULL UNIQUE；平台比较键，用于去重和关联 |
| `kind` | TEXT | `default` / `managed` / `history` |
| `hidden` | INTEGER | 0/1；阻止历史项目重新显示 |
| `missing` | INTEGER | 0/1；最近一次目录校验结果 |
| `created_at` | TEXT | RFC3339 UTC |
| `updated_at` | TEXT | RFC3339 UTC |
| `last_opened_at` | TEXT | 排序和最近使用信息 |

历史 `cwd` 首次发现时只同步为 catalog 元数据行，不复制任何消息正文；`chatHistory` 仍是对话事实的唯一真相源。重新添加 history 项时将同一行升级为 `managed`，避免多表状态漂移。

#### `workspace_state`

单例表，`singleton_id = 1`：

| 字段 | 类型 | 用途 |
|---|---|
| `singleton_id` | INTEGER | PK + CHECK(=1) |
| `active_workspace_id` | TEXT NULL | FK → `workspace_project.id`；任意时刻只有一个活跃项目 |
| `updated_at` | TEXT | 选择更新时间 |

采用两张类型化表，而不是把 catalog、hidden/missing 和 selection 拆成三份状态；数据库通过 `UNIQUE(path_key)`、`CHECK` 和 FK 提供硬约束。

### 2.3 默认项目

`AppDatabase::open()` 完成迁移后由 `WorkspaceStore::ensure_default_workspace()` 创建 `~/.nonacode/default-project` 和对应数据库行。默认项目保证任何对话/任务都有合法 `cwd`，不可隐藏或删除。

## 3. 路径身份与校验

### 3.1 输入校验

添加/选择目录时后端依次校验：

1. trim 后非空；
2. 路径为绝对路径；
3. `metadata` 可读取；
4. 目标是目录；
5. 存在时执行 filesystem canonicalization，失败返回可操作错误。

目录选择器只改善输入体验，后端校验仍是最终边界。

### 3.2 `path` 与 `path_key`

- `path`：存在目录使用 canonicalized absolute path；用于显示和传给 pipeline/chat。
- `path_key`：用于唯一性、隐藏状态和历史关联。
- Windows：统一 `\\` 分隔符、去除非根路径末尾分隔符、ASCII 大小写不敏感。
- Unix：保留大小写语义、统一末尾分隔符。
- UNC 和盘符根目录必须保留合法根形态。

路径比较逻辑集中在 Rust `services/workspace/path.rs`，前端不自行实现平台路径规则。

## 4. 列表合并算法

`WorkspaceStore::list_projects()` 按以下顺序构造结果：

1. 确保默认项目存在。
2. 从 `chatHistory` 查询非空 distinct `cwd` 及最近 `updated_at`。
3. 将历史 cwd 转换为 `path_key`，在 config 事务中 upsert `kind = history` 的 catalog 元数据；已有 default/managed 同 key 时不得降级 kind。
4. 读取 `workspace_project`；`hidden = 1` 的项目不返回到可见列表。
5. 检查每个可见路径是否仍为目录，更新/返回 `available` 或 `missing`。
6. 排序：default 固定首位；其余按 `last_opened_at`/历史最近更新时间倒序，再按名称稳定排序。
7. 恢复 `workspace_state.active_workspace_id`；不存在、hidden 或 missing 时回退 default，并持久化修正后的选择。

历史项目被用户重新添加时，原行升级为 `managed` 并清除 hidden/missing；列表中始终只有一项。

## 5. 业务操作

### 5.1 添加

`add_workspace_project(path)`：

- 校验并规范化路径；
- 按 `path_key` 查询现有 managed/history/hidden 项；
- 已有 managed：更新时间并设活跃；
- history/hidden：将原行升级为 managed，清除 hidden/missing，设活跃；
- 新路径：插入 UUID 项，设活跃；
- 返回完整 `WorkspaceProject`。

### 5.2 选择

`set_active_workspace_project(path)`：

- 路径必须在当前可见 catalog 中；
- 必须 available；
- 更新 `workspace_state.active_workspace_id` 和项目 `last_opened_at`；
- 返回修正后的 catalog/active 项。

### 5.3 移除

`remove_workspace_project(path)`：

- default 返回明确错误；
- 查询 `chatHistory.cwd` 是否存在同 key；存在则将 catalog 行降级为 `history` 并设置 `hidden = 1`，不存在则删除普通 managed 行；
- 不执行任何 filesystem delete，不删除 history、Memory 或 Pipeline Ledger；
- 如果移除活跃路径，选择 default；
- 返回更新后的 catalog。

跨数据库无法使用一个 SQLite 事务：命令先只读 history 判断，再在 config 单事务内完成删除、隐藏和 active fallback。最坏竞态只会导致一个新历史路径暂时重新出现，下次 remove 可再次隐藏，不会丢数据。

### 5.4 刷新状态

`refresh_workspace_projects()` 重新校验可见路径并更新 missing 状态。missing 项保留但不能激活。恢复可访问后自动清除 missing。

## 6. Rust 模块与 IPC

新增模块：

```text
src-tauri/src/
├── commands/workspace.rs
├── services/workspace/
│   ├── mod.rs
│   ├── path.rs
│   └── store.rs
└── db/migrations/config/001_workspace_catalog.sql
```

`AppDatabase` 增加 `config.sqlite3` 路径、连接和 `with_config` / `with_config_mut`。`AppState` 增加 `WorkspaceStore`。

IPC：

| 命令 | 参数 | 返回 |
|---|---|---|
| `list_workspace_projects` | 无 | `WorkspaceCatalog` |
| `add_workspace_project` | `path: String` | `WorkspaceCatalog` |
| `set_active_workspace_project` | `path: String` | `WorkspaceCatalog` |
| `remove_workspace_project` | `path: String` | `WorkspaceCatalog` |
| `refresh_workspace_projects` | 无 | `WorkspaceCatalog` |

类型：

```text
WorkspaceProject {
  id, name, path,
  kind: default | managed | history,
  status: available | missing,
  lastOpenedAt?
}
WorkspaceCatalog { projects, activePath }
```

命令错误统一转为可显示字符串，并保留底层路径上下文；日志不得输出用户对话正文或敏感配置。

## 7. 原生目录选择器

采用 Tauri 2 官方 dialog plugin：

- Rust：`tauri-plugin-dialog` 并在 builder 注册；
- 前端：`@tauri-apps/plugin-dialog`；
- capability 仅开放主窗口所需的目录打开权限；
- `open({ directory: true, multiple: false })` 返回路径后再调用 `add_workspace_project`；
- 返回 `null` 表示用户取消，不进入错误状态。

目录插件只负责选择。去重、存在性和可访问性校验全部在 Rust 完成。

## 8. React 状态与 UI

`App.tsx` 删除静态 `workspaces` 和 `defaultWorkspace`：

- `workspaceCatalog`：IPC 返回项目和 activePath；
- `workspaceLoading` / `workspaceMutation` / `workspaceError`；
- `activeWorkspace` 从 catalog + activePath 派生；加载完成前禁用 composer 和 workspace 相关 pipeline 查询；
- catalog 更新后立即更新选中状态，Pipeline Ledger、持久对话 tail 和 workspace 配置并行加载；
- 每次切换递增 request epoch，较早 workspace 的迟到响应必须丢弃，禁止覆盖当前选中项；
- 切换时只校验目标目录，不重新扫描/校验全部项目，不重建 FTS，不全量加载历史或 Memory；
- 现有 `refreshPipelines` 和 `createPipelineFromPrompt` 继续读取 active workspace path。

左侧栏：

- `SectionTitle` 增加 icon-only 添加按钮，使用 `FolderPlus`，tooltip/aria-label 为“添加工作空间”；
- workspace 行显示 kind/status；missing 使用 `TriangleAlert` 和 tooltip；
- 普通行 hover/focus 显示 `X`/`Trash2` 型移除按钮，点击先显示轻量确认对话框，文案明确“只从列表移除，不删除目录或历史”；
- default 不显示移除按钮；
- 添加/刷新期间使用固定尺寸 spinner，避免列表位移；
- 路径保留单行截断与原生 title tooltip。

收起侧栏中的工作空间 rail button只负责展开/导航，不在窄栏塞入添加文本按钮。

## 9. 兼容与迁移

- 不迁移 `src/App.tsx` 的五条硬编码路径，因为它们不是用户数据。
- 不读取 `~/.liveagent/config.sqlite`。
- 已有 NonaCode `chatHistory.cwd` 会作为历史项目恢复；当前仅存在 Pipeline Ledger、尚无 chatHistory 的路径不会自动成为项目，需要用户显式添加。
- `query_active_pipelines(cwd)` 和 `create_pipeline(cwd)` IPC 保持不变，只更换 cwd 来源。
- `health_check` 增加 config DB 路径和 schema version，便于验证。

### 9.1 切换性能契约

当前 schema 已有 `chatHistory(cwd, updated_at DESC)` 和 `pipeline_ledger(cwd, pipeline_status, created_at DESC)` 索引。workspace 切换只执行一次 config 小事务，并通过这些索引按 cwd 查询有限结果。

- 保存 active workspace 目标：典型 `< 5ms`；
- workspace-scoped Pipeline/对话元数据查询目标：典型各 `< 10ms`；
- UI 选中状态切换目标：`< 50ms`；
- 最近对话内容采用 tail window（最新 2-3 segments），禁止切换时全量加载；
- 完整目录 missing 刷新只在启动、显式刷新或后台低优先级任务执行。

性能数值是本地桌面环境的验收目标，不作为跨网络文件系统的硬保证。

## 10. 测试策略

Rust 单元/集成测试：

- config migration 创建预期表和 `user_version = 1`；
- 默认项目创建且不可删除；
- Windows 路径大小写、分隔符、尾分隔符去重；
- managed + history 同路径合并；
- remove history-backed 项写 hidden，重新 list 不复活；
- re-add hidden 项恢复并设 active；
- missing 项保留但不可选择；active missing 回退 default；
- remove 不删除临时目录或 history 行；
- active selection 持久化后重新构造 store 仍可恢复。

前端/桌面验证：

- `pnpm build`；
- 真实 Tauri 窗口添加目录、切换、移除、取消选择器、重启恢复；
- 截图检查展开/收起侧栏、长路径和 missing 状态无重叠；
- 创建 pipeline 后核对数据库 `cwd` 与当前工作空间一致。

## 11. 风险与回滚

| 风险 | 控制 |
|---|---|
| 路径规范化错误导致重复或误合并 | 后端集中实现 + Windows/UNC/root 测试；数据库 `UNIQUE(path_key)` 兜底 |
| 删除操作被误解为删目录 | UI 明确文案；后端没有任何删除目录 API |
| config/history 跨库读取不原子 | config 写入单事务；历史只作候选来源，不修改事实数据 |
| 活跃路径失效导致任务写错 cwd | missing 不可激活；启动时回退 default；composer 在 catalog 未就绪时禁用 |
| dialog 权限过宽 | capability 只允许主窗口目录选择 |

回滚代码时保留 `config.sqlite3`；新增表无破坏性变更。若回退到旧版本，旧版本不会读取 config DB，但工作空间数据仍可在重新升级后恢复。
