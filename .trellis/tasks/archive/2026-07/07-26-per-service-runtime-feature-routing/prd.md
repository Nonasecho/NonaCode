# Per-Service Runtime Feature Routing

## Goal

把现有三个硬编码 feature switch 扩展为类型化、可逐服务独立 rollout/回退的稳定路由机制：feature key 单一真源、集中默认策略、Tauri 运行时不可用时的组合层回退，使后续每个 Tauri vertical slice 只需注册一个 key 即可独立启用与回退。

## Requirements

- `RuntimeConfig.features` 保持 security gate 可 AST 解析的 inline type literal；本任务不新增、不删除 feature key（仍为 `health`、`pipeline`、`workspace`）。
- 新增 feature key 的类型单一真源（`RUNTIME_FEATURE_KEYS` 常量 + `RuntimeFeatureKey` 类型），与 interface keys 有编译期双向一致性保证。
- `createDefaultRuntimeConfig` 的 features 展开由 key 列表与集中默认策略驱动；overrides 支持 per-key partial 覆盖；现有完整覆盖调用保持兼容。
- 组合层回退：feature 或 platform 请求 `'tauri'` 但 `isTauriAvailable()` 为 false 时，`createAppServices` 实例化 Mock/浏览器实现，不构造任何 Tauri adapter。
- 11 个 gated 高风险槽保持直接 `new Mock*` 变量初始化形态；`pnpm check:security` 在不修改 `scripts/security-capability-policy.json` 的前提下通过。
- 不改变 Tauri 桌面环境的现有默认路由（三服务 + platform 默认 tauri）；不改变 Rust、commands、contracts、domain、Mock 行为。
- 新增 Tauri service 的接入步骤（interface key + 常量 + policy allowlist + composition 分支 + tests）写入 backend spec。

## Constraints

- 不新增第三方依赖；不触碰 `src-tauri/`。
- 不改 `DataSource` 取值与 `RuntimeConfig` 字段名；`DEV_SERVER_*` 常量不动。
- 不为没有真实 Tauri 实现的服务预占 feature key。

## Acceptance Criteria

- [x] `RUNTIME_FEATURE_KEYS`/`RuntimeFeatureKey` 与 `RuntimeConfig['features']` keys 编译期一致（漏键或多键无法通过 tsc）。
- [x] 三个 feature 各自可独立 mock/tauri 切换，composition tests 覆盖每个 key 的单独切换与回退。
- [x] 浏览器环境（无 `__TAURI__`）下即使 features/platform 被覆盖为 `'tauri'`，composition 仍全部实例化 Mock 实现，有测试证明。
- [x] Tauri 可用（伪 `__TAURI__`）时现有 tauri/mixed 组合测试语义保持。
- [x] `pnpm check:security` 通过且 policy 文件零变更；gated 槽构造形态未变。
- [x] `pnpm test --run`、`pnpm build`、contract/roadmap verifiers、`git diff --check` 全部通过。
- [x] backend spec 记录 feature routing 机制与新增 key 步骤；`BACKEND_ROADMAP.md` 标记 Task 0.6.1 完成，下一任务指向 Task 0.7.1。

## Out Of Scope

- 不迁移其余 36 个 Mock-only 槽（无真实实现可路由）。
- 不实现运行时配置 UI 或持久化的 feature 开关。
- 不修改 security gate 脚本与 policy。

## Technical Notes

- Goal 模式已由用户授权跳过 Trellis 的重复人工确认；规划工件完成且无用户决策阻塞后可直接进入实现。
- 浏览器强制 `'tauri'` 的行为从"实例化 Tauri adapter、调用时失败"改为"组合层回退 Mock"，是 roadmap 验收明确要求的行为修正；`runtimeConfig.ts` 配置对象仍如实记录请求值，回退发生在 `createAppServices`。
