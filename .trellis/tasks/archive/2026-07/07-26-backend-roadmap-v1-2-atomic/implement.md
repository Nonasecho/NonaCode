# 实施计划：后端路线图纠错与 Contract Verification

## Ordered Work

- [x] 1. 修正并激活当前 Trellis task，绑定当前分支。
- [x] 2. 用 TypeScript AST 重写 contract verifier，生成 40 槽基线。
- [x] 3. 重建 `BACKEND_ROADMAP.md`，只保留一套 Phase 0-10 和真实契约。
- [x] 4. 添加 roadmap consistency verifier。
- [x] 5. 运行 contract/roadmap 验证器并修复所有发现。
- [x] 6. 运行文档相关的 `pnpm build`；脚本不修改 Rust/TS 产品代码，因此本任务不强制全量 Rust test。
- [ ] 7. 检查 dirty state，区分本任务文件与未识别文件；提交前等待用户一次性确认，不 push。

## Validation Commands

```powershell
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
pnpm build
py -3 ./.trellis/scripts/task.py validate 07-26-backend-roadmap-v1-2-atomic
git diff --check
```

## Review Gates

- Contract baseline 显示 40 files / 40 slots。
- Roadmap verifier 显示 11 phases、54 unique tasks、依赖和估时一致、40 slots exactly once。
- 人工点验 shared Mock mappings、现有 DB versions/tables、Pipeline partial 状态和 Trellis 命令。

## Rollback Points

- 脚本修改失败：恢复当前脚本内容，不触碰产品代码。
- 路线图重建失败：保留 `BACKEND_ROADMAP.v1.1.backup.md`，重新从 source facts 生成；不删除任何 task 或 backup。
- 验证未通过：任务保持 `in_progress`，不进入提交/归档。
