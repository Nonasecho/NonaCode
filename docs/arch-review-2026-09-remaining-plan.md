# 架构评审未完成项 · 实施规划

> **这份文档是什么**：给架构评审（`architecture-review-2026-09`，25 项）中尚未收口的 5 项（#1 / #8 / #10 / #17 / #21）写**可执行的**实施规划——目标、实测现状、分步动作、风险、验收标准、规模。**这是评审遗留工作唯一的文档**，自足可读。
>
> **不是什么**：不是评审报告。已收口的 17 项与 3 项"已关门"仅在下文按需引用，不在此重复；状态台账与实施手册已随本轮文档清理删除（删除前的提交 `b63b650` 含全部 9 份，可用 `git show b63b650:docs/<文件名>` 取回）。
>
> **规划基线**：分支 `refactor/arch-review-2026-09`（自 `5849482` 起，工作区干净）。**下列数字全部是基线实测值**，不是从旧文档转抄的——转抄的那几处已被证伪，见 §八。

---

## 〇、规划总览

| 项 | 状态 | 卡在哪 | 建议顺序 | 规模（批次） |
|---|---|---|---|---|
| **#17** 双实现一致性 | 部分 | 需新的测试形态 | **1**（无产品决策依赖） | 3–4 批 |
| **#1** AppShell 瘦身 | 部分 | 剩下的是行为调度 | **2** | 4–5 批 |
| **#8** 巨型 hook 瘦身 | 部分 | 同 #1，但面更大 | **3** | 5–6 批 |
| **#21** 长列表 | 部分 | **产品拍板** | 待定 | 1 批（加界）或 3 批（虚拟化） |
| **#10** keystore 适配 | 部分 | **本机硬约束** | 待定 | 2 批（但无法验证） |

**关键结论：5 项里只有 1 项（#17）可以在没有产品决策的前提下立刻开工。** 其余 4 项分别卡在：产品拍板（#21）、本机无法编译/测试（#10）、需要行为重构立项（#1 / #8）。

---

## 一、#17 双实现一致性 —— 建议第一个做

### 目标

保证浏览器的 Mock 实现与桌面版 Tauri 实现在**同一份契约**下行为一致，使"浏览器版里正常、桌面版里不同"这类漂移在提交前被抓住。

### 实测现状

| 指标 | 实测值 |
|---|---|
| 契约文件 | **40**（`src/contracts/`） |
| Mock 实现 | **51** 个 `Mock*.ts`（`src/mocks/` 共 81 个文件） |
| Tauri 实现 | **39** 个 `Tauri*.ts`（`src/services/` 共 128 个文件） |
| 已有行为一致性测试 | **4** 个文件：`appUpdateServiceParity` / `chatTranscriptServiceParity` / `healthServiceParity` / `implementationParity`（后者 126 行 / 5 个用例） |

即：**约 30 对实现里只有 3–4 对有行为校验**。

### 分步动作

**第 1 批：对称方法名集合断言（最大收益 / 最低风险）**
审计自己推荐的第一步，也是本项唯一"机械可做"的部分：取一个契约，分别构造 mock 与 tauri 实现，枚举一方的方法名集合，断言另一方完全相同。**这是纯结构断言，不需要运行环境，也不碰 Rust**。

- 新增 `src/services/implementationParity.contracts.test.ts`
- 对 40 个契约逐个断言两侧方法名集合相等（当前 `implementationParity.test.ts` 只覆盖 5 个）
- 先跑一遍拿到**差异清单**——差异本身就是发现（可能是真漏实现，也可能是设计如此）
- 差异逐条登记：真漏 → 修；设计如此 → 写进测试的显式豁免表（附理由）

**第 2 批：把差异清单里"真漏"的补齐**
只补第 1 批查出来的，不预先扩大范围。

**第 3 批：方法级行为等价（同输入同输出）**
对**纯函数型**契约（映射器、校验器、格式化）做真正的行为对照：同一输入喂给两侧，断言输出深度相等。参考已有的 3 个 parity 测试的写法。

**第 4 批（可选，需评估）：跨 Rust 的等价**
Rust 侧校验/分页**无法在 vitest 里对照**（这是已记录的诚实缺口）。三条路：① 接受缺口并记录；② 在 Rust 侧为同一批不变量补 `#[test]`（等价于两边各测一遍，不叫 parity）；③ 上 e2e（重）。**建议停在 ①，除非有具体的漂移事故驱动。**

### 风险

- 第 1 批的差异清单可能**很大**（51 vs 39 个实现文件数量本就不等）。**先把清单跑出来再决定是否逐个补**——不要承诺"补完 30 对"。
- 断言方法名集合可能把**故意的差异**（如 Tauri 独有、Mock 无对应的能力）判成失败。必须配**显式豁免表**，且豁免要有理由，不能静默跳过。

### 验收标准

- `pnpm build` exit 0（4 道守卫 + `tsc` ×2 + vite）
- 新增的契约覆盖测试全绿；差异清单**逐条有结论**（修好 / 显式豁免并注明理由）
- vitest 全量绿（当前基线 **268 文件 / 2298 用例**）

---

## 二、#1 AppShell 瘦身

### 目标

`src/app/AppShell.tsx` 由 **988 行**降到 **<500 行**（评审原定目标），且**行为零变化**。

### 实测现状 —— 钱在哪很清楚

| 构成 | 行数 |
|---|---|
| **`useCallback` 处理器块** | **597**（19 个） |
| 其它 hooks | 9 |
| JSX | 55 |
| 其它（import / 类型 / 注释 / 空行） | 252 + 75 空行 |
| `import` 语句 | 59 |

**结论：988 行里约 60% 是 19 个 `useCallback` 处理器。** 界面分支早已抽完（`src/app/screens/` 已有 **17** 个文件），剩下的就是这批处理器——评审说的"行为调度逻辑"指的就是它们。

### 分步动作（每批抽一组内聚处理器）

**第 1 批：把 19 个处理器按主题归类，先出清单再动手。**
按调用关系与状态共享分组（例如：会话/发送类、文件类、Git 类、MCP 类、技能/记忆类…）。**归类必须基于实测的引用关系，不能凭名字猜。**

**第 2–4 批：每批抽一组到 `src/app/screens/use<X>State.ts`。**
沿用仓库已有的同构做法（`useGitScreenState.ts` 754 行、`useFilesScreenState.ts` 500 行等都是这么来的）。抽取时三个硬约束：

1. **状态留在 AppShell**，只把处理器搬走并注入依赖（与既有批次的既定手法一致）。
2. **`viewProps` 分组**：`view-props` 守卫限制视图组件 ≤12 props，拆出的 hook 返回值要按守卫期望的形状组织。
3. **不改变 `useCallback` 的依赖数组语义**——依赖写错会静默产生陈旧闭包。

**第 5 批：收尾核对行数与 `view-props` 守卫。**

### 风险

- **这是行为重构，不是搬运。** 已有试用记录显示：机械搬迁可行，但**注入项的选择需要逐处核对引用点**（曾出现某 ref 在目标函数之外仍被 3 处引用，必须一并注入）。
- 每次抽取都可能触碰 9 个 `useEffect` 的时序。**每批后必须跑该屏相关的定向测试 + 最后跑全量。**

### 验收标准

- 每批：抽出的 hook 与 AppShell 的**行数之和**不显著膨胀（搬迁不是复制）
- 每批后：`pnpm build` exit 0；对应的 `AppShell.*.test.tsx`（现有 9 个文件）全绿
- 收尾：AppShell.tsx **<500 行**；vitest 全量绿；无行为变化（现有测试不改断言即通过——**若要改断言，必须说明为什么不是行为变化**）

---

## 三、#8 巨型 hook 瘦身

> **⚠ 本节的目标、行数与 `useState` 计数已被 §十四 的实测推翻，且结论方向相反——先读 §十四 再读本节。** 简述：全仓库 >400 行的 hook 确实有 13 个，但**只有 3 个能真正拆开**（`useAppSettingsState` 426、`useSystemToolsState` 435、`useExecutionCoordinationState` 485），而本节点名的 `useSkillLibraryState`(964) 与 `useMemoryOrganizerState`(915) 恰恰是**最不该拆的两个**。本表的 `useState` 列也是错的（前者是 3 + 4 个 reducer，后者是 **27** 个，不是 10）。

### 目标

`useSkillLibraryState.ts`（**965** 行）与 `useMemoryOrganizerState.ts`（**916** 行）降到 **≤300 行**。

### 实测现状 —— 并更正一个旧说法

| hook | 行数 | `useState` | `useMemo` | `useCallback` | `useEffect` | 导出 |
|---|---|---|---|---|---|---|
| `src/features/skills/useSkillLibraryState.ts` | 965 | 1 | 5 | **36** | 4 | 2 |
| `src/features/memory/useMemoryOrganizerState.ts` | 916 | 10 | 1 | **30** | 2 | 3 |

**两个 hook 的成本同样压在 `useCallback` 上（36 / 30 个）。**

**更正**：旧文档称"核心的 `snapshot` 簇有约 **133** 处引用交织"——实测 `snapshot` 在技能 hook 里出现 **26** 次、在记忆整理 hook 里出现 **0** 次（全仓 `snapshot` 共 3318 次 / 289 文件，绝大部分是各 store 的快照变量，与这两个 hook 无关）。**"133 处"这个数字没有实测支撑，不要拿它当难度依据。** 真正的难度依据是 `useCallback` 数量与共享状态簇。

**另外：`#8` 的实际范围比"两个 hook"大**。全仓 >400 行的 hook 有 **13** 个：

```
useSkillLibraryState.ts      965      useMcpServerState.ts          788
useMemoryOrganizerState.ts   916      useGitScreenState.ts          754
useMemoryBrowserState.ts     791      useChatRuntimeState.ts        569
useFilesScreenState.ts       500      useClawHubState.ts            494
useExecutionCoordinationState.ts 486  useSystemToolsState.ts        436
usePipelineState.ts          431      useCronTaskState.ts           427
useAppSettingsState.ts       427
```

### 分步动作

与 #1 同构，但**先做一次"是否值得"的判断**：

**第 0 批：确认目标本身是否合理。** `≤300` 行对"36 个处理器"的 hook 是否可达？若不改设计只做搬运，行数下降有限（搬迁会把行数从一处挪到另一处）。**必须同时抽出纯逻辑层**（把可测的派生/校验/归约逻辑挪进独立的纯函数模块，那部分才真正减少 hook 行数）。这一步的产出是**判定**，不是代码。

**第 1–4 批：先抽纯逻辑（无 React 依赖的派生、过滤、归约）到 `src/domain/` 或同目录的纯模块**，每批都补单元测试。这是最安全的部分，且直接减少行数。

**第 5–6 批：再把内聚的处理器簇抽成子 hook。** 参考 `useSkillLibraryState` 已有 5 个 `useMemo` / 1 个 `useState` 的结构：状态高度集中，最适合"子 hook 只接收注入"。

### 风险

- **两个 hook 都是各自界面的状态中枢**，且已有大量测试（`useSkillLibraryState.test.tsx` 11 个用例等）。改动会被测试覆盖，但**测试覆盖的是行为，不是结构**——行数目标达成不能靠"把代码挪到别处"来注水。
- 第 0 批若判定"≤300 不可达"，**应如实记录并调整目标**（这是允许的结论），而不是硬凑。

### 验收标准

- 每批：抽出的纯逻辑有对应单元测试；`pnpm build` exit 0
- 收尾：两个 hook ≤300 行（或给出**不可达的实测论证**并协商新目标）；两个界面的既有测试全绿

---

## 四、#21 长列表 —— 需要产品拍板

### 目标

让**随使用时间无限增长**的列表不再把全量数据一次读进内存。

### 实测现状 —— 精确定位（不是"几千条会卡"这种泛泛之谈）

**四个最大界面已经分页**（每页 ≤50，`MAX_PAGE_SIZE` 定义于 `MockChatTranscriptService.ts` / `MockConversationCatalogService.ts` / `conversation/store.rs` / `transcript/store.rs`）：会话记录、会话目录、历史搜索、记忆浏览。

**真正无界的是以下查询**（实测：`SELECT` 无 `LIMIT`）：

| 位置 | 表 | 过滤 | 增长维度 |
|---|---|---|---|
| `services/claw_hub/store_tail.rs:129` | `clawhub_catalog_entry` | **无 WHERE、无 LIMIT** | 目录本身（**最严重**：全表读） |
| `services/cron_run/store_ops.rs:232` | `cron_run` | `WHERE task_id` | 每个任务的运行历史 |
| `services/cron_run/store_ops.rs:351` | `cron_run` | `WHERE` | 同上（另一处读取路径） |
| `services/execution_coordination/store.rs:414` | `execution_coordination_message` | `WHERE` | 每个会话的消息数 |
| `services/ledger/store.rs:511` | `pipeline_ledger_entry` | `WHERE` | 每条流水线的条目数 |
| `services/ledger/store_tail_ops.rs:323` | `pipeline_ledger_entry` | `WHERE` | 同上（另一处） |

（`cron_run/store_ops.rs:107` 的 `MAX(attempt)`、`ledger/store_tail_ops.rs:214` 的 `MAX(retry_count)+1`、`:275` 的 `started_at/ended_at` 是**标量聚合**，不是列表问题，**不需要改**。）

**`@tanstack/react-virtual` 已不在 `package.json`**（实测确认）——旧文档"声明了却没用"的说法已过期，该依赖**已经删掉了**。

### 两个分支（都先规划好，等拍板）

**分支 A（加界，推荐）：给上述 6 处查询加上限**
- 与**其余所有列表的口径一致**（仓库里所有列表都分页），改动局部、可测、用户可见行为变化小
- 需要定的产品语义：默认返回多少条？是否给"查看全部/加载更多"？截断时是否提示"还有更多"？
- 规模：**1 批**（Rust 侧 6 处查询 + 对应 mock + 界面提示）
- 风险：**低**，但"截断"必须有可见提示，否则用户会以为数据丢了

**分支 B（虚拟滚动）：重新引入 `@tanstack/react-virtual`**
- 保留"全部数据都在"的语义，只优化渲染
- 代价：重新加依赖、改造列表组件、Rust 侧仍要读全量（**只解决渲染，不解决查询**——所以对 `clawhub_catalog_entry` 全表读这类问题**无效**）
- 规模：3 批以上
- 风险：**中高**，且**不能解决读取侧**的问题

**规划建议**：**A 与 B 不互斥，但 A 是必需的**——B 再怎么做，`clawhub_catalog_entry` 的全表 `SELECT` 仍然存在。**建议先做 A**；B 仅在有明确"必须要看全部行"的产品场景时再考虑。

### 验收标准

- 6 处查询都有上界；新增测试证明上界生效（构造超过上界的数据，断言返回条数）
- 界面上"被截断"有可见提示
- `cargo test` 全绿（当前基线 **774 passed / 0 failed**）；vitest 全量绿

---

## 五、#10 keystore 平台适配 —— 受本机硬约束阻塞

### 目标

让 macOS 用 Keychain、Linux 用 libsecret 保管主密钥，而不是回退到"主机名 + 用户名 + 固定盐"推导。

### 实测现状

- `src-tauri/src/services/keystore/master_key.rs`（**312** 行）已实现 Keychain 门面：`resolve` / `resolve_lock` / `machine_bound_key` / `encrypt_with` / `decrypt_with` / `generate_nonce` / `random_key` / `os_credential_store_key`（**两个 cfg 变体**）/ `os_credential_store_key_for` / `install_windows_store` / `encode_stored_key` / `decode_stored_key`
- `Cargo.toml` 里只有一个 target 门控块：`[target.'cfg(target_os = "windows")'.dependencies]`（`windows-native-keyring-store = "1"`）；`keyring-core = "1"` 是公共依赖（facade）
- 非 Windows 分支目前**直接返回错误** `"no OS credential store adapter is linked for this target"`，随后回退到 `machine_bound_key()`

**接缝已经留好了**：要补的是"在非 Windows 分支提供 store 实现"，必须在 `master_key.rs`（或同目录新文件）实现 `install_windows_store` 的对应物，并在 `Cargo.toml` 增加 `[target.'cfg(target_os = "macos")'.dependencies]`（`apple-native-keyring-store` 或等价）与 Linux 的 libsecret/`linux-native` 后端。

### 硬约束（这是它为什么"暂缓"而不是"做了"）

**本机是 Windows：非 Windows 目标既不能编译也不能测试。** 写了也只能是未经验证的代码，而"未经验证的加密代码"比"明确记录为已知边界"更危险。

### 三条可选路线

**路线 1（默认，推荐）：维持"已知边界"并把它写进用户可见的地方**
- 现状即诚实状态。前提是**用户能知道**：macOS/Linux 用户应被告知密钥保护强度低于 Windows。
- 动作：确认界面/文档是否有这个提示；没有则补。**规模 1 批，本机可验证。**

**路线 2：写适配器但显式标注"未验证"**
- 补两个 target 的依赖与实现，用 `#[cfg]` 隔离
- **明确代价**：无法在本机编译（连 `cargo check` 都跑不了目标平台），CI 若也无对应 runner 则**永远是未经编译的代码**。**不建议**在没有 macOS/Linux CI 的前提下走这条。

**路线 3：先在 CI 上拿到 macOS/Linux runner，再写适配器**
- 这是唯一能真正"做完"的路径。**前置条件是 CI 能力，属工程决策。**
- 有了 runner 后：2 批（macOS 一批、Linux 一批），每批都靠 CI 编译 + 测试验证。

**规划建议：先做路线 1（本机可做、立即有价值），把路线 3 作为"若要真正完成则必须先解决 CI"的结论记录下来。**

---

## 六、建议执行顺序与依赖

```
#17 第 1 批（对称方法名断言）   ← 可立即开工，无产品决策依赖
        ↓
#21 分支 A（加界）              ← 需产品拍板：上界条数 + 截断提示语义
        ↓
#1  第 1 批（处理器归类清单）    ← 需确认"行为重构立项"
        ↓
#1  第 2–5 批（逐批抽取）
        ↓
#8  第 0 批（目标可达性判定）
        ↓
#8  第 1–6 批（先纯逻辑、后子 hook）
        ↓
#10 路线 1（本机可做）；路线 3 需先有非 Windows CI
```

**依赖关系**：
- #17 第 4 批（跨 Rust 等价）依赖 e2e 形态，**建议不做**。
- #8 与 #1 技术同构，但 #8 的 hook 是各自界面的状态中枢、测试面更大，**放在 #1 之后**可复用 #1 摸索出的注入手法。
- #21 分支 B（虚拟化）**依赖分支 A**——只做 B 不解决全表读取。

---

## 七、每批的通用验收流程（含前几轮踩过的坑）

**每批必做的门禁**（缺一不可）：

1. `node node_modules/typescript/bin/tsc --noEmit` → exit 0
2. 四道守卫：`frontend-hardcoding-guard.js`（当前 **8 条基线 / 0 新增 / 0 失效 / 0 过期**）、`security-capability-gate.mjs`、`view-props-guard.mjs`（**68** 个视图 / 2 个基线化）、`dark-theme-shape-guard.mjs`
3. `pnpm build` → exit 0（上面全部 + vite）
4. **定向测试 + 全量测试**（全量基线：**268 文件 / 2298 用例**）
5. 改 Rust 时：`cargo test`（基线 **774 passed / 0 failed**）+ `cargo check --tests` **警告数必须仍是 9**（警告数是硬门禁）

**必须遵守的纪律（都是真实事故换来的）**：

- **定向测试全绿 ≠ 可以收工。** 上一轮就出过事故：#20 把 i18n 默认值改成跟随系统后，只跑了定向测试，结果**没显式传语言的那些渲染测试在 jsdom 下变成了英文界面**并失败，整轮是红的。**凡改动影响默认值/全局行为，必须跑全量。**
- **改之前先实测，别信旧文档的数字。** 本规划已证伪 4 处（§八）；上一轮还证伪了 #3 的"约 177 处读调用"（把 `_mut` 写变体算进去了）。
- **脚本改代码用"先断言、全部通过才落盘"的写法。** 断言失败时**不要**有任何副作用（本规划起草过程中靠这条避免了 4 次误写）。
- **红灯按显式路径回退自己改的文件**，绝不 `git checkout -- .`。
- **`NODE_ENV=test` 必须存在**，否则 React 解析到生产构建、所有渲染测试报 `React.act is not a function`。
- **测试环境的系统语言被固定为 `zh-CN`**（`src/test/setup.ts`）。若某测试要验证语言跟随行为，必须自己 stub `navigator`（参考 `resolveSystemLocale.test.ts`）。
- **文档里的表格单元格不能出现裸 `|`**（会被解析成多余列）。需要竖线时用全角 `｜`。上一轮因此修了 3 行损坏的表格。
- **PowerShell 陷阱**：含反引号/单引号/`| --- |` 的命令串会被解析坏——**一律用 `write` 工具写脚本再执行**，不要写在命令串里。

---

## 八、本轮实测对既有说法的 3 处更正

起草本规划时对基线实测，发现以下旧说法与代码不符（旧说法出自已删除的进度台账，保留于此以免后人再被误导）：

| # | 旧说法 | 实测 | 影响 |
|---|---|---|---|
| 1 | #8"核心 `snapshot` 簇约 **133** 处引用交织" | `snapshot` 在技能 hook **26** 次、记忆整理 hook **0** 次 | 高估了难度来源；真实成本是 36 / 30 个 `useCallback` |
| 2 | #8 是"两个巨型 hook" | >400 行的 hook 实际有 **13** 个（`useMemoryBrowserState` 791、`useMcpServerState` 788…） | 范围比原描述大，规划需按清单推进 |
| 3 | #21"`@tanstack/react-virtual` 声明了却从未 import" | 该依赖**已从 `package.json` 移除** | "删除未使用依赖"已做过，不再是待办 |

**这 3 处都不改变"未完成"的结论，但改变工作量的估算依据。** 本规划的行数/数量均以 `02a1000` 上实测为准。

> 另有一处是**本规划起草时的自身笔误**（非文档错误）：记忆整理 hook 的实际路径是 `src/features/memory/useMemoryOrganizerState.ts`，**不是** `src/features/memory-organizer/…`。已核对四份文档，**没有任何文档写过错误路径**，故不计入上表。

---

## 九、#17 第 1 批落地记录

第 1 批（对称方法名集合断言）已完成。开工时复核 §一 的"实测现状"表，发现**该表自身有 3 处偏差**，一并记录。

### 9.1 §一 现状表的 3 处更正

| # | §一 表里的说法 | 实测 |
|---|---|---|
| 1 | 契约文件 **40** | **39** 个文件、**40** 个接口（有一个文件声明了 2 个接口，故文件数与接口数不等） |
| 2 | Mock 实现 **51** 个 `Mock*.ts` | `src/services/` 里只有 **34** 个 `Mock*Service.ts`（全仓 `Mock*.ts` 共 **103** 个）——51 把"适配器"与 `src/mocks/` 里的 store/fixture 混在一起算了 |
| 3 | Tauri 实现 **39** 个 `Tauri*.ts` | `src/services/` 里是 **38** 个 `Tauri*Service.ts` |

> 另外 §一 写的"`implementationParity.test.ts` 只覆盖 5 个"也不准确：该文件有 5 个**用例**，但覆盖的是**全部**契约的配对关系。真正缺的是**方法面**对照，已由本批补上。

### 9.2 差异清单（逐条有结论）

**38** 对契约两侧都有适配器（`CapabilityService` 按设计只有 Mock）：

| 结论 | 对数 | 处理 |
|---|---|---|
| 方法面完全一致 | **10** | 无需处理 |
| 仅差一个 `reset` | **28** | **显式豁免**：Mock 适配器的 `reset()` 供测试重置 store 用，Tauri 侧不需要；豁免写在测试的 `MOCK_ONLY_SURFACE` 里并附理由，不静默跳过 |
| 另有 4 个死方法 | **2** | **已修**：`MockHookService.loadHooks` / `resetHooks` 与 `MockSystemToolSettingsService.loadSettings` / `resetSettings` 都是契约方法的纯别名，且无任何调用方，已删除 |

**关键结论：`tauri-only` 方向的不对称是 0 处**——不存在"桌面版有、浏览器版没有"的方法。这正是 §一 风险条最担心的方向，实测不存在。

### 9.3 本批的验证方式（可复用的做法）

- 差异清单由**独立于被测测试的脚本**（TS AST 解析）跑出，避免"拿被测对象验证被测对象"。
- 新测试含 3 个"守卫的守卫"用例：布局变化时大声失败、解析退化时大声失败、**对合成的不对称必须报错**（证明断言真的能失败）。
- 另做了一次**变异验证**：临时往 `MockHookService` 加一个 mock-only 方法，确认测试报出 `HookService: mock-only surface temporaryMutationProbe`，随后按显式路径还原（未用 `git checkout -- .`）。
- 全量 vitest 中曾出现 1 次 `AppShell.settingsTabs` 失败，隔离后 26/26 通过、重跑全量 269 文件 / 2302 用例全绿——属已记录的并发抖动，非回归。

### 9.4 第 2 批（补"真漏"）不是空的——找到并修好 1 处真实漂移

起草 §9.2 时以为第 2 批无事可做。第 3 批（行为等价）开工后，新守卫立刻抓到一处**真实漂移**：

| 项 | 内容 |
|---|---|
| 症状 | `MockMemoryStore.listOrganizerHistory()` 用 `cloneMemoryOrganizerRunSummary()` 克隆 `MemoryOrganizerRunDetail`，而该函数是 `{ ...run, … }` 展开——于是 Mock 的 history "summary" 仍带着 detail 独有的 `settings` / `reviewNotes` / `rejectionBuckets` / `decisions`（**28 键**），而 Tauri 路线经 `mapMemoryOrganizerHistorySnapshotIpc` 只返回 24 个 `MemoryOrganizerRunSummary` 字段 |
| 为什么 TS 不报错 | `MemoryOrganizerRunDetail extends MemoryOrganizerRunSummary`，detail 结构上可赋给 summary，展开也就"合法" |
| 真实后果 | 任何读 `history.runs[i].decisions` 的消费者**在浏览器版能跑、在桌面版拿到 `undefined`** |
| 修复 | 新增 `projectMemoryOrganizerRunSummary(detail)`（`domain/memoryOrganizer/primitives.ts`），**逐字段显式列出** 24 个 summary 字段，`listOrganizerHistory` 改用它 |

**为什么是"逐字段列出"而不是"展开后删掉 4 个 detail 键"**：后者**失败不安全**——将来 detail 再加一个独有字段会再次静默泄漏；逐字段列出则相反：将来 summary 新增字段若忘了补，会被 `memoryOrganizerHistorySnapshotValidationError` 当场拒绝。

**验证**：修复后 20/20 通过；再把调用点临时改回 `{ ...run }`，确认恰好那 2 个断言失败并打印出 `decisions` / `settings` 两个多余键——证明这是**真的回归守卫**，不是恒真断言。

> 这一处正是 #17 存在的意义：**它不是靠人工 review 发现的，是新守卫第一次运行就抓到的。**

### 9.5 第 3 批落地范围与第 4 批的处置

**第 3 批（方法级行为等价）已完成**，新增 `src/services/contractRoundTripParity.test.ts`（**20 个用例**），覆盖 **4 个契约**：

| 契约 | 覆盖内容 |
|---|---|
| `SkillLibraryService` | `load()` 快照 + `loadPreview()`；fixture 快照与全部 preview 的往返；mock/tauri 的 `sortedKeys` 对照 |
| `MemoryOrganizerService` | settings + 两个 run detail 的往返；history 投影往返与键对照；嵌套 `settings`/`tokenUsage`/`actionCounts`/`decisions[0]`/`sources[0]`/`target`/`targetDraft` 的键对照 |
| `CronTaskService` | 三种 action（bash/http/prompt，含 http headers）的快照往返；**按 id 逐条**对照（Mock store 按 `updatedAt` 倒序、fixture 按命令序，按下标比会假失败） |
| `McpHubService` | 其 fixture 是 `McpHubCatalogState` 而非浏览结果，故往返从 Mock 的 `browse()` 返回值出发，再用 categories/entries/revision 与 fixture 锚定；安装结果的往返 |

**一处必须记录的形态事实**：这 4 个命令的 IPC 载荷是 **camelCase**，不是 snake_case。`health_check` 的 snake_case 是**例外而不是通例**——起草本批时按"raw IPC 就是 snake_case"的直觉写过一版，会让每个 mapper 都失败。

**第 4 批（跨 Rust 等价）按 §一 的建议处置：接受为已记录的缺口，不做。** 理由（§一 已写）：Rust 侧校验/分页无法在 vitest 里对照，而"两边各测一遍"不叫 parity；除非有具体漂移事故驱动，否则不值得上 e2e。

**#17 现状**：第 1–3 批完成，第 4 批为**有意接受的缺口**。因此 #17 的总体状态仍是"**部分**"——但剩余部分已不是"没人做"，而是"**已判定不做并写明理由**"。

---

## 十、#1 第 1 批：19 个处理器归类清单（已产出，待拍板）

按 §二 第 1 批的要求"**先出清单再动手**"，对 `src/app/AppShell.tsx` 做了逐处引用关系的实测归类。**尚未改动任何代码。**

### 10.1 先更正 §二 的一处关键数字（会改变结论）

| # | §二 的说法 | 实测 | 说明 |
|---|---|---|---|
| 1 | `AppShell.tsx` **988** 行 | **987** 行 | 988 是"按 `\n` 切分含末尾换行"的计数；内容行 987（913 非空 + 74 空行） |
| 2 | 处理器块 **约 597 行** | **370 行** | **高估 227 行（61%）**。597 疑似是**全部 hook 体**之和（19 个 `useCallback` 370 + 9 个 `useEffect` 137 + 4 个 `useMemo` 46 + 16 个 `useState` 17 + 7 个 `useRef` 7 = **577**），而不是处理器 |
| 3 | 19 个 `useCallback` | **19 个，确认** | 行号 201/237/298/314/329/335/405/465/493/517/553/591/615/658/671/720/765/811/826 |

### 10.2 七个聚类（成员与行数）

| 聚类 | 成员（行范围） | 行数 | 共享的 state / ref |
|---|---|---|---|
| **W** 工作区目录生命周期 | applyWorkspaceCatalog 405–433、addWorkspace 465–491、refreshWorkspaces 493–515、selectWorkspace 517–551、removeWorkspace 553–589 | 151 | `workspaceOperationRef`(102) 只被这 4 个 mutator 触碰；`catalogRequestEpoch`(97)；4 处几乎相同的三段式守卫 |
| **R** 外壳路由与取消 | changeSettingsSection 201–225、openProviderSettings 237–240、locateHistorySegment 658–663、navigateToView 765–778、toggleHeaderSearch 811–814 | 53 | `setActiveView`/`setSettingsSection`——**但状态不能搬**（JSX 在 871/909/916/926/929–931/942/957/970/972/979 读 `activeView`），只能做门面 |
| **S** 跨屏适配缝 | openGitChangeInFiles 298–303、updateComposerDraft 314–327、isCurrentChatScope 329–332、reportChatContextError 335–337 | 27 | **⚠ 这是"方便归类"而非实测内聚**：四者之间**无共享 state、无共享 ref、无调用边**，各自只有一个消费者 |
| **C** 会话引导/首条消息 | startPendingConversation 591–611、submitPendingConversation 615–654 | 61 | `pendingNewConversationPathRef`、`activeWorkspacePathRef`、会话目录命令、`chatRuntime.setScope` |
| **X** 聊天上下文压缩 | compactChatContext 720–737 | 18 | 无调用边、无共享 ref；但与 effect E8 共享 idle 门控 state |
| **P** 流水线创建 | createPipelineFromPrompt 671–718 | 48 | 依赖 `applyWorkspaceCatalog`(691) 与 `catalogRequestEpoch` → **不可先于 W** |
| **N** 通知聚合 | onDismissNotification 826–837（含 `notification` 常量 816–825） | 12 | 叶子节点，风险最低 |

合计 5+5+4+2+1+1+1 = **19 个处理器 / 370 行**，与实测一致。

**关键实测事实**：内部调用图只有 **10 条边 / 19 个节点**，`applyWorkspaceCatalog` 是唯一枢纽（6 条入边），**其余 17 个处理器互不调用**。所以这里的"内聚"体现在**共享 ref 与共享 hook 句柄**，不是处理器之间的调用——§二 说"按调用关系分组"只对 W 成立。

### 10.3 跨聚类项（§二 预警过的"上次的阻塞点"）

| 符号 | 跨度 | 处理 |
|---|---|---|
| `pendingConversationSubmissionsRef`(103) | **W ↔ C**：`applyWorkspaceCatalog` 425 有 1 处 `clear()`，`submitPendingConversation` 内 4 处 | **正是上次报告的那个阻塞点**，任何一侧都不能私有，必须注入 |
| `activeWorkspacePathRef`(98) | S/C/X/P/W 共 13 处 + 4 处外部 hook 入参 | 沿用仓库既有做法："外壳持有 ref、注入给 hook"（`usePipelineState.ts:36` 等 5 处先例） |
| `catalogRequestEpoch`(97) | W ↔ P | 注入 |
| `setChatStreamingError`(91)、`activeConversationIdRef`(99) | 多聚类 + hook 入参 | **留在外壳**（`useChatContextState.ts:17–19` 有注释说明为何刻意单一） |

### 10.4 批次顺序（按实测扇出从小到大）

**N → X → S → C → R → P → W**（P 绝不可先于 W）。风险从纯叶子（N/X/S）经 ref 注入阻塞点（C）与宽入参门面（R）升到枢纽 W（412–428 对 6 个 hook 扇出 9 个方法）。

受影响的 effect：E6(435–452) 属于 W；E7(454–456) 与 W 的 419 写同一个 ref（可能变冗余）；E8(739–753) 与 X 共享 idle 门控；**E9(780–809) 调用 `navigateToView`(796) 且依赖数组(809)里写了它**——R 搬走它会让 E9 重新触发。

### 10.5 诚实的算术结论：**<500 行靠"只搬处理器"达不到**

- 7 批全部搬完净减 **398 行** → 987 − 398 ≈ **589**（剪掉多余 import 后约 **575**）
- **达不到 <500。** 要达标必须进第 2 阶段：把 9 个 effect + 4 个 `useMemo` + 残余 state 也搬走（`statusText` 9、`rightSidebarState` 25、`activeConversation` 6、E1–E5/E8/E9 约 116 行）→ 再减 120–130 → 落在 **约 450–470**

**给拍板的结论**：§二 的"归类并搬走 19 个处理器"是**必要但不充分**的；若坚持 <500 目标，需要把 effect/memo 也纳入范围（即 §二 的 4–5 批要扩到 6–7 批）。

### 10.6 尚未确定（如实列出，未猜）

1. 597 这个数字的**出处**无法还原（只能证明是 370 与 577 之间的某个口径）。
2. `useGitScreenState` 能否在 render 期间调用 `onShowInFiles`（只读了它 754 行中的前 70 行）——影响"hook 必须在第 305 行之前"这条约束的严格程度。
3. W 接管 ref 写入(419) 之后 E7(455) 是否变成死代码（两者的取值来源可能逐次渲染不同，未验证）。
4. R 里三处重复的取消策略差异（`changeSettingsSection` 只取消将离开的 section，`navigateToView` 取消全部 6 个）是否是有意为之——**统一它们属于行为变化**，需单独确认。
5. 组合根的门面开销（约 40 行）是估计值，非实测。
6. 测试覆盖情况未考察。

### 10.7 落地时的两处修正（开工后补充）

**（1）聚类 S 不应作为一个单元抽走。** §10.2 已经标注 S 是"方便归类而非实测内聚"——四个成员之间**无共享 state、无共享 ref、无调用边**，各自只有一个消费者。把这样的四件事抽进同一个 hook，得到的是一个**名字说不出它做什么**的抽象（假内聚），后续维护者无法判断什么该往里加。因此：

- **不抽 S**。`openGitChangeInFiles`/`updateComposerDraft`/`isCurrentChatScope`/`reportChatContextError` 要么各自归到真正的归属方（例如随 C 或随其唯一消费者所在的 hook 一起走），要么**留在外壳**。
- 对批次计划的影响：**7 个聚类实际是 6 个抽取批次**（N、X、C、R、P、W）+ 第 2 阶段的 effect/memo。§10.4 的顺序里跳过 S 即可，其余顺序不变（P 仍不可先于 W）。

**（2）X 不是纯叶子。** §10.2 记了 X"无调用边、无共享 ref"，但同表与 §10.4 又记了它与 **effect E8(739–753) 共享 idle 门控 state**。这意味着 X 那一批**必须把 E8 一起搬走**（或把 idle 门控注入），否则会留下一个跨模块的隐式耦合。所以真正"零耦合的叶子"只有 **N**——这也是 N 作为第 1 批的理由，它的价值在于**确立抽取模式与模块约定**，而不是行数收益（仅 12 行）。

**（3）第 1 批已开工**：N（`onDismissNotification` 826–837 + `notification` 常量 816–825）抽入独立 hook 模块，行为保持不变，按 §七 跑 4 道守卫 + tsc + 全量 vitest。

### 10.8 第 1 批实测：**抽取的净减行数远小于"搬走的行数"**（会动摇 §10.5 的算术）

第 1 批（N，最小聚类）完成后实测：`AppShell.tsx` 内容行 **913 → 907**，即**净减仅 6 行**。

- `git diff --stat` 是 `+16 / −22`：搬走的是 `notification` 链 + `onDismissNotification` 共约 22 行，而新增的是**注入调用点**（13 个属性各一行 + 包裹）约 16 行。
- 也就是说：**注入点几乎吃掉了搬走的代码**。抽取并没有"消掉"行数，而是把行数**从外壳移到了新模块**（新模块 86 行，其中约 60 行是 `ShellNotificationStateInput` 的类型声明与解构）。
- **这对 §10.5 的算术是坏消息**：那里假设"7 批搬完净减 398 行 → 987−398 ≈ 589"，但按本批的比例，**净减 ≈ 搬走行数 − 注入属性数**。N 是最小聚类（12 行 / 13 个属性），是**最坏情况**；大聚类（如 W 的 151 行）应该好得多，但**总体净减几乎肯定低于 398**。
- **尚未定论**：只有一个数据点，且是最坏的那个。**再测 1–2 个批次（尤其是 W 或 C）后再回来修正 §10.5 与 D4 的 <500 目标**，不要现在就拿 N 的比例外推。若届时确认 <500 达不到，应如实告知并重新拍板，而不是继续按旧目标排批次。

**（4）第 2 个数据点（#8 批次 A，`useAppSettingsState`）：426 → 298 行，净减 128 行。**

- 这是**另一个形状**的抽取（feature hook 内部拆分，不是 AppShell 聚类），注入面只有 **5 个属性**（`controller` / `activeRef` / `requestEpoch` / `t` / `setFeedback`），而搬走 128 行 → 比例约 **25:1**，与 N 的 **12:13**（≈0.9:1）相差一个数量级。
- **结论：净减行数由"搬走的行数 ÷ 注入属性数"决定，而这个比值在不同形状下差异极大**，所以**不能用 N 外推 AppShell**。§10.5 的 398 行既不是必然达不到，也不是可以照抄的预期值。
- **对 AppShell 仍然只有一个数据点（N = −6）**，且那是最坏情况。真正需要的是 **W 或 C** 这样的聚类，它们注入的属性数（§10.3 的跨聚类符号表）决定成败——**在测到它们之前，<500 目标保持"未验证"，不要因为批次 A 的 128 行就乐观起来。**
- 批次 A 的正面产出与行数无关且已确立：新模块 `useAppUpdateState.ts`（255 行）带 `Input`/`State` 两个接口与顶部"为什么缝在这里"的文档注释；**既有的 6 个直接测试零修改通过**（`git diff` 对该测试文件为空），且搬移块经 `git show HEAD:` 逐块比对为逐字连续拷贝（唯一差异是新增的 `export`）；父 hook 的 `return` 字面量逐字节不变——**刻意不用展开语法**，因为子 hook 还返回 `cancelUpdateWork` / `clearUpdateSnapshot`，展开会把它们泄漏进 `AppSettingsState` 这个公开形状。

**（5）第 3 个数据点（#1 批次 2，聚类 X）：907 → 883 行，净减 24 行。**

- 先更正一处：§10.2 记 X 是 **1 个处理器 / 18 行**（`compactChatContext` 720–737），**不是"18 个处理器"**。19 个处理器的分解是 5 W + 5 R + 4 S + 2 C + **1 X** + 1 P + 1 N。开工简报曾把 X 说成 18 个处理器，由执行方按源码更正。
- X 搬走 34 行、注入 9 个属性 → 净减 24 行，符合"净减 ≈ 搬走行数 − 注入属性数"。
- X 的实质不是"压缩上下文"，而是**"只能在会话空闲时启动的两个操作"**：排队回合的排空（原 effect E8）与上下文压缩。**E8 被搬进了模块**而不是把门控注入，理由是实测出的：两个门控**故意不是同一个谓词**——压缩在 `chatContextStateBlocksInteraction(state)` 为真时**允许**执行（并标记为 `'automatic'`，而这正是压缩要清除的状态），而 E8 在同一状态下**拒绝**排空。所以注入一个布尔量会**改变行为**，注入两个则只是把耦合写进 props 而已。注入还会改变 effect 时序：派生的门控会进入 E8 的依赖数组，而 `chatContextScreen.state` 每次压缩更新都会重新克隆。搬移在结构上是免费的：hook 落在原 `compactChatContext` 声明处，内部顺序不变，effect 注册位置不变，E8 的函数体与依赖数组与 HEAD 逐字节一致（逐行比对 34/34 行）。

**（6）第 4 个数据点（#1 批次 3，聚类 W，最大聚类）：883 → 751 行，净减 132 行。**

- W 搬走 165 行、注入 33 个属性（24 个注入属性 + 6 行解构 + 包裹 + 1 行 import）→ 净减 132 行。模型预测 −138，实际 −132，差额是**刻意保留的多行解构**（可读性；压成一行即 −138）。
- W 的实质不是"互相调用的处理器"，而是**一个协议 + 四个调用方**：`applyWorkspaceCatalog` 是中枢，add/refresh/select/remove 只是同一协议的四种拼法（占住在途槽位 → 递增 `catalogRequestEpoch` → 标记 mutation → 调服务 → 仅当 epoch 仍成立才 apply → 仅当 epoch 仍成立才在 `finally` 释放槽位）。模块owns 该协议 + effect E6 + `workspaceOperationRef`（grep 证实全外壳只有那 4 个回调碰它）。
- 缝是**读取顺序**逼出来的，不是口味：`workspaceCatalog` 供 `activeWorkspace` useMemo（L105）使用、`workspaceLoading`/`workspaceMutation` 供两个 disabled 标志（293/294）使用，**都在 hook 调用点之前**，所以这些 state 必须留在外壳、只注入 setter。
- **W↔C 耦合按 §10.3 处理**：`pendingConversationSubmissionsRef` 由外壳持有并注入。apply 目录时必须丢弃在途的首条消息提交（否则针对旧工作区发起的那条会落到新工作区），而 C 的 `submitPendingConversation` 需要同一个 ref 去重——两边都不能私有化，否则另一边得通过返回形状反向索取。C 抽取时外壳把同一个 ref 注入两者。**P 未被触碰且未被阻塞**：它消费 W 返回的 `applyWorkspaceCatalog` 与同一个 `catalogRequestEpoch` 对象。
- 执行方自查并更正了自己初稿的一处错误：`removeWorkspace` 的 `kind === 'default'` 守卫**在当前 UI 下不可达**（`Sidebar.tsx:216` 仅在 `kind !== 'default'` 时渲染删除按钮），初稿注释写反了，被失败的测试抓出来。该分支因此无法由 AppShell 测试覆盖。

**（7）结论（本条触发 §10.8(1) 要求"如实告知并重新拍板"的条件）：按聚类抽取，<500 达不到。**

- 实测模型：**净减 ≈ 搬走行数 − 注入调用点行数**，其中调用点约 = 1 行/注入属性 + 2 行包裹。四个数据点：

  | 批次 | 搬走 / 注入 | 净减 |
  |---|---|---|
  | N（最小聚类） | 22 / 13 | **−6** |
  | X | 34 / 9 | **−24** |
  | W（最大聚类，151 行） | 165 / 33 | **−132** |
  | #8 批次 A（另一种形状） | 128 / 5 | −128 |

- `AppShell.tsx` 现已 **913 → 751 行**（三批共 −162，全部与"搬走的行数"大致同阶，而不是消掉）。
- **最大的聚类 W 也只净减 132 行**，而剩余聚类（C、R、P）**都小于 W**。按同阶比例外推，全部搬完落在 **约 600–650 行**，**达不到 <500**。
- 因此 **§10.5 的"987 − 398 ≈ 589"** 既不成立（398 的假设过于乐观），D4 的"<500"目标也**不可达**——**这是需要负责人重新拍板的事**，已就此停下询问，不擅自改口径（与 #21/#10 的处理一致）。
- **拍板结果（D8）：接受约 600–650 行，放弃 <500；C、R、P 仍按原计划做完。** 注意这是"把目标改成可达值"，不是"放弃 #1"——三批已净减 162 行，且每批都独立通过 §七 全量验收。
- 另需注意：§10.5 的 987 与本节实测的 913/981 不同源（987 含空行或取的是更早的快照）。**以实测为准**：HEAD `728ab47` 时 `AppShell.tsx` 为 981 总行 / 907 内容行，三批后为 814 总行 / 751 内容行。

**本批的正面产出**（与行数无关，且是真实的）：抽取模式与模块约定已确立——hook 落在 `src/app/screens/`（与 11 个既有 `use*State.ts` 同级），新模块带 `use*State.ts` 命名、导出 `XxxInput`/`XxxState` 两个接口、并保留原有的依赖数组；文档注释写清了"字段顺序即优先级即行为"与"一次关闭要清空所有槽位"这两个隐式语义；测试用真实 zh-CN 字典取文案（避免改文案后断言变成空转），并从 banner 自身而非 document 读取文本（因为同样的文案也渲染在失败的屏幕里）。

---

## 十一、#21 开工前的实测复核：§四 需要 5 处更正

按 §四 开工前对 6 处查询逐条复核（读源码 + 全表名扫描），**6 处的行号全部正确**，但对它们的**定性有 5 处不准确**，直接影响工作量与风险。

### 11.1 §四 的 5 处更正

| # | §四 的说法 | 实测 | 影响 |
|---|---|---|---|
| 1 | 6 处都是"无界列表查询" | **`cron_run/store_ops.rs:351` 不是**：它按 `id`（**主键**，`014_cron_run_history.sql:24`）过滤并 `.next()` 取一行 → ≤1 行。加 `LIMIT 1` 只是防御性，**无实际收益** | 6 处 → 实际 **5 处**待处理 |
| 2 | 需要检查"缺 `ORDER BY` 会让 LIMIT 取任意子集" | **6 处全都已有确定性 `ORDER BY`** | 这个风险**不存在**（我上一轮的多虑） |
| 3 | `ledger/store_tail_ops.rs:275` 是"标量聚合，不需改" | 它**不是 SQL 聚合**，而是 `SELECT started_at, ended_at … WHERE pipeline_id` 后在 **Rust 循环里归约** → 该表的**第二次全表扫描** | 结论（不需要 LIMIT）不变，但"是聚合"的说法是错的 |
| 4 | 6 处都需处理 | **`ledger/store_tail_ops.rs:323` 不对 UI 暴露**（内部，供 lifecycle 播种用） | UI 提示只对**面向 UI 的 3 处**有意义 |
| 5 | （未提及） | `claw_hub/store_tail.rs:164-165`（`clawhub_detail_content`，`ORDER BY entry_id ASC`，无界）**是审计遗漏的第 7 处** | 是否纳入范围需定 |

### 11.1b 补充实测：site 2 与 site 4 的形状（为后续批次预先核实）

| 项 | site 2（`cron_run`） | site 4（`execution_coordination_message`） |
|---|---|---|
| 查询 | `store_ops.rs:232-237`，`WHERE (?1 IS NULL OR task_id = ?1) AND (?2 IS NULL OR status = ?2)` | `store.rs:414-420`，`WHERE workspace_path_key = ?1` |
| 排序 | `ORDER BY completed_at DESC, id DESC` —— **方向正确**，无需反转 | `ORDER BY sort_order ASC` —— **方向是 ASC** |
| 信封 | `CronRunSnapshotDto { history_revision, capabilities, filter, runs }`（`store_ops.rs:245-250`），加字段很直接 | 有 `revision` 早退分支（`store.rs:408-410`：无 revision 直接 `Ok(None)`） |
| 既有"界" | 无 | **已有 `MAX_MESSAGE_BUS_MESSAGES`**（`domain/messageBus.ts:178/207` 校验 `messages.length`）——与 site 1 的 `MAX_ENTRIES` 同型：**超限即报错，而不是截断** |
| 是否依赖"最后一条" | 未发现 | **未发现**：`domain/messageBus.ts` 里没有任何 `at(-1)`/末条不变量，只有长度上限校验 |

**两点结论**：
1. **site 2 是最简单的一处**（DESC 已正确 + 信封简单），适合作为第二个批次。
2. **site 4 的 ASC 方向此前只被复核报告当作"唯一性问题"，没被当作"方向问题"**。它对 UI 的产品语义是"保留最新 N 条"（消息列表），所以 ASC 直接加界会保留**最旧**的 N 条——与 site 5/6 同类，需要 `DESC LIMIT n` 再反转。好在它**没有**任何依赖末条的不变量，因此方向选择不会触发校验错误，只影响用户看到哪一段——**这一点需要在动手前确认产品语义**（见 §11.6）。

### 11.2 两个"天真加 LIMIT 会出事"的高风险点

1. **site 5（`ledger/store.rs:511`）方向错了**：该查询是 `ORDER BY started_at ASC, id ASC`，而"保留最新 N 条"需要 **DESC**。更要紧的是：这些条目喂给 `pipeline_summary_from_detail`（`ledger/store_tail_ops.rs:362-378`），它取 `detail.entries.last()` 作为 `last_stage_id`/`last_model`/`last_outcome`，而前端校验器（`domain/pipeline.ts:271-288`）**断言 `detail.entries.at(-1)` 同时等于 `summary.lastStageId` 与 `lifecycle.activeStageId`**。**用 ASC LIMIT 砍掉最新条目 → 前端直接 `VALIDATION_ERROR`。**

   > **本节已逐条独立复核（对 HEAD 读取源码，不依赖复核报告）**，且实测比报告更严：`domain/pipeline.ts` 里被 ASC 截断打破的不变量有**三条**——L276 `summary.lastStageId === entries.at(-1).stageId`、L277 `summary.entryCount === entries.length`、L285 `lifecycle.activeStageId === entries.at(-1).stageId`；另外 L291 还要求"phase 为 `rejected` 时最新条目的 outcome 必须是 `rejected`"。**结论**：site 5 必须 `ORDER BY … DESC LIMIT n` 再反转，且 `entryCount` 要等于**返回条数**（与 site 1 的 `total` 同一模式），不能填真实总数。
2. **site 6（`ledger/store_tail_ops.rs:323`）改错会留下持久污染**：`derive_seed_lifecycle` 用 `entries.last()` 选 phase/active_stage_id（`ledger/store_tail.rs:321`），而结果**在首次访问时被持久化**进 `pipeline_lifecycle`（`store_tail.rs:251`、`store.rs:591`）——播种错了是**durable 的**，不是一次性的。若要加界必须 `ORDER BY … DESC LIMIT n` 再反转，或改用子查询。

### 11.3 site 1 的特殊性：它**已经有界**，只是"界"的形式是报错

- `claw_hub/store.rs:50` 有 `MAX_ENTRIES = 100`，在 `store_tail.rs:159` / `store_tail_ops.rs:97` 检查 → 这是**读完全表之后拒绝**，不是截断。**任何新的截断上限必须 < 100，否则该分支变成死代码。**
- `has_more` / `next_cursor` **字段已存在**（`ClawHubBrowseResultDto`），但在 **4 处被钉死为 false**：Rust 生产端 `store.rs:246-247`、Rust 校验端 `store_tail_ops.rs:113-115`（**会拒绝 true**）、TS 域类型是字面量类型 `hasMore: false; nextCursor: null`（`domain/clawHub.ts:151-152`）+ 校验器要求 false（`:684`）、TS mapper 在 `hasMore !== false` 时**抛 `IPC_ERROR`**（`clawHubMapper.ts:44-51`）。
- 另外 `pagination: "bounded-complete"`（`claw_hub/store_tail.rs:37`；`domain/clawHub.ts:76/99/221/237`）一旦真的截断就**变成谎话**，必须同步改。
- **⚠ 两处校验器把 `total` 定义成"本次返回的条数"而不是"目录总数"**，这是 §四 与本次复核初稿都**漏掉**的硬约束：
  - Rust：`store_tail_ops.rs:110-112` — `if result.total != result.entries.len() as i64` → 报 `total is inconsistent`
  - TS：`domain/clawHub.ts:681-682` — `value.total !== value.entries.length` → 同样报错

  因此 site 1 加界时**不能**把 `total` 改成真实目录大小（那样两个校验器都会拒绝，且要连带审查所有 `total` 消费方 = 范围外扩张）。正确做法是**保持 `total = entries.len()`**（截断时即 50），把 `has_more` 作为"被截断"的唯一信号。附带还需确认 `CLAW_HUB_MAX_ENTRIES`（`domain/clawHub.ts:667` 用它约束 entries 数组）≥ 新界值，否则 TS 校验器会拒绝自己产出的结果。

### 11.4 加字段的真实代价（可降到 0）

§四 没提这一点。给 3 个面向 UI 的类型各加一个必填字段：

- **Rust 只有 3 个构造点**（`cron_run/store_ops.rs:245`、`execution_coordination/store.rs:519`、`ledger/store.rs:525`）
- **TS 约 34 个构造点**（10 个 `CronRunSnapshot`、7 个 `MessageBusSnapshot`、11 个 `PipelineDetail`、6 个 `ClawHubBrowseResult`）
- **但这些 DTO 只 `Serialize`**（只有请求 DTO 才 `Deserialize`）→ Rust 侧标 `#[serde(default)]` + TS 侧声明为可选（`hasMore?: boolean`）可把破坏面**降到 0**

**先例**：仓库里"加界 + 可见提示"的现成做法是 Git diff 的 `truncated: bool`（`scm/mod.rs:260`，由 `git_ops_ops.rs:247-258` 置位），在 `WorkspaceGitView.tsx:1216-1224` 用 i18n `git.diff.truncatedTitle/Message` 渲染。（反例：`scm/git_ops.rs:545` 用 `MAX_HISTORY_COMMITS` 截断却只打日志——**静默截断在本仓库也存在**，不要照抄。）

### 11.5 界值、常量位置与测试现状

- **Rust 侧没有共享的 `MAX_PAGE_SIZE`**，也没有横切常量模块；惯例是**各 store 私有的 `const MAX_*`**（`claw_hub/store.rs:50`=100、`mcp_hub/store.rs:39`=100、`memory/store_tail.rs:142`=500、`memory_organizer/store.rs:24`=40、`skill_library/store.rs:25`=100）。只有 `conversation/store.rs:12` 与 `transcript/store.rs:12` 两处是 `const MAX_PAGE_SIZE: i64 = 50`。
- **建议界值 50**（与所有分页面一致，也与 `ledger/store.rs:476` 的字面量 `LIMIT 50` 一致），按惯例放各 store 私有常量。
- **没有任何测试或 fixture 为这 4 张表构造 >50 行**（已按表名全扫 + 读各 `store_tests.rs` 确认）。现存最大断言量：clawhub 6、cron_run 3、messages 2–3、`pipeline_ledger_entry` 4。
- 有 3 个"大集合"测试但**只做域校验、不碰 SQLite**：`domain/messageBus.test.ts:155`(65)、`:162`(501)、`domain/todo.test.ts:149`(201)——它们在 50 行截断下仍通过，但**若有人把 `MAX_MESSAGE_BUS_MESSAGES`/`MAX_TODO_ITEMS` 收紧到新界值就会挂**。
- `contractRoundTripParity.test.ts` 只对 SkillLibrary/MemoryOrganizer/CronTask/McpHub 断言键集合，**不含 ClawHub/CronRun/MessageBus/Pipeline** → 给这 4 个加字段不会撞上它。

### 11.6 因此 §四 的"1 批"与验收标准需要修正

- 真正面向 UI、需要"还有更多"提示的是 **3 处**（site 1 放宽 4 处钉死、site 2、site 4、site 5——其中 site 1 不需新字段）
- **site 3 无需改动**（主键有界）
- **site 6 建议单独处置**：它不对 UI 暴露，且改错会持久污染 `pipeline_lifecycle`；要么用 DESC 子查询安全加界，要么明确记录为"内部路径，不纳入本批"
- 因此 §四 验收标准的"**6 处查询都有上界**"应改为"**面向 UI 的 3 处有上界 + 有可见提示**"，并把 site 3/6 的处置写明
- 工作量从"1 批"上调：3 处 ×（Rust 界 + 标志 + DTO + mapper + 域类型 + 校验器 + UI 提示 + i18n + 测试），其中 site 1 还要协调 4 处钉死与 `pagination` 文案

### 11.7 site 1 实测：加界位置带来的**搜索回归**，以及界值定为 100 的理由

**这是 §四 与本次复核都没有预见的语义问题。** site 1 的 `browse` 不是普通分页：它是"**先读行，再过滤 + 排序**"。

- `store.rs:230` 先 `read_catalog_page` 取前 N 行（`ORDER BY sort_order ASC`）
- `store.rs:234-240` 才 `entry_matches_query` 过滤、`sort_entries` 排序
- 两者都**无法**下推到 SQL：`entry_matches_query`（`store_tail_ops.rs:388`）用的是自定义归一化 `normalize_query` + 跨 name/slug/publisher/summary/tags 的子串匹配；而默认排序 `relevance_rank`（`:403`）是 **0–5 的优先级级联**，不是普通 `ORDER BY`

**后果**：界值若取 50，则目录 >50 条时①只能搜到前 50 条里的匹配、②"下载量/最新"排序只在被截断的前缀内排序。而改动前 `MAX_ENTRIES=100` 只**拒绝** >100 的目录，**51–100 条的目录本来能完整搜索**——所以 50 是**真实回归**，不是"更紧的界"。

**决定（已确认）**：界值取 **100**，即与 `MAX_ENTRIES` 相等。

- 对今天能正常工作的目录（≤100 条）**行为完全不变**（过滤/排序覆盖全部条目）
- >100 条从"直接报错"变为"截断到 100 + `has_more=true` + 可见提示"——严格改善
- 内存仍然有界（任何目录最多物化 101 行）
- **代价（已在代码注释与测试中写明）**：两个阈值相等后，`read_catalog` 仍对 >100 的目录报错，因此**超出 browse 页的条目对 `load_detail`/`mutate` 也不可达**——browse 是唯一能优雅降级的路径
- 若将来目录真的超过 100 条且需要"过滤后再分页"，正确做法是把归一化匹配与 relevance 级联下推成 SQL（`CASE` 排序），那是一独立批次

**已实测通过**：`cargo test` **776 passed / 0 failed**、`cargo check --tests` 警告 **9**、vitest **270 文件 / 2326 用例全绿**、`pnpm build` 退出 0（4 道守卫 + tsc ×2 + vite）。

**实现要点**：新增 `read_catalog_page`（`store_tail.rs:189`）取 `MAX_BROWSE_ENTRIES + 1` 行判定 `has_more` 后截断，与 `read_catalog` 共用 `map_catalog_entry` 行映射器以保证两条路径投影一致；`read_catalog` 保持不设界供 detail/mutate 使用。`total` 保持 `= entries.len()`（见 §11.3 的硬约束）；`next_cursor` 恒为 `null` 且由两侧校验器强制（browse 入参没有 cursor 字段，全仓库无消费方）；`pagination` 由 `"bounded-complete"` 改为 `"bounded-truncated"`（Rust 1 处 + TS 4 处 + 1 处测试期望），`mcpHub` 的同名字段未受影响。

---

## 十二、已确认的产品决定

本节集中记录需要产品判断、已由负责人拍板的决定，避免后续批次重复询问或擅自改口径。

| # | 决定 | 影响范围 | 理由 |
|---|---|---|---|
| D1 | #21 一律采用"**上限 + 可见的"还有更多"提示**"，**暂不做翻页控件** | 全部 site | 不做游标/分页 UI，避免为一个尚无人反馈的问题引入交互复杂度 |
| D2 | #21 site 1（ClawHub 目录）界值取 **100**，即等于既有 `MAX_ENTRIES` | `claw_hub` | browse 是"先读行再过滤+排序"，界值小于 100 会把搜索/排序限制在目录前缀内 = 真实回归（详见 §11.7） |
| D3 | #21 site 4（execution_coordination 消息列表）截断后**保留最新 50 条** | `execution_coordination` | 消息列表的产品语义是"看最近的"；需 `ORDER BY sort_order DESC LIMIT n` 再反转（详见 §11.1b） |
| D4 | #1（`AppShell.tsx` 瘦身）范围是"**搬处理器 + effect/memo，真正做到 <500**" | `src/app/AppShell.tsx` | 只搬 19 个处理器只能到 ~589 行，达不到评审原定的 <500；因此接受批次从 4–5 扩到 6–7（详见 §十） |
| D5 | #17 第 4 批（跨 Rust 契约对称性）**接受该缺口并记录，不修** | `implementationParity` 体系 | 跨语言无法用 AST 断言，强行做会得到脆弱且易误报的守卫（详见 §9.5） |
| D6 | #10 走**路线 1**：不改加密逻辑，维持"已知边界"，但**补上用户可见的披露** | `keystore` / i18n / 设置界面 | 本机是 Windows，非 Windows 目标既不能编译也不能测试；"未经验证的加密代码"比"明确记录为已知边界"更危险（详见 §五）。**已实测确认：目前不存在任何此类提示**——i18n 里所有"密钥"字样都指 Provider 的 API key，没有一处说明 macOS/Linux 下主密钥保护强度低于 Windows |
| D7 | #8 范围：**只拆实测能拆的 3 个**（`useAppSettingsState`、`useSystemToolsState`、`useExecutionCoordinationState`）+ 2 个小批次；**其余 10 个明确不拆** | `src/features/**`、`src/app/screens/**` | 实测只有 3 个有真正可分离的子关注点；其余 10 个是互锁状态机，抽出去只是把耦合搬进 props 袋子（详见 §十四）。**不采用 §三 的 ≤300 行目标**，因为它点名的是最不该拆的两个 |
| D8 | **放弃 D4 的 <500 目标，接受 AppShell 落在约 600–650 行**；剩余聚类 C、R、P 仍按原计划做完 | `src/app/AppShell.tsx` | §10.8 的四个实测数据点证明按聚类抽取达不到 <500：净减 ≈ 搬走行数 − 注入属性数，最大的聚类 W（151 行 / 33 注入）也只净减 132，而 C、R、P 都小于 W。已按 §10.8(1) 的要求停下询问并拍板。**这是"目标改为可达值"，不是"放弃 #1"**——三批已净减 162 行，C/R/P 继续做 |

**仍待决定**：#8（13 个 >400 行的 hook 是否拆分）与 #10（非 Windows keystore 适配器，受"无法在非 Windows 上编译/测试"阻塞）。

---

## 十三、#21 剩余站点的实现规格（行号已实测，可直接照做）

site 1 已完成（见 §11.7）。以下三处的行号与语义均已对源码实测确认，**目的是让后续批次不必重新侦察**。共同要求：界值用各 store 私有的 `const MAX_*`（§11.5 的惯例），取 `limit + 1` 行判定 `has_more` 后截断；新字段在 Rust 侧标 `#[serde(default)]`、TS 侧声明为可选（§11.4：破坏面可降到 0）；可见提示照抄 site 1 与 Git diff `truncated` 的做法；i18n 两个 locale 都要加。

### 13.1 site 4 —— execution_coordination 消息列表（保留最新 50 条，D3 已拍板）

- **查询**：`execution_coordination/store.rs:414-420`，`WHERE workspace_path_key = ?1`、`ORDER BY sort_order ASC`。
- **⚠⚠ 千万不要在这个查询上加界（本节初稿在此处写错了，会丢数据）**：`store.rs:414-420` 位于 `load_message_state`（`store.rs:395`）**内部**，而它构造的 `MessageBusState` 是**被持久化的形状**，不是只读投影。发送路径 `store.rs:186-219` 是"**读全量 → 追加一条 → 整体写回**"：
  - `store.rs:194` `ensure_message_state` → `load_message_state`（`store.rs:353`）
  - `store.rs:210-212` `next.messages.push(message)`
  - `store.rs:214` `persist_message_state(&transaction, &workspace_key, &next)`

  所以一旦把该查询限到 50，在已有 >50 条消息的工作区里**发一条消息就会把更早的消息全部永久删除**——比 site 1 的搜索回归严重得多。**正确做法与 site 1 完全相同**：`load_message_state` **保持完全不设界**（它服务于变更与持久化），**另加一个只读的有界查询**专供快照/读取路径使用。参见 site 1 的 `read_catalog_page`（`git show 5f6cc82`）。
- **标志不能挂在 `MessageBusState` 上**（该结构会被持久化，派生值不该进去）→ 与 state 一并返回（元组或小 page 结构），或在新只读查询里算好再传入 `project_message_snapshot`。
- **改法（只在新只读查询里）**：`ORDER BY sort_order DESC, id DESC LIMIT <界值+1>`，在 Rust 侧**再反转回 ASC** 后交给消费方——消费方与 UI 的既有顺序语义是"旧→新"，不能改变。补 `, id DESC` 是因为复核指出 `sort_order` 只靠构造保证唯一（§11.1b）。
- **早退分支**：`store.rs:408-410` 在 `revision` 为 `None` 时直接 `Ok(None)`——它在 `load_message_state` 上，**整个函数不要动**；新只读路径要自己在"一条消息都没有"时把标志报成 false。
- **已确认无风险**：`domain/messageBus.ts` 里**没有**任何依赖"最后一条"的不变量（只有 `messages.length > MAX_MESSAGE_BUS_MESSAGES` 的长度校验，L178/207），所以反转+截断不会触发校验错误。注意该长度上限是**既有**的"超限即报错"式界（与 site 1 的 `MAX_ENTRIES` 同型）。
- **测试（本处的重点是防丢数据，不是防写反）**：
  1. **种子 >50 条消息后发送一条，断言没有任何既有消息丢失**（总行数 = 原数 + 1，且比"最新 50 条"更旧的那条仍在）——只断言"读取返回 50 条"的测试在有丢数据 bug 时**照样会通过**，所以这条才是关键。
  2. >50 条时读取返回 50 + 标志为真 + **最新那条仍在**（证明反转正确）；恰好 50 条时标志为假。
  3. 断言被丢弃的是"最旧"而非"最新"。

### 13.2 site 5 —— ledger Pipeline 明细（风险最高，必须 DESC + 反转）

- **查询**：`ledger/store.rs:511`，`WHERE e.pipeline_id = ?1 AND p.cwd_key = ?2`、`ORDER BY e.started_at ASC, e.id ASC`。过滤与排序**都在 SQL 里**，所以界值作用在匹配行上，取 50 是安全的（与 site 1 的情况**不同**，见 §11.7）。
- **改法**：`ORDER BY … DESC LIMIT <界值+1>` 后在 Rust 侧反转回 ASC。
- **三条前端不变量（实测，`domain/pipeline.ts`）**，截断后必须仍成立：
  - L276 `summary.lastStageId === detail.entries.at(-1).stageId`
  - L277 `summary.entryCount === detail.entries.length` → **`entryCount` 必须填"返回条数"（截断时即 50），不能填真实总数**（与 site 1 的 `total` 同一模式，§11.3）
  - L285 `lifecycle.activeStageId === detail.entries.at(-1).stageId`
  - 另有 L291：phase 为 `rejected` 时最新条目的 outcome 必须是 `rejected`
- **为什么必须反转**：`pipeline_summary_from_detail`（`ledger/store_tail_ops.rs:362-378`）用 `detail.entries.last()` 取 `last_stage_id`/`last_model`/`last_outcome`。ASC LIMIT 会把最新条目砍掉，于是 `last_entry` 变成中间某条 → 上述不变量破裂 → 前端 `VALIDATION_ERROR`。
- **实测确认：本处没有 site 4 那种丢数据风险**（已核对调用点）。`query_pipeline_detail`（`ledger/store.rs:485`）**是只读的**；它唯一的非测试调用点是 `store.rs:617`，位于 `mutate_pipeline_lifecycle` 内、且在 `persist_lifecycle_row`（`store.rs:613`）**提交之后**，只用于拼装响应。所以截断只影响**返回给前端的视图**，不会写回任何数据。
- **精确的破裂点**：`summary.lastStageId` 与 `detail.entries.at(-1).stageId` 都来自同一个（被截断的）`entries`，所以 **L276 仍会成立**；而 `lifecycle.activeStageId` 来自真正的最新状态 `next`（`store.rs:602-611`），因此**实际破裂的是 L285**（phase 为 `rejected` 时还会带上 L291）。修 bug 时不要只盯着 L276。
- **测试**：必须覆盖"最新条目在截断后仍是 `entries.last()`"、"`lifecycle.activeStageId` 等于 `entries.last().stageId`"与 `entryCount === entries.length`；仅断言条数是不够的。

### 13.3 site 6 —— `query_pipeline_entries`（内部路径，改错会持久污染）

- **查询**：`ledger/store_tail_ops.rs:316-336`，`WHERE e.pipeline_id = ?1 AND p.cwd_key = ?2`、`ORDER BY e.started_at ASC, e.id ASC`。它**不面向 UI**。
- **风险**：其调用方 `derive_seed_lifecycle`（`ledger/store_tail.rs:316-333`）用 `entries.last()` 选 phase 与 `active_stage_id`，而结果**在首次访问时被持久化**进 `pipeline_lifecycle`（`store_tail.rs:310` 的写入点）。**播种错了是 durable 的**，不是一次性的。
- **建议**：与 site 5 同样 `DESC LIMIT n` + 反转（保持 `entries.last()` 仍是最新条目）；若决定不动，就在本文件明确记为"内部路径，不纳入本批"，不要默默跳过。**测试必须证明播种出的 phase 与真实最新条目一致**。

### 13.4 不要重蹈 site 1 的覆辙

site 1 的教训（§11.7）：**先确认过滤与排序发生在 SQL 里还是取数之后**。若在取数之后（Rust/TS 侧再过滤或再排序），则界值会把"搜索/排序"限制在前缀内，界值就不能随便取小。site 4/5/6 三处实测都是**过滤与排序都在 SQL 里**，因此 50 安全；但每个批次开工时仍应**自己复核一遍**，不要因为本节写了就跳过。

---

## 十四、#8 实测复核：**只有 3 个能拆，10 个不该拆**

对 `src/` 下全部 `use*` 生产模块做了只读实测（26 个文件，逐处读源码统计构成与调用边）。**本节推翻 §三 的目标与方向**，结论是**否定的**：13 个 >400 行的 hook 里只有 3 个有真正可分离的子关注点。

### 14.1 13 个 >400 行 hook 的实测行数（`ReadAllLines` 计数，末尾换行不算一行）

| hook | 实测 | §三 写的 | 差 |
|---|---|---|---|
| `features/skills/useSkillLibraryState.ts` | **964** | 965 | +1 |
| `features/memory/useMemoryOrganizerState.ts` | **915** | 916 | +1 |
| `features/memory/useMemoryBrowserState.ts` | **790** | 791 | +1 |
| `features/mcp-management/useMcpServerState.ts` | **787** | 788 | +1 |
| `app/screens/useGitScreenState.ts` | **754** | 754 | — |
| `app/screens/useChatRuntimeState.ts` | **568** | 569 | +1 |
| `app/screens/useFilesScreenState.ts` | **500** | 500 | — |
| `features/clawhub/useClawHubState.ts` | **493** | 494 | +1 |
| `app/screens/useExecutionCoordinationState.ts` | **485** | 486 | +1 |
| `features/system-tools/useSystemToolsState.ts` | **435** | 436 | +1 |
| `app/screens/usePipelineState.ts` | **430** | 431 | +1 |
| `features/cron/useCronTaskState.ts` | **426** | 427 | +1 |
| `features/app-settings/useAppSettingsState.ts` | **426** | 427 | +1 |

**系统性成因**：§三 的 13 个行数**一律是"`\n` 计数 + 1"**——唯一两个**对得上**的（`useGitScreenState`、`useFilesScreenState`）恰好是仅有的两个**文件末尾没有换行**的 hook。一条规则解释了 13 处差异中的 11 处，且**不影响 >400 的集合**。这已是本仓库第三次踩"末尾换行算不算一行"（§10.1 的 987/988 同理）。

### 14.2 三个真能拆的（都**不是** §三 点名的目标）

| hook | 行数 | 可分离的部分 | 共享成本 | 直接测试 |
|---|---|---|---|---|
| `useAppSettingsState.ts` | 426 | **settings 半 / update 半**，两半之间**零调用边**（守卫断言各自只看自己的 token，L102/L165 vs L132/L254） | `activeRef` L46、`requestEpoch` L49、一个 controller L42–45、**`feedback` L73（唯一共享 state）** | **有**（256 行 `renderHook`） |
| `useSystemToolsState.ts` | 435 | **system-tools / hooks 两簇严格镜像**，零跨簇调用边 | 同上 + `viewResetVersion` L70；`SystemToolsController.cancelAll()` 会一起 bump 四个 epoch | **有**（192 行） |
| `useExecutionCoordinationState.ts` | 485 | **policy / bus / todos 三个子系统**，无共享 state、无共享 token、零调用边 | `workspacePathRef` L71 + 一个 controller L78–85；`cancelExecutionCoordinationWork` L365–392 是唯一的跨子系统原子操作 | **无 → 拆之前必须先补 hook 级测试** |

### 14.3 十个不该拆的（这是**否定结论**，不是失败）

每个都是一台互锁的状态机：枢纽成员（`applySnapshot` / `commitSnapshot` / `applyResult` / `runMutation` / `executeMutation` / `drainQueuedTurns`）会写"候选分组"的状态，且**单个 reset/cancel effect 横跨全部 ref 与 setter**。抽出去只会把耦合**搬进一个 props 袋子**，并不会消除它。

- `useSkillLibraryState`(964)：`retryActionsRef` 被 **9** 个成员共享、`snapshotRef` 被 13 个共享；reset effect L800–840 一个函数体碰全部 ref 与 setter。**§三 说它"状态高度集中、最适合子 hook 只接收注入"与事实相反。**
- `useMemoryOrganizerState`(915)：**27 个 `useState`（§三 写 10，低估 2.7 倍）**；`acquireMutation`/`releaseMutation`/`pendingRef` 构成**一把全局变更锁**，横跨五个 mutation。
- `useMemoryBrowserState`(790)：`projectedMemory` L201–206 同时读 `pageRef` 与 `detailRef`，被 `executeMutation` 与 `retryMutation` 调用 → browse/mutation 的"自然切法"不成立。
- `useMcpServerState`(787)：**L675–787 共 113 行是 7 个模块级纯函数**，不是 hook 体；`runCanonicalOperation` L263–350 是 8 个操作的共享主干。
- `useGitScreenState`(754)：remote 簇会调用 `silentlyRefreshGit`，后者读全部 4 个请求 ref。
- `useChatRuntimeState`(568)：生命周期簇与队列簇之间有 **7 条写边 + 1 条调用边**。另注意 {`setScope`, `resetForWorkspace`, `bumpTranscriptVersion`} 三者**零共享 state、零调用边**——**教科书式的假内聚**，与 §10.2 里 S 簇犯的是同一个错，**不要照着拆**。
- `useFilesScreenState`(500)：tree 与 document 两半互相写对方状态，需要穿 11 个值。**但有一个诚实的缝**：`workspaceDocumentDrafts` L63–65 被**六处**写入且彼此无调用边 → 抽 `useWorkspaceDocumentDrafts`（约 30–40 行）是真的，还能顺带消除三份重复的 prune 实现。
- `useClawHubState`(493)：`applyResult` 写遍了其它分组的 state。唯一纯缝：`buildMutationInput` L221–244 → `domain/clawHub.ts`。
- `usePipelineState`(430)：`selectedPipelineIdRef` 被 18 个回调中的 12 个读；其创建簇的 ref 被外壳**同步**读取（`AppShell.tsx:466/494/524/557`）。
- `useCronTaskState`(426)：`commitSnapshot` L58–85 **同时**是加载与变更的提交路径，**而且它自己还会改变更状态**（prune `retryInputsRef`、调 `setTargetOperations`）。

### 14.4 建议（与 §三 的顺序相反）

**3 个实质批次 + 2 个小批次 = 5 批**，且**先做这三个最小的**（缝最干净，其中两个已有直接测试）：

1. `useAppSettingsState` → 抽 update 半（风险最低，直接测试已分别覆盖两半）
2. `useSystemToolsState` → 两个镜像子 hook + 约 90 行门面（保留 `feedback`、`viewResetVersion`、cancel/effect）
3. `useExecutionCoordinationState` → 三个子 hook + 协调器（**先补 hook 级测试**，目前只有 `AppShell.settingsTabs.test.tsx` L1044–1384 的间接覆盖）
4. （小）`useFilesScreenState` 的 drafts Map
5. （小）`useClawHubState` 的 `buildMutationInput` → domain

**更诚实的替代方案**：这 13 个 hook 里"最便宜的真实行数削减"其实是**把更多推导/校验推进 `src/domain/*` 与 `src/shared/*` 纯模块**（MCP 已有 113 行模块级、cron 37、memory browser 24、app settings 22 就是这个做法）。子 hook 抽取只在上述 3 个里划算。

### 14.5 跨模块耦合图（决定抽取成本的真变量）

| 共享值 | 归属 | 消费方 |
|---|---|---|
| `activeWorkspacePathRef` | **外壳**（`AppShell.tsx:98`） | 5 个 hook：`useConversationCatalogState` L114、`usePipelineState` L124、`useFilesScreenState` L270、`useGitScreenState` L310、`useChatRuntimeState` L357 |
| `setChatStreamingError` | 外壳（`AppShell.tsx:91`） | **两个兄弟 hook**：`useChatContextState`（经 L335–337/L343）与 `useChatRuntimeState`（L362） |
| `clawHubState.libraryMutationVersion` | 兄弟 hook | `useSkillLibraryState` 第 4 个参数（`useSkillsScreenState.ts:53`） |
| `browserState.refresh` | 兄弟 hook | `useMemoryOrganizerState` 的 `onCanonicalMutation`（`MemoryScreen.tsx:39`） |
| `cronTaskState.reconcileSnapshot` | `useCronTaskState` | `useCronRunState` 回调（`AppShell.tsx:145`） |

**关键相关性**：调用方耦合**最轻**的两个（`useSystemToolsState`、`useAppSettingsState`，入参只有两个 service + 一个 bool）恰好就是**可拆**的三个中的两个；而耦合**最重**的两个（`useGitScreenState`、`usePipelineState`）恰恰拆不动。**"能不能拆"与"调用方耦合有多重"高度相关**，这比行数更能预测抽取成本。

### 14.6 无法确定 / 如实列出

- **运行时覆盖率**：本轮是**静态读测试体**得出的"直接/间接"，不是插桩实测；若干标为"有直接测试"的 hook 仍有未覆盖分支（如 `useChatRuntimeState` 的 `removeQueuedTurn` 与 8 个错误分支全无测试）。
- `useChatRuntimeState.ts:187` 的依赖数组列了从未在函数体调用的 `context.followScope`，却漏了 L131 调用的 `context.reset`；`usePipelineState.ts:408` 结尾有个多余的 `;;`——**两处疑似缺陷，本轮未改**。
- `useSystemToolsState` L69 与 `useAppSettingsState` L73 共用同一个 `feedback` 槽位是否是有意设计（它是这两个文件里唯一挡住干净切分的值）。
- `useExecutionCoordinationState` 的单个 controller 能否按子系统收窄，取决于 `ExecutionCoordinationController.ts` 的 workspace-scope 断言（本轮只读了 hook）。

---

## 十五、实施结果记录（5 项全部落地）

**结论：§六 列出的 5 个未完成项已全部实施完毕。** 每批都独立跑过 §七 的完整验收（4 道守卫 + 两个 tsc + vite + 全量 vitest；改 Rust 时另加 `cargo test` 与 `cargo check --tests` 警告数 = 9）。

### 15.1 逐项状态与提交

| 项 | 状态 | 提交 | 关键实测 |
|---|---|---|---|
| #17 契约对称性 | **完成（按范围）** | 见 §九 | 第 1–3 批完成；第 4 批为**有意接受的缺口**，已在 §九 写明理由 |
| #1 AppShell 瘦身 | **完成** | `2d1c0ba`(N)、`1928994`(X+W)、`6691fe1`(C+R+P) | 内容行 **913 → 629**（−284）；6 个聚类全搬，S 按 §10.7 判定为假内聚**不搬** |
| #8 hook 拆分 | **完成** | `728ab47`(A)、`c28769f`(B)、`d348126`(C)、批次 4+5 见下文 | 3 个可拆 hook + 2 个小批次，全部完成；其余 10 个按 D7 明确不拆 |
| #21 查询加界 | **完成** | `5f6cc82`(site 1)、`e618472`(site 2)、`31c600b`(site 4)、`abad744`(site 5+6) | 5 处全部加界并带用户可见提示；site 3 经 §11.1 实测**不是**无界查询，无需处理 |
| #10 非 Windows 适配器 | **完成（路线 1）** | `271c19a` | 按 D6 只补用户可见披露，不改加密逻辑 |

### 15.2 #1 的实测模型（六批全部数据点）

**净减 ≈ 搬走行数 −（注入属性数 + 返回成员数 + 3）**，其中"返回成员数"这一项是 R 与 P 逼出来的修正：因为禁止展开语法，每个返回成员都要占一行解构。

| 聚类 | 搬走 / 注入 | 净减 |
|---|---|---|
| N | 22 / 13 | −6 |
| X | 34 / 9 | −24 |
| W（最大） | 165 / 33 | −132 |
| C | 62 / 16 | −47 |
| R | 55 / 19 | −35 |
| P | 54 / 13 | −40 |

**D4 的 <500 已按 D8 重新拍板为"约 600–650"，实测落点 629**，与四个数据点当时的预测一致。

### 15.3 抽取过程中被代码推翻的文档判断（值得记下来）

- **§10.4 关于 R 的警告不成立**：文档担心搬走 R 会让 effect E9 因 `navigateToView` 的身份变化而重新触发。实测**不会**——因为模块注入的是父组件**自己的句柄**（按用到的成员做结构化类型），使依赖表达式逐字不变、身份画像不变。真正会踩坑的写法是注入一个新构造的 `{ cancelWork: providerScreen.cancelWork }` 包装对象并把它写进依赖数组。
- **X 的两个 idle 门控故意不是同一个谓词**：压缩在 `chatContextStateBlocksInteraction(state)` 为真时**允许**执行（并标记 `'automatic'`，这正是压缩要清除的状态），而 effect E8 在同一状态下**拒绝**排空。因此注入单个门控布尔量会**改变行为**，注入两个只是把耦合写进 props——E8 必须随 X 一起搬走，且是逐字节搬走。
- **§10.2 的 X 条目需更正**：X 是 **1 个处理器 / 18 行**，不是"18 个处理器"（19 = 5W+5R+4S+2C+1X+1P+1N）。

### 15.4 如实列出的验证缺口（绿灯证明不了的部分）

- **P 在仓库里零测试覆盖**：没有任何测试引用 `createPipelineFromPrompt`、`pipelineCreationDisabled` 或 AppShell 层的 `onCreatePipeline`。四个 AppShell 套件证明的是**外壳接线与渲染未变**，不是"创建流程行为未变"；后者只靠逐字节相同的函数体 + 逐字不变的依赖数组支撑，其失败/恢复路径（catalog 刷新、epoch 复核、错误优先级）**无任何测试**。
- **`useExecutionCoordinationState` 的 `dismissErrors` 清空 mutation 错误槽无测试**（只覆盖了三个 load 错误槽）。搬移时**刻意没有**补断言，因为那会破坏"搬移后测试零修改"这一性质。
- **`useSystemToolsState` 的 `removeWorkspace` 中 `kind === 'default'` 守卫在当前 UI 下不可达**（`Sidebar.tsx:216` 仅在 `kind !== 'default'` 时渲染删除按钮），因此该分支无法由 AppShell 测试覆盖。
- **W↔C 的 ref 边只做了结构验证**：要触发 `pendingConversationSubmissionsRef.clear()` 需要"跨工作区切换时仍有在途首条消息提交"，scope key 含工作区路径，可观测情形很窄且依赖时序。
- **`AppShell.tsx` 仍留有历史空行**（如 429–436、453–455，来自更早提交），本轮刻意不清，以保持"搬移 vs 注入"的净减数字纯净。

### 15.5 流程教训（本轮真正花时间的地方）

- **agent 的报告是待验证的主张，不是绿灯证据。** 全量套件在本轮抓出过一处定向测试漏掉的真实回归（site 2 的 `hasMore` 漏在 `TauriServices.test.ts` 的手写期望快照里）。
- **定向测试 + 串行全量**的组合是对的：并发跑 cargo/vitest 会争抢 linker 与 worker pool，导致 6 倍变慢和假红；但"只跑定向"正是漏掉上述回归的原因。因此全量必须作为**提交前的串行强制步骤**。
- **判断 agent 卡死要看文件 mtime，不看 `running` 状态。** 本轮两个 agent 在 `running` 状态下 18–40 分钟零写入，中断后重新委派（并**收窄简报的阅读清单**）均在 5 分钟内产出。
- **简报不等于文档。** 本轮有 3 个 agent 各自发现简报与文档不符并停下来询问（X 的规模、`useExecutionCoordinationState` 的真实路径、批次 4 的性质与一条已失效的目录禁令）。每次都按文档更正，没有一次按简报硬做。
- **断言基线的脚本本身也会错。** 本轮的守卫脚本曾把汇总行 `warning: ... generated 9 warnings` 计入而误报 10 个警告（实际 9）；另有一次 `--reporter=basic` 加载失败被外层脚本吞掉，报出假的 exit 0。
- **`edit` 工具会以 CRLF 重写文件**（本轮 `clawHub.test.ts` 中招），需要显式归一化并核对 CRLF=0 / 无 BOM。
