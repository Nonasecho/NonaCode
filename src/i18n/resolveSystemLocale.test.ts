import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveSystemLocale } from './index';

describe('resolveSystemLocale', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps zh-prefixed system languages to zh-CN', () => {
    for (const language of ['zh-CN', 'zh', 'zh-TW', 'zh_Hans_CN']) {
      vi.stubGlobal('navigator', { language });
      expect(resolveSystemLocale(), `navigator.language=${language}`).toBe('zh-CN');
    }
  });

  it('maps every other system language to en-US', () => {
    for (const language of ['en-US', 'en', 'fr-FR', 'ja-JP', '']) {
      vi.stubGlobal('navigator', { language });
      expect(resolveSystemLocale(), `navigator.language=${language}`).toBe('en-US');
    }
  });

  it('falls back to en-US when navigator is unavailable (SSR-style environments)', () => {
    vi.stubGlobal('navigator', undefined);
    expect(resolveSystemLocale()).toBe('en-US');
  });
});
