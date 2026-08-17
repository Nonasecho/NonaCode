/**
 * 消息模块类型：每个 feature 一个模块文件，两个语言的 key 集合必须一致
 * （由 `src/i18n/messages.test.ts` 强制校验）。
 */
export interface MessageModule {
  'zh-CN': Record<string, string>;
  'en-US': Record<string, string>;
}
