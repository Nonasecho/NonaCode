import { describe, expect, it } from 'vitest';
import { MESSAGE_MODULES } from './messages';

// 完整性门禁：每个消息模块的 zh-CN 与 en-US key 集合必须完全一致，
// 否则切换语言会出现回退到 key 名称的破洞。

describe('i18n message modules', () => {
  it('has identical key sets in zh-CN and en-US for every module', () => {
    for (const module of MESSAGE_MODULES) {
      const zhKeys = Object.keys(module['zh-CN']).sort();
      const enKeys = Object.keys(module['en-US']).sort();
      expect(enKeys).toEqual(zhKeys);
    }
  });

  it('has no duplicate keys across modules', () => {
    const seen = new Map<string, number>();
    for (const module of MESSAGE_MODULES) {
      for (const key of Object.keys(module['zh-CN'])) {
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
    }
    const duplicates = [...seen.entries()].filter(([, count]) => count > 1).map(([key]) => key);
    expect(duplicates).toEqual([]);
  });

  it('uses non-empty values everywhere', () => {
    for (const module of MESSAGE_MODULES) {
      for (const locale of ['zh-CN', 'en-US'] as const) {
        for (const [key, value] of Object.entries(module[locale])) {
          expect(value.trim(), `${locale} ${key}`).not.toBe('');
        }
      }
    }
  });

  it('uses identical placeholder sets in zh-CN and en-US', () => {
    for (const module of MESSAGE_MODULES) {
      for (const key of Object.keys(module['zh-CN'])) {
        expect(
          placeholders(module['en-US'][key]),
          `placeholder mismatch for ${key}`,
        ).toEqual(placeholders(module['zh-CN'][key]));
      }
    }
  });
});

function placeholders(message: string): string[] {
  return [...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}
