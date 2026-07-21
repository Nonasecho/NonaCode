import { describe, expect, it, vi } from 'vitest';
import {
  createClawHubBrowseInput,
  createClawHubDetailInput,
} from '../domain/clawHub';
import { MockClawHubStore } from '../mocks/MockClawHubStore';
import { MockSkillLibraryStore } from '../mocks/MockSkillLibraryStore';
import { ScenarioRuntime } from '../mocks/scenarioRuntime';
import {
  createClawHubTestMutationInput,
  createClawHubTestStores,
} from '../test/clawHubTestUtils';
import { MockClawHubService } from './MockClawHubService';

describe('MockClawHubService', () => {
  it('logs operation names only, rejects malformed input before logging, and detaches reads', async () => {
    const runtime = immediateRuntime();
    const service = new MockClawHubService(runtime);
    const browse = await service.browse(createClawHubBrowseInput('context', 'relevance'));
    const detail = await service.loadDetail(createClawHubDetailInput(browse.entries[0]!.id, browse.catalogRevision));
    expect(runtime.getEvents()).toEqual(['clawHub.browse', 'clawHub.detail']);
    expect(runtime.getEvents().join(' ')).not.toContain('context');
    browse.entries[0]!.tags.push('changed');
    detail.entry.tags.push('changed');
    const fresh = await service.browse(createClawHubBrowseInput('context', 'relevance'));
    expect(fresh.entries[0]!.tags).not.toContain('changed');
    await expect(service.browse({ query: ' not-trimmed ', sort: 'relevance' }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(runtime.getEvents()).toEqual(['clawHub.browse', 'clawHub.detail', 'clawHub.browse']);
  });

  it('commits install, update, replacement, and blocked outcomes to the shared library once', async () => {
    const runtime = immediateRuntime();
    const skillLibrary = new MockSkillLibraryStore();
    const service = new MockClawHubService(runtime, skillLibrary);
    const stores = { skillLibrary, clawHub: new MockClawHubStore(skillLibrary) };

    const installed = await service.mutate(createClawHubTestMutationInput(stores, 'clawhub.context-lens'));
    const updated = await service.mutate(createClawHubTestMutationInput(stores, 'clawhub.planning-compass'));
    const replaced = await service.mutate(
      createClawHubTestMutationInput(stores, 'clawhub.release-notes', undefined, 'backup'),
    );
    const beforeBlocked = skillLibrary.read();
    const blocked = await service.mutate(
      createClawHubTestMutationInput(stores, 'clawhub.long-context-atlas', undefined, 'overwrite'),
    );

    expect(installed).toMatchObject({ outcome: 'installed', skill: { source: 'clawhub', enabled: false } });
    expect(updated).toMatchObject({
      outcome: 'updated',
      skill: { id: 'planning-compass', revision: 2, enablementPolicy: 'always-on', enabled: true },
    });
    expect(replaced).toMatchObject({
      outcome: 'replaced',
      conflictResolution: 'backup-recorded',
      skill: { id: 'release-notes', source: 'clawhub', enabled: false },
    });
    expect(blocked).toMatchObject({ outcome: 'blocked', conflictResolution: 'protected-blocked' });
    expect(skillLibrary.read()).toEqual(beforeBlocked);
    expect(runtime.getEvents()).toEqual([
      'clawHub.install',
      'clawHub.update',
      'clawHub.install',
      'clawHub.install',
    ]);
  });

  it('rolls back both locks after an injected failure and allows an explicit retry', async () => {
    const runtime = immediateRuntime();
    const stores = createClawHubTestStores();
    const service = new MockClawHubService(runtime, stores.skillLibrary);
    const input = createClawHubTestMutationInput(stores, 'clawhub.context-lens');
    const before = stores.skillLibrary.read();
    runtime.injectError('clawHub.install', new Error('install failed'));
    await expect(service.mutate(input)).rejects.toThrow('install failed');
    expect(stores.skillLibrary.read()).toEqual(before);
    runtime.clearError('clawHub.install');
    await expect(service.mutate(input)).resolves.toMatchObject({ outcome: 'installed' });
    expect(stores.skillLibrary.read().skills).toHaveLength(before.skills.length + 1);
  });

  it('rejects a delayed mutation after reset without a partial Skill commit or stale lock', async () => {
    const runtime = new ScenarioRuntime({ epoch: Date.parse('2026-07-21T08:00:00.000Z') });
    let releaseDelay = () => {};
    vi.spyOn(runtime, 'delay').mockImplementation(() => new Promise<void>((resolve) => {
      releaseDelay = resolve;
    }));
    const stores = createClawHubTestStores();
    const service = new MockClawHubService(runtime, stores.skillLibrary);
    const input = createClawHubTestMutationInput(stores, 'clawhub.context-lens');
    const before = stores.skillLibrary.read();
    const pending = service.mutate(input);
    await Promise.resolve();
    service.reset();
    releaseDelay();
    await expect(pending).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(stores.skillLibrary.read()).toEqual(before);

    vi.mocked(runtime.delay).mockResolvedValue(undefined);
    await expect(service.mutate(input)).resolves.toMatchObject({ outcome: 'installed' });
  });
});

function immediateRuntime(): ScenarioRuntime {
  const runtime = new ScenarioRuntime({ epoch: Date.parse('2026-07-21T08:00:00.000Z') });
  vi.spyOn(runtime, 'delay').mockResolvedValue(undefined);
  return runtime;
}
