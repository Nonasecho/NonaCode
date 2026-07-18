import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../shared/types';
import { ScenarioRuntime } from './scenarioRuntime';

describe('ScenarioRuntime', () => {
  let runtime: ScenarioRuntime;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-18T00:00:00.000Z'));
    runtime = new ScenarioRuntime();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns a fixed epoch timestamp and ISO string', () => {
    expect(runtime.now()).toBe(new Date('2026-07-18T00:00:00.000Z').getTime());
    expect(runtime.isoNow()).toBe('2026-07-18T00:00:00.000Z');
  });

  it('advances the virtual clock with step', () => {
    runtime.step(5000);
    expect(runtime.now()).toBe(new Date('2026-07-18T00:00:05.000Z').getTime());
  });

  it('produces sequential seeded IDs with a prefix', () => {
    expect(runtime.nextId('mock-ws')).toBe('mock-ws-1');
    expect(runtime.nextId('mock-ws')).toBe('mock-ws-2');
    expect(runtime.nextId('mock-pipeline')).toBe('mock-pipeline-3');
  });

  it('resolves delay promises without throwing', async () => {
    const pending = runtime.delay(50);
    vi.advanceTimersByTime(50);
    await expect(pending).resolves.toBeUndefined();
  });

  it('logs events and returns a detached readonly copy', () => {
    runtime.logEvent('health.check');
    runtime.logEvent('workspace.list');
    const events = runtime.getEvents();
    expect(events).toEqual(['health.check', 'workspace.list']);
    expect(events).not.toBe(runtime.getEvents());
  });

  it('injects and throws errors for specific operations', () => {
    const error = new AppError('NETWORK_ERROR', 'Injected failure');
    runtime.injectError('workspace.add', error);
    expect(() => runtime.maybeThrow('workspace.add')).toThrow(error);
    runtime.clearError('workspace.add');
    expect(() => runtime.maybeThrow('workspace.add')).not.toThrow();
  });

  it('resets clock, ID counter, error map and event log to defaults', () => {
    runtime.step(9999);
    runtime.nextId('test');
    runtime.injectError('op', new Error('x'));
    runtime.logEvent('event');

    runtime.reset();

    expect(runtime.now()).toBe(new Date('2026-07-18T00:00:00.000Z').getTime());
    expect(runtime.nextId('test')).toBe('test-1');
    expect(() => runtime.maybeThrow('op')).not.toThrow();
    expect(runtime.getEvents()).toEqual([]);
  });

  it('accepts custom options for epoch and ID seed', () => {
    const custom = new ScenarioRuntime({
      epoch: new Date('2025-01-01T00:00:00.000Z').getTime(),
      idSeed: 100,
    });
    expect(custom.now()).toBe(new Date('2025-01-01T00:00:00.000Z').getTime());
    expect(custom.nextId('item')).toBe('item-101');
  });
});
