import { describe, expect, it } from 'vitest';

import {
  HOOK_IDS,
  SYSTEM_TOOL_IDS,
  SYSTEM_TOOL_PERMISSIONS,
  cloneHookSnapshot,
  cloneSystemToolSettingsSnapshot,
  createHookEnabledInput,
  hookSettingsMutationValidationError,
  createSystemToolPermissionInput,
  hookSnapshotValidationError,
  hookTauriCapabilities,
  systemToolSettingsSnapshotValidationError,
  systemToolSettingsTauriCapabilities,
  systemToolSettingsMutationValidationError,
} from './systemTools';
import { createHookSnapshotFixture, createSystemToolSettingsFixture } from '../mocks/fixtures/systemToolsFixtures';

describe('system tools domain', () => {
  it('owns complete stable catalogs and exact capabilities', () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();

    expect(tools.tools.map((entry) => entry.id)).toEqual(SYSTEM_TOOL_IDS);
    expect(hooks.hooks.map((entry) => entry.id)).toEqual(HOOK_IDS);
    expect(systemToolSettingsSnapshotValidationError(tools)).toBeNull();
    expect(hookSnapshotValidationError(hooks)).toBeNull();
    expect(tools.capabilities.persistence).toBe('session-only');
    expect(tools.capabilities.hostExecution).toBe('disabled');
    expect(hooks.capabilities.registration).toBe('disabled');
  });

  it('accepts the Tauri capability variant and rejects drifted fields', () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();
    const tauriTools = {
      ...tools,
      capabilities: { ...systemToolSettingsTauriCapabilities },
    };
    const tauriHooks = {
      ...hooks,
      capabilities: { ...hookTauriCapabilities },
    };
    expect(systemToolSettingsTauriCapabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      execution: 'disabled',
      hostExecution: 'disabled',
      scope: 'application',
    });
    expect(hookTauriCapabilities).toMatchObject({
      adapter: 'tauri',
      persistence: 'config',
      execution: 'disabled',
      registration: 'disabled',
      scope: 'application',
    });
    expect(systemToolSettingsSnapshotValidationError(tauriTools)).toBeNull();
    expect(hookSnapshotValidationError(tauriHooks)).toBeNull();
    // Adapter/persistence are the only implementation-varying fields; every
    // other drift is rejected for both variants.
    expect(systemToolSettingsSnapshotValidationError({
      ...tauriTools,
      capabilities: { ...tauriTools.capabilities, adapter: 'wasm' },
    })).not.toBeNull();
    expect(systemToolSettingsSnapshotValidationError({
      ...tauriTools,
      capabilities: { ...tauriTools.capabilities, hostExecution: 'enabled' },
    })).not.toBeNull();
    expect(hookSnapshotValidationError({
      ...tauriHooks,
      capabilities: { ...tauriHooks.capabilities, registration: 'enabled' },
    })).not.toBeNull();
  });

  it('returns detached nested snapshots and validates exhaustive inputs', () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();
    const clonedTools = cloneSystemToolSettingsSnapshot(tools);
    const clonedHooks = cloneHookSnapshot(hooks);
    clonedTools.tools[0].permission = 'deny';
    clonedHooks.hooks[0].enabled = false;

    expect(tools.tools[0].permission).toBe('allow-always');
    expect(hooks.hooks[0].enabled).toBe(true);
    expect(systemToolSettingsMutationValidationError({
      action: 'set-permission',
      toolId: 'filesystem.read',
      permission: 'ask',
      expectedRevision: 1,
    })).toBeNull();
    expect(systemToolSettingsMutationValidationError({
      action: 'set-permission',
      toolId: 'filesystem.read',
      permission: 'maybe',
      expectedRevision: 1,
    })).not.toBeNull();
    expect(systemToolSettingsMutationValidationError({
      action: 'reset',
      expectedRevision: 1,
      toolId: 'filesystem.read',
    })).not.toBeNull();
    expect(hookSettingsMutationValidationError({
      action: 'set-enabled',
      hookId: 'before-tool-call',
      enabled: false,
      expectedRevision: 1,
      command: 'private',
    })).not.toBeNull();
    expect(hookSettingsMutationValidationError({
      action: 'reset',
      expectedRevision: 1,
      enabled: true,
    })).not.toBeNull();
    expect(createSystemToolPermissionInput(1, 'filesystem.read', 'ask')).toMatchObject({
      action: 'set-permission',
      expectedRevision: 1,
    });
    expect(createHookEnabledInput(1, 'before-tool-call', false)).toMatchObject({
      action: 'set-enabled',
      expectedRevision: 1,
    });
    expect(SYSTEM_TOOL_PERMISSIONS).toEqual(['ask', 'allow-always', 'deny']);
  });

  it('rejects incomplete, duplicated, reordered, and malformed entries', () => {
    const tools = createSystemToolSettingsFixture();
    const hooks = createHookSnapshotFixture();
    expect(systemToolSettingsSnapshotValidationError({
      ...tools,
      tools: tools.tools.slice(0, -1),
    })).toContain('不完整');
    expect(systemToolSettingsSnapshotValidationError({
      ...tools,
      tools: [tools.tools[1], ...tools.tools.slice(1)],
    })).not.toBeNull();
    expect(hookSnapshotValidationError({
      ...hooks,
      hooks: hooks.hooks.map((hook, index) => index === 0 ? { ...hook, event: 'after-tool-call' } : hook),
    })).toContain('对应');
  });
});
