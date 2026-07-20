import { describe, expect, it, vi } from 'vitest';
import type { McpHubService } from '../../contracts/McpHubService';
import type { McpHubBrowseResult, McpHubInstallResult } from '../../domain/mcpHub';
import { mcpHubCapabilities } from '../../domain/mcpHub';
import { createMcpHubFixture } from '../../mocks/fixtures/mcpHubFixtures';
import { McpHubController } from './McpHubController';

const fixture = createMcpHubFixture();
const browseResult: McpHubBrowseResult = {
  revision: 1,
  capabilities: { ...mcpHubCapabilities },
  categories: fixture.categories,
  entries: fixture.entries,
  normalizedQuery: '',
  categoryId: null,
  total: fixture.entries.length,
  hasMore: false,
  nextCursor: null,
};
const installResult: McpHubInstallResult = {
  revision: 2,
  entry: {
    ...fixture.entries[0],
    installationStatus: 'installed',
    installedAt: '2026-07-18T00:00:00.000Z',
  },
};

function service(overrides: Partial<McpHubService> = {}): McpHubService {
  return {
    getCapabilities: () => ({ ...mcpHubCapabilities }),
    browse: vi.fn().mockResolvedValue(browseResult),
    install: vi.fn().mockResolvedValue(installResult),
    ...overrides,
  };
}

describe('McpHubController', () => {
  it('validates correspondence and returns detached browse/install results', async () => {
    const adapter = service();
    const controller = new McpHubController(adapter);
    const browse = await controller.browse({ query: '  ', categoryId: null });
    expect(browse).toEqual(browseResult);
    expect(browse).not.toBe(browseResult);
    const installed = await controller.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    });
    expect(installed).toEqual(installResult);
    expect(installed).not.toBe(installResult);
  });

  it('rejects malformed or non-corresponding service output as IPC errors', async () => {
    const wrongFilter = new McpHubController(service({
      browse: vi.fn().mockResolvedValue({ ...browseResult, normalizedQuery: 'other' }),
    }));
    await expect(wrongFilter.browse({ query: '', categoryId: null })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const malformed = new McpHubController(service({
      browse: vi.fn().mockResolvedValue({ ...browseResult, hasMore: true }),
    }));
    await expect(malformed.browse({ query: '', categoryId: null })).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongEntries = new McpHubController(service({
      browse: vi.fn().mockResolvedValue({
        ...browseResult,
        normalizedQuery: 'repo',
      }),
    }));
    await expect(wrongEntries.browse({ query: 'repo', categoryId: null }))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });

    const wrongInstall = new McpHubController(service({
      install: vi.fn().mockResolvedValue({ ...installResult, revision: 3 }),
    }));
    await expect(wrongInstall.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    })).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('drops stale browse success and failure', async () => {
    const first = deferred<McpHubBrowseResult>();
    const second = deferred<McpHubBrowseResult>();
    const adapter = service({
      browse: vi.fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise),
    });
    const controller = new McpHubController(adapter);
    const staleSuccess = controller.browse({ query: '', categoryId: null });
    const current = controller.browse({ query: '', categoryId: null });
    first.resolve(browseResult);
    await expect(staleSuccess).resolves.toBeNull();
    second.resolve(browseResult);
    await expect(current).resolves.toEqual(browseResult);

    const failure = deferred<McpHubBrowseResult>();
    const failing = new McpHubController(service({ browse: vi.fn().mockImplementation(() => failure.promise) }));
    const staleFailure = failing.browse({ query: '', categoryId: null });
    failing.cancelBrowse();
    failure.reject(new Error('late failure'));
    await expect(staleFailure).resolves.toBeNull();
  });

  it('invalidates an older browse when installation starts and drops replaced installs', async () => {
    const browse = deferred<McpHubBrowseResult>();
    const install = deferred<McpHubInstallResult>();
    const adapter = service({
      browse: vi.fn().mockImplementation(() => browse.promise),
      install: vi.fn().mockImplementation(() => install.promise),
    });
    const controller = new McpHubController(adapter);
    const staleBrowse = controller.browse({ query: '', categoryId: null });
    const pendingInstall = controller.install({
      action: 'install', entryId: 'repo-navigator', expectedRevision: 1,
    });
    browse.resolve(browseResult);
    await expect(staleBrowse).resolves.toBeNull();
    controller.cancelAll();
    install.resolve(installResult);
    await expect(pendingInstall).resolves.toBeNull();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}
