# NonaCode

基于 **Tauri 2 + React 19 + TypeScript** 的桌面端多模型协同 Agent 应用：Chat、Memory、MCP、Skills、Cron、Git/SCM、终端任务、Auto Work 编排等约 28 个功能域。

前端可以在**纯 Mock 运行时**下完整跑起来（浏览器里 `pnpm dev` 即可），桌面壳只替换服务实现，不改 UI 代码。这条约束是整个工程的地基：40 个服务契约各有 `Tauri*` 与 `Mock*` 两份实现，feature flag 决定每个槽位走哪一份。

- 架构评审未完成项实施方案：[`docs/arch-review-2026-09-remaining-plan.md`](docs/arch-review-2026-09-remaining-plan.md)

---

## 环境要求

| 工具 | 版本 |
|---|---|
| Node.js | 20+（实测 24.14） |
| pnpm | 11（实测 11.11） |
| Rust | 1.77.2+（实测 1.97），Windows 需 MSVC 工具链 |

首次准备：

```bash
pnpm install
```

## 常用命令

| 命令 | 作用 |
|---|---|
| `pnpm dev` | Vite 开发服务器（Mock 运行时，不需要 Rust） |
| `pnpm tauri dev` | 桌面壳开发（Rust + 前端） |
| `pnpm build` | **完整门禁**：`check:hardcoding` → `check:security` → `check:view-props` → `check:dark-theme` → `tsc --noEmit` ×2 → `vite build` |
| `pnpm test` | Vitest（watch，脚本强制 `NODE_ENV=test`）；一次性全量用 `pnpm test -- run` |
| `pnpm check:hardcoding` | 硬编码 AST 守卫（business 字面量不得进 UI 源码） |
| `pnpm check:security` | 安全能力门（Tauri 能力/依赖/feature gate 与策略文件对齐） |
| `pnpm check:view-props` | 视图 props 数量守卫（超 12 props 的导出组件必须登记基线） |
| `pnpm check:dark-theme` | 暗色主题规则形状守卫（防选择器列表悬空合并，见下文） |
| `pnpm catalog:check` | 校验生成产物 `resources/model-protocol-catalog` 与生成器一致 |
| `cargo test --manifest-path src-tauri/Cargo.toml` | 后端全量测试（含 8 个进程内集成测试） |

> **`NODE_ENV` 注意**：渲染类用例依赖 React 的测试专用 `act` 导出，它只存在于 development 构建。若 shell 里带着 `NODE_ENV=production` 直接跑 `vitest run`，所有渲染用例会假红（`React.act is not a function`）。`pnpm test` 已用 `cross-env` 强制 `NODE_ENV=test`；绕过脚本直接调 `node node_modules/vitest/vitest.mjs` 时需自行保证 `NODE_ENV` 不是 `production`。

脚本包装器不可用时，可以直接调用底层程序，行为完全一致：

```bash
node node_modules/vitest/vitest.mjs run src/app/AppShell.chat.test.tsx
node node_modules/typescript/bin/tsc --noEmit
node node_modules/vite/bin/vite.js build
cargo test --manifest-path src-tauri/Cargo.toml --lib keystore
```

## 前端分层

```
contracts/  40 个服务接口，纯契约、0 实现
   ▲ 实现                                   ▲ 被组装
services/   ~40 Tauri* + ~40 Mock* 双实现    adapters/  ipc/（wire DTO）+ mappers/（从 unknown 校验后投影）
app/        createAppServices.ts（手写 DI 工厂）、AppShell.tsx（视图控制器）、runtimeConfig.ts（feature flag 单一真源）
   ▼
features/   29 个功能模块，统一模式：XxxController.ts（纯 TS）→ useXxxState.ts（hook）→ XxxView.tsx
domain/     类型与纯逻辑（不依赖 React，也不依赖适配层）
mocks/      Mock store 是一等组件，自身也有测试
i18n/       自研 context i18n，zh/en 双字典
shared/     AppError/错误码/脱敏工具/跨模块状态类型
components/ 壳级共享组件（Sidebar/AppHeader/RightSidebar/common）
test/       setup + 共享测试工具 + 守卫测试
```

数据流：`View → hook → Controller → Service(契约) → [Tauri*: invoke → mapper(unknown 校验) → domain] / [Mock*: 共享 store]`。

### 命名约定（`*Service` / `*Port` / `*Source`）

40 个契约里 39 个叫 `*Service`，另外几个后缀不是随意取的，它们标出的是能力边界：

- **`*Service`**：一个完整领域能力的契约——有状态、异步命令、Mock 与 Tauri 双实现，并通常配一个（或一组）快照读取方法。
- **`*Port`**：宿主平台的**无状态交互能力**，目前只有 `PlatformPort`（`DirectoryPort.pickDirectory` + `ConfirmPort.confirm`）。它不持有状态、没有快照、也不参与"双实现同构"——Mock 与 Tauri 的差别只是弹出哪个对话框。按六边形定义，Port 描述"外部世界如何被驱动/观察"，这正是它和 Service 的分界；**不建议为了整齐把它改名为 Service**，那会丢掉这层信息。
- **`*Source`**：同一实现暴露出来的**同步只读面**。`ChatTurnQueueSnapshotSource.getSnapshot()` 刻意不返回 Promise，好让 React 状态绑定同步读取；写侧的 8 个异步命令仍在 `ChatTurnQueueService`。两者同文件、同实例（`createAppServices.ts` 里两个槽位指向同一个对象），所以 `ChatTurnQueueService.ts` 导出两个角色是刻意的：命令面是主体，快照面是它的只读投影。

## 后端分层

```
main.rs         5 行的入口
lib.rs          组装 AppState（~30 个 store）+ 注册 ~160 个命令，启动即 fail-fast
commands/       薄 IPC 层：参数 DTO + CommandError 映射 + workspace 授权统一收口
services/       每模块一个聚合根 store.rs；另有 execution_policy 等无状态策略模块
db/             rusqlite + rusqlite_migration；3 个库；每库 1 个写连接 + 3 个只读连接
security/       path_scope：canonicalize + symlink 防逃逸
capabilities/   Tauri 权限最小化（core:default + dialog）
```

三个 SQLite 库位于应用数据目录 `.nonacode/`：`chat-history.sqlite3`、`config.sqlite3`、`memory-index.sqlite3`。迁移是线性追加的，每个版本都有 fixture 恢复测试。

数据库访问约定：读多写少的路径走只读连接池（`AppDatabase::with_chat_history_read` / `with_config_read`），需要写入或读己所写时走写连接闭包（`with_*_mut`）。只读连接带 `query_only`，误写会立刻报错而不是与写事务竞争。读者只能看到已提交状态。chat-history 与 config 各持有 1 个写连接 + 3 个只读连接；memory-index 目前只用写连接。

## 工程守卫

四个守卫都内嵌在 `pnpm build` 里，是合入门禁，不是建议：

1. **`scripts/frontend-hardcoding-guard.mjs`** — AST 级检查。拦截 UI 源码（`src/**`，排除 `services/`、`shared/`、`mocks/` 与非 JSX 文件）里的业务字面量：业务集合字面量、状态机映射、Tauri 导入越界、`invoke` 直调、网络/路径/分支名/devices 字面量。存量豁免记在 `scripts/frontend-hardcoding-baseline.json`（当前 9 条 / 12 个 match），每条都必须写明 `ownerTask`、`removalCondition` 与 `reviewBy`（ISO 日期）。`reviewBy` 过期后守卫直接失败并逐条报 `EXPIRED`，强制"要么删掉豁免，要么重新署名延期"——存量因此有了清零机制；`--print-baseline` 生成的新豁免默认给 180 天。
2. **`scripts/security-capability-gate.mjs`** — 校验 Tauri 能力文件、直接依赖集合与**组合根**：`createAppServices.ts` 里高危槽位（终端与后台任务、Tunnel、MCP Hub 与 Server、Hooks 与系统工具、SCM 与 Git 审查、文件树与文档，共 11 个）的构造函数与 `scripts/security-capability-policy.json` 的 `serviceGates` 必须逐字对得上。守卫按 AST 识别 `new X()` 与 `cond ? new X() : new Y()` 两种写法，因此这些槽位不能改写成表驱动工厂。
3. **`scripts/view-props-guard.mjs`** — 导出视图组件的 props 超过 12 个时必须登记在 `scripts/view-props-baseline.json`，防止 prop drilling 回潮。
4. **`scripts/dark-theme-shape-guard.mjs`** — 解析 `src/styles/globals.css`，对 `:root[data-app-theme="dark"]` 规则做三件事：① 悬空逗号检测（选择器行以逗号结尾后跟空行——这正是 #9 重构删声明块留选择器行、导致 24 个选择器合并成一条 2 声明规则的回归形状，当时四道既有门禁全部看不见它）；② 单条规则内不得混 `bg-`/`text-`/`border-` 工具类族；③ 每族只准声明对应的属性（`bg-` → `background-color`、`text-` → `color`、`border-` → `border-color`）。改暗色覆盖清单前先跑 `pnpm check:dark-theme`。

新增豁免的正确姿势：先在守卫报告里看清 finding 规则与节点位置，判断是"真需要"还是"代码该改"；确需豁免时同时写入 baseline、`removalCondition` 与一个不超过两个季度的 `reviewBy`，并在 PR 说明为什么无法消除。**baseline 只应缩小，不应增长。**

## 测试

| 范围 | 规模 | 说明 |
|---|---|---|
| 前端 | 255 个文件 / 2194 个用例 | Vitest + Testing Library + jsdom；`maxWorkers: 2` |
| 后端 | 771 个用例 | `cargo test`，含 8 个进程内集成测试文件 |

约定：

- `src/app/` 下的 `AppShell.*` 套件是按屏幕拆分的重负载测试，整目录约 3 分钟，单测例最长可达 8 秒；vitest 默认超时不够，套件通过 `installAppShellTestEnvironment` 把文件级超时提到 20 秒。
- 共享测试工具放在 `src/test/`（如 `appShellTestHarness.ts`、`tauriMapperTestUtils.ts`）。它们**刻意不用 JSX**、写成 `.ts`：硬编码守卫把 `src/**/*.tsx` 当 UI 源码审计，测试脚手架不应触发业务字面量规则。
- 需要断言"某个元素最终出现"时，用 `waitFor(() => expect(screen.getBy…).toBeInTheDocument())` 重试，不要 `await findBy…()` 之后对返回的节点再断言——元素可能在两次渲染之间被替换，节点会脱离文档。

## 契约变更操作手册（Mock ↔ Tauri 双实现同步）

加一个能力或改一个方法时，按顺序改这些位置；漏掉任何一步都会让两条运行时行为漂移：

1. **契约**：`src/contracts/XxxService.ts`。只放接口与类型，不放实现，也不导入 `services/`。
2. **wire 与校验**（仅当 IPC 载荷变化）：`src/adapters/tauri/ipc/` 补/改 DTO，`src/adapters/tauri/mappers/` 补/改 mapper。mapper 的职责是从 `unknown` 做运行时校验再投影为 domain——不要用 `as` 直接断言。
3. **Tauri 实现**：`src/services/TauriXxxService.ts`，三段式 `invoke → mapper → AppError.fromUnknown`。
4. **Mock 实现**：`src/services/MockXxxService.ts`，复用对应 Mock store，行为与 Tauri 侧对齐（含错误码）。
5. **feature flag**：`src/app/runtimeConfig.ts` 增加 key。它是编译期单一真源（`satisfies` 双向校验），新 key 不注册会编译失败。
6. **组合根**：`src/app/createAppServices.ts` 注册槽位。高危槽位必须保留 `isMock(...) ? new MockX(...) : new TauriX(...)` 形态，并在 `scripts/security-capability-policy.json` 的 `serviceGates` 里登记构造函数与模块。
7. **后端命令**：`src-tauri/src/commands/` 加薄命令（参数 DTO + 统一错误映射），`src-tauri/src/services/<domain>/` 加聚合逻辑，`src-tauri/src/lib.rs` 注册命令。
8. **迁移**（仅当需要持久化）：`src-tauri/src/db/migrations/mod.rs` 线性追加一版，并补对应的版本 fixture 恢复测试。
9. **测试**：`src/services/MockServices.contract.test.ts` 保证契约一致性；mapper 加 `unknown` 校验用例；Mock 行为加交互用例；后端补 store 级用例。

改完跑一遍 `pnpm build` 与两端全量测试——两个守卫正是为这一步存在的。

## 提交约定

- Conventional Commits（`feat:` / `fix(scope):` / `refactor(scope):` / `test(scope):` / `docs:` / `perf(scope):`）。
- 一项优化一个提交；每项完成并通过测试后再提交，便于单独回退。
- 提交前至少通过：四道守卫（hardcoding / security / view-props / dark-theme）、`tsc --noEmit`，以及受影响范围的测试。
