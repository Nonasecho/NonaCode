# Implement: Contract Parity And Default Data Source Switch (Task 10.4.1)

## 步骤与产出

- [x] 1. **审计 40 槽 parity**：契约方法清单来自 `verify_contracts.mjs` 生成的 `contract-methods.md`；状态/owner 来自 BACKEND_ROADMAP 服务矩阵；capability 投影来自 `src/domain/*.ts` 常量与 `Tauri*.ts::getCapabilities()`；known differences 来自 `.trellis/spec/backend/{history-search,chat-history-data,compatibility-decisions}.md` 与各任务「已知限制」。产出 parity matrix 落盘 `design.md`（§2 矩阵 + §3 known differences + §4 rollout/rollback 配置）。
- [x] 2. **默认数据源核对（R2）**：`createDefaultRuntimeConfig` 的 36 键 + platform 默认跟随 `effectiveSource`（desktop=Tauri / browser=Mock）；`capability` Retained 固定 Mock；`chatToolApproval`/`gitReview` 分别跟随 `chatStreaming`/`scm`（IPC partial / 共享键，按现状）。与 `security-capability-policy.json` 的 `runtimeFeatureKeys`/`compositionImports` 核对一致（36 键全部在册、无新增 import），`pnpm check:security` 无需改动即绿。**无需修改 `runtimeConfig.ts`/`createAppServices.ts`/policy**。
- [x] 3. **补齐逐键回退/路由断言（R3，`createAppServices.test.ts`）**：新增 `mockFeatures`/`tauriFeatures` 全量 features 构造 helper（36 键，返回 `RuntimeConfig['features']`）；新增「routes chat, workspace-file, memory, and platform sources independently to Tauri while the others stay Mock」（补齐 chatComposer/chatTurnQueue/chatStreaming+chatToolApproval/chatContext/fileTree/workspaceDocument/scm+gitReview/memoryBrowser/memoryMutation/memoryOrganizer/platform 单键 Tauri 路由）与「rolls back each remaining single feature key to Mock while the others stay Tauri」（补齐同 10 键单键 Mock 回退，含 gitReview 随 scm、chatToolApproval 随 chatStreaming 的跟随断言）。至此 36 键 + platform 逐键路由/回退断言全覆盖。
- [x] 4. **known differences 成文（R4）**：design.md §3 按语义/capabilities/seed/错误码四类记录；Mock 全部保留不删。
- [x] 5. **文档（R5）**：BACKEND_ROADMAP Task 10.4.1 标记完成 + 实际交付 + 已知限制 + 门禁；「下一步」→ Task 10.5.1；§8「下一步」更新；服务矩阵无需微调（40 槽状态与审计一致，chatToolApproval 保持 IPC partial）；`feature-routing.md` 的过时「twelve keys」默认策略句更新为 36 键；task.json 标记 completed。

## 门禁

- [x] `pnpm tsc --noEmit` + `tsc --noEmit -p tsconfig.node.json`（并入 `pnpm build`）
- [x] `pnpm vitest run`（全量）
- [x] `pnpm check:security` / `pnpm check:hardcoding`（并入 `pnpm build`）
- [x] `cargo fmt --check` / `cargo clippy --all-targets -D warnings` / `cargo test`
- [x] `node .trellis/scripts/verify_contracts.mjs` / `node .trellis/scripts/verify_backend_roadmap.mjs`
- [x] BACKEND_ROADMAP Task 10.4.1 标记完成

## 提交说明（建议）

```text
docs(backend): Task 10.4.1 Contract parity and default data source switch
```

- parity matrix + known differences 落盘 `.trellis/tasks/08-15-contract-parity-switch/design.md` / `implement.md`；
- `createAppServices.test.ts` 补齐 10 键逐键路由/回退断言（R3）；
- BACKEND_ROADMAP 标记 10.4.1 完成、"下一步" → 10.5.1；
- `feature-routing.md` 默认策略句更新为 36 键。
