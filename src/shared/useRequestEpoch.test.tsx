import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useRequestEpoch } from './useRequestEpoch';

describe('useRequestEpoch', () => {
  it('starts at zero and keeps its identity across renders', () => {
    const { result, rerender } = renderHook(() => useRequestEpoch());
    const api = result.current;
    expect(api.current()).toBe(0);

    rerender();
    expect(result.current).toBe(api);
    expect(result.current.current()).toBe(0);
  });

  it('keeps a captured epoch current until it is invalidated', () => {
    const { result } = renderHook(() => useRequestEpoch());
    const captured = result.current.current();
    expect(result.current.isCurrent(captured)).toBe(true);

    act(() => {
      result.current.invalidate();
    });

    expect(result.current.isCurrent(captured)).toBe(false);
    expect(result.current.current()).toBe(captured + 1);
  });

  it('treats a freshly captured epoch as current after an invalidation', () => {
    const { result } = renderHook(() => useRequestEpoch());
    act(() => {
      result.current.invalidate();
    });

    const captured = result.current.current();
    expect(result.current.isCurrent(captured)).toBe(true);
    expect(result.current.isCurrent(captured - 1)).toBe(false);
  });
});
