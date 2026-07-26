# Security And Capability Gate Design

## Boundary

本任务建立“配置变更 gate + 共享验证 helper + 安全政策”，但不启用任何新的真实高风险 service。

```text
Tauri config / capabilities / direct dependencies
  -> security inventory collector
  -> checked-in allowlist + accepted-risk policy
  -> deterministic findings
  -> check:security / build failure

future file/process/network service input
  -> workspace path scope / argv-only / network policy boundary
  -> typed service error or safe denial
  -> CommandError structured envelope
  -> safe frontend error display
```

## Configuration Gate

新增 `scripts/security-capability-policy.json` 作为机器可读政策，至少包含：

- 当前批准的 capability files、window scope 和 exact permissions。
- 当前批准的 direct Rust/JavaScript Tauri plugins。
- 禁止 permission/plugin prefixes 和 wildcard 规则。
- `remote.urls` 必须 absent/empty。
- CSP 与过宽 core permission 的 accepted-risk records：risk id、owner task、理由、移除条件。
- 六类服务的 `enabled: false` 基线、后续 owner task 和 evidence checklist。

新增 `scripts/security-capability-gate.mjs`：

- JSON 文件使用 `JSON.parse`；Cargo direct dependency inventory 使用 `cargo metadata --no-deps --format-version 1`，不手写 TOML parser。
- Collector 与 evaluator 分离。CLI 负责收集真实 repo inventory，纯 evaluator 接受 normalized inventory，便于 fixture tests 精确构造拒绝场景。
- finding 具有稳定 `rule`、`file`、`detail`；detail 只含配置标识，不打印 secret 或任意文件内容。
- exact allowlist 意味着新增 permission/plugin 必须同步更新 policy、risk review 和 tests，不能静默放行。
- `pnpm check:security` 运行 CLI；`build` 在 typecheck/Vite 之前先运行 hardcoding gate 与 security gate。

当前保留 `core:default`，因为 Tauri core invoke/runtime 最小 permission 集尚未经过 packaged dev/build smoke。当前保留 `csp: null`，因为 devUrl 与 packaged asset 的 CSP 需求尚未分别验证。两项均不被描述为安全状态，只是可追踪的临时风险；Task 0.8.1 必须验证并关闭或重新指派 owner。

## Workspace Path Scope

在 Rust `services/security` 下提供可复用的 path scope，而不把操作逻辑塞入 command：

- 构造 scope 时要求绝对、存在、可读目录并 canonicalize root。
- `resolve_existing` canonicalize target，再用组件级 `strip_prefix` 验证仍在 root 内，并校验 file/directory kind。
- `resolve_new_child` 先解析 existing canonical parent，再验证单段 name，最后构造尚不存在的 child path。
- mutation resolver 额外拒绝 root 本身。
- 不以 lexical `starts_with`、字符串 lowercase 或 TypeScript domain path validator 作为 OS authorization。
- permission/I/O source 保留在 anyhow chain，让已有 `CommandError::from_anyhow` 产生 `PERMISSION_DENIED`/`IO_ERROR`；公开 context 只使用代码拥有的 field/resource label。

Symlink policy：workspace root 可以像现有 WorkspaceService 一样 canonicalize 到 target；workspace 内 existing symlink 只有在 canonical target 仍位于 canonical root 时才允许。指向 root 外的 symlink/junction 一律拒绝。新文件只允许在已 canonicalize 且授权的 parent 下创建。

## Process And Network Insertion Points

真实执行能力尚不存在，因此本任务不创建一个未经 consumer 验证的通用 process/network runtime。它固化以下强制接入点和拒绝测试：

- Process：调用方必须构造 executable + argv；禁止 `cmd /c`、`powershell -Command`、`sh -c` 等把用户字符串交给 shell 的路径。Terminal 的交互 shell 是未来 Task 9.1.1 的显式例外，必须由 ExecutionPolicy 授权并由 PTY supervisor 管理。
- Cwd：所有 workspace-scoped process 均使用 Rust path scope；不得只依赖 trimmed string/domain validator。
- Env：只允许代码拥有的 key allowlist；credential/token/value 不进入 snapshot、event、retry state、error 或 tracing。
- Network：URL parser 后执行 scheme/host/port policy；remote fetch 默认拒绝 credentials、localhost/private/link-local、明文 HTTP、跨策略 redirect；必须有 timeout、response-size 和 cancellation limits。
- Lifecycle：process/network capability 还依赖 Task 0.7.1 cleanup/cancellation 和 Task 6.2.1 authorization；缺任一依赖时保持 disabled。

后续首次真实 consumer 必须在自己的纵向切片中实现/抽取最小 validator，并用本任务矩阵中的拒绝测试锁定；本任务不引入无调用者的 network client 或 process supervisor。

## Safe Error Display

新增 TypeScript shared helper，将 service failure 转为用户可见文本：

- existing `AppError` 仅在 code/message 属于可展示政策时使用 safe message；context 默认不拼接进 UI。
- native `Error`、string、unknown object 使用调用点提供的固定 fallback，不调用 `String(cause)`。
- redaction 覆盖 authorization/bearer、credential/token/password/api-key/env/header/payload/body/content/command/input 等 key/value 模式。
- helper 不改变 Task 0.3.1 的 IPC parser；transport normalization 与 UI display policy保持两个边界。

本任务采用 helper 于新增 gate/UI safety tests 和实际触及的高风险错误路径；历史全仓错误文案迁移作为后续分批工作，不扩大本任务为 UI 大重构。

## Capability Enablement Matrix

| Capability | Enablement prerequisites | Default deny evidence | Owner |
|---|---|---|---|
| FileTree + WorkspaceDocument | Task 0.8.1；active workspace scope；canonical/symlink/traversal helper；atomic write与权限分类 | outside/traversal/symlink escape、root mutation、oversize/atomic failure 均拒绝 | Task 4.1.1 |
| SCM + GitReview | FileTree scope；read-only Git API/argv；bounded output/cancel；repo/workspace containment | 非仓库、写操作、pathspec injection、large/binary/stale target 均拒绝 | Tasks 4.2.1/4.3.1 |
| Terminal + BackgroundJobs | lifecycle supervisor；ExecutionPolicy；argv/cwd/env；backpressure/output limits | 未授权 host execution、shell-string injection、outside cwd、secret/event leak、orphan process 均拒绝 | Task 9.1.1 |
| Tunnel | lifecycle cleanup；ExecutionPolicy；bind/port/network exposure policy | privileged/invalid/colliding port、non-local bind、network denial、orphan listener 均拒绝 | Task 9.2.1 |
| McpHub + McpServer | staging/integrity/path policy；process/network policy；secret boundary；lifecycle cleanup | unsafe package、stdio shell launch、private URL/redirect、env/header leak、tool execution while disabled 均拒绝 | Tasks 8.1.1/8.2.1/8.2.2 |
| Hook + SystemToolSettings | shared config aggregate；ExecutionPolicy；contract-only enablement | script/command/path fields、registration/execution、stale revision、private error surfacing 均拒绝 | Task 9.3.1 |

## Compatibility And Rollback

- 不改变 14 个 command、成功 DTO、RuntimeConfig feature keys、capability reporting 或数据库。
- 当前 Mock composition 保持不变；gate 只阻止新增未经登记的真实能力。
- 若 gate 在某平台错误识别 inventory，可单独回退 `build` 中的调用并保留 policy/research/tests，修复 collector 后恢复；不得通过扩大 allowlist 绕过问题。
- Path helper 尚无 production consumer，回滚只删除 helper/module；不涉及用户文件或数据恢复。
- Safe error display 只改变失败文案，不改变 service result/state；可按调用点回退。

## Risks

- `core:default` 与 `csp: null` 仍是已知风险。风险关闭需要 packaged dev/build smoke，单元测试不能替代。
- Windows junction/reparse-point 行为与 Unix symlink 不完全相同；平台条件测试只能证明运行平台行为，Task 4.1.1 仍需跨平台 fixture。
- URL/private-network policy在没有真实 consumer 前只能固化设计与拒绝矩阵；首次 HTTP client 必须重新核验 DNS rebinding、redirect 和 proxy 行为。
- 过度 redaction 会降低错误可诊断性；内部 tracing 使用 operation/resource/status/count 等代码拥有字段，不以暴露 raw cause 换取诊断。
