# 实施计划：History Search Vertical Slice

## Steps

- [x] 1. Rust store `src-tauri/src/services/history_search/mod.rs` + `store.rs`：HistorySearchStore 实现 search（FTS5 MATCH + rank sort + snippet() + conversationTitle JOIN fallback）与 loadSegment（chatHistorySegment flatten + sequence 定位 + radius 窗口）；camelCase wire DTOs；workspace_path_key scoping；ServiceError validation/not_found；snippet `<mark>` 解析为 byte offsets。
- [x] 2. Rust store 单测（store.rs 内嵌）：search happy（FTS match + snippet + rank sort + conversationTitle）、5 类 validation（workspacePath/query required、limit 1-50、cursor numeric/out-of-range）、empty FTS → empty page、pagination（offset 0/middle/end）、workspace isolation（Windows 路径变体共 cwd_key）、role='user' filter、optional conversationId scoping；loadSegment happy（flatten + 窗口 + title）、3 类 validation（radius 0-10、required fields）、NOT_FOUND、radius 边界（0/clamp/max 10）、workspace isolation。
- [x] 3. Commands `src-tauri/src/commands/history_search.rs`：history_search_search、history_search_load_segment thin wrappers；AppState.history_search_store；CommandError::from_anyhow；`commands/mod.rs` 注册；`lib.rs` AppState 增字段、初始化、generate_handler 22→24。
- [x] 4. TS boundary：`ipc/historySearch.ts` camelCase DTOs、`mappers/historySearchMapper.ts` + `.test.ts` 全 malformed matrix（snippet nested、missing fields、invalid role enum）、`TauriHistorySearchService.ts` invoke + IPC_ERROR 归一、`TauriServices.test.ts` transport tests（exact command names `history_search_search`/`history_search_load_segment`、camelCase args、VALIDATION/NOT_FOUND/UNKNOWN passthrough、legacy string、mapper failure）、`tauriPayloadFixtures.ts` fixtures。
- [ ] 5. Feature routing 6th key 一次改齐：`runtimeConfig.ts` inline literal + RUNTIME_FEATURE_KEYS + default 构造、`security-capability-policy.json` runtimeFeatureKeys + compositionImports、`createAppServices.ts` line 175 ternary（Mock 保留 chatMessageStore、Tauri 无参构造）、`runtimeConfig.test.ts` key consistency、`createAppServices.test.ts` 更新全部 feature literals（~80+ 处）+ 新增 historySearchOnly/mixed/rollback/browser-fallback tests、`security-capability-gate.test.ts` base fixture、`App.test.tsx` + `AppShell.test.tsx` feature literals。
- [ ] 6. Backend spec：新增 `.trellis/spec/backend/history-search.md`（FTS query 策略、trigram/rank 与 Mock 差异说明、empty-table 语义、conversationTitle JOIN fallback、snippet() 用法）+ `index.md` guides 链接。
- [ ] 7. `BACKEND_ROADMAP.md`：Task 1.3.1 `**状态**：已完成（2026-07-26）`、§8 下一任务 → Task 1.4.1、service matrix `historySearch` → `IPC complete`、§2.1 命令数 24（22+2）与 33 Mock-only 槽（34-1）。
- [ ] 8. 全量验证并修复：`cargo fmt/clippy -D warnings/test`、`pnpm test --run`、`pnpm build`、`pnpm check:security`、`node .trellis/scripts/verify_contracts.mjs`、`node .trellis/scripts/verify_backend_roadmap.mjs`、`py -3 ./.trellis/scripts/task.py validate`、`git diff --check`；contract-methods.md 仅剩 EOF 空行差异则 `git checkout` 恢复。

## Validation Commands

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm test --run
pnpm build
pnpm check:security
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate
git diff --check
```

## Rollback Points

- Step 3 前：仅 Rust store/tests，未注册 command，可安全回退
- Step 5 前：Rust/TS boundary 完成但未接入 feature routing，Mock 仍生效
- Step 7 前：feature routing 完成但文档未更新，可独立回退 key 配置

## Key Implementation Details

### FTS5 snippet() Usage

```rust
// snippet(table, column_index, start_tag, end_tag, ellipsis, num_tokens)
// column_index = -1 means all indexed columns (body, title, cwd)
let snippet_sql = "snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28)";
```

解析逻辑：
```rust
fn parse_snippet(raw: &str, match_query: &str) -> HistorySearchSnippetDto {
    let start_tag = "<mark>";
    let end_tag = "</mark>";
    let match_start = raw.find(start_tag).map(|i| i).unwrap_or(0);
    let match_end = if let Some(start) = raw.find(start_tag) {
        raw[start..].find(end_tag).map(|i| start + start_tag.len() + i).unwrap_or(raw.len())
    } else {
        0
    };
    let text = raw.replace(start_tag, "").replace(end_tag, "");
    HistorySearchSnippetDto {
        text,
        match_start: match_start as i64,
        match_end: (match_end - start_tag.len()) as i64,
    }
}
```

### workspace_path_key Pattern

```rust
// 复用 conversation store pattern (store.rs:44-52)
fn workspace_path_key(cwd: &str) -> String {
    let normalized = cwd.replace('\\', '/');
    #[cfg(target_os = "windows")]
    {
        // strip drive letter for case-insensitive key
        if normalized.len() >= 2 && normalized.chars().nth(1) == Some(':') {
            normalized[2..].to_lowercase()
        } else {
            normalized.to_lowercase()
        }
    }
    #[cfg(not(target_os = "windows"))]
    normalized
}
```

### conversationTitle JOIN Fallback

```sql
SELECT 
    chatHistoryMessageFts.*,
    COALESCE(chatHistory.title, chatHistoryMessageFts.title) AS conversation_title,
    snippet(chatHistoryMessageFts, -1, '<mark>', '</mark>', '...', 28) AS snippet_text
FROM chatHistoryMessageFts
LEFT JOIN chatHistory ON chatHistory.id = chatHistoryMessageFts.conversation_id
WHERE ...
```

### loadSegment Flatten Logic

```rust
// 读取所有 segments，按 segment_index ASC
let mut all_messages = Vec::new();
for row in stmt.query_map(params, |row| {
    let segment_index: i64 = row.get("segment_index")?;
    let messages_json: String = row.get("messages_json")?;
    let messages: Vec<PersistedChatMessage> = serde_json::from_str(&messages_json)
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(...))?;
    Ok((segment_index, messages))
})? {
    let (seg_idx, messages) = row?;
    all_messages.extend(messages);
}

// 定位 targetIndex: id AND sequence match
let target_index = all_messages.iter().position(|m| 
    m.id == locator.message_id && m.sequence == locator.sequence
).ok_or_else(|| ServiceError::not_found(format!("History message not found: {}", locator.message_id)))?;

// 窗口 [target - radius, target + radius + 1]
let start = (target_index as i64 - radius).max(0) as usize;
let end = ((target_index as i64 + radius + 1).min(all_messages.len() as i64)) as usize;
let window = &all_messages[start..end];
```

## Notes

- FTS5 MATCH operator 直接传 query 字符串，trigram tokenizer 自动处理大小写与分词
- snippet() num_tokens=28 是经验值（约 112 chars），CJK 环境可能略有出入，acceptable
- Empty FTS table 通过 COUNT(*) = 0 判断，立即返回 empty page 避免 LIMIT/OFFSET 查询
- conversationTitle COALESCE 防 NULL，保证 HistorySearchResultDto.conversation_title 非空
- PersistedChatMessage serde struct 复用 transcript store（src-tauri/src/services/transcript/store.rs:141-151），camelCase 字段
- Transport tests 的 exact command names 必须与 `#[tauri::command]` 函数名匹配（snake_case）
