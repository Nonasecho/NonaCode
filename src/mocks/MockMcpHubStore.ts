import type {
  McpHubBrowseInput,
  McpHubBrowseResult,
  McpHubCatalogState,
  McpHubInstallInput,
  McpHubInstallResult,
} from '../domain/mcpHub';
import {
  cloneMcpHubBrowseResult,
  cloneMcpHubCatalogEntry,
  cloneMcpHubCatalogState,
  cloneMcpHubInstallResult,
  mcpHubBrowseInputValidationError,
  mcpHubCapabilities,
  mcpHubCatalogStateValidationError,
  mcpHubEntryMatchesQuery,
  mcpHubInstallInputValidationError,
  mcpHubInstallResultValidationError,
  normalizeMcpHubQuery,
} from '../domain/mcpHub';
import { AppError } from '../shared/types';
import { createMcpHubFixture } from './fixtures/mcpHubFixtures';

type McpHubFixtureFactory = () => McpHubCatalogState;

export interface McpHubInstallTransaction {
  operationId: string;
  generation: number;
  entryId: string;
  expectedRevision: number;
}

export class MockMcpHubStore {
  private state: McpHubCatalogState;
  private generation = 0;
  private activeInstall: McpHubInstallTransaction | null = null;

  constructor(private readonly fixtureFactory: McpHubFixtureFactory = createMcpHubFixture) {
    this.state = this.loadFixture();
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'MCP Hub state changed during the operation');
    }
  }

  read(): McpHubCatalogState {
    return cloneMcpHubCatalogState(this.state);
  }

  browse(input: McpHubBrowseInput): McpHubBrowseResult {
    const inputError = mcpHubBrowseInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const normalizedQuery = normalizeMcpHubQuery(input.query);
    if (input.categoryId !== null
      && !this.state.categories.some((category) => category.id === input.categoryId)) {
      throw new AppError('VALIDATION_ERROR', `MCP Hub category is unavailable: ${input.categoryId}`);
    }
    const entries = this.state.entries.filter((entry) => (
      (input.categoryId === null || entry.categoryIds.includes(input.categoryId))
      && mcpHubEntryMatchesQuery(entry, normalizedQuery)
    ));
    return cloneMcpHubBrowseResult({
      revision: this.state.revision,
      capabilities: { ...mcpHubCapabilities },
      categories: this.state.categories.map((category) => ({ ...category })),
      entries: entries.map(cloneMcpHubCatalogEntry),
      normalizedQuery,
      categoryId: input.categoryId,
      total: entries.length,
      hasMore: false,
      nextCursor: null,
    });
  }

  beginInstall(input: McpHubInstallInput, operationId: string): McpHubInstallTransaction {
    const inputError = mcpHubInstallInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    if (!/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(operationId)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Hub install operation ID is invalid');
    }
    if (this.activeInstall) {
      throw new AppError('VALIDATION_ERROR', 'Another MCP Hub installation is already in progress');
    }
    if (this.state.revision !== input.expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'MCP Hub revision is stale');
    }
    const entryIndex = this.state.entries.findIndex((entry) => entry.id === input.entryId);
    if (entryIndex < 0) throw new AppError('NOT_FOUND', `MCP Hub entry was not found: ${input.entryId}`);
    if (this.state.entries[entryIndex].installationStatus !== 'available') {
      throw new AppError('VALIDATION_ERROR', 'MCP Hub entry is not available for installation');
    }

    const next = cloneMcpHubCatalogState(this.state);
    next.entries[entryIndex].installationStatus = 'installing';
    next.entries[entryIndex].installedAt = null;
    this.assertValidState(next);
    const transaction: McpHubInstallTransaction = {
      operationId,
      generation: this.generation,
      entryId: input.entryId,
      expectedRevision: input.expectedRevision,
    };
    this.state = next;
    this.activeInstall = { ...transaction };
    return { ...transaction };
  }

  completeInstall(
    transaction: McpHubInstallTransaction,
    installedAt: string,
  ): McpHubInstallResult {
    this.assertCurrentTransaction(transaction);
    const next = cloneMcpHubCatalogState(this.state);
    const entry = next.entries.find((candidate) => candidate.id === transaction.entryId);
    if (!entry || entry.installationStatus !== 'installing') {
      throw new AppError('VALIDATION_ERROR', 'MCP Hub installation state is no longer current');
    }
    entry.installationStatus = 'installed';
    entry.installedAt = installedAt;
    next.revision = this.state.revision + 1;
    this.assertValidState(next);
    const result: McpHubInstallResult = {
      revision: next.revision,
      entry: cloneMcpHubCatalogEntry(entry),
    };
    const resultError = mcpHubInstallResultValidationError(result);
    if (resultError) throw new AppError('VALIDATION_ERROR', resultError);
    this.state = next;
    this.activeInstall = null;
    return cloneMcpHubInstallResult(result);
  }

  rollbackInstall(transaction: McpHubInstallTransaction): void {
    if (!this.transactionMatches(transaction) || transaction.generation !== this.generation) return;
    const next = cloneMcpHubCatalogState(this.state);
    const entry = next.entries.find((candidate) => candidate.id === transaction.entryId);
    if (entry?.installationStatus === 'installing') {
      entry.installationStatus = 'available';
      entry.installedAt = null;
    }
    this.assertValidState(next);
    this.state = next;
    this.activeInstall = null;
  }

  reset(): void {
    this.generation += 1;
    this.activeInstall = null;
    this.state = this.loadFixture();
  }

  private assertCurrentTransaction(transaction: McpHubInstallTransaction): void {
    this.assertGeneration(transaction.generation);
    if (!this.transactionMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Hub installation transaction is stale');
    }
    if (this.state.revision !== transaction.expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'MCP Hub revision changed during installation');
    }
  }

  private transactionMatches(transaction: McpHubInstallTransaction): boolean {
    return this.activeInstall?.operationId === transaction.operationId
      && this.activeInstall.generation === transaction.generation
      && this.activeInstall.entryId === transaction.entryId
      && this.activeInstall.expectedRevision === transaction.expectedRevision;
  }

  private loadFixture(): McpHubCatalogState {
    const fixture = this.fixtureFactory();
    const error = mcpHubCatalogStateValidationError(fixture);
    if (error) throw new Error(error);
    return cloneMcpHubCatalogState(fixture);
  }

  private assertValidState(state: McpHubCatalogState): void {
    const error = mcpHubCatalogStateValidationError(state);
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }
}
