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

- [ ] 建立允许/禁止 fixture。
- [ ] 实现受控扫描范围与规则 ID。
- [ ] 生成精确 baseline，并为每项绑定 owner roadmap task。
- [ ] 检测新增违规和 stale baseline。
- [ ] 添加 `pnpm check:hardcoding`。
- [ ] 运行测试、构建与负向门禁验证。
- [ ] 压缩为单一提交并 ff-only 合入。

禁止使用 `src/**` 或整目录 allowlist；现有债务必须逐条可归零。
