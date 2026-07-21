import type { McpServerService } from '../../contracts/McpServerService';
import {
  cloneMcpServerOperationInput,
  cloneMcpServerOperationResult,
  cloneMcpServerSnapshot,
  mcpServerOperationInputValidationError,
  mcpServerOperationResultCorrespondenceError,
  mcpServerOperationResultValidationError,
  mcpServerSnapshotValidationError,
  type McpServerCreateInput,
  type McpServerCreateResult,
  type McpServerDeleteInput,
  type McpServerDeleteResult,
  type McpServerDiagnoseInput,
  type McpServerDiagnoseResult,
  type McpServerDisableInput,
  type McpServerDisableResult,
  type McpServerEnableInput,
  type McpServerEnableResult,
  type McpServerListToolsInput,
  type McpServerOperationInput,
  type McpServerOperationResult,
  type McpServerRestartInput,
  type McpServerRestartResult,
  type McpServerSnapshot,
  type McpServerTestInput,
  type McpServerTestResult,
  type McpServerToolsResult,
  type McpServerUpdateInput,
  type McpServerUpdateResult,
} from '../../domain/mcpServer';
import { AppError } from '../../shared/types';

interface OperationScope {
  catalog: boolean;
  serverId: string | null;
  mutatesCanonicalState: boolean;
}

export class McpServerController {
  private globalEpoch = 0;
  private loadEpoch = 0;
  private catalogEpoch = 0;
  private readonly serverEpochs = new Map<string, number>();

  constructor(private readonly service: McpServerService) {}

  cancelLoad(): void {
    this.loadEpoch += 1;
  }

  cancelCatalog(): void {
    this.catalogEpoch += 1;
  }

  cancelServer(serverId: string): void {
    this.serverEpochs.set(serverId, this.serverEpoch(serverId) + 1);
  }

  cancelAll(): void {
    this.globalEpoch += 1;
    this.loadEpoch += 1;
    this.catalogEpoch += 1;
    this.serverEpochs.clear();
  }

  async load(): Promise<McpServerSnapshot | null> {
    const globalEpoch = this.globalEpoch;
    const epoch = ++this.loadEpoch;
    try {
      const snapshot = await this.service.load();
      if (globalEpoch !== this.globalEpoch || epoch !== this.loadEpoch) return null;
      const error = mcpServerSnapshotValidationError(snapshot);
      if (error) throw new AppError('IPC_ERROR', error);
      return cloneMcpServerSnapshot(snapshot);
    } catch (cause) {
      if (globalEpoch !== this.globalEpoch || epoch !== this.loadEpoch) return null;
      throw cause;
    }
  }

  async create(input: McpServerCreateInput): Promise<McpServerCreateResult | null> {
    return this.runOperation(input, {
      catalog: true,
      serverId: null,
      mutatesCanonicalState: true,
    }, (detached) => this.service.create(detached));
  }

  async update(input: McpServerUpdateInput): Promise<McpServerUpdateResult | null> {
    return this.runOperation(input, {
      catalog: false,
      serverId: input.serverId,
      mutatesCanonicalState: true,
    }, (detached) => this.service.update(detached));
  }

  async delete(input: McpServerDeleteInput): Promise<McpServerDeleteResult | null> {
    return this.runOperation(input, {
      catalog: true,
      serverId: input.serverId,
      mutatesCanonicalState: true,
    }, (detached) => this.service.delete(detached));
  }

  async enable(input: McpServerEnableInput): Promise<McpServerEnableResult | null> {
    return this.runOperation(input, {
      catalog: false,
      serverId: input.serverId,
      mutatesCanonicalState: true,
    }, (detached) => this.service.enable(detached));
  }

  async disable(input: McpServerDisableInput): Promise<McpServerDisableResult | null> {
    return this.runOperation(input, {
      catalog: false,
      serverId: input.serverId,
      mutatesCanonicalState: true,
    }, (detached) => this.service.disable(detached));
  }

  async restart(input: McpServerRestartInput): Promise<McpServerRestartResult | null> {
    return this.runOperation(input, {
      catalog: false,
      serverId: input.serverId,
      mutatesCanonicalState: true,
    }, (detached) => this.service.restart(detached));
  }

  async testConnection(input: McpServerTestInput): Promise<McpServerTestResult | null> {
    return this.runOperation(input, {
      catalog: false,
      serverId: input.serverId,
      mutatesCanonicalState: true,
    }, (detached) => this.service.testConnection(detached));
  }

  async diagnose(input: McpServerDiagnoseInput): Promise<McpServerDiagnoseResult | null> {
    return this.runOperation(input, {
      catalog: false,
      serverId: input.serverId,
      mutatesCanonicalState: true,
    }, (detached) => this.service.diagnose(detached));
  }

  async listTools(input: McpServerListToolsInput): Promise<McpServerToolsResult | null> {
    return this.runOperation(input, {
      catalog: false,
      serverId: input.serverId,
      mutatesCanonicalState: false,
    }, (detached) => this.service.listTools(detached));
  }

  private async runOperation<TInput extends McpServerOperationInput, TResult extends McpServerOperationResult>(
    input: TInput,
    scope: OperationScope,
    execute: (input: TInput) => Promise<TResult>,
  ): Promise<TResult | null> {
    const inputError = mcpServerOperationInputValidationError(input);
    if (inputError) throw new AppError('VALIDATION_ERROR', inputError);
    const detachedInput = cloneMcpServerOperationInput(input) as TInput;
    const globalEpoch = this.globalEpoch;
    const catalogEpoch = scope.catalog ? ++this.catalogEpoch : this.catalogEpoch;
    const serverEpoch = scope.serverId === null
      ? null
      : this.nextServerEpoch(scope.serverId);
    if (scope.mutatesCanonicalState) this.loadEpoch += 1;

    try {
      const result = await execute(detachedInput);
      if (!this.operationIsCurrent(globalEpoch, catalogEpoch, serverEpoch, scope)) return null;
      if (scope.mutatesCanonicalState) this.loadEpoch += 1;
      validateOperationResult(detachedInput, result);
      return cloneMcpServerOperationResult(result) as TResult;
    } catch (cause) {
      if (!this.operationIsCurrent(globalEpoch, catalogEpoch, serverEpoch, scope)) return null;
      if (scope.mutatesCanonicalState) this.loadEpoch += 1;
      throw cause;
    }
  }

  private operationIsCurrent(
    globalEpoch: number,
    catalogEpoch: number,
    serverEpoch: number | null,
    scope: OperationScope,
  ): boolean {
    return globalEpoch === this.globalEpoch
      && (!scope.catalog || catalogEpoch === this.catalogEpoch)
      && (scope.serverId === null
        || (serverEpoch !== null && serverEpoch === this.serverEpoch(scope.serverId)));
  }

  private nextServerEpoch(serverId: string): number {
    const next = this.serverEpoch(serverId) + 1;
    this.serverEpochs.set(serverId, next);
    return next;
  }

  private serverEpoch(serverId: string): number {
    return this.serverEpochs.get(serverId) ?? 0;
  }
}

function validateOperationResult(
  input: McpServerOperationInput,
  result: McpServerOperationResult,
): void {
  const resultError = mcpServerOperationResultValidationError(result);
  if (resultError) throw new AppError('IPC_ERROR', resultError);
  const correspondenceError = mcpServerOperationResultCorrespondenceError(input, result);
  if (correspondenceError) throw new AppError('IPC_ERROR', correspondenceError);
}
