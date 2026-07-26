# 实施计划：Phase 0 就绪门禁

前置：Task 0.7.1 实施完成并归档后才可 `task.py start` 本任务。

## Steps

- [x] 1. 写 `research/readiness-report.md`：逐项审计 0.1.1-0.7.1（交付物、验证结果、验收对照、缺口+owner）。
- [x] 2. 核对/补齐 Tauri→Mock 回退自动测试覆盖（三 feature + platform；必要时补"单 key 回退、其余保持 Tauri"断言）。
- [x] 3. 执行桌面 smoke（优先 packaged，降级 dev）：health/workspace/pipeline 注册面验证；结果记入 report。
- [x] 4. 处置 SEC-CSP-NULL 与 SEC-CORE-DEFAULT：按设计决策树收紧或凭证据重新指派；policy 与 gate fixture 同步。
- [x] 5. 产出 Phase 1 child-task template（与 1.1.1-1.3.1 契约一致），挂接 backend spec。
- [x] 6. `BACKEND_ROADMAP.md`：Task 0.8.1 标记完成；§8 下一任务 → Task 1.1.1；§2.4 风险措辞随处置结果同步。
- [x] 7. 全量验证并修复。

## Validation Commands

```powershell
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
pnpm test --run
pnpm build
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
py -3 ./.trellis/scripts/task.py validate 07-26-phase0-readiness-gate
git diff --check
```

## Review Gates

- report 中每个结论都有文件或命令证据；blocker 无 owner 视为未完成。
- risks 处置不允许"无证据保持原状"；policy 改动与 fixture 同步。
- 模板与真实契约一致，不虚构方法。

## Rollback Points

- 文档改动整体 revert；policy/conf 收紧与其 fixture 一并回滚。
