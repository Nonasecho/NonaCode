# ClawHub Vertical Slice — Implement (Task 8.3.1)

执行记录与验证清单。

## 已完成

- [x] **R1 catalog cache**：config migration 017（`clawhub_catalog_state` 单例 + `clawhub_catalog_entry` + `clawhub_detail_content`，slug/name(NOCASE)/sortOrder 唯一索引 + id 语法 CHECK + detail FK 级联）；store 惰性 seed 与 `clawHubFixtures.ts` 逐字节一致（6 entries / 6 detail contents，revision 1）；config v16→v17 升级 fixture + recovery LATEST 更新；offline cache 即唯一来源（无网络，networkAccess disabled 如实投影）。
- [x] **R2 browse/loadDetail**：browse 按 domain 语义过滤/排序（relevance/recent/downloads/name、total、hasMore=false/nextCursor=null、UTF-16 bounds、≤100 entries / 12 tags / 20 versions）；loadDetail 校验 expectedCatalogRevision + fixture description/markdown 逐字一致。
- [x] **R3 mutate**：冲突检测（not-installed/installed/update-available/conflict/protected-conflict）+ 策略 fail/backup/overwrite + outcome installed/updated/replaced/blocked + conflictResolution 记录，与 Mock `resolveMutationPlan`/`completeMutation` 逐一致。
- [x] **R4 librarySync**：`SkillLibraryStore::registry_mutation`（install/update/replace，staging + 原子发布 + 失败补偿，source_str 支持 clawhub）；ClawHub mutate 委托真实 SkillLibrary，乐观锁三重校验（catalog/library/installed target）。
- [x] **R5 package validation**：Rust 侧 input/plan/result 校验镜像 domain validators（冲突原因文本、版本语义、UTF-16 bounds、聚合一致性），Rust + TS 测试锁定。
- [x] **R6 commands/adapter/feature**：4 命令注册（122→126）；`ipc/clawHub.ts` + `clawHubMapper.ts`（runtime 校验 + domain 校验）+ `TauriClawHubService`（闭式投影 + 错误脱敏）；feature key `clawHub` 独立路由（runtimeConfig/security policy/composition），Mock fallback 保留；capabilities 域扩宽（Mock/Tauri 联合 + 完整组合校验），ClawHubView 徽标 capability 驱动。
- [x] **R7 文档/Roadmap**：BACKEND_ROADMAP 8.3.1 已完成 + 服务矩阵 `clawHub` → IPC complete + 命令数 126 + "下一步" → 8.4.1；design.md / implement.md / task.json 更新。

## 门禁（全绿）

| 命令 | 结果 |
|---|---|
| `cargo fmt --check` | ✅ |
| `cargo clippy --all-targets -- -D warnings` | ✅ |
| `cargo test` | ✅ 488 tests |
| `pnpm tsc --noEmit` | ✅ |
| `pnpm exec vitest run` | ✅ |
| `pnpm check:security` | ✅ |
| `pnpm build`（含 check:security + vite build） | ✅ |
| `verify_contracts.mjs` | ✅ |
| `verify_backend_roadmap.mjs` | ✅ |

## 剩余（主会话）

- [ ] 整理为单个提交并合并 master
- [ ] 删除开发分支
