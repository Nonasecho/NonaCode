# 实施计划：Task 10.5.1 Release, Migration And Recovery Gate

## Ordered Work

- [x] 1. 读取 PRD / migration-recovery / security-capability-gate / feature-routing
      spec，点验 `db/recovery.rs`、`db/migrations/mod.rs`、`scripts/security-capability-
      policy.json`、`createAppServices.test.ts` 现状。
- [x] 2. 并行跑全量门禁：cargo fmt/clippy/test、pnpm vitest、pnpm build（含
      check:hardcoding + check:security）、verify_contracts.mjs / verify_backend_roadmap.mjs。
- [x] 3. 补齐 memory v3→v4 fixture 升级测试（`memory_v3_fixture_upgrades_to_v4_adding_
      catalog_columns`）：v3 fixture + 代表行 → to_latest → 新列存在、`id` 从 slug 回填、
      既有 metadata/FTS 行保留、`memory_catalog_state` seed catalog_revision=1。
- [x] 4. 落盘 `research/release-checklist.md`（R1 + R5：质量命令表 + workflow smoke +
      security audit + rollback 核对 + 安装包等价证据）。
- [x] 5. 落盘 `research/upgrade-recovery-results.md`（R2 + R3：fixture 清单 + 三库合并
      升级 + restore drill 4 测试 + 跨库 repair checklist）。
- [x] 6. 落盘 `research/capability-audit-known-limitations.md`（R4：security gate 终核 +
      40 槽状态终核 + known limitations 汇总 + accepted risks 终审决定）。
- [x] 7. 更新 `BACKEND_ROADMAP.md`：Task 10.5.1 标记完成 + 实际交付 + 已知限制；§8 →
      "全部任务完成"；§2 基线终核（Task 0.5.1 行 config 版本引用 v5→v21、accepted risks
      处置落盘）；design.md / implement.md 补齐。
- [x] 8. 最终重跑：cargo test（560）+ 两个 verifier + `git diff --check`。

## Review Gates

- 生产代码零改动（唯一源码变更必须是 test-only 的 fixture 测试）。
- 质量命令表必须逐条记录 exit code / 计数，不能只写"通过"。
- 安装包 smoke 只能记录等价证据，不能声称真实安装包/签名/更新链路通过。
- accepted risks（SEC-CSP-NULL / SEC-CORE-DEFAULT）保持 accepted，policy JSON 不改。
- `verify_contracts.mjs` / `verify_backend_roadmap.mjs` 必须在文档更新后仍全绿。

## Rollback Points

- 新增 memory 测试若与 schema 冲突：只回退该测试，不改 production migration。
- 全量门禁失败：任务保持 `in_progress`，路线图不标记完成。
- 文档与 verifier 冲突：修正文档措辞，不放宽 verifier。
