# ClawHub Vertical Slice — Design (Task 8.3.1)

## 目标

把 `clawHub` 槽从 Mock-only 换成真实 Tauri 后端：config DB 持久化目录缓存（migration 017）、浏览/详情/mutation 语义与 domain 逐一致、mutation 同步 canonical SkillLibrary（R4），并保留 Mock fallback 与独立 feature key。

## 决策：无真实网络拉取

- **决策：不做 HTTP 拉取。** catalog 缓存即唯一来源，store 惰性 seed 与 `src/mocks/fixtures/clawHubFixtures.ts` 逐字节一致（6 entries / 6 detail contents，revision 1），与 8.1.1 mcpHub 的 offline cache 决策同构。`networkAccess` / `filesystemAccess` / `packageExecution` 恒 `disabled` 如实投影。
- **验收映射（offline 边界内可测）**：browse/loadDetail 全部来自 config DB fixture；mutation 的 install/update/replace 写 canonical SkillLibrary（真实 `SkillLibraryStore`，config DB + `skills/` 目录），与 Mock `beginRegistryMutation`/`completeRegistryMutation` 逐一致。

## 数据与持久化

- **config migration 017**（`clawhub_catalog_state` 单例 + `clawhub_catalog_entry` + `clawhub_detail_content`，slug/name(NOCASE)/sortOrder 唯一索引 + id 语法 CHECK + detail FK）：migration 只建 schema；store 惰性 seed（`ensure_seeded`，INSERT OR IGNORE 幂等）。ClawHub catalog 在 mutation 期间不变化（revision 恒 1，与 Mock 一致）；所有状态变更发生在 SkillLibrary aggregate。
- **SkillLibrary 扩展（R4）**：`SkillLibraryStore::registry_mutation(request)`：
  - `install`：staging 目录写 `SKILL.md`（frontmatter name/description/version/tags + enabled-by-default: false + markdown）→ publish 到 `skills/<generated-id>/` → reconcile → 设置 `source='clawhub'` 持久化；catalog revision 随 membership +1。结果 Skill：`clawhub` / `user-controlled` / disabled / ready。
  - `update`：读旧 manifest → 校验（catalog revision + skill revision + source='clawhub' + 名称归一匹配）→ 目录内 staging 文件原子 rename 覆盖 `SKILL.md` → reconcile（fingerprint 变化 → entry revision+1，catalog revision 不变）→ source 保持 clawhub。
  - `replace`：同 update，但目标 source != 'clawhub' 且非 always-on；reconcile 后显式 `enabled=false`、`installed_at=now`、`source='clawhub'`。
  - **失败补偿**：install 在 config 失败时移除已发布目录；update/replace 在 config 失败时用旧 manifest 字节原子恢复（best-effort，tracing warn）。
  - `source_str` 增加 `"clawhub" => "clawhub"`（否则投影会把 clawhub 落成 local）。
- **并发**：`registry_mutation` 持 `mutation_guard` 串行化所有 Skill library mutation；ClawHub 侧乐观锁（expectedCatalogRevision/expectedLibraryCatalogRevision/expectedInstalledSkillId/expectedInstalledSkillRevision）与 Mock 一致。SQLite 单写事务序列化。

## 状态机与校验

- `browse`：输入校验（query ≤200 UTF-16、trim、sort 枚举）→ seed + 读 catalog → `SkillLibraryStore::load` 快照 → 过滤（name/slug/publisher/summary/tags 归一 includes）→ 排序（relevance rank 0-5 → sortOrder → id；recent=updatedAt desc；downloads desc；name lowercase）→ 投影 → 结果校验（total 一致、hasMore=false、nextCursor=null、entry 唯一且匹配 query、UTF-16 bounds、max 100 entries / 12 tags / 20 versions）。
- `load_detail`：expectedCatalogRevision 乐观锁 → entry/detail NOT_FOUND → 投影 + description/markdown 与 fixture 逐字一致。
- `mutate`：plan 解析与 Mock `resolveMutationPlan` 一致（protected-conflict→blocked protected-blocked；conflict+fail→blocked conflict-blocked、conflict+backup/overwrite→replace；not-installed→install；installed/update-available→update 且 targetVersion 必须更新）；result 校验镜像 `clawHubMutationResultValidationError`（outcome/resolution/skill-preview 一致性）。
- 错误分类：stale → `Validation`（expectedCatalogRevision / expectedLibraryCatalogRevision / expectedInstalledSkillId 等），unknown → `NotFound`（entry / detail / version），与 Mock 的 AppError 类型逐一对齐。

## IPC 与映射

- 命令：`claw_hub_get_capabilities`（静态）/ `claw_hub_browse` / `claw_hub_load_detail` / `claw_hub_mutate`，注册进 `generate_handler!`（122→126）。
- Wire DTO camelCase；TS 侧 `ipc/clawHub.ts` + `clawHubMapper.ts`（`unknown` 运行时解码 + domain validator；capabilities 走 `clawHubCapabilitiesMatch` 完整组合校验；skill item/preview 复用 Skill library shape）。
- `TauriClawHubService`：capabilities 静态投影（`clawHubTauriCapabilities`），browse/loadDetail/mutate 走 IPC；闭式 DTO 投影（hostile 字段不跨 IPC）；错误仅保留 code + code-owned 消息（mutation 输入携带 installed Skill 身份，按 ipc-convention authored/private 规则处理）。

## Rollout / Rollback

- feature key `clawHub`（runtimeConfig + security policy inventory + composition 三元），desktop 默认 `tauri`、浏览器回退 `mock`、单键回退 `mock` 覆盖（createAppServices.test.ts 新增 clawHubOnly / clawHubRolledBack）。
- 回退 = 翻转 key 回 Mock；additive migration 017 保持可读。
- capabilities 域扩宽：`src/domain/clawHub.ts` 拆 Mock/Tauri 联合类型（adapter/catalog/persistence 真实变体；installation/update/conflictResolution 保持 simulated；networkAccess/filesystemAccess/packageExecution 保持 disabled），UI 徽标按 capability 驱动。

## 已知限制

- 真实 Skill library 从空目录开始，真实 ClawHub 初始投影全 not-installed；Mock fixture 预置的 installed/conflict/protected-conflict 需先在真实库 install/create 同名 Skill 才出现（诚实投影，语义一致）。
- protected-conflict 分支保留但当前真实库只能产出 user-controlled Skill，真实路径不可达（Mock fixture 覆盖该状态）。
- `skillLibrary` 单独回退 Mock 而 `clawHub` 保持 Tauri 时，ClawHub 仍写真实 Skill library（跨 store 协调边界，与 7.2.2 handoff 同类，8.4.1 验收）。
- 真实 catalog 无 rate limit（无网络请求，rate limit 不适用）。
