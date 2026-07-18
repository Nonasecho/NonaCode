# Implement：Trellis 状态与旧任务重排

## Branch

`docs/frontend-task-reconciliation`

## Steps

- [x] 新增 G01/G02/G03 正式任务 artifact。
- [x] 更新父任务 approved scope、children 与自提交 hash 规则。
- [x] 修正 inventory/roadmap ID 和依赖漂移。
- [x] 修正保留任务的 roadmap metadata。
- [x] 将五个过粗旧任务标记为 superseded，并添加停止执行 banner。
- [x] 暂停 Workspace Catalog 的后端扩展范围。
- [x] 校验所有 task JSON。
- [x] 确认无产品代码差异。
- [x] 运行完整 Test Gate。
- [x] 压缩为单一提交并 ff-only 合入。

## Self Commit Hash Rule

G02 的最终提交会包含本 `task.json`。如果在该提交中填写最终 hash，会改变文件内容并产生新的 hash，形成无限自引用。因此本任务的 `commit` 保持 `null`；最终提交必须包含 `Task-Id: G02` trailer，Git history 是事实源，后续独立治理任务可以回填。
