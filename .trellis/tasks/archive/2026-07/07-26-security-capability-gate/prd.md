# 建立安全与能力门禁

## Goal

在任何真实文件、Git、进程、网络或 Hook 执行能力进入 Tauri composition 前，建立可自动执行的最小权限门禁、共享安全边界和可追溯风险记录。完成后，未经 allowlist 与拒绝测试评审的 Tauri permission/plugin/remote source 变更会在构建或测试阶段失败；后续纵向切片有明确的路径、命令、网络和 secret 接入要求。

## Background

- 当前 `src-tauri/tauri.conf.json` 使用 `csp: null`；唯一 capability 为 `core:default` 和 `dialog:allow-open`。
- `core:default` 覆盖 path/event/window/webview/app/image/resources/menu/tray 等默认权限，明显大于当前前端实际使用的 `invoke` 与 dialog open，但立即缩减需要 packaged Tauri runtime 证据。
- 当前未安装 Tauri fs/shell/http plugin，未配置 `remote.urls`；Rust 只注册 Health、Workspace、Pipeline/Ledger 14 个 commands。
- FileTree、SCM、Terminal/BackgroundJobs、Tunnel、McpHub/McpServer、Hook/SystemToolSettings 仍固定使用 Mock，真实 host/network execution capability 均为 disabled。
- 现有 workspace root 选择会 canonicalize 目录，但没有可供未来文件、Git 或进程 cwd 使用的“canonical active-workspace child scope” helper。
- Rust `CommandError` 已阻止底层错误链跨 IPC；前端仍有 `String(cause)` 等原样展示路径，缺少统一的安全错误展示政策。

## Requirements

- 新增 repo-level security capability policy 和可执行 gate，使用结构化方式读取 `tauri.conf.json`、`capabilities/*.json`、`package.json` 和 Cargo dependency metadata。
- Gate 必须 default deny：wildcard permission、未登记 permission、`remote.urls`、fs/shell/http Tauri plugins 或 permissions，以及未配套风险记录的 CSP 状态变化均失败。
- 当前 `csp: null` 与 `core:default` 作为显式 accepted risk 保留；policy 必须记录 owner、理由和移除条件。未经过 packaged dev/build smoke 不在本任务中直接缩减权限或切换 CSP。
- 新增 Rust workspace path scope helper，供未来 FileTree、WorkspaceDocument、SCM、GitReview、process cwd 使用；existing target 必须 canonicalize 后仍位于 canonical root，new child 必须从 canonical parent 和单段名称构造。
- Path helper 至少拒绝相对路径、跨根绝对路径、`..` traversal、workspace 外 symlink/junction escape、root mutation、无效单段名称，并保留 typed validation/not-found/I/O/permission 分类链。
- 建立 process/network 安全接入规则：进程调用采用 executable + argv，不允许 shell command string；cwd 必须走 workspace path scope；env/headers 不进入 snapshot、event、error 或 tracing；URL 默认拒绝 credentials、非批准 scheme、localhost/private/link-local destination、无限 redirect/timeout/response。
- 新增共享的前端 safe error display/redaction helper，并在本任务涉及的安全边界采用；任意 native `Error`、string、object 或私密 payload 不得直接进入用户可见错误，结构化 `AppError` 仅展示允许的安全 message/context。
- FileTree、SCM、Terminal（含 BackgroundJobs）、Tunnel、MCP（含 Hub 与 Server）、Hook（含 SystemToolSettings）各自必须有启用前条件、default-deny 条件、拒绝测试清单和后续 owner task。
- 当前六类服务继续使用 Mock；不新增真实 Tauri commands、runtime feature route、fs/shell/http plugin、数据库 migration 或产品 contract 方法。

## Acceptance Criteria

- [x] `pnpm check:security` 在当前配置通过，并被 `pnpm build` 调用。
- [x] Gate fixture tests 证明 wildcard/new permission、fs/shell/http plugin 或 permission、`remote.urls`、未记录 CSP 变化均以非零状态拒绝。
- [x] Policy 精确记录当前 allowlist，并记录 `csp: null`、`core:default` 的 owner、理由和可验证移除条件。
- [x] Rust path scope tests 覆盖 canonical in-root success、relative/outside/traversal/root mutation/name invalid；平台支持时覆盖 workspace 外 symlink/junction escape。
- [x] Process/network/secret policy 明确 executable+argv、cwd、env/header、URL、timeout/size/redirect 和 tracing 规则，并在六类 capability matrix 中映射到具体后续任务。
- [x] Safe error helper tests 证明 native error、arbitrary string/object、token/credential/header/payload-like 内容不会原样进入用户可见文本，同时稳定的 allowlisted `AppError` message 仍可展示。
- [x] FileTree、SCM、Terminal/BackgroundJobs、Tunnel、McpHub/McpServer、Hook/SystemToolSettings 均有命名的拒绝测试要求；在条件未满足时 capability 保持 unavailable/disabled 且 composition 保持 Mock。
- [x] `pnpm test --run`、`pnpm build`、Rust fmt/clippy/test、contract/roadmap verifiers、Trellis validate 和 `git diff --check` 全部通过。

## Out Of Scope

- 不实现真实文件树/文档、Git、PTY/job、tunnel、MCP transport/install 或 Hook script execution。
- 不实现 Phase 6 的持久化 `ExecutionPolicyService`；本任务只定义它必须执行的前置安全边界。
- 不加入 fs/shell/http Tauri plugins，不扩大 capability，不新增自定义 IPC。
- 不把 CSP 或 `core:default` 的 packaged runtime 验证伪装成单元测试；收紧动作进入明确的后续 owner/gate。
- 不完成全仓库所有历史错误文案的隐私重写；本任务建立统一 helper、修复所触及的直接泄漏点，并用门禁防止新安全边界继续使用 raw stringify。

## Notes

- 依赖已完成的 Task 0.2.1；复用 Task 0.3.1 的 structured `CommandError`，不改变现有 wire contract。
- 本任务将 roadmap 中的 “MCP” 解释为 McpHub + McpServer，将 “Terminal” 解释为 Terminal + BackgroundJobs，将 “Hook” 解释为 Hook + SystemToolSettings；这是当前共享 store/runtime 与后续 owner task 的既有边界。
