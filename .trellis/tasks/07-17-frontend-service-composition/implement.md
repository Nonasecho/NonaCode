# Implement：前端服务契约与运行时装配

## Branch

`refactor/frontend-service-composition`，在 `frontend-test-harness` 合入后的最新 master 创建。

## Steps

- [ ] 创建 `src/app/runtimeConfig.ts`。
- [ ] 创建 `src/app/createAppServices.ts`。
- [ ] 创建共享 `AppError`、分页和事件取消类型。
- [ ] 提取现有领域 DTO，不改变字段语义。
- [ ] 在应用入口装配服务并通过 props/context 提供。
- [ ] 增加配置选择和 unsupported 行为测试。

## Test Gate

```text
pnpm test --run
pnpm build
```

## Merge Gate

已知问题在分支内修复并重新跑全量测试；压缩为一个提交后 fast-forward 合入 master。
