import type {
  McpHubBrowseInput,
  McpHubBrowseResult,
  McpHubCapabilities,
  McpHubInstallInput,
  McpHubInstallResult,
} from '../domain/mcpHub';

export interface McpHubService {
  getCapabilities(): McpHubCapabilities;
  browse(input: McpHubBrowseInput): Promise<McpHubBrowseResult>;
  install(input: McpHubInstallInput): Promise<McpHubInstallResult>;
}
