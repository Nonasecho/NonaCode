# 设计：Conversation Catalog Vertical Slice

## 纵向链路

```text
src-tauri/src/db/migrations/chat_history/013_conversation_catalog.sql
src-tauri/src/services/conversation/mod.rs + store.rs   # ConversationCatalogStore
src-tauri/src/commands/conversation.rs                  # 7 thin commands
src-tauri/src/lib.rs                                    # AppState.conversation_store + 注册
src/adapters/tauri/ipc/conversation.ts                  # camelCase wire DTO + args
src/adapters/tauri/mappers/conversationMapper.ts(+test) # unknown → domain
src/adapters/tauri/mappers/validation.ts                # + expectBoolean
src/services/TauriConversationCatalogService.ts
src/services/TauriServices.test.ts                      # transport 覆盖
src/app/runtimeConfig.ts / createAppServices.ts         # feature key + 路由
scripts/security-capability-policy.json                 # runtimeFeatureKeys + compositionImports
```

## Migration 013（chat_history → v13）

```sql
ALTER TABLE chatHistory ADD COLUMN preview TEXT NOT NULL DEFAULT '';
ALTER TABLE chatHistory ADD COLUMN unread_count INTEGER NOT NULL DEFAULT 0;
CREATE TABLE chatHistoryActiveConversation (
  cwd_key TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES chatHistory(id) ON DELETE CASCADE
) STRICT 视既有风格而定（跟随现有建表风格，不引入新风格）;
```

同步：`migrations/mod.rs` 版本断言 12→13；`db/recovery.rs` 最新版本常量与升级/恢复测试 12→13（fixture 仍从 v11 起）；`.trellis/spec/backend/migration-recovery.md` 与 roadmap §2.2 的版本事实。

## Store（`ConversationCatalogStore`，持 chat_history 路径，ledger 先例）

- 行→domain 投影：`shareState` = EXISTS(chatHistoryShare)；`pinned` = `is_pinned != 0`；时间戳 ISO TEXT 直存直取。
- `list(cwd, cursor, limit)`：`workspace_path_key` → `WHERE cwd_key=?`；`ORDER BY is_pinned DESC, updated_at DESC, id ASC`；total = COUNT；offset cursor 语义与 Mock 完全一致（默认 4、上限 50、`^\d+$`、offset>total 报 validation）；active 从 `chatHistoryActiveConversation` 读（行不存在 → null；指向的会话必存在，靠 FK/显式维护）。
- `select`：事务内校验存在（NOT_FOUND）→ upsert active 行 → `unread_count=0` → 返回投影。
- `create`：`require_non_empty` 校验（显式空标题报 validation；None → 默认标题）；插入 `provider_id=''`, `model=''`, preview 默认文案, `is_pinned=0`, `unread_count=0`, uuid id, now_iso 时间戳, `cwd`+`cwd_key`；事务内置 active。
- `rename/set_pinned`：UPDATE ... `updated_at=now`；`updated==0` → NOT_FOUND。`set_pinned` 同步维护 `pinned_at`。
- `set_shared`：true → upsert `chatHistoryShare(conversation_id, share_token=uuid, shared_at=now)`；false → DELETE 行；两者均 bump `updated_at`；目标不存在 → NOT_FOUND。
- `delete`：单事务显式 `DELETE` segments、share、`chatHistoryMessageFts`/`chatHistorySegmentFts`（按 conversation_id 的残留防御性清理）、active 行、主行（0 行 → NOT_FOUND）；再按排序规则求剩余首行作为新 active（无则清空），返回 `{removed, newActive}`。不依赖 FK 级联（同时在实现时核实 `PRAGMA foreign_keys` 状态并写入 store 注释）。
- 全部校验遵循 `ServiceError::{validation, not_found}`；无动态用户 SQL，全部绑定参数。

## Commands / Wire

- 7 个 `#[tauri::command]`：`conversation_list(state, workspacePath, cursor, limit)` 等，薄封装 + `CommandError::from_anyhow("conversation_list", ...)`；无需 workspace_guard（单库事务自足）。
- 新 DTO Rust 侧 `#[serde(rename_all = "camelCase")]`：`ConversationSummaryDto { id, workspacePath, title, preview, createdAt, updatedAt, pinned: bool, unreadCount, shareState }`、`ConversationPageDto`、`ConversationDeleteResultDto`。`workspacePath` 回显调用方传入的显示路径（与 Mock 一致），不回显 cwd_key。
- TS args 对象 camelCase；`shareState` 枚举 mapper 校验（`private|shared`）。

## TS 边界

- `ipc/conversation.ts` DTO + args interfaces；`conversationMapper.ts` 全字段验证（expectRecord/expectString/expectNumber/新增 expectBoolean/expectEnum/expectNullableString），detached 输出；mapper 测试覆盖 valid + 每类 malformed。
- `TauriConversationCatalogService`：7 方法 → invoke（`unknown` 绑定）→ mapper → `AppError.fromUnknown(..., 'IPC_ERROR')`；transport 测试断言命令名、camelCase 载荷、结构化 NOT_FOUND/VALIDATION_ERROR 透传、legacy string 归一、mapper 失败归一。
- Feature 路由（0.6.1 机制，一次改齐）：runtimeConfig inline literal + `RUNTIME_FEATURE_KEYS` + 默认构造 satisfies；policy 两个 allowlist；composition 三元式（保持 NewExpression 惰性形态）；更新 createAppServices.test（mock/tauri/mixed/浏览器回退/单 key 回退用例纳入第 4 个 key）与 App.test 断言。

## 行为对齐要点（易错处）

- cursor 越界（offset > total）在 total 变化后依旧报 VALIDATION_ERROR——SQL 路径先取 total 再判。
- `select` 对已 active 的会话依旧清零 unread 并返回投影（幂等）。
- Mock 未知 workspace 返回空 page（不报错）→ SQL 空结果天然一致；但 workspacePath 仍须非空校验。
- Windows 路径变体（`E:\A` vs `e:/a/`）落同一 `cwd_key`（path.rs 已测），列表互相可见——Rust store 测试覆盖。
- `updated_at` bump 后排序位置变化影响 delete 的新 active 计算——测试固定时间戳注入（store 方法接受 now 参数或用可控 clock helper，跟随 ledger 风格：now_iso() 直取亦可，断言用相对排序而非具体值）。

## Rollout / Rollback

- 默认路由：`conversationCatalog` 跟随 effectiveSource（与现有三键一致；本切片即其 parity gate，验收 = 全测试矩阵绿）。回退 = 配置该 key 为 mock（0.6.1 机制），additive migration 保持可读。
- Migration 为 additive；回滚遵循 migration-recovery（备份/兼容读取，无 down migration）。

## Risks

- 恢复基座版本常量分散（recovery.rs 常量、mod.rs 断言、spec、roadmap）——列入 implement 清单逐一同步。
- `MockCronRunService` 默认注入 Mock catalog——组合测试确认 cron 相关用例不受路由影响（其构造独立于槽路由）。
- 21 个 command 注册后 roadmap §2.1 命令数事实需同步。
