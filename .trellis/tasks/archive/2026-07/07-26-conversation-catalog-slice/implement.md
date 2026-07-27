# 实施计划：Conversation Catalog Vertical Slice

## Steps

- [x] 1. Migration `013_conversation_catalog.sql` + `mod.rs` 注册与版本断言 12→13；`db/recovery.rs` 常量/测试同步；升级 fixture 测试（v11 起含代表数据 → v13，旧行保留、新列默认、active 表可写）。
- [x] 2. `services/conversation/store.rs`：ConversationCatalogStore 全部 7 操作 + 行投影 + cwd_key 作用域 + 删除级联/active 重算；`services/mod.rs` 注册；核实并记录 `PRAGMA foreign_keys` 状态。
- [x] 3. Rust store 单测：happy path、每类 validation、NOT_FOUND、分页/排序（含 cursor 越界）、pin/share/rename 语义、删除级联（segments/share/FTS/active）、workspace 隔离（含 Windows 路径变体同 key）、select 幂等清零。
- [x] 4. `commands/conversation.rs` 7 个 thin commands + `commands/mod.rs` + `lib.rs`（AppState.conversation_store + generate_handler 14→21）。
- [x] 5. TS：`ipc/conversation.ts`、`validation.ts` 增 `expectBoolean`（+validation 相关测试）、`conversationMapper.ts` + mapper 测试、`TauriConversationCatalogService.ts`、`TauriServices.test.ts` transport 覆盖（fixtures 进 `src/test/tauriPayloadFixtures.ts`）。
- [x] 6. Feature 路由一次改齐：runtimeConfig（inline literal + RUNTIME_FEATURE_KEYS + 默认构造）、policy 两个 allowlist、createAppServices 三元式、runtimeConfig/createAppServices/App 测试更新（含混合、浏览器回退、单 key 回退用例纳入新 key）。
- [x] 7. 文档：`BACKEND_ROADMAP.md`（Task 1.1.1 完成、§8 → 1.2.1、服务矩阵 conversationCatalog → IPC complete、§2.1 命令数 21 与 35 Mock-only、§2.2 chat v13）；`.trellis/spec/backend/migration-recovery.md` 版本事实同步。
- [x] 8. 全量验证并修复；contract-methods.md 仅剩 EOF 空行差异则 checkout 恢复。

## Validation Commands

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm test --run
pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-conversation-catalog-slice
git diff --check
```

## Review Gates

- 行为与 Mock 可见语义逐条一致（PRD 清单）；不改 Mock/契约/domain。
- 新 DTO camelCase、mapper unknown 入参、无 `as` 逃逸；错误 envelope 不泄漏路径/SQL/id 以外内容。
- policy 与 feature key/composition 同一提交改齐，`pnpm check:security` 绿。
- migration additive；恢复基座常量全部同步（mod.rs/recovery.rs/spec/roadmap 四处）。

## Rollback Points

- 单一提交回滚；migration 为 additive，回退路由即可停用真实实现。
