# 设计：Phase 0 就绪门禁

## Boundary

以文档与测试证据为主的验证任务；唯一可能的产品面改动是 accepted-risk 处置（`tauri.conf.json`/capabilities/policy 收紧，或 policy 记录重新指派）。

```text
.trellis/tasks/07-26-phase0-readiness-gate/research/readiness-report.md   # 逐项审计 + 证据
.trellis/spec/backend/vertical-slice-template.md（附录）或新模板文件       # Phase 1 child-task template
scripts/security-capability-policy.json（仅在处置 risks 时）
src-tauri/tauri.conf.json / capabilities/default.json（仅在收紧时）
BACKEND_ROADMAP.md                                                        # 0.8.1 完成、next → 1.1.1
```

## Readiness Report 结构

每个 Task 0.1.1-0.7.1 一节：交付物清单（文件路径）、验证命令与结果、与 roadmap 验收的逐条对照、剩余缺口 + owner task。末尾汇总 blocker 表（必须为空或全部有 owner）。

## Smoke 方案

1. 自动化回退证据：引用 `src/app/createAppServices.test.ts` 的浏览器回退与逐 key 切换用例；如覆盖不足（例如缺少"Tauri 可用时单 key 回退 Mock 后其余保持 Tauri"断言）则补测试。
2. 桌面 smoke：优先 `cargo tauri build` 产物运行；环境不允许时降级 `pnpm tauri dev` 手动 smoke（health check、workspace 列表、pipeline 创建/查询），结果与环境限制如实记录进 report。降级时 packaged 验证欠账必须转为带 owner 的 blocker 或 risk 重新指派，不得静默。

## Accepted Risks 处置决策树

- smoke 成功且能确定最小 permission/CSP 集 → 收紧 `tauri.conf.json`/capabilities + policy 同步 + gate fixture 更新（安全评审级变更）。
- smoke 成功但收紧证据不足 → 保留现状值，但把 ownerTask 指派到具体后续任务（如 Task 10.5.1），更新 reason/removalCondition；policy 变更过 gate。
- smoke 失败 → 修复为先，作为 blocker 记录 owner。

## Phase 1 Child-Task Template

- 依据 vertical-slice-template + 1.1.1-1.3.1 的契约方法生成可复制骨架：prd/design/implement 段落框架、必填清单（契约方法冻结、DB 归属、feature key 步骤引用 feature-routing.md、migration 编号实施时分配）、implement.jsonl/check.jsonl 建议条目。
- 模板是文档，不生成任务目录；1.1.1 启动时复制使用。

## Rollback

- 文档类改动直接 revert；若发生 policy/conf 收紧，回滚需同时还原 policy 与 conf 保持 gate 一致。

## Risks

- packaged smoke 依赖本机 Rust/打包环境与时长；设计已含降级路径与欠账显式化要求。
- policy 任何改动都触发 gate 精确比对——必须与 fixture tests 同步。
