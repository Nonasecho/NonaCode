import { useMemo, useRef } from 'react';

/**
 * The "late async result" guard that feature hooks kept re-implementing by hand.
 *
 * A hook captures `current()` before awaiting, and after the await checks `isCurrent(epoch)`
 * next to its own token check; a scope or service change calls `invalidate()`, which makes
 * every result that captured an older epoch stale. Extracted after the review found the same
 * pattern spelled out in eleven feature hooks (`serviceEpochRef` / `projectionEpochRef` /
 * `scopeEpochRef`).
 *
 * The returned object is stable across renders, so callbacks may depend on it.
 */
export interface RequestEpoch {
  /** Capture before awaiting, then hand to `isCurrent` after the await. */
  current: () => number;
  /** Invalidate every in-flight request that captured an older epoch. */
  invalidate: () => void;
  /** Whether `epoch` is still the live one. */
  isCurrent: (epoch: number) => boolean;
}

export function useRequestEpoch(): RequestEpoch {
  const epochRef = useRef(0);
  return useMemo<RequestEpoch>(() => ({
    current: () => epochRef.current,
    invalidate: () => {
      epochRef.current += 1;
    },
    isCurrent: (epoch: number) => epochRef.current === epoch,
  }), []);
}