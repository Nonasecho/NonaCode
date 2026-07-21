import type {
  McpServerCapabilities,
  McpServerCreateInput,
  McpServerCreateResult,
  McpServerDeleteInput,
  McpServerDeleteResult,
  McpServerDiagnoseInput,
  McpServerDiagnoseResult,
  McpServerDisableInput,
  McpServerDisableResult,
  McpServerEnableInput,
  McpServerEnableResult,
  McpServerListToolsInput,
  McpServerRestartInput,
  McpServerRestartResult,
  McpServerSnapshot,
  McpServerTestInput,
  McpServerTestResult,
  McpServerToolsResult,
  McpServerUpdateInput,
  McpServerUpdateResult,
} from '../domain/mcpServer';

export interface McpServerService {
  getCapabilities(): McpServerCapabilities;
  load(): Promise<McpServerSnapshot>;
  create(input: McpServerCreateInput): Promise<McpServerCreateResult>;
  update(input: McpServerUpdateInput): Promise<McpServerUpdateResult>;
  delete(input: McpServerDeleteInput): Promise<McpServerDeleteResult>;
  enable(input: McpServerEnableInput): Promise<McpServerEnableResult>;
  disable(input: McpServerDisableInput): Promise<McpServerDisableResult>;
  restart(input: McpServerRestartInput): Promise<McpServerRestartResult>;
  testConnection(input: McpServerTestInput): Promise<McpServerTestResult>;
  diagnose(input: McpServerDiagnoseInput): Promise<McpServerDiagnoseResult>;
  listTools(input: McpServerListToolsInput): Promise<McpServerToolsResult>;
}
