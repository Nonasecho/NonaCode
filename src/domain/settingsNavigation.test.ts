import { describe, expect, it } from 'vitest';

import { SETTINGS_SECTION_ORDER } from './settingsNavigation';

describe('settings navigation', () => {
  it('keeps the canonical Settings section order stable', () => {
    expect(SETTINGS_SECTION_ORDER).toEqual([
      'providers',
      'agents',
      'stages',
      'execution',
      'cron',
      'app',
      'tools',
    ]);
  });
});
