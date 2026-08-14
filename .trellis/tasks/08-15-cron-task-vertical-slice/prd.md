# Cron Task Vertical Slice (Task 7.1.1)

## Goal

持久化 cron task catalog 和 enablement,把 `cronTasks` 槽从 Mock-only 换成真实 Tauri 后端。契约 `load` / `create` / `update` / `delete` / `enable` / `disable` / `reset`。

## Requirements

- **R1**: config DB 持久化 cron task catalog(新 migration): catalogRevision + 每 task 行(id/revision/enabled/kind/action 字段/name/description/cron_expression/remaining_runs/next_run_at/时间戳);catalog 全局(契约 load() 无 workspace 参数)。
- **R2**: 双乐观锁: expectedCatalogRevision + expectedTaskRevision;create 只锁 catalog。校验与 TS domain `src/domain/cronTask.ts` 完全对齐: CRON_TASK_BOUNDS 各上限、CRON_TASK_KINDS(bash/http/prompt)、CRON_HTTP_METHODS、headers ≤50、cron 表达式合法性、时区 Etc/UTC、nextRunAt 计算。
- **R3**: enable/disable 语义与 Mock 一致;reset 语义(test boundary 清晰: 参照 Mock reset 行为,真实后端给出幂等实现并在测试中锁定)。
- **R4**: 时间与时区: cron 解析/下次运行按 Etc/UTC 计算;DST 边界由 UTC 固定语义覆盖(测试断言 UTC 时间戳)。
- **R5**: 6 个命令(cron_task_load/create/update/delete/enable/disable)+ IPC DTO + mapper(runtime 校验)+ TauriCronTaskService;feature key `cronTasks` 路由;Mock fallback 保留。
- **R6**: 升级 fixture: config migration 升级测试(旧版本数据保留 + 新表可用);文档与 Roadmap 更新。

## Acceptance Criteria

- [ ] cargo fmt/clippy/test 全绿
- [ ] pnpm tsc/vitest/build(含 check:security)全绿
- [ ] `node .trellis/scripts/verify_contracts.mjs` 与 `node .trellis/scripts/verify_backend_roadmap.mjs` 通过
- [ ] BACKEND_ROADMAP Task 7.1.1 标记完成,服务矩阵 `cronTasks` → IPC complete

## 不在范围

- cron run/scheduler/handoff(7.2.1/7.2.2)、真实调度执行
