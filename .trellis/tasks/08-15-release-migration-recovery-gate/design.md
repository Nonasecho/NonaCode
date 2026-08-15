# 设计：Task 10.5.1 Release, Migration And Recovery Gate

## Boundary

- 本任务是发布门禁（最后一个路线图任务）：**零新功能、零新契约、零新 IPC 面、零
  migration**（PRD"不在范围"）。生产代码零改动；唯一源码变更是一个测试补齐
  （`src-tauri/src/db/migrations/mod.rs` 新增 memory v3→v4 fixture 测试）。
- 证据落盘位置：`.trellis/tasks/08-15-release-migration-recovery-gate/research/`
  - `release-checklist.md` —— R1 release checklist + 执行结果 + R5 证据。
  - `upgrade-recovery-results.md` —— R2 旧 DB 升级结果 + R3 restore drill。
  - `capability-audit-known-limitations.md` —— R4 capability audit + known limitations。
- 文档更新：`BACKEND_ROADMAP.md`（Task 10.5.1 标记完成 + §8 全部完成 + §2 基线终核）、
  design.md / implement.md 补齐。

## 核对/补齐策略（对照 PRD R1-R6）

- **R1（release checklist）**：以可复现命令表落盘，每行记录 exit code 与测试计数。
  质量命令 = 路线图 §3.2 的 8 条（含 `pnpm build` 内的 check:hardcoding +
  check:security + tsc ×2）。主要 workflow smoke 用等价自动化证据：8 个 Rust
  integration gate suites（`src-tauri/src/services/*_integration_tests.rs`）+
  `createAppServices.test.ts`（28）+ `AppShell.test.tsx`（109）+ 全量 controller/
  mapper 测试。
- **R2（旧 DB 升级结果）**：核对既有 fixture 覆盖（chat v11→18 + v12/v13 legacy/v17→18、
  config v1→21 + v2/v7/v8/v12-v18 每步、memory v2→4 经 recovery harness）。**补齐**：
  memory 只有 `memory_migrations_create_expected_schema` 与 store 级
  `migration_adds_catalog_columns`，缺 v3→v4 逐版本 fixture（v4 是实质性 migration：
  5 个新列 + `id` 从 slug 回填 + `memory_catalog_state` seed），按
  migration-recovery.md §6 约定新增 `memory_v3_fixture_upgrades_to_v4_adding_catalog_columns`。
- **R3（restore drill）**：核对 `db/recovery.rs` 4 个测试已覆盖 PRD 全部 drill 面
  （WAL-safe Online Backup、fresh-target restore、final/staging 冲突、failpoint 清理、
  跨库部分失败 repair + immutable backup），无需新增；把结果与跨库 repair checklist
  逐项核对落盘。
- **R4（capability audit）**：以 security gate 的 25 个 fixture 测试 + 40 槽矩阵
  （`verify_backend_roadmap.mjs` 逐槽比对）+ 155 commands + 三库版本终核为证据；known
  limitations 汇总既有各任务已知限制；两条 accepted risks 终审决定 = 保持 accepted
  （无 packaged runtime 环境），policy JSON 不改。
- **R5（feature rollback + 安装包 smoke）**：rollback 由 `createAppServices.test.ts`
  两段逐键回退断言覆盖（36 键 + 共享键跟随），本任务只核对；安装包 smoke 无真实环境，
  记录等价证据（全量 build 产物 + 命令回归），不声称真实安装包通过。
- **R6（文档）**：BACKEND_ROADMAP Task 10.5.1 标记完成 + 实际交付 + 已知限制；§8 →
  "全部任务完成"；§2 基线终核（Task 0.5.1 行的 config 版本引用 v5→v21、accepted risks
  处置决定落盘）；design.md / implement.md 补齐。

## 关键不变量（防止门禁自欺）

- `verify_backend_roadmap.mjs` 对 Task 10.5.1 只检查 依赖/估时/矩阵 行，实际交付正文
  不得包含额外的 `**依赖**：`/`**估时**：` 行（与 10.4.1 同款约束）。
- 服务矩阵 40 行与 `AppServices` 接口逐槽一致，本任务不改任何槽/契约，矩阵不更新。
- security policy（`scripts/security-capability-policy.json`）不改——两条 accepted risks
  保持 ownerTask=10.5.1，removalCondition 不变；release-checklist 只记录等价证据。
- 新增测试只引用已注册 migration（memory 003/004），不预占编号、不引入新 schema。

## Risks And Mitigations

- 风险：全量门禁耗时（cargo test + vitest 338s + build 42s）。缓解：并行跑 gate 作业，
  evidence 收集与文档编写并行。
- 风险：`verify_backend_roadmap.mjs` 对新增文本敏感。缓解：提交前重跑两个 verifier。
- 风险：真实打包/签名/更新链路缺失导致 accepted risks 无法移除。缓解：如实记录为
  known limitations + 等价证据，不伪造"打包 smoke 通过"。

## Rollout And Rollback

- 生产行为零变化；新增测试可独立删除；research 文档可独立归档。
- 无 migration、无 feature key 变更、无 Mock 删除——回退面与 10.4.1 完全相同。
