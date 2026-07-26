# Phase 0 就绪门禁

## Goal

对 Tasks 0.1.1-0.7.1 的交付做一次可审计的就绪验证：产出 readiness report、自动化的 Tauri→Mock 回退 smoke 证据、供 Phase 1 首批纵向切片使用的 child-task template，并处置两条 accepted risks（`csp: null`、`core:default`）的验证欠账，使 Phase 1 可以安全启动。

## Requirements

- readiness report（任务 research/ 或 spec 附录）逐项审计 0.1.1-0.7.1 交付物：文件证据、验证命令结果、剩余缺口与 owner；所有 blocker 必须有明确 owner task。
- smoke fixture：以自动化测试证明"任一 feature 从 Tauri 切回 Mock"可用（引用/扩展 0.6.1 的 composition 回退测试，确认覆盖三个 feature + platform），并执行一次桌面运行 smoke（dev 或 packaged）验证 14 个 command 注册面可用。
- accepted risks 处置：对 `SEC-CSP-NULL` 与 `SEC-CORE-DEFAULT` 执行 removalCondition 要求的 smoke 验证；结果二选一——收紧 CSP/permissions（policy + tauri.conf 同步修改并过 gate），或凭证据把 ownerTask 重新指派到具体后续任务并更新 policy 的 reason/removalCondition。不允许无证据地保持原状。
- 首批 child-task template：为 Phase 1 纵向切片提供可复制的任务模板（prd/design/implement 骨架 + jsonl 清单建议），落在 `.trellis/spec/backend/`（如 vertical-slice-template 附录）或模板文件，内容与 1.1.1-1.3.1 的契约方法一致。
- 全量质量命令通过（cargo fmt/clippy/test、pnpm test/build、verifiers、check:security、git diff --check）。
- `BACKEND_ROADMAP.md` 标记 Task 0.8.1 完成，§8 下一任务指向 Task 1.1.1。

## Constraints

- 不实现任何 Phase 1 业务功能；模板不预占 migration 编号（实施时读 mod.rs 分配）。
- policy 变更（若收紧）必须同步 fixture tests，遵循 security gate"policy 变更即安全评审"规则。
- 不得删除或弱化既有 gate/测试。

## Acceptance Criteria

- [x] readiness report 覆盖 0.1.1-0.7.1，每项有文件/命令证据，blocker 全部有 owner。
- [x] Tauri→Mock 回退自动测试证据被引用且覆盖三 feature + platform；桌面 smoke 执行记录在案。
- [x] 两条 accepted risks 均已按 removalCondition 处置（收紧或凭证据重新指派），policy 与 gate 测试一致且 `pnpm check:security` 通过。
- [x] Phase 1 child-task template 就位且与 1.1.1-1.3.1 契约一致。
- [x] 全量验证命令通过；roadmap 标记 0.8.1 完成、下一任务 → 1.1.1。

## Out Of Scope

- 不做 Phase 1 任何实现或 schema 变更。
- 不引入 CI/发布流水线；smoke 为本机执行并记录。

## Notes

- 依赖 Task 0.7.1 实施完成后才能 `task.py start`（0.7.1 当前为设计完成、待实施）。
