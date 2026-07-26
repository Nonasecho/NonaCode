# Task 0.4.1 Security Baseline

## Scope And Sources

本基线审计当前 Tauri config/capabilities、Rust command registration、workspace path boundary、process/network-ready contracts、secret/error display 与六类未来能力。事实来自 2026-07-26 当前分支，不把 roadmap future state 当作已实现行为。

## Tauri Configuration

- `src-tauri/tauri.conf.json:22-23` 为 `csp: null`。
- 唯一 capability 是 `src-tauri/capabilities/default.json:3-6`：window `main`，permissions 为 `core:default` 与 `dialog:allow-open`。
- `core:default` 在生成 schema 中包含 path/event/window/webview/app/image/resources/menu/tray defaults；其中多数不是当前业务明确使用面。
- `tauri-plugin-dialog` 是唯一 direct Tauri plugin：Rust 注册在 `src-tauri/src/lib.rs:38-40`，前端只使用 directory open in `src/services/TauriPlatformPort.ts:1-6`。
- `Cargo.toml`/`package.json` 未直接依赖 fs/shell/http Tauri plugins；capabilities 未包含对应 permissions；没有 `remote.urls`。
- dev 由 `http://localhost:1420` 加载，packaged build 由 `../dist` 加载；两者共用同一 CSP/capability policy。
- 当前没有自动 gate 阻止新增 wildcard、remote URL、fs/shell/http plugin/permission 或继续变更 CSP 风险状态。

结论：本任务保留当前行为，建立 exact allowlist 和 accepted-risk lifecycle。直接缩减 `core:default` 或设置 CSP 需要 packaged dev/build smoke，不能只凭静态测试宣称兼容。

## Current IPC And Composition Boundary

- `src-tauri/src/lib.rs:47-62` 注册 14 个 commands：Health 1、Pipeline/Ledger 8、Workspace 5。
- `src/app/runtimeConfig.ts:30-34` 只有 `workspace`、`pipeline`、`health` 三个 Tauri feature keys。
- `src/app/createAppServices.ts` 对 FileTree/WorkspaceDocument/SCM/GitReview/Terminal/BackgroundJobs/Tunnel/McpHub/McpServer/Hook/SystemToolSettings 仍构造 Mock。
- Terminal/BackgroundJobs capability 明确 `hostExecution: disabled`；Tunnel 为 `hostExecution/networkExposure: disabled`；MCP Server 为 `toolExecution/hostExecution/networkAccess: disabled`；Hook 为 `execution/registration: disabled`。
- Rust 源码没有业务 `std::process`/`tokio::process`、socket bind/connect、HTTP download/install 实现。

结论：Task 0.4.1 不应借“安全 helper”之名增加真实命令或 feature route。默认拒绝必须继续由 composition/capability事实体现。

## Filesystem Boundary

- `src-tauri/src/services/workspace/path.rs:17-54` 对选择的 workspace root 要求 absolute、existing、directory、readable，并 `fs::canonicalize` 后建立 identity。
- `normalize_observed_path` 只规范 workspace catalog identity；`require_absolute_path` 只做 trim + absolute，不验证 child 是否位于 active workspace。
- TS `fileTreeNameValidationError` 只保护单段名称；Mock store 对 load/rename/delete/save 依赖 exact string lookup，不等同于 OS path authorization。
- 当前没有 child canonicalization、symlink/junction escape、root mutation、atomic real write 或 Git pathspec boundary。
- `CommandError::from_anyhow` 已能把保留在 error chain 中的 `io::ErrorKind::PermissionDenied` 映射为 `PERMISSION_DENIED`，其他 I/O 为 `IO_ERROR`；path helper 不应把它们提前字符串化或误归为 validation。

决策：新增共享 Rust path scope。existing target canonicalize 后必须 `strip_prefix(canonical_root)` 成功；new child 从已授权 canonical parent + 单段 name 构造；root mutation 和 workspace 外 symlink/junction一律拒绝。

## Process And Network Boundary

- Terminal input 当前只做长度/trim/单行 validation，Mock 不执行；BackgroundJob command保留在 session-only snapshot。
- MCP Server domain 已建模 stdio command/args/cwd/env 与 HTTP/SSE URL/headers，但真实 spawn/connect 不存在。Working directory 尚无 canonical workspace containment，URL validation 尚无 localhost/private network/redirect policy。
- Tunnel 当前只建模端口范围与 simulated `.invalid` URL，没有 listener、bind scope 或 collision runtime。
- Hook contract 只有配置 load/setEnabled/reset，不包含 script registration/execution；SystemToolSettings拥有 filesystem/terminal/network/mcp permission categories。

决策：process/network runtime 推迟到其 owner task。本任务锁定 executable+argv、no shell string、canonical cwd、env/header redaction、URL destination/redirect/timeout/size/cancel 规则，并把 lifecycle Task 0.7.1 与 authorization Task 6.2.1 设为强制依赖。

## Secret And Error Boundary

- Provider credential snapshot 只保存 status/source/updatedAt；retry state、events 和 import preview 不包含 credential value。
- Rust `CommandError` message/context 由代码拥有的固定标签构造，测试已证明 arbitrary error chain/path/payload 不跨 IPC。
- 前端多处 catch 仍使用 `String(cause)`；`AppError.fromUnknown` 也会保留 native Error/string message。用户控制的 identifier、import内容或 service error 可能进入局部 alert/global notification。
- System Tools 已有更保守的 display policy：非批准 `AppError` 使用固定 fallback，可作为 helper 行为参考。
- Rust tracing 当前没有业务 payload logging，但启动 panic会打印 error chain；未来 `#[instrument]` 缺少统一 skip/redaction policy。

决策：IPC normalization 与用户可见错误展示分层。保留 Task 0.3.1 structured/legacy parser兼容；新增 safe display helper，native/string/object 默认 fallback，structured message 仅按政策展示，context不拼 UI。Tracing仅记录 operation/resource/field/count/status，不记录 args、path、SQL、prompt/body/content/command/env/header/credential 或 raw cause。

## Capability Matrix

| Surface | Current state | Required before enablement | Named denial evidence |
|---|---|---|---|
| FileTree + Document | Mock; memory/content deferred | active workspace scope, canonical/symlink policy, atomic write, size/permission behavior | `rejects_outside_workspace`, `rejects_traversal`, `rejects_symlink_escape`, `preserves_original_on_atomic_write_failure` |
| SCM + GitReview | Mock; SCM read-only | repo/workspace scope, library or argv-only Git, bounded output/cancel | `rejects_write_operation`, `rejects_pathspec_injection`, `bounds_large_repository_output`, `rejects_stale_review_target` |
| Terminal + BackgroundJobs | Mock; host execution disabled | supervisor, ExecutionPolicy, argv/cwd/env, backpressure, shutdown cleanup | `rejects_shell_string_execution`, `rejects_outside_cwd`, `redacts_authored_env`, `kills_children_on_shutdown` |
| Tunnel | Mock; host/network disabled | ExecutionPolicy, bind scope, port ownership, cleanup | `rejects_public_bind_by_default`, `rejects_port_collision`, `rejects_network_policy_denial`, `closes_listener_on_shutdown` |
| McpHub + McpServer | Mock; install/lifecycle simulated | staging/integrity/path, process/network policy, secret store, lifecycle | `rejects_package_traversal`, `rejects_stdio_shell_launch`, `rejects_private_or_redirected_url`, `does_not_expose_env_or_headers` |
| Hook + SystemToolSettings | Mock; execution/registration disabled | config aggregate + ExecutionPolicy; no contract-external runner | `rejects_script_fields`, `rejects_execution_while_disabled`, `rejects_stale_revision`, `redacts_private_failure` |

## Deferred Risks And Owners

| Risk | Current decision | Owner / removal condition |
|---|---|---|
| `csp: null` | Accepted temporarily, explicitly gated | Task 0.8.1: packaged dev/build smoke with documented CSP for local assets/devUrl, then remove null or reassign with evidence |
| `core:default` overgrant | Accepted temporarily, exact allowlisted | Task 0.8.1: enumerate runtime-required core commands and packaged smoke a narrower set |
| Historical frontend raw error display | Establish helper and stop new boundary use; no full UI rewrite here | Service owner tasks adopt helper; secret-bearing Provider path receives priority in Task 2.1.1 |
| Cross-platform symlink/junction semantics | Current-platform Rust tests only in Phase 0 | Task 4.1.1: Windows/Unix filesystem fixtures before real FileTree enablement |
| DNS rebinding/proxy/redirect behavior | No real HTTP client yet | First network consumer in Tasks 8.1.1/8.2.2/9.2.1 must test concrete client behavior |
