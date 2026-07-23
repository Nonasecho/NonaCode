import { describe, expect, it } from 'vitest';

import {
  appSettingsSnapshotValidationError,
  appUpdateSnapshotValidationError,
} from '../../domain/appSettings';
import {
  appAboutFixture,
  appUpdateReleaseFixture,
  createAppSettingsFixture,
  createAppUpdateFixture,
} from './appSettingsFixtures';

describe('app settings fixtures', () => {
  it('returns independent complete fixture objects', () => {
    const firstSettings = createAppSettingsFixture();
    const secondSettings = createAppSettingsFixture();
    const firstUpdate = createAppUpdateFixture();
    const secondUpdate = createAppUpdateFixture();

    firstSettings.general.confirmBeforeQuit = true;
    firstUpdate.release!.notes = 'changed';

    expect(secondSettings.general.confirmBeforeQuit).toBe(false);
    expect(secondUpdate.release?.notes).toBe(appUpdateReleaseFixture.notes);
    expect(appSettingsSnapshotValidationError(secondSettings)).toBeNull();
    expect(appUpdateSnapshotValidationError(secondUpdate)).toBeNull();
    expect(secondUpdate.currentVersion).toBe(appAboutFixture.version);
  });
});
