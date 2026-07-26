# 设计：Per-Service Runtime Feature Routing

## Boundary

TS-only。改动集中在 `src/app/runtimeConfig.ts`、`src/app/createAppServices.ts` 与两者的测试；`src/App.tsx`、Rust、security policy、Mock 服务不变。

```text
createDefaultRuntimeConfig(overrides)          // 意图：按 key 展开默认 + per-key override
  -> RuntimeConfig（features 仍如实记录请求值）
createAppServices(config)
  -> resolveEffectiveDataSource(requested)     // 环境守卫：'tauri' 且 !isTauriAvailable() => 'mock'
  -> 每个 feature-routed 槽一个三元式（惰性构造，仅实例化选中一侧）
```

## runtimeConfig.ts

```ts
export const RUNTIME_FEATURE_KEYS = ['health', 'pipeline', 'workspace'] as const;
export type RuntimeFeatureKey = (typeof RUNTIME_FEATURE_KEYS)[number];

export interface RuntimeConfig {
  dataSource: DataSource;
  features: {
    workspace: DataSource;
    pipeline: DataSource;
    health: DataSource;
  };
  platform: DataSource;
}

export interface RuntimeConfigOverrides {
  dataSource?: DataSource;
  features?: Partial<RuntimeConfig['features']>;
  platform?: DataSource;
}

export function resolveEffectiveDataSource(requested: DataSource): DataSource;
```

决策：

1. **interface 的 `features` 保持 inline TypeLiteral**。security gate 的 `collectRuntimeFeatureKeys` 只解析这种形态；改成命名/映射类型会令 gate 读到空集并 fail。key 集合与常量的双向一致性用编译期断言保证（例如以 `satisfies Record<RuntimeFeatureKey, DataSource>` 校验 features 构造值、以 `satisfies readonly (keyof RuntimeConfig['features'])[]` 校验常量数组，避免未使用变量）。
2. **默认策略集中**：`createDefaultRuntimeConfig` 遍历 `RUNTIME_FEATURE_KEYS` 生成 features（`overrides?.features?.[key] ?? effectiveSource`），features 构造保持无 `as` 断言的类型安全写法（显式对象或 satisfies）。未来某 key 需要"parity 前默认 mock"时在此处的默认表扩展，本任务三个 key 全部沿用 effectiveSource，行为不变。
3. **overrides 收紧为 `RuntimeConfigOverrides`**：`features` 支持 Partial per-key 覆盖。现有调用（完整对象或省略）保持可赋值。
4. **回退放在组合层**：`resolveEffectiveDataSource(requested)` = 请求 `'tauri'` 且 `!isTauriAvailable()` 时返回 `'mock'`，否则原样返回。配置对象保留请求值（`runtimeConfig.test.ts:85-93` 的 override 语义不回归），实例化守卫由 `createAppServices` 兜底，对手写 config 的调用方同样生效。

## createAppServices.ts

- `isMock(source)` 改为 `isMock = (source: DataSource) => resolveEffectiveDataSource(source) === 'mock'`；三个 feature 三元式与 platform 三元式形态不变（惰性、AST 友好）。
- 11 个 gated 槽的直接 `new Mock*` 声明一律不动——gate 的 composition inventory 只识别 NewExpression 初始化。
- 不引入工厂/注册表抽象：在 gate AST 约束下，"每个 feature-routed 槽一个三元式 + 共享 resolve helper"就是最小稳定机制；未来 slice 按此模板加一行。

## Tests

`runtimeConfig.test.ts` 新增/调整：

- `RUNTIME_FEATURE_KEYS` 与 `createDefaultRuntimeConfig().features` 的 keys 一致。
- per-key partial override（仅覆盖一个 key，其余走默认）。
- `resolveEffectiveDataSource`：无 `__TAURI__` 时 `'tauri'`→`'mock'`；有 `__TAURI__` 时原样；`'mock'` 恒为 `'mock'`。

`createAppServices.test.ts` 新增：

- 每个 feature key 单独切 tauri（其余 mock，伪 `__TAURI__` 存在）→ 仅该槽为 Tauri 实例。
- 无 `__TAURI__` 且 config 全 `'tauri'`（含 platform）→ health/workspace/pipeline/platform 全部 Mock 实例。

现有测试预期全部保持；tauri/mixed 用例本就设置伪 `__TAURI__`，不受回退影响。

## Compatibility / Rollout / Rollback

- 无 wire、schema、policy、命令变化。Tauri 桌面与浏览器默认行为均不变；唯一行为修正是"浏览器强制 tauri"从构造坏 adapter 变为回退 Mock（roadmap 验收要求）。
- 回滚 = revert 单个提交；无数据影响。

## Risks

- gate AST 约束（features literal、gated 槽 NewExpression）——实现后必跑 `pnpm check:security`。
- `verify_contracts.mjs` 会重写 contract-methods.md 产生 EOF 空行差异；验证后无实质变更需 `git checkout` 恢复，保证 `git diff --check` 干净。
