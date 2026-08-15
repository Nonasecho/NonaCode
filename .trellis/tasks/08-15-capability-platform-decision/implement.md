# 实施计划：Task 10.3.1 Capability And Platform Ownership Decision

## Steps

- [x] 1. 冻结契约与现状：阅读 `src/contracts/CapabilityService.ts`（5 方法）、`src/contracts/PlatformPort.ts`（directory/confirm ports）、`src/domain/capability.ts`/`src/domain/toolDock.ts`、`src/services/MockCapabilityService.ts`/`MockPlatformPort.ts`/`TauriPlatformPort.ts`、fixtures、`createAppServices.ts` composition（capability 固定 Mock、platform 逐源路由）、`runtimeConfig.ts`/security policy（capability 无 feature key）、main-window capability 文件（`dialog:allow-open`/`dialog:allow-message`）、`generate_handler!` 命令数（155）。
- [x] 2. R1 决策记录：逐方法审计 Capability 五个方法的消费方（AppShell 仅用 getQuickActions/getToolDockSurfaceCatalog/getPipelineQuickPrompt；getToolActions/getRecentThreads 无 UI 消费方）、数据源（全部代码自有 fixture 投影，含 Lucide icon 组件）、权限边界（无）；按"UI icon/catalog 投影 vs 后端数据"准则全部判定 Retained（frontend 层），写入 design.md 与 Roadmap。
- [x] 3. R2 决策记录：默认不新增 Rust commands（0 个新命令，注册数保持 155）；capability 无真实数据/权限边界、platform 权限边界是 OS 原生对话框本身（Tauri dialog plugin），custom Rust IPC 无意义；矩阵如实标注。
- [x] 4. R3 Platform plugin 测试覆盖补齐：`TauriPlatformPort.test.ts` 增加 directory 数组结果归一、空数组 → null、confirm=false 三个分支断言（对话框参数与消息透传均断言）。
- [x] 5. R4 服务矩阵更新：`capability` 行 → Retained（frontend 层，UI icon/catalog/fixture 投影，无后端数据/权限边界，无 feature key）；`platform` 行 → Retained platform adapter（Tauri dialog plugin + 精确授权）；"下一步" → Task 10.4.1；当前事实基线同步（固定 Mock 槽仅剩 `capability`、命令数 152 → 155 并补 App Update 3 个）。
- [x] 6. R5 文档：`BACKEND_ROADMAP.md` Task 10.3.1 标记完成 + 实际交付 + 已知限制；design.md/implement.md 补齐。
- [x] 7. 全量门禁：`pnpm test --run`（237 文件 / 2033 测试全绿）、`pnpm build`（含 check:hardcoding + check:security + tsc + vite build 全绿）、`node .trellis/scripts/verify_contracts.mjs`、`node .trellis/scripts/verify_backend_roadmap.mjs`（均通过）、`cargo fmt --check`/`cargo clippy -D warnings`/`cargo test`（559 测试全绿）、`git diff --check`（干净）。附带修复 `AppShell.test.tsx` 一处既有时序 flake（编辑 textarea 改为 `findByRole` 异步等待，与同文件 4105/4272 行既有模式一致）。
