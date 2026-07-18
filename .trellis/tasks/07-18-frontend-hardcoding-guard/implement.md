# Implement：业务硬编码门禁

## Branch

`test/frontend-hardcoding-guard`

## Planned Files

- `scripts/frontend-hardcoding-guard.mjs`
- `scripts/frontend-hardcoding-baseline.json`
- `src/test/hardcoding-guard.test.ts`
- `package.json`
- `.trellis/spec/frontend/quality-guidelines.md`

## Steps

- [x] 建立允许/禁止 fixture。
- [x] 实现受控扫描范围与规则 ID。
- [x] 生成精确 baseline，并为每项绑定 owner roadmap task。
- [x] 检测新增违规和 stale baseline。
- [x] 添加 `pnpm check:hardcoding`。
- [x] 运行测试、构建与负向门禁验证。
- [x] 压缩为单一提交并 ff-only 合入。

禁止使用 `src/**` 或整目录 allowlist；现有债务必须逐条可归零。

## Verification

- `pnpm check:hardcoding`: 91 AST-node findings baselined, 0 new, 0 stale。
- `pnpm test --run`: 6 files / 41 tests passed。
- `pnpm build`: passed，且 build 内再次执行门禁。
- 最终实现提交：`1f22229a6044408f79d063a598d2bcd8756ed72f`，已 ff-only 合入 `master`。
