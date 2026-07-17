import { describe, expect, it } from 'vitest';

import { FIXED_TEST_NOW, useFixedTestTime } from './time';

describe('useFixedTestTime', () => {
  it('pins Date to the shared deterministic instant', () => {
    useFixedTestTime();

    expect(new Date()).toEqual(FIXED_TEST_NOW);
    expect(Date.now()).toBe(FIXED_TEST_NOW.getTime());
  });
});
