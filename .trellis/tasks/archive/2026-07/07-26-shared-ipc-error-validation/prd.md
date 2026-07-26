# 建立共享 IPC 错误、验证与 Mapper 测试基座

## Goal

为当前及后续 Tauri 自定义 commands 建立稳定、可复用且不泄漏内部细节的错误边界，并补齐 TypeScript IPC payload 校验与 transport/mapper 测试基座。完成后，现有 Health、Workspace、Pipeline/Ledger services 能同时接受结构化 Rust 错误和遗留字符串错误。

## Requirements

- 新增 Rust 共享 command error envelope/helper，错误码与前端 `AppErrorCode` 对齐，并由 serde 输出稳定的 camelCase object。
- 当前 14 个已注册 commands 使用共享 `CommandResult`，不再在 command 层散落 `err.to_string()` 或任意格式化内部错误。
- Rust error helper 至少提供 validation、not found、conflict、permission、I/O 和 unknown/internal 分类；返回给前端的 message/context 不包含底层错误链、绝对路径、SQL 或私密 payload。
- 已知业务边界使用显式分类，不根据任意人类可读错误文本猜测 code；无法可靠分类的内部错误使用安全 fallback。
- 扩展 `AppError.fromUnknown`，校验并解析 `{ code, message, context? }`，保留 legacy string、原生 `Error` 和既有 `AppError` 行为。
- `AppErrorCode` 增加 `CONFLICT` 和 `IO_ERROR`，structured error code 必须经过 allowlist，不接受任意字符串。
- 保持 Health、Workspace、Pipeline/Ledger 当前 command 名、参数 casing、响应 casing、返回数据和 capability 不变。
- 复用现有 mapper validation helper；Workspace enum 校验改用现有 `expectEnum`，不引入通用 mapper DSL。
- 增加 test-only payload fixtures 与 mapper error assertion helper，供三个 mapper tests 和 Tauri transport tests 共用。
- 不抽取通用 invoke wrapper，不迁移 `TauriPlatformPort`，不增加数据库 migration、feature route 或新产品能力。

## Acceptance Criteria

- [x] Rust error envelope 序列化为 `{ code, message, context? }`，validation/not found/conflict/permission/I/O/unknown 分类有单元测试。
- [x] 当前 Rust commands 全部返回共享 `CommandResult`，且不再将底层 `anyhow::Error` 直接字符串化到 IPC。
- [x] `AppError.fromUnknown` 正确处理 existing `AppError`、native `Error`、legacy string、有效 structured object、unknown code 和 malformed object。
- [x] structured `NOT_FOUND`/`PERMISSION_DENIED`/`CONFLICT` 等错误能穿过现有 Tauri services 保留 code、message 和安全 context。
- [x] legacy string rejection 仍归一为调用方提供的默认 `IPC_ERROR`。
- [x] Mapper tests 覆盖错误 scalar、enum、nullability、array/object 和 nested field，并通过共享 helper 单次执行断言。
- [x] Transport tests 覆盖 command/args、structured error、legacy error、mapper error、multi-command ordering/short-circuit 和 unsupported no-call。
- [x] `pnpm test --run`、`pnpm build`、Rust fmt/clippy/test、roadmap verifiers、Trellis validate 与 `git diff --check` 通过。

## Notes

- 依赖 Task 0.2.1；兼容性规则以 `.trellis/spec/backend/` 为准。
- 本任务是共享基础设施，不宣称为现有 store 中每条任意 `anyhow` 文本恢复精确业务语义。后续纵向切片应在产生错误的业务层保留 typed classification。
