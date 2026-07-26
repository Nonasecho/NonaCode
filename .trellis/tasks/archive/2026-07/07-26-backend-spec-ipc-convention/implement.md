# 实施计划：Backend Spec And IPC Convention

## Steps

- [x] 1. 持久化当前 IPC/Rust/Trellis 发现机制的事实基线。
- [x] 2. 创建 backend spec index 与 Rust structure guide。
- [x] 3. 创建 IPC convention 和 compatibility decision。
- [x] 4. 创建 vertical slice template 与质量矩阵。
- [x] 5. 将 backend index/research 加入 child task implement/check context。
- [x] 6. 验证 Trellis layer discovery、context、roadmap 和前端 build。
- [x] 7. 更新 `BACKEND_ROADMAP.md` Task 0.2.1 状态和下一任务指针。

## Validation Commands

```powershell
py -3 ./.trellis/scripts/get_context.py --mode packages
py -3 ./.trellis/scripts/get_context.py --mode packages --json
py -3 ./.trellis/scripts/task.py validate 07-26-backend-spec-ipc-convention
node .trellis/scripts/verify_contracts.mjs
node .trellis/scripts/verify_backend_roadmap.mjs
pnpm build
git diff --check
```

## Review Gates

- Spec describes current behavior and clearly labels future tasks.
- New wire/default and legacy compatibility are unambiguous.
- Every checklist item maps to an actual repository file or command.
- No product code behavior changes.
