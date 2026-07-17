import { vi } from 'vitest';

export const FIXED_TEST_NOW = new Date('2026-07-17T12:00:00.000Z');

export function useFixedTestTime() {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_TEST_NOW);
}
