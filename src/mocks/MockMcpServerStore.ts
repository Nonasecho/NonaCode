import {
  canDeleteMcpServer,
  canDiagnoseMcpServer,
  canDisableMcpServer,
  canEnableMcpServer,
  canListMcpServerTools,
  canRestartMcpServer,
  canTestMcpServer,
  canUpdateMcpServer,
  cloneMcpServer,
  cloneMcpServerConnectionTestReceipt,
  cloneMcpServerDiagnosticReport,
  cloneMcpServerOperationInput,
  cloneMcpServerOperationResult,
  cloneMcpServerSnapshot,
  cloneMcpServerSourceOption,
  cloneMcpServerToolDefinition,
  materializeMcpServerTransport,
  mcpServerCapabilities,
  mcpServerOperationInputValidationError,
  mcpServerOperationResultValidationError,
  mcpServerSnapshotValidationError,
  type McpServer,
  type McpServerCanonicalMutationResult,
  type McpServerCreateInput,
  type McpServerCreateResult,
  type McpServerDeleteInput,
  type McpServerDeleteResult,
  type McpServerDiagnoseInput,
  type McpServerDiagnoseResult,
  type McpServerDiagnosticReport,
  type McpServerDisableInput,
  type McpServerDisableResult,
  type McpServerEnableInput,
  type McpServerEnableResult,
  type McpServerListToolsInput,
  type McpServerRestartInput,
  type McpServerRestartResult,
  type McpServerSnapshot,
  type McpServerSourceOption,
  type McpServerTestInput,
  type McpServerTestResult,
  type McpServerToolsResult,
  type McpServerUpdateInput,
  type McpServerUpdateResult,
} from '../domain/mcpServer';
import {
  mcpHubCatalogStateValidationError,
  type McpHubCatalogState,
} from '../domain/mcpHub';
import { AppError } from '../shared/types';
import { createMcpHubFixture } from './fixtures/mcpHubFixtures';
import {
  cloneMcpServerFixture,
  createMcpServerFixture,
  type McpServerFixture,
} from './fixtures/mcpServerFixtures';

type McpHubReader = () => McpHubCatalogState;
type McpServerFixtureFactory = (installedSources: McpServerSourceOption[]) => McpServerFixture;

interface McpServerStoreState {
  catalogRevision: number;
  servers: McpServer[];
}

interface McpServerTransactionBase {
  operationId: string;
  generation: number;
}

interface McpServerSourceCapture {
  source: McpServerSourceOption | null;
}

export interface McpServerCreateTransaction extends McpServerTransactionBase, McpServerSourceCapture {
  kind: 'create';
  input: McpServerCreateInput;
}

export interface McpServerUpdateTransaction extends McpServerTransactionBase, McpServerSourceCapture {
  kind: 'update';
  input: McpServerUpdateInput;
}

export interface McpServerDeleteTransaction extends McpServerTransactionBase {
  kind: 'delete';
  input: McpServerDeleteInput;
}

export interface McpServerLifecycleTransaction extends McpServerTransactionBase {
  kind: 'enable' | 'disable' | 'restart';
  input: McpServerEnableInput | McpServerDisableInput | McpServerRestartInput;
  previous: McpServer;
}

export interface McpServerTestTransaction extends McpServerTransactionBase {
  kind: 'test-connection';
  input: McpServerTestInput;
}

export interface McpServerDiagnosticTransaction extends McpServerTransactionBase {
  kind: 'run-diagnostics';
  input: McpServerDiagnoseInput;
}

export interface McpServerToolsTransaction extends McpServerTransactionBase {
  kind: 'list-tools';
  input: McpServerListToolsInput;
  lifecycleStatus: 'running';
}

export type McpServerStoreTransaction =
  | McpServerCreateTransaction
  | McpServerUpdateTransaction
  | McpServerDeleteTransaction
  | McpServerLifecycleTransaction
  | McpServerTestTransaction
  | McpServerDiagnosticTransaction
  | McpServerToolsTransaction;

export class MockMcpServerStore {
  private state: McpServerStoreState;
  private fixture: McpServerFixture;
  private generation = 0;
  private activeMembership: McpServerCreateTransaction | McpServerDeleteTransaction | null = null;
  private readonly activeTargets = new Map<string, Exclude<McpServerStoreTransaction, McpServerCreateTransaction>>();

  constructor(
    private readonly hubReader: McpHubReader = createMcpHubFixture,
    private readonly fixtureFactory: McpServerFixtureFactory = createMcpServerFixture,
  ) {
    this.fixture = this.loadFixture();
    this.state = stateFromFixture(this.fixture);
  }

  getGeneration(): number {
    return this.generation;
  }

  assertGeneration(expected: number): void {
    if (expected !== this.generation) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server state changed during the operation');
    }
  }

  read(): McpServerSnapshot {
    return cloneMcpServerSnapshot(this.snapshotForState(this.state));
  }

  hasActiveMembershipOperation(): boolean {
    return this.activeMembership !== null;
  }

  hasActiveTargetOperation(serverId: string): boolean {
    return this.activeTargets.has(serverId);
  }

  beginCreate(input: McpServerCreateInput, operationId: string): McpServerCreateTransaction {
    this.assertInput(input, 'create');
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    if (this.state.catalogRevision !== input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server catalog revision is stale');
    }
    this.assertUniqueServerName(input.draft.name, null);
    const transaction: McpServerCreateTransaction = {
      kind: 'create',
      operationId,
      generation: this.generation,
      input: cloneMcpServerOperationInput(input) as McpServerCreateInput,
      source: this.captureSource(input.draft.sourceEntryId),
    };
    this.activeMembership = cloneTransaction(transaction) as McpServerCreateTransaction;
    return cloneTransaction(transaction) as McpServerCreateTransaction;
  }

  completeCreate(
    transaction: McpServerCreateTransaction,
    serverId: string,
    timestamp: string,
  ): McpServerCreateResult {
    this.assertCurrentMembershipTransaction(transaction);
    this.assertSourceCurrent(transaction.source);
    this.assertUniqueServerName(transaction.input.draft.name, null);
    if (this.state.servers.some((server) => server.id === serverId)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server identity already exists');
    }
    const transport = materializeMcpServerTransport(
      transaction.input.draft.transport,
      null,
      timestamp,
      false,
    );
    const created: McpServer = {
      id: serverId,
      revision: 1,
      sortOrder: nextSortOrder(this.state.servers),
      name: transaction.input.draft.name,
      description: transaction.input.draft.description,
      sourceEntryId: transaction.input.draft.sourceEntryId,
      transport,
      lifecycleStatus: 'disabled',
      healthStatus: 'untested',
      createdAt: timestamp,
      updatedAt: timestamp,
      lastStartedAt: null,
      lastRestartedAt: null,
      lastTest: null,
      lastDiagnostics: null,
    };
    const next = cloneState(this.state);
    next.catalogRevision += 1;
    next.servers.push(cloneMcpServer(created));
    this.assertValidState(next);
    const result: McpServerCreateResult = {
      action: 'create',
      catalogRevision: next.catalogRevision,
      server: cloneMcpServer(created),
    };
    this.assertValidResult(result);
    this.state = next;
    this.activeMembership = null;
    return cloneMcpServerOperationResult(result) as McpServerCreateResult;
  }

  beginUpdate(input: McpServerUpdateInput, operationId: string): McpServerUpdateTransaction {
    this.assertInput(input, 'update');
    this.assertOperationId(operationId);
    this.assertTargetAvailable(input.serverId);
    const server = this.currentServer(input.serverId, input.expectedServerRevision);
    if (!canUpdateMcpServer(server)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configuration can only change while disabled');
    }
    this.assertUniqueServerName(input.draft.name, input.serverId);
    const transaction: McpServerUpdateTransaction = {
      kind: 'update',
      operationId,
      generation: this.generation,
      input: cloneMcpServerOperationInput(input) as McpServerUpdateInput,
      source: this.captureSource(input.draft.sourceEntryId),
    };
    this.activeTargets.set(input.serverId, cloneTransaction(transaction) as McpServerUpdateTransaction);
    return cloneTransaction(transaction) as McpServerUpdateTransaction;
  }

  completeUpdate(transaction: McpServerUpdateTransaction, timestamp: string): McpServerUpdateResult {
    this.assertCurrentTargetTransaction(transaction);
    this.assertSourceCurrent(transaction.source);
    const current = this.currentServer(transaction.input.serverId, transaction.input.expectedServerRevision);
    if (!canUpdateMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configuration can only change while disabled');
    }
    this.assertUniqueServerName(transaction.input.draft.name, current.id);
    const transport = materializeMcpServerTransport(
      transaction.input.draft.transport,
      current.transport,
      timestamp,
      true,
    );
    const updated: McpServer = {
      ...cloneMcpServer(current),
      revision: current.revision + 1,
      name: transaction.input.draft.name,
      description: transaction.input.draft.description,
      sourceEntryId: transaction.input.draft.sourceEntryId,
      transport,
      lifecycleStatus: 'disabled',
      healthStatus: 'untested',
      updatedAt: timestamp,
      lastTest: null,
      lastDiagnostics: null,
    };
    const next = replaceServer(this.state, updated);
    this.assertValidState(next);
    const result: McpServerUpdateResult = { action: 'update', server: cloneMcpServer(updated) };
    this.assertValidResult(result);
    this.state = next;
    this.activeTargets.delete(current.id);
    return cloneMcpServerOperationResult(result) as McpServerUpdateResult;
  }

  beginDelete(input: McpServerDeleteInput, operationId: string): McpServerDeleteTransaction {
    this.assertInput(input, 'delete');
    this.assertOperationId(operationId);
    this.assertMembershipAvailable();
    this.assertTargetAvailable(input.serverId);
    if (this.state.catalogRevision !== input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server catalog revision is stale');
    }
    const server = this.currentServer(input.serverId, input.expectedServerRevision);
    if (!canDeleteMcpServer(server)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server can only be deleted while disabled');
    }
    const transaction: McpServerDeleteTransaction = {
      kind: 'delete',
      operationId,
      generation: this.generation,
      input: cloneMcpServerOperationInput(input) as McpServerDeleteInput,
    };
    const detached = cloneTransaction(transaction) as McpServerDeleteTransaction;
    this.activeMembership = detached;
    this.activeTargets.set(input.serverId, cloneTransaction(transaction) as McpServerDeleteTransaction);
    return cloneTransaction(transaction) as McpServerDeleteTransaction;
  }

  completeDelete(transaction: McpServerDeleteTransaction): McpServerDeleteResult {
    this.assertCurrentMembershipTransaction(transaction);
    this.assertCurrentTargetTransaction(transaction);
    if (this.state.catalogRevision !== transaction.input.expectedCatalogRevision) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server catalog revision changed during deletion');
    }
    const current = this.currentServer(
      transaction.input.serverId,
      transaction.input.expectedServerRevision,
    );
    if (!canDeleteMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server can only be deleted while disabled');
    }
    const next = cloneState(this.state);
    next.catalogRevision += 1;
    next.servers = next.servers.filter((server) => server.id !== current.id);
    this.assertValidState(next);
    const result: McpServerDeleteResult = {
      action: 'delete',
      catalogRevision: next.catalogRevision,
      serverId: current.id,
      serverRevision: current.revision,
    };
    this.assertValidResult(result);
    this.state = next;
    this.activeMembership = null;
    this.activeTargets.delete(current.id);
    return cloneMcpServerOperationResult(result) as McpServerDeleteResult;
  }

  beginLifecycle(
    input: McpServerEnableInput | McpServerDisableInput | McpServerRestartInput,
    operationId: string,
  ): McpServerLifecycleTransaction {
    this.assertInput(input, input.action);
    this.assertOperationId(operationId);
    this.assertTargetAvailable(input.serverId);
    const current = this.currentServer(input.serverId, input.expectedServerRevision);
    if (input.action === 'enable' && !canEnableMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server cannot be enabled from its current state');
    }
    if (input.action === 'disable' && !canDisableMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server cannot be disabled from its current state');
    }
    if (input.action === 'restart' && !canRestartMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server can only restart while running');
    }
    const transaction: McpServerLifecycleTransaction = {
      kind: input.action,
      operationId,
      generation: this.generation,
      input: cloneMcpServerOperationInput(input) as McpServerEnableInput
        | McpServerDisableInput
        | McpServerRestartInput,
      previous: cloneMcpServer(current),
    };
    const next = cloneState(this.state);
    const pending = next.servers.find((server) => server.id === current.id);
    if (!pending) throw new AppError('NOT_FOUND', 'MCP Server was not found');
    pending.lifecycleStatus = input.action === 'enable'
      ? 'enabling'
      : input.action === 'disable'
        ? 'disabling'
        : 'restarting';
    this.assertValidState(next);
    this.state = next;
    this.activeTargets.set(current.id, cloneTransaction(transaction) as McpServerLifecycleTransaction);
    return cloneTransaction(transaction) as McpServerLifecycleTransaction;
  }

  completeLifecycle(
    transaction: McpServerLifecycleTransaction,
    timestamp: string,
  ): McpServerEnableResult | McpServerDisableResult | McpServerRestartResult {
    this.assertCurrentTargetTransaction(transaction);
    const current = this.currentServer(
      transaction.input.serverId,
      transaction.input.expectedServerRevision,
    );
    const expectedPendingStatus = transaction.kind === 'enable'
      ? 'enabling'
      : transaction.kind === 'disable'
        ? 'disabling'
        : 'restarting';
    if (current.lifecycleStatus !== expectedPendingStatus) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server lifecycle state is no longer current');
    }
    const completed: McpServer = {
      ...cloneMcpServer(current),
      revision: current.revision + 1,
      lifecycleStatus: transaction.kind === 'disable' ? 'disabled' : 'running',
      healthStatus: 'untested',
      updatedAt: timestamp,
      lastStartedAt: transaction.kind === 'disable' ? current.lastStartedAt : timestamp,
      lastRestartedAt: transaction.kind === 'restart' ? timestamp : current.lastRestartedAt,
      lastTest: null,
      lastDiagnostics: null,
    };
    const next = replaceServer(this.state, completed);
    this.assertValidState(next);
    const result = {
      action: transaction.kind,
      server: cloneMcpServer(completed),
    } as McpServerEnableResult | McpServerDisableResult | McpServerRestartResult;
    this.assertValidResult(result);
    this.state = next;
    this.activeTargets.delete(current.id);
    return cloneMcpServerOperationResult(result) as McpServerEnableResult
      | McpServerDisableResult
      | McpServerRestartResult;
  }

  beginTest(input: McpServerTestInput, operationId: string): McpServerTestTransaction {
    this.assertInput(input, 'test-connection');
    this.assertOperationId(operationId);
    this.assertTargetAvailable(input.serverId);
    const current = this.currentServer(input.serverId, input.expectedServerRevision);
    if (!canTestMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server connection test is unavailable while transitioning');
    }
    const transaction: McpServerTestTransaction = {
      kind: 'test-connection',
      operationId,
      generation: this.generation,
      input: cloneMcpServerOperationInput(input) as McpServerTestInput,
    };
    this.activeTargets.set(current.id, cloneTransaction(transaction) as McpServerTestTransaction);
    return cloneTransaction(transaction) as McpServerTestTransaction;
  }

  completeTest(
    transaction: McpServerTestTransaction,
    receiptId: string,
    timestamp: string,
  ): McpServerTestResult {
    this.assertCurrentTargetTransaction(transaction);
    const current = this.currentServer(
      transaction.input.serverId,
      transaction.input.expectedServerRevision,
    );
    if (!canTestMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server connection test is no longer current');
    }
    const template = this.connectionTemplate(current.id);
    const receipt = {
      ...cloneMcpServerConnectionTestReceipt(template),
      id: receiptId,
      testedAt: timestamp,
    };
    const tested: McpServer = {
      ...cloneMcpServer(current),
      revision: current.revision + 1,
      healthStatus: receipt.outcome,
      updatedAt: timestamp,
      lastTest: receipt,
    };
    const next = replaceServer(this.state, tested);
    this.assertValidState(next);
    const result: McpServerTestResult = { action: 'test-connection', server: cloneMcpServer(tested) };
    this.assertValidResult(result);
    this.state = next;
    this.activeTargets.delete(current.id);
    return cloneMcpServerOperationResult(result) as McpServerTestResult;
  }

  beginDiagnostics(input: McpServerDiagnoseInput, operationId: string): McpServerDiagnosticTransaction {
    this.assertInput(input, 'run-diagnostics');
    this.assertOperationId(operationId);
    this.assertTargetAvailable(input.serverId);
    const current = this.currentServer(input.serverId, input.expectedServerRevision);
    if (!canDiagnoseMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server diagnostics are unavailable while transitioning');
    }
    const transaction: McpServerDiagnosticTransaction = {
      kind: 'run-diagnostics',
      operationId,
      generation: this.generation,
      input: cloneMcpServerOperationInput(input) as McpServerDiagnoseInput,
    };
    this.activeTargets.set(current.id, cloneTransaction(transaction) as McpServerDiagnosticTransaction);
    return cloneTransaction(transaction) as McpServerDiagnosticTransaction;
  }

  completeDiagnostics(
    transaction: McpServerDiagnosticTransaction,
    reportId: string,
    timestamp: string,
  ): McpServerDiagnoseResult {
    this.assertCurrentTargetTransaction(transaction);
    const current = this.currentServer(
      transaction.input.serverId,
      transaction.input.expectedServerRevision,
    );
    if (!canDiagnoseMcpServer(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server diagnostics are no longer current');
    }
    const template = this.diagnosticTemplate(current.id);
    const report: McpServerDiagnosticReport = {
      ...cloneMcpServerDiagnosticReport(template),
      id: reportId,
      generatedAt: timestamp,
    };
    const diagnosed: McpServer = {
      ...cloneMcpServer(current),
      revision: current.revision + 1,
      updatedAt: timestamp,
      lastDiagnostics: report,
    };
    const next = replaceServer(this.state, diagnosed);
    this.assertValidState(next);
    const result: McpServerDiagnoseResult = {
      action: 'run-diagnostics',
      server: cloneMcpServer(diagnosed),
    };
    this.assertValidResult(result);
    this.state = next;
    this.activeTargets.delete(current.id);
    return cloneMcpServerOperationResult(result) as McpServerDiagnoseResult;
  }

  beginListTools(input: McpServerListToolsInput, operationId: string): McpServerToolsTransaction {
    this.assertInput(input, 'list-tools');
    this.assertOperationId(operationId);
    this.assertTargetAvailable(input.serverId);
    const current = this.currentServer(input.serverId, input.expectedServerRevision);
    if (!canListMcpServerTools(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server tools are available only while running');
    }
    const transaction: McpServerToolsTransaction = {
      kind: 'list-tools',
      operationId,
      generation: this.generation,
      input: cloneMcpServerOperationInput(input) as McpServerListToolsInput,
      lifecycleStatus: 'running',
    };
    this.activeTargets.set(current.id, cloneTransaction(transaction) as McpServerToolsTransaction);
    return cloneTransaction(transaction) as McpServerToolsTransaction;
  }

  completeListTools(transaction: McpServerToolsTransaction): McpServerToolsResult {
    this.assertCurrentTargetTransaction(transaction);
    const current = this.currentServer(
      transaction.input.serverId,
      transaction.input.expectedServerRevision,
    );
    if (current.lifecycleStatus !== transaction.lifecycleStatus || !canListMcpServerTools(current)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server tools request is stale');
    }
    const catalog = this.toolCatalog(current.id);
    const result: McpServerToolsResult = {
      action: 'list-tools',
      serverId: current.id,
      serverRevision: current.revision,
      toolsRevision: catalog.toolsRevision,
      tools: catalog.tools.map(cloneMcpServerToolDefinition),
      total: catalog.tools.length,
      hasMore: false,
      nextCursor: null,
    };
    this.assertValidResult(result);
    this.activeTargets.delete(current.id);
    return cloneMcpServerOperationResult(result) as McpServerToolsResult;
  }

  rollback(transaction: McpServerStoreTransaction): void {
    if (transaction.generation !== this.generation) return;
    if (transaction.kind === 'create') {
      if (this.membershipTransactionMatches(transaction)) this.activeMembership = null;
      return;
    }
    if (!this.targetTransactionMatches(transaction)) return;
    if (transaction.kind === 'enable'
      || transaction.kind === 'disable'
      || transaction.kind === 'restart') {
      const current = this.state.servers.find((server) => server.id === transaction.input.serverId);
      if (current && current.revision === transaction.input.expectedServerRevision) {
        const next = replaceServer(this.state, transaction.previous);
        this.assertValidState(next);
        this.state = next;
      }
    }
    this.activeTargets.delete(transaction.input.serverId);
    if (transaction.kind === 'delete' && this.membershipTransactionMatches(transaction)) {
      this.activeMembership = null;
    }
  }

  reset(): void {
    this.generation += 1;
    this.activeMembership = null;
    this.activeTargets.clear();
    this.fixture = this.loadFixture();
    this.state = stateFromFixture(this.fixture);
  }

  private currentServer(serverId: string, expectedRevision: number): McpServer {
    const server = this.state.servers.find((candidate) => candidate.id === serverId);
    if (!server) throw new AppError('NOT_FOUND', 'MCP Server was not found');
    if (server.revision !== expectedRevision) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server revision is stale');
    }
    return cloneMcpServer(server);
  }

  private assertInput(input: unknown, expectedAction: McpServerStoreTransaction['kind']): void {
    const error = mcpServerOperationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    if ((input as { action: string }).action !== expectedAction) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server operation action is invalid');
    }
  }

  private assertOperationId(operationId: string): void {
    if (!/^[a-z0-9]+(?:[._:-][a-z0-9]+)*$/.test(operationId)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server operation ID is invalid');
    }
  }

  private assertMembershipAvailable(): void {
    if (this.activeMembership) {
      throw new AppError('VALIDATION_ERROR', 'Another MCP Server membership operation is in progress');
    }
  }

  private assertTargetAvailable(serverId: string): void {
    if (this.activeTargets.has(serverId)) {
      throw new AppError('VALIDATION_ERROR', 'Another operation is already in progress for this MCP Server');
    }
  }

  private assertUniqueServerName(name: string, excludedServerId: string | null): void {
    const normalized = name.toLocaleLowerCase('en-US');
    if (this.state.servers.some((server) => server.id !== excludedServerId
      && server.name.toLocaleLowerCase('en-US') === normalized)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server name is already in use');
    }
  }

  private captureSource(sourceEntryId: string | null): McpServerSourceOption | null {
    if (sourceEntryId === null) return null;
    const source = this.currentInstalledSources().find((candidate) => candidate.id === sourceEntryId);
    if (!source) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server source is not currently installed');
    }
    return cloneMcpServerSourceOption(source);
  }

  private assertSourceCurrent(capture: McpServerSourceOption | null): void {
    if (capture === null) return;
    const current = this.currentInstalledSources().find((source) => source.id === capture.id);
    if (!current
      || current.name !== capture.name
      || current.publisher !== capture.publisher
      || current.installedAt !== capture.installedAt) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server source changed during the operation');
    }
  }

  private currentInstalledSources(): McpServerSourceOption[] {
    const hubState = this.hubReader();
    const hubError = mcpHubCatalogStateValidationError(hubState);
    if (hubError) throw new AppError('VALIDATION_ERROR', hubError);
    return hubState.entries
      .filter((entry) => entry.installationStatus === 'installed' && entry.installedAt !== null)
      .map((entry) => ({
        id: entry.id,
        name: entry.name,
        publisher: entry.publisher,
        installedAt: entry.installedAt as string,
      }));
  }

  private assertCurrentMembershipTransaction(
    transaction: McpServerCreateTransaction | McpServerDeleteTransaction,
  ): void {
    this.assertGeneration(transaction.generation);
    if (!this.membershipTransactionMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server membership transaction is stale');
    }
  }

  private assertCurrentTargetTransaction(
    transaction: Exclude<McpServerStoreTransaction, McpServerCreateTransaction>,
  ): void {
    this.assertGeneration(transaction.generation);
    if (!this.targetTransactionMatches(transaction)) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server target transaction is stale');
    }
  }

  private membershipTransactionMatches(
    transaction: McpServerCreateTransaction | McpServerDeleteTransaction,
  ): boolean {
    const active = this.activeMembership;
    return active?.kind === transaction.kind
      && active.operationId === transaction.operationId
      && active.generation === transaction.generation
      && membershipExpectedRevision(active) === membershipExpectedRevision(transaction);
  }

  private targetTransactionMatches(
    transaction: Exclude<McpServerStoreTransaction, McpServerCreateTransaction>,
  ): boolean {
    const active = this.activeTargets.get(transaction.input.serverId);
    return active?.kind === transaction.kind
      && active.operationId === transaction.operationId
      && active.generation === transaction.generation
      && active.input.serverId === transaction.input.serverId
      && active.input.expectedServerRevision === transaction.input.expectedServerRevision;
  }

  private connectionTemplate(serverId: string) {
    const fixture = this.fixture.connectionTests.find((entry) => entry.serverId === serverId);
    return cloneMcpServerConnectionTestReceipt(
      fixture?.receipt ?? this.fixture.defaults.connectionTest,
    );
  }

  private diagnosticTemplate(serverId: string): McpServerDiagnosticReport {
    const fixture = this.fixture.diagnostics.find((entry) => entry.serverId === serverId);
    return cloneMcpServerDiagnosticReport(
      fixture?.report ?? this.fixture.defaults.diagnostics,
    );
  }

  private toolCatalog(serverId: string): { toolsRevision: number; tools: McpServerToolsResult['tools'] } {
    const fixture = this.fixture.toolCatalogs.find((entry) => entry.serverId === serverId);
    return {
      toolsRevision: fixture?.toolsRevision ?? this.fixture.defaults.toolsRevision,
      tools: (fixture?.tools ?? this.fixture.defaults.tools).map(cloneMcpServerToolDefinition),
    };
  }

  private snapshotForState(state: McpServerStoreState): McpServerSnapshot {
    const snapshot: McpServerSnapshot = {
      catalogRevision: state.catalogRevision,
      capabilities: { ...mcpServerCapabilities },
      installedSources: this.currentInstalledSources(),
      servers: state.servers.map(cloneMcpServer),
    };
    const error = mcpServerSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return snapshot;
  }

  private assertValidState(state: McpServerStoreState): void {
    this.snapshotForState(state);
  }

  private assertValidResult(result: McpServerCanonicalMutationResult | McpServerToolsResult): void {
    const error = mcpServerOperationResultValidationError(result);
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }

  private loadFixture(): McpServerFixture {
    const fixture = this.fixtureFactory(this.currentInstalledSources());
    const detached = cloneMcpServerFixture(fixture);
    const error = mcpServerSnapshotValidationError(detached.snapshot);
    if (error) throw new Error(error);
    return detached;
  }
}

function stateFromFixture(fixture: McpServerFixture): McpServerStoreState {
  return {
    catalogRevision: fixture.snapshot.catalogRevision,
    servers: fixture.snapshot.servers.map(cloneMcpServer),
  };
}

function cloneState(state: McpServerStoreState): McpServerStoreState {
  return {
    catalogRevision: state.catalogRevision,
    servers: state.servers.map(cloneMcpServer),
  };
}

function replaceServer(state: McpServerStoreState, server: McpServer): McpServerStoreState {
  const next = cloneState(state);
  const index = next.servers.findIndex((candidate) => candidate.id === server.id);
  if (index < 0) throw new AppError('NOT_FOUND', 'MCP Server was not found');
  next.servers[index] = cloneMcpServer(server);
  return next;
}

function nextSortOrder(servers: McpServer[]): number {
  return servers.reduce((maximum, server) => Math.max(maximum, server.sortOrder), 0) + 10;
}

function membershipExpectedRevision(
  transaction: McpServerCreateTransaction | McpServerDeleteTransaction,
): number {
  return transaction.input.expectedCatalogRevision;
}

function cloneTransaction(transaction: McpServerStoreTransaction): McpServerStoreTransaction {
  switch (transaction.kind) {
    case 'create':
      return {
        ...transaction,
        input: cloneMcpServerOperationInput(transaction.input) as McpServerCreateInput,
        source: transaction.source === null ? null : cloneMcpServerSourceOption(transaction.source),
      };
    case 'update':
      return {
        ...transaction,
        input: cloneMcpServerOperationInput(transaction.input) as McpServerUpdateInput,
        source: transaction.source === null ? null : cloneMcpServerSourceOption(transaction.source),
      };
    case 'delete':
      return {
        ...transaction,
        input: cloneMcpServerOperationInput(transaction.input) as McpServerDeleteInput,
      };
    case 'enable':
    case 'disable':
    case 'restart':
      return {
        ...transaction,
        input: cloneMcpServerOperationInput(transaction.input) as McpServerEnableInput
          | McpServerDisableInput
          | McpServerRestartInput,
        previous: cloneMcpServer(transaction.previous),
      };
    case 'test-connection':
      return {
        ...transaction,
        input: cloneMcpServerOperationInput(transaction.input) as McpServerTestInput,
      };
    case 'run-diagnostics':
      return {
        ...transaction,
        input: cloneMcpServerOperationInput(transaction.input) as McpServerDiagnoseInput,
      };
    case 'list-tools':
      return {
        ...transaction,
        input: cloneMcpServerOperationInput(transaction.input) as McpServerListToolsInput,
      };
    default:
      return assertNever(transaction);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled MCP Server store value: ${String(value)}`);
}
