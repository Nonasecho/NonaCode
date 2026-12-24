import { describe, expect, it, vi } from 'vitest';
import { createLiveMessageCoalescer } from './liveMessageCoalescer';

describe('createLiveMessageCoalescer', () => {
  it('coalesces rapid contentDelta bursts to one apply per animation frame', () => {
    const applied: string[] = [];
    const callbacks: Array<() => void> = [];
    const cancelFrame = vi.fn();
    const coalescer = createLiveMessageCoalescer<string>(
      (value) => applied.push(value),
      {
        enabled: true,
        requestFrame: (cb) => {
          callbacks.push(cb);
          return callbacks.length;
        },
        cancelFrame,
      },
    );

    coalescer.schedule('a', 'contentDelta');
    coalescer.schedule('ab', 'contentDelta');
    coalescer.schedule('abc', 'thinkingDelta');
    expect(applied).toEqual([]);
    expect(callbacks).toHaveLength(1);

    callbacks[0]();
    expect(applied).toEqual(['abc']);
    expect(cancelFrame).not.toHaveBeenCalled();
  });

  it('flushes tool and terminal updates immediately and cancels queued delta frame', () => {
    const applied: string[] = [];
    const callbacks: Array<() => void> = [];
    const cancelFrame = vi.fn();
    const coalescer = createLiveMessageCoalescer<string>(
      (value) => applied.push(value),
      {
        enabled: true,
        requestFrame: (cb) => {
          callbacks.push(cb);
          return callbacks.length;
        },
        cancelFrame,
      },
    );

    coalescer.schedule('draft', 'contentDelta');
    coalescer.schedule('tool-req', 'toolRequested');
    expect(cancelFrame).toHaveBeenCalledWith(1);
    expect(applied).toEqual(['tool-req']);

    coalescer.schedule('done', 'completed');
    expect(applied).toEqual(['tool-req', 'done']);
  });

  it('drops pending frame on cancel (scope switch / unmount)', () => {
    const applied: string[] = [];
    const callbacks: Array<() => void> = [];
    const cancelFrame = vi.fn();
    const coalescer = createLiveMessageCoalescer<string>(
      (value) => applied.push(value),
      {
        enabled: true,
        requestFrame: (cb) => {
          callbacks.push(cb);
          return callbacks.length;
        },
        cancelFrame,
      },
    );

    coalescer.schedule('stale', 'contentDelta');
    coalescer.cancel();
    expect(cancelFrame).toHaveBeenCalledWith(1);
    callbacks[0]();
    expect(applied).toEqual([]);
  });
});
