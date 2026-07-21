import {
  type McpServer,
  type McpServerConfiguredValue,
  type McpServerConfiguredValueChange,
  type McpServerDraft,
  type McpServerTransportKind,
} from './mcpServer';

export interface McpServerConfiguredValueRow {
  key: number;
  name: string;
  value: string;
  originalName: string | null;
  status: McpServerConfiguredValue['status'] | null;
  updatedAt: string | null;
}

export interface McpServerFormModel {
  key: number;
  mode: 'create' | 'edit';
  serverId: string | null;
  name: string;
  description: string;
  sourceEntryId: string;
  transportKind: McpServerTransportKind;
  command: string;
  argumentsText: string;
  workingDirectory: string;
  url: string;
  configuredValues: McpServerConfiguredValueRow[];
}

export function createMcpServerForm(
  key: number,
  sourceEntryId: string,
): McpServerFormModel {
  return {
    key,
    mode: 'create',
    serverId: null,
    name: '',
    description: '',
    sourceEntryId,
    transportKind: 'stdio',
    command: '',
    argumentsText: '',
    workingDirectory: '',
    url: '',
    configuredValues: [],
  };
}

export function editMcpServerForm(
  server: McpServer,
  key: number,
  nextRowKey: () => number,
): McpServerFormModel {
  const configuredValues = server.transport.kind === 'stdio'
    ? server.transport.environment
    : server.transport.headers;
  return {
    key,
    mode: 'edit',
    serverId: server.id,
    name: server.name,
    description: server.description ?? '',
    sourceEntryId: server.sourceEntryId ?? '',
    transportKind: server.transport.kind,
    command: server.transport.kind === 'stdio' ? server.transport.command : '',
    argumentsText: server.transport.kind === 'stdio' ? server.transport.arguments.join('\n') : '',
    workingDirectory: server.transport.kind === 'stdio' ? server.transport.workingDirectory ?? '' : '',
    url: server.transport.kind === 'stdio' ? '' : server.transport.url,
    configuredValues: configuredValues.map((value) => ({
      key: nextRowKey(),
      name: value.name,
      value: '',
      originalName: value.name,
      status: value.status,
      updatedAt: value.updatedAt,
    })),
  };
}

export function createEmptyMcpServerConfiguredValueRow(
  key: number,
): McpServerConfiguredValueRow {
  return { key, name: '', value: '', originalName: null, status: null, updatedAt: null };
}

export function appendMcpServerConfiguredValueRow(
  current: readonly McpServerConfiguredValueRow[],
  key: number,
): McpServerConfiguredValueRow[] {
  return [...current, createEmptyMcpServerConfiguredValueRow(key)];
}

export function canKeepMcpServerConfiguredValueRow(
  row: McpServerConfiguredValueRow,
): boolean {
  return row.originalName !== null
    && row.originalName === row.name
    && row.status === 'configured';
}

export function mcpServerFormToDraft(form: McpServerFormModel): McpServerDraft {
  const configuredValues: McpServerConfiguredValueChange[] = form.configuredValues.map((row) => (
    canKeepMcpServerConfiguredValueRow(row) && row.value === ''
      ? { name: row.name, action: 'keep' as const }
      : { name: row.name, action: 'set' as const, value: row.value }
  ));
  return {
    name: form.name,
    description: form.description.trim() === '' ? null : form.description,
    sourceEntryId: form.sourceEntryId === '' ? null : form.sourceEntryId,
    transport: form.transportKind === 'stdio'
      ? {
          kind: 'stdio',
          command: form.command,
          arguments: form.argumentsText
            .split(/\r?\n/)
            .map((argument) => argument.trim())
            .filter((argument) => argument !== ''),
          workingDirectory: form.workingDirectory.trim() === '' ? null : form.workingDirectory,
          environment: configuredValues,
        }
      : {
          kind: form.transportKind,
          url: form.url,
          headers: configuredValues,
        },
  };
}
