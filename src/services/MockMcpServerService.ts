import type { McpServerService } from '../contracts/McpServerService';
import {
  cloneMcpServerOperationInput,
  mcpServerCapabilities,
  mcpServerOperationInputValidationError,
  type McpServerCapabilities,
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
  type McpServerRestartInput,
  type McpServerRestartResult,
  type McpServerSnapshot,
  type McpServerTestInput,
  type McpServerTestResult,
  type McpServerToolsResult,
  type McpServerUpdateInput,
  type McpServerUpdateResult,
} from '../domain/mcpServer';
import { MockMcpServerStore } from '../mocks/MockMcpServerStore';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const LOAD_DELAY_MS = 45;
const CREATE_DELAY_MS = 80;
const UPDATE_DELAY_MS = 70;
const DELETE_DELAY_MS = 60;
const LIFECYCLE_DELAY_MS = 80;
const TEST_DELAY_MS = 65;
const DIAGNOSTIC_DELAY_MS = 75;
const TOOLS_DELAY_MS = 55;

export class MockMcpServerService implements McpServerService {
  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockMcpServerStore = new MockMcpServerStore(),
  ) {}

  getCapabilities(): McpServerCapabilities {
    return { ...mcpServerCapabilities };
  }

  async load(): Promise<McpServerSnapshot> {
    const generation = this.store.getGeneration();
    await this.prepare('mcpServer.load', LOAD_DELAY_MS);
    this.store.assertGeneration(generation);
    return this.store.read();
  }

  async create(input: McpServerCreateInput): Promise<McpServerCreateResult> {
    const detachedInput = this.validatedInput(input, 'create') as McpServerCreateInput;
    const generation = this.store.getGeneration();
    this.runtime.logEvent('mcpServer.create');
    const transaction = this.store.beginCreate(detachedInput, this.runtime.nextId('mcp-create'));
    try {
      this.runtime.maybeThrow('mcpServer.create');
      await this.runtime.delay(CREATE_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeCreate(
        transaction,
        this.runtime.nextId('mcp-server'),
        this.runtime.isoNow(),
      );
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async update(input: McpServerUpdateInput): Promise<McpServerUpdateResult> {
    const detachedInput = this.validatedInput(input, 'update') as McpServerUpdateInput;
    const generation = this.store.getGeneration();
    this.runtime.logEvent('mcpServer.update');
    const transaction = this.store.beginUpdate(detachedInput, this.runtime.nextId('mcp-update'));
    try {
      this.runtime.maybeThrow('mcpServer.update');
      await this.runtime.delay(UPDATE_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeUpdate(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async delete(input: McpServerDeleteInput): Promise<McpServerDeleteResult> {
    const detachedInput = this.validatedInput(input, 'delete') as McpServerDeleteInput;
    const generation = this.store.getGeneration();
    this.runtime.logEvent('mcpServer.delete');
    const transaction = this.store.beginDelete(detachedInput, this.runtime.nextId('mcp-delete'));
    try {
      this.runtime.maybeThrow('mcpServer.delete');
      await this.runtime.delay(DELETE_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeDelete(transaction);
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async enable(input: McpServerEnableInput): Promise<McpServerEnableResult> {
    return this.lifecycle(input, 'mcpServer.enable');
  }

  async disable(input: McpServerDisableInput): Promise<McpServerDisableResult> {
    return this.lifecycle(input, 'mcpServer.disable');
  }

  async restart(input: McpServerRestartInput): Promise<McpServerRestartResult> {
    return this.lifecycle(input, 'mcpServer.restart');
  }

  async testConnection(input: McpServerTestInput): Promise<McpServerTestResult> {
    const detachedInput = this.validatedInput(input, 'test-connection') as McpServerTestInput;
    const generation = this.store.getGeneration();
    this.runtime.logEvent('mcpServer.test');
    const transaction = this.store.beginTest(detachedInput, this.runtime.nextId('mcp-test'));
    try {
      this.runtime.maybeThrow('mcpServer.test');
      await this.runtime.delay(TEST_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeTest(
        transaction,
        this.runtime.nextId('mcp-connection-test'),
        this.runtime.isoNow(),
      );
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async diagnose(input: McpServerDiagnoseInput): Promise<McpServerDiagnoseResult> {
    const detachedInput = this.validatedInput(input, 'run-diagnostics') as McpServerDiagnoseInput;
    const generation = this.store.getGeneration();
    this.runtime.logEvent('mcpServer.diagnose');
    const transaction = this.store.beginDiagnostics(detachedInput, this.runtime.nextId('mcp-diagnose'));
    try {
      this.runtime.maybeThrow('mcpServer.diagnose');
      await this.runtime.delay(DIAGNOSTIC_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeDiagnostics(
        transaction,
        this.runtime.nextId('mcp-diagnostic-report'),
        this.runtime.isoNow(),
      );
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  async listTools(input: McpServerListToolsInput): Promise<McpServerToolsResult> {
    const detachedInput = this.validatedInput(input, 'list-tools') as McpServerListToolsInput;
    const generation = this.store.getGeneration();
    this.runtime.logEvent('mcpServer.listTools');
    const transaction = this.store.beginListTools(detachedInput, this.runtime.nextId('mcp-list-tools'));
    try {
      this.runtime.maybeThrow('mcpServer.listTools');
      await this.runtime.delay(TOOLS_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeListTools(transaction);
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  reset(): void {
    this.store.reset();
  }

  private async lifecycle(
    input: McpServerEnableInput,
    operation: 'mcpServer.enable',
  ): Promise<McpServerEnableResult>;
  private async lifecycle(
    input: McpServerDisableInput,
    operation: 'mcpServer.disable',
  ): Promise<McpServerDisableResult>;
  private async lifecycle(
    input: McpServerRestartInput,
    operation: 'mcpServer.restart',
  ): Promise<McpServerRestartResult>;
  private async lifecycle(
    input: McpServerEnableInput | McpServerDisableInput | McpServerRestartInput,
    operation: 'mcpServer.enable' | 'mcpServer.disable' | 'mcpServer.restart',
  ): Promise<McpServerEnableResult | McpServerDisableResult | McpServerRestartResult> {
    const detachedInput = this.validatedInput(input, input.action) as McpServerEnableInput
      | McpServerDisableInput
      | McpServerRestartInput;
    const generation = this.store.getGeneration();
    this.runtime.logEvent(operation);
    const transaction = this.store.beginLifecycle(detachedInput, this.runtime.nextId(`mcp-${input.action}`));
    try {
      this.runtime.maybeThrow(operation);
      await this.runtime.delay(LIFECYCLE_DELAY_MS);
      this.store.assertGeneration(generation);
      return this.store.completeLifecycle(transaction, this.runtime.isoNow());
    } catch (cause) {
      this.store.rollback(transaction);
      throw cause;
    }
  }

  private validatedInput(
    input: unknown,
    expectedAction: McpServerCreateInput['action']
      | McpServerUpdateInput['action']
      | McpServerDeleteInput['action']
      | McpServerEnableInput['action']
      | McpServerDisableInput['action']
      | McpServerRestartInput['action']
      | McpServerTestInput['action']
      | McpServerDiagnoseInput['action']
      | McpServerListToolsInput['action'],
  ) {
    const error = mcpServerOperationInputValidationError(input);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    if ((input as { action: string }).action !== expectedAction) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server operation action is invalid');
    }
    return cloneMcpServerOperationInput(input as McpServerCreateInput
      | McpServerUpdateInput
      | McpServerDeleteInput
      | McpServerEnableInput
      | McpServerDisableInput
      | McpServerRestartInput
      | McpServerTestInput
      | McpServerDiagnoseInput
      | McpServerListToolsInput);
  }

  private async prepare(operation: string, delayMs: number): Promise<void> {
    this.runtime.logEvent(operation);
    this.runtime.maybeThrow(operation);
    await this.runtime.delay(delayMs);
  }
}
