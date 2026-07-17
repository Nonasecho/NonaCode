# Implement：工作空间目录管理

Task: `07-17-workspace-catalog-management`

## 0. Review Gate

- [x] 用户已同意创建独立 Trellis 子任务。
- [x] `prd.md` 已覆盖添加、选择、恢复、移除、隐藏、缺失和默认项目。
- [x] `design.md` 已确定 config SQLite、路径身份、历史合并、IPC 和 UI 方案。
- [ ] 用户评审并确认本实施计划。
- [ ] 评审通过后运行 `task.py start 07-17-workspace-catalog-management`，此前禁止修改产品代码。

## 1. Config SQLite 基础设施

- [ ] 新增 `~/.nonacode/config.sqlite3` 连接，扩展 `AppDatabase`：
  - [ ] `config_path()`
  - [ ] `with_config()`
  - [ ] `with_config_mut()`
- [ ] 新增 config migration runner 和 `001_workspace_catalog.sql`。
- [ ] 创建 `workspace_project`、`workspace_state` 两张类型化表。
- [ ] 更新 migration tests，断言 config `user_version = 1` 和两张表存在。
- [ ] `health_check` 返回 config DB 路径/version。
- [ ] Review R1：`cargo test db::migrations`、`cargo fmt --check`。

## 2. Workspace Store 与路径契约

- [ ] 新增 `services/workspace/path.rs`：
  - [ ] 绝对路径/目录校验；
  - [ ] canonical display path；
  - [ ] Windows/Unix `path_key`；
  - [ ] basename 显示名。
- [ ] 新增 `WorkspaceStore`：
  - [ ] `ensure_default_workspace`；
  - [ ] `list_projects`（managed/default + distinct `chatHistory.cwd` + hidden/missing）；
  - [ ] `add_project`；
  - [ ] `set_active_project`；
  - [ ] `remove_project`；
  - [ ] `refresh_statuses`。
- [ ] 使用 config 事务保护每次 mutation；不添加任何 filesystem delete 能力。
- [ ] 添加 store tests：默认项目、路径去重、历史合并、隐藏恢复、missing fallback、选择持久化、remove 不删目录/历史。
- [ ] Review R2：`cargo test workspace`，检查临时目录和内存 DB 测试隔离。

## 3. Tauri IPC 与 Dialog Plugin

- [ ] 新增 `commands/workspace.rs` 五个 typed commands。
- [ ] 在 `AppState` 注册 `WorkspaceStore`，在 invoke handler 注册 commands。
- [ ] 增加 `tauri-plugin-dialog` Rust/前端依赖并初始化。
- [ ] 更新 `capabilities/default.json`，只开放主窗口目录选择所需权限。
- [ ] 验证取消选择器返回 `null`，不进入 error 状态。
- [ ] Review R3：`cargo check`、command validation tests、capability schema 校验。

## 4. React 工作空间目录 UI

- [ ] 删除 `src/App.tsx` 静态 `workspaces` / `defaultWorkspace`。
- [ ] 增加 typed `WorkspaceCatalog` IPC state 和 loading/mutation/error 状态。
- [ ] 初始加载 catalog；catalog 未就绪时禁用 workspace-scoped pipeline 查询和 composer。
- [ ] workspace 切换使用 request epoch 丢弃迟到响应；Pipeline/对话元数据并行加载，禁止全量历史或全目录刷新。
- [ ] 左侧标题区添加 `FolderPlus` icon button，打开原生目录选择器。
- [ ] workspace 行支持：
  - [ ] 选择并持久化 active；
  - [ ] default/managed/history 状态；
  - [ ] missing 状态和 tooltip；
  - [ ] 普通项目移除确认；
  - [ ] 长路径截断 + 完整 title。
- [ ] mutation 后以 IPC 返回 catalog 原子替换前端状态，避免本地乐观状态漂移。
- [ ] 保持 active workspace 驱动 header、`query_active_pipelines(cwd)`、`create_pipeline(cwd)`。
- [ ] Review R4：`pnpm build`，扫描源码确认不存在五条硬编码绝对路径。

## 5. 兼容与文档

- [ ] 更新 frontend state/component/type-safety specs：catalog 来自 IPC，不再是静态数组。
- [ ] 更新 backend database/directory/error specs：config DB、workspace store、路径错误矩阵。
- [ ] 更新 `07-16-workspace-single-thread-search` 的 Depends On/设计入口，明确通过 workspace catalog 获取稳定 cwd；不实现该任务本身。
- [ ] 更新本 task checklist 和 context manifests。
- [ ] Review R5：`git diff --check`，确认未读取/导入 `~/.liveagent`，未添加参考源码。

## 6. 完整验证

- [ ] `pnpm build`
- [ ] `cargo test`
- [ ] `cargo clippy --all-targets --all-features -- -D warnings`
- [ ] `cargo fmt --check`
- [ ] `git diff --check`
- [ ] 启动真实 `pnpm tauri dev`，执行：
  - [ ] 首次启动默认项目可用；
  - [ ] 添加 NonaCode 目录并自动选中；
  - [ ] 重复添加路径变体不产生重复；
  - [ ] 切换项目后新 pipeline 的 `cwd` 正确；
  - [ ] 取消目录选择无错误；
  - [ ] 移除项目不删除目录；
  - [ ] 重启后 active 恢复；
  - [ ] 临时重命名测试目录后显示 missing，active 回退 default；恢复后刷新可用。
- [ ] 桌面与窄窗口截图检查无文本/控件重叠。

## 7. Commit 计划

遵循用户约定，本任务完成时严格拆成 2 个 commit：

1. `feat: add persistent workspace catalog management`：产品代码、迁移和测试。
2. `docs: document workspace catalog contracts`：Trellis task/checklist 与 spec 更新。

提交前再次确认不包含用户已有的无关 dirty changes，不重置或覆盖现有修改。

## Rollback Points

- R1 失败：仅回退 config connection/migration 本任务改动，不动现有 chat/memory DB。
- R2/R3 失败：保留 config schema，撤回未完成 command/plugin 接线。
- R4 失败：恢复到 IPC catalog 可用但 UI 尚未切换的中间状态，不恢复硬编码工作空间作为长期方案。
- 桌面验证失败：停止 dev process，记录具体路径/权限/平台问题，禁止以仅通过 `pnpm build` 代替 Tauri 验证。
