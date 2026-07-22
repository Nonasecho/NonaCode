import type { MemoryBrowserService } from '../../contracts/MemoryBrowserService';
import type {
  MemoryBrowseInput,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryReadInput,
} from '../../domain/memory';
import {
  cloneMemoryBrowseInput,
  cloneMemoryBrowsePage,
  cloneMemoryDetail,
  memoryBrowseInputValidationError,
  memoryBrowsePageValidationError,
  memoryCursorCatalogRevision,
  memoryCursorFromOffset,
  memoryCursorOffset,
  memoryDetailValidationError,
  memoryIsVisibleInWorkspace,
  memoryMatchesFilters,
  memoryReadInputValidationError,
} from '../../domain/memory';
import { AppError } from '../../shared/types';

export class MemoryBrowserController {
  private activeWorkspacePath: string | null = null;
  private browseEpoch = 0;
  private readEpoch = 0;

  constructor(private readonly service: MemoryBrowserService) {}

  setActiveWorkspacePath(path: string | null): void {
    if (path === this.activeWorkspacePath) return;
    this.activeWorkspacePath = path;
    this.cancelAll();
  }

  cancelBrowse(): void {
    this.browseEpoch += 1;
  }

  cancelRead(): void {
    this.readEpoch += 1;
  }

  cancelAll(): void {
    this.browseEpoch += 1;
    this.readEpoch += 1;
  }

  async browse(input: MemoryBrowseInput): Promise<MemoryBrowsePage | null> {
    const inputError = memoryBrowseInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveWorkspace(input.workspacePath);
    const detachedInput = cloneMemoryBrowseInput(input);
    const epoch = ++this.browseEpoch;
    this.readEpoch += 1;
    try {
      const page = await this.service.browse(detachedInput);
      if (epoch !== this.browseEpoch || this.activeWorkspacePath !== input.workspacePath) return null;
      validateBrowseCorrespondence(page, detachedInput);
      return cloneMemoryBrowsePage(page);
    } catch (cause) {
      if (epoch !== this.browseEpoch || this.activeWorkspacePath !== input.workspacePath) return null;
      throw cause;
    }
  }

  async read(input: MemoryReadInput): Promise<MemoryDetail | null> {
    const inputError = memoryReadInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    this.assertActiveWorkspace(input.workspacePath);
    const detachedInput: MemoryReadInput = { ...input };
    const epoch = ++this.readEpoch;
    try {
      const detail = await this.service.read(detachedInput);
      if (epoch !== this.readEpoch || this.activeWorkspacePath !== input.workspacePath) return null;
      validateReadCorrespondence(detail, detachedInput);
      return cloneMemoryDetail(detail);
    } catch (cause) {
      if (epoch !== this.readEpoch || this.activeWorkspacePath !== input.workspacePath) return null;
      throw cause;
    }
  }

  private assertActiveWorkspace(workspacePath: string): void {
    if (this.activeWorkspacePath !== workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'Memory request is outside the active workspace', {
        expectedWorkspacePath: this.activeWorkspacePath,
        requestedWorkspacePath: workspacePath,
      });
    }
  }
}

function validateBrowseCorrespondence(page: MemoryBrowsePage, input: MemoryBrowseInput): void {
  const error = memoryBrowsePageValidationError(page);
  if (error) throw new AppError('IPC_ERROR', error);
  if (page.workspacePath !== input.workspacePath
    || page.normalizedQuery !== input.query
    || page.scopeFilter !== input.scopeFilter
    || page.typeFilter !== input.typeFilter) {
    throw new AppError('IPC_ERROR', 'Memory browse result does not match the current request');
  }
  if (page.items.some((item) => (
    !memoryIsVisibleInWorkspace(item.memory, input.workspacePath)
    || !memoryMatchesFilters(item.memory, input.scopeFilter, input.typeFilter)
  ))) {
    throw new AppError('IPC_ERROR', 'Memory browse entries do not match the current scope or filters');
  }
  const offset = memoryCursorOffset(input.cursor);
  const expectedNextCursor = memoryCursorFromOffset(
    offset + page.items.length,
    page.total,
    page.catalogRevision,
  );
  if ((input.cursor !== null && memoryCursorCatalogRevision(input.cursor) !== page.catalogRevision)
    || offset > page.total
    || page.items.length > input.limit
    || (offset < page.total && page.items.length === 0)
    || page.nextCursor !== expectedNextCursor) {
    throw new AppError('IPC_ERROR', 'Memory browse pagination does not match the current request');
  }
}

function validateReadCorrespondence(detail: MemoryDetail, input: MemoryReadInput): void {
  const error = memoryDetailValidationError(detail);
  if (error) throw new AppError('IPC_ERROR', error);
  if (detail.id !== input.memoryId || !memoryIsVisibleInWorkspace(detail, input.workspacePath)) {
    throw new AppError('IPC_ERROR', 'Memory detail does not match the current request');
  }
}
