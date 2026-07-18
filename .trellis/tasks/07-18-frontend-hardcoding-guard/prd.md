# 业务硬编码门禁

## Goal

建立最小但有效的自动门禁：允许现有债务通过精确 baseline 暂存，但禁止新增业务硬编码、平台边界绕过和非确定性 Mock。

## Required Rules

- React component/feature UI 禁止直接或动态 import Tauri API。
- UI 禁止定义业务 fixture、tool/menu、stage、provider、model 和快捷 Prompt 数组。
- Mock Adapter/Scenario runtime 禁止直接使用 `Date.now()`、零参数 `new Date()`、`Math.random()` 和裸 `setTimeout()`；`src/mocks/fixtures/**`、`src/mocks/scenarios/**` 允许 typed deterministic 静态数据。
- UI 禁止定义 IPC/数据库 snake_case DTO、重命名解构或直接 command payload。
- host、port、branch、workspace path、device identifier 不得散落在页面；TypeScript 配置文件中的 host/port 也必须进入门禁。
- baseline 必须精确到 rule、file、match、owner task 和 removal condition；禁止目录级 blanket allowlist。

## Allowed Constants

- design token 和 CSS/Tailwind 视觉数值；
- i18n/ARIA/纯展示文案；
- typed union/enum；
- Adapter 内部协议命令名；
- deterministic test fixture 和 typed Mock scenario/fixture 静态数据。

## Acceptance Criteria

- 扫描器使用 TypeScript AST 覆盖 `.ts/.tsx` UI、Mock Adapter、IPC 属性/重命名解构/内联 DTO、静态与动态平台 import/call、表达式包装、常见业务对象 shape 和上下文字面值，并有正向、反向 fixture 测试。
- `vite.config.ts` 等 TypeScript 配置中的字符串/数字 host、port 会被扫描。
- 当前 baseline 可通过，但新增同类违规会失败。
- 删除或移动 baseline 命中时会提示清理 stale entry。
- `pnpm check:hardcoding` 可独立运行并进入通用 Test Gate。
- 门禁不修改产品行为。

## Final Main Commit

`test(frontend): enforce business data boundaries`
