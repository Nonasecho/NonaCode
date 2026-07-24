import { describe, expect, it } from 'vitest';

import {
  createHookSnapshotFixture,
  createSystemToolSettingsFixture,
  hookFixtureCatalog,
  systemToolFixtureCatalog,
} from './systemToolsFixtures';

describe('system tools fixtures', () => {
  it('creates fresh defaults for every snapshot', () => {
    const first = createSystemToolSettingsFixture();
    const second = createSystemToolSettingsFixture();
    first.tools[0].permission = 'deny';
    const hooks = createHookSnapshotFixture();
    expect(second.tools[0].permission).toBe('allow-always');
    expect(hooks.hooks).toHaveLength(4);
    expect(hooks.hooks.at(-1)?.enabled).toBe(false);
  });

  it('keeps exported fixture catalogs immutable and detached from snapshots', () => {
    expect(() => {
      (systemToolFixtureCatalog as unknown as Array<{ permission: string }>)[0].permission = 'deny';
    }).toThrow(TypeError);
    expect(() => {
      (hookFixtureCatalog as unknown as Array<{ enabled: boolean }>)[0].enabled = false;
    }).toThrow(TypeError);

    expect(createSystemToolSettingsFixture().tools[0].permission).toBe('allow-always');
    expect(createHookSnapshotFixture().hooks[0].enabled).toBe(true);
  });
});
