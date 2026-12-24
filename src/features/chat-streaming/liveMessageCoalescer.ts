import type { ChatStreamingUpdateKind } from '../../domain/chatStreaming';

const COALESCED_DELTA_KINDS = new Set<ChatStreamingUpdateKind>([
  'contentDelta',
  'thinkingDelta',
  'usage',
]);

export interface LiveMessageCoalescer<T> {
  /** Schedule a high-frequency delta for the next animation frame (or apply immediately when batching is disabled). */
  schedule: (value: T, kind: ChatStreamingUpdateKind) => void;
  /** Cancel any pending frame and apply `value` synchronously right now. */
  flushNow: (value: T) => void;
  /** Drop any pending frame without applying it (used on scope switch / unmount). */
  cancel: () => void;
}

export interface LiveMessageCoalescerOptions {
  /** Whether frame batching is enabled (disabled under Vitest so unit tests stay deterministic). */
  enabled?: boolean;
  requestFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
}

/**
 * Coalesces bursts of streaming delta updates (`contentDelta`, `thinkingDelta`,
 * `usage`) to at most one React state update per animation frame, while letting
 * lifecycle, tool-approval, and terminal updates flush immediately.
 */
export function createLiveMessageCoalescer<T>(
  apply: (value: T) => void,
  options: LiveMessageCoalescerOptions = {},
): LiveMessageCoalescer<T> {
  const hasRaf = typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function';
  const enabled = options.enabled ?? (hasRaf && import.meta.env.MODE !== 'test');
  const requestFrame = options.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = options.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));

  let frameHandle: number | null = null;
  let pendingValue: T | null = null;
  let hasPending = false;

  const cancel = () => {
    if (frameHandle !== null) {
      cancelFrame(frameHandle);
      frameHandle = null;
    }
    pendingValue = null;
    hasPending = false;
  };

  const flushNow = (value: T) => {
    cancel();
    apply(value);
  };

  const schedule = (value: T, kind: ChatStreamingUpdateKind) => {
    if (!enabled || !COALESCED_DELTA_KINDS.has(kind)) {
      flushNow(value);
      return;
    }
    pendingValue = value;
    hasPending = true;
    if (frameHandle === null) {
      frameHandle = requestFrame(() => {
        frameHandle = null;
        if (!hasPending) return;
        const latest = pendingValue as T;
        pendingValue = null;
        hasPending = false;
        apply(latest);
      });
    }
  };

  return { schedule, flushNow, cancel };
}
