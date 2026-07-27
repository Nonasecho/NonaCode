# 实施计划：Chat Transcript Vertical Slice

## Steps

- [ ] 1. `.trellis/spec/backend/chat-history-data.md`：定义 `messages_json` 持久化 schema（camelCase、必填/可选、枚举、损坏语义、写入方归属 5.1.1）+ index 链接。
- [ ] 2. `services/transcript/store.rs`：PersistedChatMessage serde 结构 + `list_messages`（JOIN 隔离、拼接排序、cursor/limit Mock 语义、损坏分类错误）；`services/mod.rs` 注册。
- [ ] 3. Rust store 单测：拼接/递增、assistant 往返、cursor 全分支、空/未知/跨 workspace（含 Windows 变体）、损坏 segment 三类、limit 边界。
- [ ] 4. `commands/transcript.rs` + `commands/mod.rs` + `lib.rs`（AppState.transcript_store，generate_handler 21→22）。
- [ ] 5. TS：`ipc/chatTranscript.ts`、`chatTranscriptMapper.ts`(+全矩阵测试)、`TauriChatTranscriptService.ts`、`TauriServices.test.ts` transport 覆盖、payload fixtures。
- [ ] 6. Feature 路由第 5 键一次改齐（runtimeConfig/policy/composition/全部既有 feature 字面量测试 + 混合/回退用例）。
- [ ] 7. 文档：roadmap（Task 1.2.1 完成、§8 → 1.3.1、矩阵 chatTranscript → IPC complete、§2.1 命令 22 / 34 Mock-only）。
- [ ] 8. 全量验证并修复；contract-methods.md 仅 EOF 空行差异则 checkout。

## Validation Commands

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm test --run
pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-chat-transcript-slice
git diff --check
```

## Review Gates

- validatePage 不变量（scope/唯一 id/sequence 严格递增/total）在 Tauri 路径成立。
- 损坏 segment 错误不泄漏 JSON 内容；文案与 Mock 校验文案逐字一致。
- policy/feature/composition 同一提交；gated 槽不动；check:security 绿。
- 纯读：无任何写路径；不改既有 command。

## Rollback Points

- 单一提交回滚；无 migration、无数据影响。
