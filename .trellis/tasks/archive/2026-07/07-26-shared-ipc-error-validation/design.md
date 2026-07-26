# Shared IPC Error, Validation And Mapper Harness Design

## Boundary

本任务只改变 Rust command rejection 的 wire shape、TypeScript rejection normalization 和测试基座。成功响应 DTO、命令名、参数、数据库与 composition routing 均保持不变。

```text
anyhow/store error or explicit command guard
  -> commands::error::CommandError
  -> Tauri structured rejection { code, message, context? }
  -> AppError.fromUnknown
  -> existing Tauri<Service>Service catch boundary
  -> AppError
```

## Rust Error Contract

在 `src-tauri/src/commands/error.rs` 定义：

- `CommandErrorCode`：使用 `SCREAMING_SNAKE_CASE` 序列化，覆盖 `VALIDATION_ERROR`、`NOT_FOUND`、`CONFLICT`、`PERMISSION_DENIED`、`IO_ERROR`、`UNKNOWN_ERROR`。
- `ServiceError`：store/service 层可 downcast 的 validation/not-found/conflict variants，保留业务分类但不直接跨 IPC。
- `CommandError`：camelCase struct，字段为 `code`、`message`、可选 `context`。
- `CommandResult<T> = Result<T, CommandError>`。
- 显式 constructors 用于已知 command guard；`from_anyhow(operation, error)` 按 `ServiceError`、typed I/O/permission 和 SQLite source 分类，其他错误安全降级为 `UNKNOWN_ERROR`。

公开 message/context 只描述 command operation 或安全的字段/资源类别，不包含底层错误文本。已知 guard（例如 active workspace 已变化）直接构造 `CONFLICT`；command input 的路径解析失败直接构造 `VALIDATION_ERROR`。

所有现有 commands 改为 `CommandResult`。这会让新 Rust build 返回 structured object；TypeScript 双格式解析保证仍能连接尚未迁移或旧版本 backend。

## TypeScript Normalization

`src/shared/types.ts` 导出一个只读 error-code allowlist 和 `isAppErrorCode`。`AppError.fromUnknown` 按以下顺序处理：

1. Existing `AppError` 保持 identity。
2. Plain structured object 且 `message` 为 string：有效 code 保留；未知/缺失 code 使用 `defaultCode`；只接受 record 类型 context。
3. Native `Error` 保留 message，并记录安全的 error name。
4. Legacy primitive/string 使用现有字符串转换。
5. Malformed object 使用稳定 fallback message，避免 `[object Object]` 和 getter/prototype 副作用。

不根据 message 文本反推 code，不允许 wire payload 注入任意 `AppErrorCode`。

## Mapper And Test Harness

- 生产 mapper validation 继续集中在 `src/adapters/tauri/mappers/validation.ts`。
- Workspace mapper 使用既有 `expectEnum`，与 Pipeline mapper 对齐。
- `src/test/tauriPayloadFixtures.ts` 提供 fresh factory fixtures，避免测试间共享可变 object。
- `src/test/tauriMapperTestUtils.ts` 提供单次执行的 `expectIpcMapperError`，统一断言 `AppError`、`IPC_ERROR` 和可选 context/message。
- Transport tests 继续直接 mock `invoke`，清晰保留多 command call order，不抽通用 transport DSL。

## Compatibility And Rollback

- 成功 response casing 完全冻结：Health/Pipeline snake_case、Workspace camelCase。
- TypeScript 同时接受 structured object 与 legacy string；回滚 Rust build 时无需回滚 frontend normalization。
- 若 structured Rust error 导致 packaged compatibility 问题，可单独回退 commands 的 return type；共享 TS parser 与 tests 可保留。
- 本任务无 migration、无持久化变化、无 feature flag 变化。

## Risks

- `anyhow` 会擦除业务分类。共享 fallback 只能可靠识别 typed I/O/SQLite source；后续业务 store 应直接返回 typed domain error 或在 guard 处显式构造 `CommandError`。
- Tauri rejection runtime shape 依赖 serde。Rust serialization tests 和 TypeScript object tests锁定协议；完整 packaged smoke 留到 Phase 0 readiness gate。
- 错误 context 可能泄漏路径或 payload。helper 只接受代码拥有的 operation/field/resource 标签，禁止把原始 error chain 放进 envelope。
