import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Pin the ambient system language so every test is deterministic.
//
// `I18nProvider` defaults its locale to `resolveSystemLocale()` (item #20: an
// English-system user must not see Chinese on first launch), and jsdom reports
// `navigator.language === 'en-US'`. Left ambient, that flips every test that
// renders a provider without an explicit `initialLocale` from Chinese to
// English, so assertions written against the zh-CN copy fail for a reason that
// has nothing to do with the code under test.
//
// The product behaviour is unaffected (it reads the real navigator), and the
// resolution rules stay covered by `src/i18n/resolveSystemLocale.test.ts`,
// which stubs `navigator` itself and therefore overrides this pin.
Object.defineProperty(window.navigator, 'language', {
  value: 'zh-CN',
  configurable: true,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
