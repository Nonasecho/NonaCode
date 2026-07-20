import type { McpHubService } from '../../contracts/McpHubService';
import type {
  McpHubBrowseInput,
  McpHubBrowseResult,
  McpHubInstallInput,
  McpHubInstallResult,
} from '../../domain/mcpHub';
import {
  cloneMcpHubBrowseInput,
  cloneMcpHubBrowseResult,
  cloneMcpHubInstallInput,
  cloneMcpHubInstallResult,
  mcpHubBrowseInputValidationError,
  mcpHubBrowseResultValidationError,
  mcpHubEntryMatchesQuery,
  mcpHubInstallInputValidationError,
  mcpHubInstallResultValidationError,
  normalizeMcpHubQuery,
} from '../../domain/mcpHub';
import { AppError } from '../../shared/types';

export class McpHubController {
  private browseEpoch = 0;
  private installEpoch = 0;

  constructor(private readonly service: McpHubService) {}

  cancelBrowse(): void {
    this.browseEpoch += 1;
  }

  cancelAll(): void {
    this.browseEpoch += 1;
    this.installEpoch += 1;
  }

  async browse(input: McpHubBrowseInput): Promise<McpHubBrowseResult | null> {
    const error = mcpHubBrowseInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMcpHubBrowseInput(input);
    const epoch = ++this.browseEpoch;
    try {
      const result = await this.service.browse(detachedInput);
      if (epoch !== this.browseEpoch) return null;
      validateBrowseResult(result, detachedInput);
      return cloneMcpHubBrowseResult(result);
    } catch (cause) {
      if (epoch !== this.browseEpoch) return null;
      throw cause;
    }
  }

  async install(input: McpHubInstallInput): Promise<McpHubInstallResult | null> {
    const error = mcpHubInstallInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    const detachedInput = cloneMcpHubInstallInput(input);
    const epoch = ++this.installEpoch;
    this.browseEpoch += 1;
    try {
      const result = await this.service.install(detachedInput);
      if (epoch !== this.installEpoch) return null;
      validateInstallResult(result, detachedInput);
      return cloneMcpHubInstallResult(result);
    } catch (cause) {
      if (epoch !== this.installEpoch) return null;
      throw cause;
    }
  }
}

function validateBrowseResult(result: McpHubBrowseResult, input: McpHubBrowseInput): void {
  const error = mcpHubBrowseResultValidationError(result);
  if (error) throw new AppError('IPC_ERROR', error);
  const normalizedQuery = normalizeMcpHubQuery(input.query);
  if (result.normalizedQuery !== normalizedQuery
    || result.categoryId !== input.categoryId) {
    throw new AppError('IPC_ERROR', 'MCP Hub browse result does not match the current filter');
  }
  const mismatchedEntry = result.entries.find((entry) => (
    (input.categoryId !== null && !entry.categoryIds.includes(input.categoryId))
    || !mcpHubEntryMatchesQuery(entry, normalizedQuery)
  ));
  if (mismatchedEntry) {
    throw new AppError('IPC_ERROR', 'MCP Hub browse entries do not match the current filter');
  }
}

function validateInstallResult(result: McpHubInstallResult, input: McpHubInstallInput): void {
  const error = mcpHubInstallResultValidationError(result);
  if (error) throw new AppError('IPC_ERROR', error);
  if (result.revision !== input.expectedRevision + 1
    || result.entry.id !== input.entryId
    || result.entry.installationStatus !== 'installed'
    || result.entry.installedAt === null) {
    throw new AppError('IPC_ERROR', 'MCP Hub install result does not match the current request');
  }
}
