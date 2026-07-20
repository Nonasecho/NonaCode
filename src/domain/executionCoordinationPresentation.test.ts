import { describe, expect, it } from 'vitest';
import {
  EXECUTION_COORDINATION_TAB_OPTIONS,
  EXECUTION_COORDINATION_TAB_ORDER,
} from './executionCoordinationPresentation';

describe('execution coordination presentation', () => {
  it('owns the stable local tab order and labels', () => {
    expect(EXECUTION_COORDINATION_TAB_ORDER).toEqual(['policy', 'messages', 'todos']);
    expect(EXECUTION_COORDINATION_TAB_OPTIONS.map((option) => option.label)).toEqual([
      '策略',
      '消息',
      'Todo',
    ]);
    expect(new Set(EXECUTION_COORDINATION_TAB_ORDER).size).toBe(
      EXECUTION_COORDINATION_TAB_ORDER.length,
    );
  });
});
