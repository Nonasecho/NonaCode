# Current Feature Routing Baseline

## RuntimeConfig

- `src/app/runtimeConfig.ts:19-40`: `RuntimeConfig` 有 `dataSource`、inline literal `features: { workspace; pipeline; health }`（各为 `DataSource = 'mock' | 'tauri'`）与独立 `platform` 字段。
- `src/app/runtimeConfig.ts:45-47`: `isTauriAvailable()` 检查 `window.__TAURI__`。
- `src/app/runtimeConfig.ts:57-71`: `createDefaultRuntimeConfig(overrides?: Partial<RuntimeConfig>)` 按 `overrides?.features?.<key> ?? effectiveSource` 逐 key 展开；浏览器默认 mock、Tauri 环境默认 tauri。显式 override 当前无条件生效（含浏览器强制 'tauri'）。
- `src/app/runtimeConfig.test.ts:85-114`: 锁定 override 语义：删除 `__TAURI__` 后 override `dataSource:'tauri'` 期望 features 为 `'tauri'`（本任务将按验收标准调整该行为与测试）。

## Composition

- `src/app/createAppServices.ts:146,157-167,266-268`: 仅 `health`/`workspace`/`pipeline` 经 `isMock(config.features.<key>)` 三元式路由；`platform` 经 `config.platform`；其余 36 槽固定 Mock。三元式惰性构造——只实例化选中的一侧。
- `src/App.tsx:5-9`: 唯一生产调用点 `createAppServices(createDefaultRuntimeConfig())`。
- `src/app/createAppServices.test.ts`: mock-only / tauri-only / mixed 测试在请求 `'tauri'` 前都会设置伪 `window.__TAURI__ = { invoke: ... }`（行 124、179、458）。没有测试在无 `__TAURI__` 时请求 tauri 组合。
- Tauri adapter 构造函数无副作用（`TauriHealthService` 无构造逻辑；`TauriPlatformPort` 仅 new 两个 port 对象），invoke 在方法调用时才发生——但 roadmap 验收明确要求浏览器"不实例化"。

## Security Gate 硬约束（不得破坏）

- `scripts/security-capability-gate.mjs:50-63` `collectRuntimeFeatureKeys`：用 AST 读取 `interface RuntimeConfig` 的 `features` 成员，且要求其类型为 **inline TypeLiteral**（`ts.isTypeLiteralNode`）。改成命名类型/映射类型会得到 `[]`，触发 `runtime-feature-set` finding。
- `scripts/security-capability-gate.mjs:65-125` `collectCompositionInventory`：仅识别 `const x = new Ctor(...)` 变量初始化与 return 对象里的 `slot: x` / `slot: new Ctor(...)`；三元式或 helper 调用初始化不可见。11 个 gated 槽（fileTree、workspaceDocument、scm、gitReview、terminal、backgroundJobs、tunnel、mcpHub、mcpServer、hooks、systemToolSettings）必须保持直接 `new Mock*` 声明形态。
- `scripts/security-capability-policy.json:21-27`: `runtimeFeatureKeys` 精确 allowlist `["health","pipeline","workspace"]`；`compositionImports` 精确 allowlist 四个 Tauri import。本任务不新增 key、不改 policy。
- `src/test/security-capability-gate.test.ts:31-77`: fixture 仓库内嵌同形态 runtimeConfig/createAppServices 片段，验证 gate 解析行为。

## 其他事实

- `src-tauri/src/lib.rs:47-62`: 14 个注册 command（Health 1、Ledger 8、Workspace 5）。本任务不触碰 Rust。
- `node .trellis/scripts/verify_contracts.mjs` 会重写 `.trellis/tasks/07-26-backend-roadmap-v1-2-atomic/research/contract-methods.md` 且带尾部空行差异（`git diff --check` 会报 EOF 空行）；验证后如无实质变更需 `git checkout` 该文件。
- 仓库无 `pnpm lint`；构建门禁为 `pnpm build`（含 check:hardcoding、check:security、tsc、vite）。
- Roadmap Task 0.6.1 要求：typed feature map、默认策略、Mock/Tauri composition tests；验收：新增 Tauri service 可独立启用/回退、浏览器环境不实例化不可用的 Tauri adapter。
