# Conversation Catalog Vertical Slice

## Goal

按 roadmap Task 1.1.1，为 `conversationCatalog` 槽实现真实 SQLite 后端纵向切片：Rust store/commands、migration 013、IPC DTO/mapper、`TauriConversationCatalogService`、逐服务 feature 路由与全边界测试；对外可见行为与 Mock 完全一致（排序、分页、pin/share、删除级联、active 语义）。

## Requirements

- 契约方法全覆盖：`list, select, create, rename, delete, setPinned, setShared`（`src/contracts/ConversationCatalogService.ts`），行为与 Mock 可见语义逐条对齐（research §3）：
  - 排序 `pinned DESC, updated_at DESC, id ASC`；offset 字符串 cursor；limit 1..50、默认 4；越界 cursor 报 VALIDATION_ERROR。
  - `select` 置为 active 并把 `unread_count` 清零；`create` 默认标题「新建会话」、preview「从这里开始新的工作记录」、显式空标题报错、未知 workspace 视为空目录不报错；`rename`/`setPinned`/`setShared` 均 bump `updated_at`；`delete` 返回重排后新 active（或 null）。
  - 错误分类：VALIDATION_ERROR / NOT_FOUND，经 `ServiceError` → `CommandError` envelope。
- Migration 013（chat_history，下一空闲编号）：`chatHistory` 增列 `preview TEXT NOT NULL DEFAULT ''`、`unread_count INTEGER NOT NULL DEFAULT 0`；新表 `chatHistoryActiveConversation(cwd_key TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES chatHistory(id) ON DELETE CASCADE)`。同步更新 migration/recovery 基座与文档中的版本常量（v12→v13：`mod.rs` 断言、`recovery.rs` 常量与测试、`.trellis/spec/backend/migration-recovery.md`、roadmap §2.2 表）。
- workspace 作用域：写入时存 `cwd`（显示值）+ `cwd_key`（`workspace_path_key` 归一，ledger 先例）；所有查询按 `cwd_key` 过滤。share 状态 = `chatHistoryShare` 行存在（set true 则 upsert token/时间，false 则删行）。
- 删除在单事务内显式删除 segments、share、FTS 残留行并重算 active——不依赖 FK 配置（同时核实 `AppDatabase` 是否启用 `PRAGMA foreign_keys` 并如实记录）。
- `provider_id`/`model` NOT NULL：catalog 创建的会话以空字符串占位（未产生首条消息前无 provider），在 store 注释与 spec 中如实记录。
- 新 wire DTO 显式 camelCase（`#[serde(rename_all = "camelCase")]`）；TS mapper 从 `unknown` 验证（补 `expectBoolean` helper + 测试）；`TauriConversationCatalogService` 归一失败为 `AppError('IPC_ERROR')`。
- 7 个新 command 名：`conversation_list/select/create/rename/delete/set_pinned/set_shared`（服务前缀 snake_case），全部注册 `generate_handler!`（14→21）。
- Feature 路由按 `.trellis/spec/backend/feature-routing.md` 一次改齐：runtimeConfig inline literal + `RUNTIME_FEATURE_KEYS` + policy `runtimeFeatureKeys`/`compositionImports` + composition 三元式 + 相关测试（createAppServices.test.ts:84,139、App.test.tsx:41 等）更新；`pnpm check:security` 通过。
- 测试矩阵（vertical-slice-template）：Rust store 单测（happy/校验/not-found/作用域隔离/删除级联/分页排序/v12→v13 升级）、mapper 测试（valid + malformed 各类）、transport 测试（命令名/camelCase args/结构化错误/legacy 兼容/顺序）、composition 混合路由测试。

## Constraints

- 不改契约/domain/Mock 行为；不动现有 14 个 command 与既有表列；不新增第三方依赖。
- Mock fallback 保留；`conversationCatalog` 默认路由跟随 effectiveSource（同现有三键），浏览器回退由 0.6.1 守卫兜底。
- 不实现消息写入/FTS 写入/unread 递增（后续任务）；不做跨库事务。

## Acceptance Criteria

- [x] 7 个契约方法在 Tauri 路径行为与 Mock 逐条一致（上列语义各有测试）。
- [x] chat_history 升级 v12→v13 有 fixture 测试（旧数据保留、新列默认值、active 表可用）；恢复基座常量/测试同步且全绿。
- [x] 删除级联测试证明 segments/share/FTS/active 清理与新 active 重算。
- [x] 不同 workspace（含 Windows 路径变体同 key）作用域隔离有测试。
- [x] feature key/policy/composition 一次改齐，`pnpm check:security` 通过；混合路由与浏览器回退测试含 conversationCatalog。
- [x] cargo fmt/clippy(-D warnings)/test、`pnpm test --run`、`pnpm build`、双 verifiers、task validate、`git diff --check` 全绿。
- [x] `BACKEND_ROADMAP.md`：Task 1.1.1 标记完成、§8 → Task 1.2.1、服务矩阵 `conversationCatalog` 状态改为 IPC complete、§2.1/§2.2 事实同步（36→35 Mock-only、命令数 14→21、chat v13）。

## Out Of Scope

- transcript/search/composer 等其他槽；FTS 写入；unread 递增；会话消息内容读写。
