# Current IPC Error And Mapper Baseline

## Facts

- `src/shared/types.ts` 的 `AppError.fromUnknown` 只识别 `AppError`、native `Error` 和字符串转换；structured object 当前会退化为 `"[object Object]"`。
- 当前 `AppErrorCode` 缺少路线图验收所需的 `CONFLICT` 与 `IO_ERROR`。
- `TauriHealthService`、`TauriWorkspaceService`、`TauriPipelineService` 已统一在 catch 中调用 `AppError.fromUnknown(error, 'IPC_ERROR')`，因此 structured compatibility 应集中在 shared parser。
- 当前全部 14 个 registered Rust commands 返回 `Result<T, String>`。Ledger 有局部 `command_error(anyhow::Error) -> String`；Health/Workspace 仍有散落的 `err.to_string()`。
- mapper validation 已集中在 `src/adapters/tauri/mappers/validation.ts`，提供 record/string/number/null/array/enum helpers。
- Workspace mapper 自己维护 enum `Set`，与 Pipeline 已使用的 `expectEnum` 重复。
- 三组 mapper tests 与 `TauriServices.test.ts` 重复定义 wire payload，错误断言也存在重复执行 mapper 的模式。
- Transport tests 已覆盖 command args、mapper rejection、multi-command ordering/short-circuit 与 unsupported no-call，但没有 legacy string rejection、structured object preservation 或 structured conflict short-circuit。

## Decisions

- 新增一个 Rust shared structured error module，并迁移当前 commands；不解析任意错误 message。
- typed I/O/SQLite sources 可稳定归入 I/O/permission；无法可靠识别的 `anyhow` error 使用 unknown/internal fallback。
- TypeScript parser 使用 code allowlist，接受 structured object 与 legacy string。
- 测试基座只包含 fresh payload factories 与 mapper error assertion，不抽 invoke wrapper 或 mapper DSL。
- `TauriPlatformPort` 使用 dialog plugin，不在 custom command envelope 范围内。

## Source References

- `.trellis/spec/backend/ipc-convention.md`
- `.trellis/spec/backend/rust-structure.md`
- `src/shared/types.ts`
- `src-tauri/src/commands/{mod,ledger,workspace}.rs`
- `src/adapters/tauri/mappers/validation.ts`
- `src/services/TauriServices.test.ts`
