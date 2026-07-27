import { describe, expect, it, vi } from 'vitest';
import { isTauriRuntimeAvailable } from './runtime';

describe('isTauriRuntimeAvailable', () => {
  it('detects the Tauri v2 marker without the legacy global API', () => {
    Reflect.deleteProperty(window, '__TAURI__');
    vi.stubGlobal('isTauri', true);

    expect('__TAURI__' in window).toBe(false);
    expect(isTauriRuntimeAvailable()).toBe(true);
  });

  it('returns false when the Tauri v2 marker is absent', () => {
    vi.stubGlobal('isTauri', false);

    expect(isTauriRuntimeAvailable()).toBe(false);
  });
});
