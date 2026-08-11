import { describe, expect, it } from 'vitest';
import type { MemoryBrowserService } from '../../contracts/MemoryBrowserService';
import type {
  MemoryBrowseInput,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryReadInput,
} from '../../domain/memory';
import { createMemoryBrowseInput, createMemoryReadInput } from '../../domain/memory';
import { MockMemoryStore } from '../../mocks/MockMemoryStore';
import { MemoryBrowserController } from './MemoryBrowserController';

const WORKSPACE = '/mock/workspace';
const OTHER_WORKSPACE = '/home/user/projects/posix-project';

describe('MemoryBrowserController', () => {
  it('rejects requests outside the active workspace before calling the service', async () => {
    const service = new DeferredMemoryService();
    const controller = new MemoryBrowserController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    await expect(controller.browse(createMemoryBrowseInput(OTHER_WORKSPACE))).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(controller.read(createMemoryReadInput(
      OTHER_WORKSPACE,
      'memory:posix-workspace-conventions',
    ))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(service.browseCalls).toHaveLength(0);
    expect(service.readCalls).toHaveLength(0);
  });

  it('keeps only the newest browse success and failure', async () => {
    const service = new DeferredMemoryService();
    const controller = new MemoryBrowserController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const firstInput = createMemoryBrowseInput(WORKSPACE, 'typed');
    const secondInput = createMemoryBrowseInput(WORKSPACE, '中文测试');
    const first = controller.browse(firstInput);
    const second = controller.browse(secondInput);
    service.resolveBrowse(1, service.store.browse(secondInput));
    await expect(second).resolves.toMatchObject({ normalizedQuery: '中文测试' });
    service.resolveBrowse(0, service.store.browse(firstInput));
    await expect(first).resolves.toBeNull();

    const staleFailure = controller.browse(firstInput);
    const current = controller.browse(secondInput);
    service.rejectBrowse(2, new Error('stale browse failure'));
    await expect(staleFailure).resolves.toBeNull();
    service.resolveBrowse(3, service.store.browse(secondInput));
    await expect(current).resolves.toMatchObject({ normalizedQuery: '中文测试' });
  });

  it('invalidates a pending detail when a new browse starts', async () => {
    const service = new DeferredMemoryService();
    const controller = new MemoryBrowserController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const readInput = createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser');
    const read = controller.read(readInput);
    const browseInput = createMemoryBrowseInput(WORKSPACE);
    const browse = controller.browse(browseInput);
    service.resolveRead(0, service.store.read(readInput));
    await expect(read).resolves.toBeNull();
    service.resolveBrowse(0, service.store.browse(browseInput));
    await expect(browse).resolves.toMatchObject({ workspacePath: WORKSPACE });
  });

  it('rejects malformed current browse and detail correspondence as IPC errors', async () => {
    const service = new DeferredMemoryService();
    const controller = new MemoryBrowserController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const browseInput = createMemoryBrowseInput(WORKSPACE);
    const browse = controller.browse(browseInput);
    service.resolveBrowse(0, {
      ...service.store.browse(browseInput),
      typeFilter: 'reference',
    });
    await expect(browse).rejects.toMatchObject({ code: 'IPC_ERROR' });

    const readInput = createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser');
    const read = controller.read(readInput);
    service.resolveRead(0, service.store.read(createMemoryReadInput(
      WORKSPACE,
      'memory:content-truth-source',
    )));
    await expect(read).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('rejects pagination metadata that does not correspond to the request cursor and limit', async () => {
    const service = new DeferredMemoryService();
    const controller = new MemoryBrowserController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const input = createMemoryBrowseInput(WORKSPACE, '', 'all', 'all', null, 2);
    const browse = controller.browse(input);
    service.resolveBrowse(0, {
      ...service.store.browse(input),
      nextCursor: null,
    });
    await expect(browse).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('returns detached current values and drops work after workspace replacement', async () => {
    const service = new DeferredMemoryService();
    const controller = new MemoryBrowserController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const input = createMemoryBrowseInput(WORKSPACE);
    const pending = controller.browse(input);
    controller.setActiveWorkspacePath(OTHER_WORKSPACE);
    service.resolveBrowse(0, service.store.browse(input));
    await expect(pending).resolves.toBeNull();

    const otherInput = createMemoryBrowseInput(OTHER_WORKSPACE);
    const current = controller.browse(otherInput);
    service.resolveBrowse(1, service.store.browse(otherInput));
    const page = await current;
    page!.items[0].memory.description = 'changed';
    expect(service.store.browse(otherInput).items[0].memory.description).not.toBe('changed');
  });

  it('cancelAll suppresses pending browse/read success and failure', async () => {
    const service = new DeferredMemoryService();
    const controller = new MemoryBrowserController(service);
    controller.setActiveWorkspacePath(WORKSPACE);
    const browseInput = createMemoryBrowseInput(WORKSPACE);
    const readInput = createMemoryReadInput(WORKSPACE, 'memory:mock-first-memory-browser');
    const browse = controller.browse(browseInput);
    const read = controller.read(readInput);
    controller.cancelAll();
    service.rejectBrowse(0, new Error('cancelled browse failure'));
    service.rejectRead(0, new Error('cancelled read failure'));
    await expect(browse).resolves.toBeNull();
    await expect(read).resolves.toBeNull();
  });
});

class DeferredMemoryService implements MemoryBrowserService {
  readonly store = new MockMemoryStore();
  readonly browseCalls: MemoryBrowseInput[] = [];
  readonly readCalls: MemoryReadInput[] = [];
  private readonly browsePending: Array<{
    resolve: (value: MemoryBrowsePage) => void;
    reject: (reason: unknown) => void;
  }> = [];
  private readonly readPending: Array<{
    resolve: (value: MemoryDetail) => void;
    reject: (reason: unknown) => void;
  }> = [];

  browse(input: MemoryBrowseInput): Promise<MemoryBrowsePage> {
    this.browseCalls.push({ ...input });
    return new Promise((resolve, reject) => this.browsePending.push({ resolve, reject }));
  }

  read(input: MemoryReadInput): Promise<MemoryDetail> {
    this.readCalls.push({ ...input });
    return new Promise((resolve, reject) => this.readPending.push({ resolve, reject }));
  }

  resolveBrowse(index: number, value: MemoryBrowsePage): void {
    this.browsePending[index].resolve(value);
  }

  rejectBrowse(index: number, reason: unknown): void {
    this.browsePending[index].reject(reason);
  }

  resolveRead(index: number, value: MemoryDetail): void {
    this.readPending[index].resolve(value);
  }

  rejectRead(index: number, reason: unknown): void {
    this.readPending[index].reject(reason);
  }
}
