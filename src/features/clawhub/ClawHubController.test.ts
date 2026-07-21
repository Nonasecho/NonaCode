import { describe, expect, it, vi } from 'vitest';
import type { ClawHubService } from '../../contracts/ClawHubService';
import type {
  ClawHubBrowseResult,
  ClawHubDetail,
  ClawHubMutationResult,
} from '../../domain/clawHub';
import { clawHubCapabilities, createClawHubBrowseInput, createClawHubDetailInput } from '../../domain/clawHub';
import {
  completeClawHubTestStoreMutation,
  createClawHubTestBrowseResult,
  createClawHubTestMutationInput,
  createClawHubTestStores,
} from '../../test/clawHubTestUtils';
import { ClawHubController } from './ClawHubController';

function service(overrides: Partial<ClawHubService> = {}): ClawHubService {
  const stores = createClawHubTestStores();
  const browse = createClawHubTestBrowseResult(stores);
  const detail = stores.clawHub.loadDetail(createClawHubDetailInput(
    browse.entries[0]!.id,
    browse.catalogRevision,
  ));
  const mutationStores = createClawHubTestStores();
  const mutationInput = createClawHubTestMutationInput(mutationStores, 'clawhub.context-lens');
  const mutation = completeClawHubTestStoreMutation(mutationStores, mutationInput);
  return {
    getCapabilities: () => ({ ...clawHubCapabilities }),
    browse: vi.fn().mockResolvedValue(browse),
    loadDetail: vi.fn().mockResolvedValue(detail),
    mutate: vi.fn().mockResolvedValue(mutation),
    ...overrides,
  };
}

describe('ClawHubController', () => {
  it('validates correspondence and returns detached browse, detail, and mutation output', async () => {
    const stores = createClawHubTestStores();
    const browseResult = createClawHubTestBrowseResult(stores);
    const detailResult = stores.clawHub.loadDetail(createClawHubDetailInput(
      browseResult.entries[0]!.id,
      browseResult.catalogRevision,
    ));
    const mutationStores = createClawHubTestStores();
    const mutationInput = createClawHubTestMutationInput(mutationStores, 'clawhub.context-lens');
    const mutationResult = completeClawHubTestStoreMutation(mutationStores, mutationInput);
    const controller = new ClawHubController(service({
      browse: vi.fn().mockResolvedValue(browseResult),
      loadDetail: vi.fn().mockResolvedValue(detailResult),
      mutate: vi.fn().mockResolvedValue(mutationResult),
    }));

    const browse = await controller.browse(createClawHubBrowseInput('', 'relevance'));
    const detail = await controller.loadDetail(createClawHubDetailInput(
      detailResult.entry.id,
      detailResult.catalogRevision,
    ));
    const mutation = await controller.mutate(mutationInput);
    expect(browse).toEqual(browseResult);
    expect(browse).not.toBe(browseResult);
    expect(detail).toEqual(detailResult);
    expect(detail).not.toBe(detailResult);
    expect(mutation).toEqual(mutationResult);
    expect(mutation).not.toBe(mutationResult);
    mutation?.entry.tags.push('changed');
    expect(mutationResult.entry.tags).not.toContain('changed');
  });

  it('rejects malformed or non-corresponding current output as IPC errors', async () => {
    const stores = createClawHubTestStores();
    const browse = createClawHubTestBrowseResult(stores);
    const detail = stores.clawHub.loadDetail(createClawHubDetailInput(
      browse.entries[0]!.id,
      browse.catalogRevision,
    ));
    await expect(new ClawHubController(service({
      browse: vi.fn().mockResolvedValue({ ...browse, sort: 'name' }),
    })).browse(createClawHubBrowseInput('', 'relevance'))).rejects.toMatchObject({ code: 'IPC_ERROR' });

    await expect(new ClawHubController(service({
      loadDetail: vi.fn().mockResolvedValue({ ...detail, entry: browse.entries[1] }),
    })).loadDetail(createClawHubDetailInput(detail.entry.id, detail.catalogRevision)))
      .rejects.toMatchObject({ code: 'IPC_ERROR' });

    const mutationStores = createClawHubTestStores();
    const input = createClawHubTestMutationInput(mutationStores, 'clawhub.context-lens');
    const result = completeClawHubTestStoreMutation(mutationStores, input);
    await expect(new ClawHubController(service({
      mutate: vi.fn().mockResolvedValue({ ...result, conflictPolicy: 'fail' }),
    })).mutate(input)).rejects.toMatchObject({ code: 'IPC_ERROR' });
  });

  it('drops stale browse and detail success or failure independently', async () => {
    const stores = createClawHubTestStores();
    const browseResult = createClawHubTestBrowseResult(stores);
    const first = deferred<ClawHubBrowseResult>();
    const second = deferred<ClawHubBrowseResult>();
    const adapter = service({
      browse: vi.fn()
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise),
    });
    const controller = new ClawHubController(adapter);
    const stale = controller.browse(createClawHubBrowseInput('', 'relevance'));
    const current = controller.browse(createClawHubBrowseInput('', 'relevance'));
    first.resolve(browseResult);
    await expect(stale).resolves.toBeNull();
    second.resolve(browseResult);
    await expect(current).resolves.toEqual(browseResult);

    const detailFailure = deferred<ClawHubDetail>();
    const detailController = new ClawHubController(service({
      loadDetail: vi.fn().mockImplementation(() => detailFailure.promise),
    }));
    const lateFailure = detailController.loadDetail(createClawHubDetailInput(
      browseResult.entries[0]!.id,
      browseResult.catalogRevision,
    ));
    detailController.cancelDetail();
    detailFailure.reject(new Error('late detail failure'));
    await expect(lateFailure).resolves.toBeNull();
  });

  it('keeps the first same-entry mutation authoritative and clears locks in finally', async () => {
    const stores = createClawHubTestStores();
    const input = createClawHubTestMutationInput(stores, 'clawhub.context-lens');
    const result = completeClawHubTestStoreMutation(stores, input);
    const first = deferred<ClawHubMutationResult>();
    const mutate = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(result);
    const controller = new ClawHubController(service({ mutate }));
    const pending = controller.mutate(input);
    await expect(controller.mutate(input)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(mutate).toHaveBeenCalledTimes(1);
    first.resolve(result);
    await expect(pending).resolves.toEqual(result);
    await expect(controller.mutate(input)).resolves.toEqual(result);
    expect(mutate).toHaveBeenCalledTimes(2);

    const canceled = deferred<ClawHubMutationResult>();
    const cancelController = new ClawHubController(service({
      mutate: vi.fn().mockImplementation(() => canceled.promise),
    }));
    const obsolete = cancelController.mutate(input);
    cancelController.cancelAll();
    canceled.resolve(result);
    await expect(obsolete).resolves.toBeNull();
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
