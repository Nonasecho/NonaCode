# Cron Task Vertical Slice — Design (Task 7.1.1)

## 边界与目标

把 `cronTasks` 槽从 Mock-only 换成真实 Tauri 后端: 持久化 cron task catalog 与 enablement。契约 7 方法(load/create/update/delete/enable/disable + 同步 reset)保持不变;cron run/scheduler/handoff(7.2.1/7.2.2)不在范围。

## 数据模型与持久化

- config migration 013: `cron_task_catalog_state`(全局 singleton catalogRevision)+ `cron_task` 行(per-kind 规范化列 + headers_json);catalog 为全局 aggregate(契约 load() 无 workspace 参数),惰性 seed 与 Mock 相同的 3 个 fixture 任务。
- 双乐观锁: catalogRevision 锁 create/delete,taskRevision 锁 update/enable/disable。

## 校验与时间语义

- 校验与 TS domain 逐条对齐(UTF-16 上限、kind/method 枚举、headers ≤50 大小写不敏感唯一、http(s) URL、strict 五段 cron、trimmed 文本、name 唯一)。
- cron 引擎选型: 纯 Rust `croner 1.0.5`(与 TS croner 同族;五段模式前置 second=0,`find_next_occurrence(inclusive=false)` 严格取之后,与 JS `nextRun` 对齐);时区由 `DateTime<Utc>` 驱动,next_run_at 为毫秒级 Z 时间戳;store 持有可注入 now 时钟保证测试确定性。
- enable/disable 与 Mock 一致(already/exhausted 分支);reset 边界: Rust store 幂等 seed-restoring reset(测试锁定 reset 两次 == 一次),`TauriCronTaskService.reset()` 报 unsupported(同步 void 契约不触达 transport)。

## TS 侧

- capabilities 域扩宽: `adapter: 'mock-scenario'|'tauri'`、`persistence: 'session-only'|'config'`(Mock 常量不变,Tauri 投影 config);UI 文案按 capability 区分(持久化说明/删除确认)。
- `TauriCronTaskService`: closed DTO 投影 + authored-content redaction(仅 validated code + code-owned 消息);feature key `cronTasks` 默认 tauri;Mock fallback 保留;`MockCronTaskStore` 保留(cronRuns Mock 仍消费)。

## 已知限制

- 非 ASCII 名称的大小写唯一性仅 ASCII 范围(SQLite LOWER vs JS toLocaleLowerCase 理论差异,module doc 记录)。
- 空态文案仍含"模拟排期"字样(cosmetic,后续 UI 任务处理)。
