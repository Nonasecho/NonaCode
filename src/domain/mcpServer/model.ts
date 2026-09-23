import { AppError } from '../../shared/types';
import { MCP_SERVER_COMMAND_MAX_LENGTH, MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH, MCP_SERVER_DESCRIPTION_MAX_LENGTH, MCP_SERVER_MAX_CONFIGURED_VALUES, MCP_SERVER_MAX_INSTALLED_SOURCES, MCP_SERVER_MAX_SERVERS, MCP_SERVER_MAX_TOOLS, MCP_SERVER_MAX_TOOL_PROPERTIES, MCP_SERVER_NAME_MAX_LENGTH, MCP_SERVER_TOOL_DESCRIPTION_MAX_LENGTH, MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH } from './constraints';
import { argumentArrayValidationError, arraysEqual, assertNever, boundedUniqueStringArrayValidationError, canonicalIsoTimestamp, canonicalTextValidationError, capabilitiesEqual, cloneMcpServer, cloneMcpServerConfiguredValue, cloneMcpServerDraft, cloneMcpServerSourceOption, cloneMcpServerToolDefinition, configuredNamesCorrespond, enumValidationError, httpUrlValidationError, isRecord, isStableMcpServerStatus, mcpServerConfiguredValueValidationError, mcpServerConnectionTestReceiptValidationError, mcpServerDeleteInputValidationError, mcpServerDiagnosticReportValidationError, mcpServerSourceOptionValidationError, mcpServerToolInputPropertyValidationError, mcpServerTransportDraftValidationError, normalizeMcpServerDraft, normalizeMcpServerTransportDraft, nullableCanonicalTextValidationError, nullableTimestampValidationError, orderedCollectionValidationError, positiveInteger, protocolIdValidationError, targetOperationInputValidationError, timestampValidationError, toolPropertyNameValidationError } from './foundation';
import { MCP_SERVER_HEALTH_STATUSES, MCP_SERVER_LIFECYCLE_STATUSES, type McpServer, type McpServerConfiguredValue, type McpServerConfiguredValueChange, type McpServerConnectionTestReceipt, type McpServerCreateInput, type McpServerDeleteInput, type McpServerDiagnoseInput, type McpServerDiagnosticReport, type McpServerDisableInput, type McpServerDraft, type McpServerEnableInput, type McpServerLifecycleStatus, type McpServerListToolsInput, type McpServerOperationInput, type McpServerOperationResult, type McpServerRestartInput, type McpServerSnapshot, type McpServerSourceOption, type McpServerTestInput, type McpServerToolDefinition, type McpServerTransport, type McpServerTransportDraft, type McpServerUpdateInput } from './types';

/**
 * Whole-model validation: the input factories, the draft and transport normalizers, and the validators that assemble and check complete model values (draft, transport, snapshot, result).
 *
 * Part of the split of the former 1 905-line `domain/mcpServer.ts`. The modules are
 * banded by the dependency order of the original declarations (the helper graph is
 * braided, so a cut by line ranges could not be acyclic); no symbol changed name or kind.
 */
export function createMcpServerCreateInput(
  draft: McpServerDraft,
  expectedCatalogRevision: number,
): McpServerCreateInput {
  return validatedOperationInput({
    action: 'create',
    expectedCatalogRevision,
    draft: normalizeMcpServerDraft(draft),
  }) as McpServerCreateInput;
}

export function createMcpServerUpdateInput(
  serverId: string,
  expectedServerRevision: number,
  draft: McpServerDraft,
): McpServerUpdateInput {
  return validatedOperationInput({
    action: 'update',
    serverId,
    expectedServerRevision,
    draft: normalizeMcpServerDraft(draft),
  }) as McpServerUpdateInput;
}

export function createMcpServerDeleteInput(
  serverId: string,
  expectedCatalogRevision: number,
  expectedServerRevision: number,
): McpServerDeleteInput {
  return validatedOperationInput({
    action: 'delete',
    serverId,
    expectedCatalogRevision,
    expectedServerRevision,
  }) as McpServerDeleteInput;
}

export function createMcpServerEnableInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerEnableInput {
  return validatedOperationInput({ action: 'enable', serverId, expectedServerRevision }) as McpServerEnableInput;
}

export function createMcpServerDisableInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerDisableInput {
  return validatedOperationInput({ action: 'disable', serverId, expectedServerRevision }) as McpServerDisableInput;
}

export function createMcpServerRestartInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerRestartInput {
  return validatedOperationInput({ action: 'restart', serverId, expectedServerRevision }) as McpServerRestartInput;
}

export function createMcpServerTestInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerTestInput {
  return validatedOperationInput({
    action: 'test-connection',
    serverId,
    expectedServerRevision,
  }) as McpServerTestInput;
}

export function createMcpServerDiagnoseInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerDiagnoseInput {
  return validatedOperationInput({
    action: 'run-diagnostics',
    serverId,
    expectedServerRevision,
  }) as McpServerDiagnoseInput;
}

export function createMcpServerListToolsInput(
  serverId: string,
  expectedServerRevision: number,
): McpServerListToolsInput {
  return validatedOperationInput({
    action: 'list-tools',
    serverId,
    expectedServerRevision,
  }) as McpServerListToolsInput;
}

export function cloneMcpServerSnapshot(snapshot: McpServerSnapshot): McpServerSnapshot {
  return {
    catalogRevision: snapshot.catalogRevision,
    capabilities: { ...snapshot.capabilities },
    installedSources: snapshot.installedSources.map(cloneMcpServerSourceOption),
    servers: snapshot.servers.map(cloneMcpServer),
  };
}

export function cloneMcpServerOperationInput(input: McpServerOperationInput): McpServerOperationInput {
  switch (input.action) {
    case 'create':
    case 'update':
      return { ...input, draft: cloneMcpServerDraft(input.draft) };
    case 'delete':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
    case 'list-tools':
      return { ...input };
    default:
      return assertNever(input);
  }
}

export function cloneMcpServerOperationResult(result: McpServerOperationResult): McpServerOperationResult {
  switch (result.action) {
    case 'create':
      return { action: 'create', catalogRevision: result.catalogRevision, server: cloneMcpServer(result.server) };
    case 'update':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
      return { action: result.action, server: cloneMcpServer(result.server) };
    case 'delete':
      return { ...result };
    case 'list-tools':
      return {
        ...result,
        tools: result.tools.map(cloneMcpServerToolDefinition),
      };
    default:
      return assertNever(result);
  }
}

export function materializeMcpServerTransport(
  draft: McpServerTransportDraft,
  current: McpServerTransport | null,
  updatedAt: string,
  allowKeep: boolean,
): McpServerTransport {
  const normalized = normalizeMcpServerTransportDraft(draft);
  const draftError = mcpServerTransportDraftValidationError(normalized, allowKeep);
  if (draftError) throw new AppError('VALIDATION_ERROR', draftError);
  if (!canonicalIsoTimestamp(updatedAt)) {
    throw new AppError('VALIDATION_ERROR', 'MCP Server configured-value timestamp is invalid');
  }

  switch (normalized.kind) {
    case 'stdio': {
      const currentValues = current?.kind === 'stdio' ? current.environment : [];
      return {
        kind: 'stdio',
        command: normalized.command,
        arguments: [...normalized.arguments],
        workingDirectory: normalized.workingDirectory,
        environment: materializeConfiguredValues(
          normalized.environment,
          currentValues,
          updatedAt,
          allowKeep,
        ),
      };
    }
    case 'streamable-http':
    case 'sse': {
      const currentValues = current?.kind === normalized.kind ? current.headers : [];
      return {
        kind: normalized.kind,
        url: normalized.url,
        headers: materializeConfiguredValues(normalized.headers, currentValues, updatedAt, allowKeep),
      };
    }
    default:
      return assertNever(normalized);
  }
}

export function mcpServerDraftCorrespondenceError(
  draft: McpServerDraft,
  server: McpServer,
): string | null {
  const normalized = normalizeMcpServerDraft(draft);
  const draftError = mcpServerDraftValidationError(normalized, true);
  if (draftError) return draftError;
  if (server.name !== normalized.name
    || server.description !== normalized.description
    || server.sourceEntryId !== normalized.sourceEntryId) {
    return 'MCP Server authored fields do not correspond';
  }
  if (server.transport.kind !== normalized.transport.kind) {
    return 'MCP Server transport kind does not correspond';
  }
  switch (normalized.transport.kind) {
    case 'stdio':
      if (server.transport.kind !== 'stdio') return 'MCP Server transport kind does not correspond';
      return server.transport.command === normalized.transport.command
        && arraysEqual(server.transport.arguments, normalized.transport.arguments)
        && server.transport.workingDirectory === normalized.transport.workingDirectory
        && configuredNamesCorrespond(normalized.transport.environment, server.transport.environment)
        ? null
        : 'MCP Server stdio transport does not correspond';
    case 'streamable-http':
    case 'sse':
      if (server.transport.kind !== normalized.transport.kind) {
        return 'MCP Server transport kind does not correspond';
      }
      return server.transport.url === normalized.transport.url
        && configuredNamesCorrespond(normalized.transport.headers, server.transport.headers)
        ? null
        : 'MCP Server HTTP transport does not correspond';
    default:
      return assertNever(normalized.transport);
  }
}

export function mcpServerOperationInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server operation input must be an object';
  switch (value.action) {
    case 'create':
      return mcpServerCreateInputValidationError(value);
    case 'update':
      return mcpServerUpdateInputValidationError(value);
    case 'delete':
      return mcpServerDeleteInputValidationError(value);
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics':
    case 'list-tools':
      return targetOperationInputValidationError(value, value.action);
    default:
      return 'MCP Server operation action is invalid';
  }
}

export function mcpServerCreateInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server create input must be an object';
  if (value.action !== 'create') return 'MCP Server create action is invalid';
  if (!positiveInteger(value.expectedCatalogRevision)) {
    return 'MCP Server expected catalog revision must be positive';
  }
  return mcpServerDraftValidationError(value.draft, false);
}

export function mcpServerUpdateInputValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server update input must be an object';
  if (value.action !== 'update') return 'MCP Server update action is invalid';
  return protocolIdValidationError(value.serverId, 'MCP Server ID')
    ?? (positiveInteger(value.expectedServerRevision)
      ? null
      : 'MCP Server expected revision must be positive')
    ?? mcpServerDraftValidationError(value.draft, true);
}

export function mcpServerDraftValidationError(value: unknown, allowKeep: boolean): string | null {
  if (!isRecord(value)) return 'MCP Server draft must be an object';
  return canonicalTextValidationError(value.name, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server name')
    ?? nullableCanonicalTextValidationError(
      value.description,
      MCP_SERVER_DESCRIPTION_MAX_LENGTH,
      'MCP Server description',
    )
    ?? (value.sourceEntryId === null
      ? null
      : protocolIdValidationError(value.sourceEntryId, 'MCP Server source entry ID'))
    ?? mcpServerTransportDraftValidationError(value.transport, allowKeep);
}

export function mcpServerTransportValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server transport must be an object';
  switch (value.kind) {
    case 'stdio':
      if ('url' in value || 'headers' in value) return 'MCP Server transport fields cannot coexist';
      return canonicalTextValidationError(
        value.command,
        MCP_SERVER_COMMAND_MAX_LENGTH,
        'MCP Server command',
      )
        ?? argumentArrayValidationError(value.arguments)
        ?? nullableCanonicalTextValidationError(
          value.workingDirectory,
          MCP_SERVER_WORKING_DIRECTORY_MAX_LENGTH,
          'MCP Server working directory',
        )
        ?? configuredValuesValidationError(value.environment, 'MCP Server environment', false);
    case 'streamable-http':
    case 'sse':
      if ('command' in value
        || 'arguments' in value
        || 'workingDirectory' in value
        || 'environment' in value) {
        return 'MCP Server transport fields cannot coexist';
      }
      return httpUrlValidationError(value.url)
        ?? configuredValuesValidationError(value.headers, 'MCP Server header', true);
    default:
      return 'MCP Server transport kind is invalid';
  }
}

export function mcpServerToolInputSchemaValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server tool input schema must be an object';
  if (value.type !== 'object' || value.additionalProperties !== false) {
    return 'MCP Server tool input schema metadata is invalid';
  }
  if (!isRecord(value.properties)) return 'MCP Server tool properties must be an object';
  const entries = Object.entries(value.properties);
  if (entries.length > MCP_SERVER_MAX_TOOL_PROPERTIES) {
    return 'MCP Server tool properties exceed the configured bound';
  }
  for (const [name, property] of entries) {
    const nameError = toolPropertyNameValidationError(name);
    if (nameError) return nameError;
    const propertyError = mcpServerToolInputPropertyValidationError(property);
    if (propertyError) return propertyError;
  }
  const requiredError = boundedUniqueStringArrayValidationError(
    value.required,
    MCP_SERVER_MAX_TOOL_PROPERTIES,
    MCP_SERVER_CONFIGURED_NAME_MAX_LENGTH,
    'MCP Server required property',
  );
  if (requiredError) return requiredError;
  const propertyNames = new Set(entries.map(([name]) => name));
  return (value.required as string[]).every((name) => propertyNames.has(name))
    ? null
    : 'MCP Server required property is unavailable';
}

export function mcpServerToolDefinitionValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server tool definition must be an object';
  const shapeError = protocolIdValidationError(value.id, 'MCP Server tool ID')
    ?? (positiveInteger(value.sortOrder) ? null : 'MCP Server tool order must be positive')
    ?? canonicalTextValidationError(value.name, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server tool name')
    ?? canonicalTextValidationError(
      value.description,
      MCP_SERVER_TOOL_DESCRIPTION_MAX_LENGTH,
      'MCP Server tool description',
    )
    ?? mcpServerToolInputSchemaValidationError(value.inputSchema);
  if (shapeError) return shapeError;
  if (value.hints === null) return null;
  if (!isRecord(value.hints)
    || typeof value.hints.readOnly !== 'boolean'
    || typeof value.hints.destructive !== 'boolean') {
    return 'MCP Server tool hints are invalid';
  }
  return value.hints.readOnly && value.hints.destructive
    ? 'MCP Server tool hints are inconsistent'
    : null;
}

export function mcpServerValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server must be an object';
  const shapeError = protocolIdValidationError(value.id, 'MCP Server ID')
    ?? (positiveInteger(value.revision) ? null : 'MCP Server revision must be positive')
    ?? (positiveInteger(value.sortOrder) ? null : 'MCP Server order must be positive')
    ?? canonicalTextValidationError(value.name, MCP_SERVER_NAME_MAX_LENGTH, 'MCP Server name')
    ?? nullableCanonicalTextValidationError(
      value.description,
      MCP_SERVER_DESCRIPTION_MAX_LENGTH,
      'MCP Server description',
    )
    ?? (value.sourceEntryId === null
      ? null
      : protocolIdValidationError(value.sourceEntryId, 'MCP Server source entry ID'))
    ?? mcpServerTransportValidationError(value.transport)
    ?? enumValidationError(
      value.lifecycleStatus,
      MCP_SERVER_LIFECYCLE_STATUSES,
      'MCP Server lifecycle status',
    )
    ?? enumValidationError(value.healthStatus, MCP_SERVER_HEALTH_STATUSES, 'MCP Server health status')
    ?? timestampValidationError(value.createdAt, 'MCP Server createdAt')
    ?? timestampValidationError(value.updatedAt, 'MCP Server updatedAt')
    ?? nullableTimestampValidationError(value.lastStartedAt, 'MCP Server lastStartedAt')
    ?? nullableTimestampValidationError(value.lastRestartedAt, 'MCP Server lastRestartedAt')
    ?? (value.lastTest === null ? null : mcpServerConnectionTestReceiptValidationError(value.lastTest))
    ?? (value.lastDiagnostics === null
      ? null
      : mcpServerDiagnosticReportValidationError(value.lastDiagnostics));
  if (shapeError) return shapeError;

  const createdAt = Date.parse(value.createdAt as string);
  const updatedAt = Date.parse(value.updatedAt as string);
  if (updatedAt < createdAt) return 'MCP Server updatedAt cannot precede createdAt';
  for (const [label, timestamp] of [
    ['lastStartedAt', value.lastStartedAt],
    ['lastRestartedAt', value.lastRestartedAt],
  ] as const) {
    if (timestamp !== null && (Date.parse(timestamp as string) < createdAt || Date.parse(timestamp as string) > updatedAt)) {
      return `MCP Server ${label} is outside the Server lifetime`;
    }
  }
  if (value.lastRestartedAt !== null && value.lastStartedAt === null) {
    return 'MCP Server lastRestartedAt requires lastStartedAt';
  }
  if ((value.lifecycleStatus === 'running'
    || value.lifecycleStatus === 'restarting')
    && value.lastStartedAt === null) {
    return 'Active MCP Server state requires lastStartedAt';
  }
  if (value.lastTest === null) {
    if (value.healthStatus !== 'untested') return 'Untested MCP Server cannot have a health result';
  } else {
    const receipt = value.lastTest as McpServerConnectionTestReceipt;
    if (value.healthStatus !== receipt.outcome) return 'MCP Server health status is inconsistent';
    if (Date.parse(receipt.testedAt) < createdAt || Date.parse(receipt.testedAt) > updatedAt) {
      return 'MCP Server testedAt is outside the Server lifetime';
    }
  }
  if (value.lastDiagnostics !== null) {
    const report = value.lastDiagnostics as McpServerDiagnosticReport;
    if (Date.parse(report.generatedAt) < createdAt || Date.parse(report.generatedAt) > updatedAt) {
      return 'MCP Server diagnostics timestamp is outside the Server lifetime';
    }
  }
  return null;
}

export function mcpServerSnapshotValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server snapshot must be an object';
  if (!positiveInteger(value.catalogRevision)) return 'MCP Server catalog revision must be positive';
  if (!capabilitiesEqual(value.capabilities)) return 'MCP Server capabilities are invalid';
  if (!Array.isArray(value.installedSources)
    || value.installedSources.length > MCP_SERVER_MAX_INSTALLED_SOURCES) {
    return 'MCP Server installed sources must be a bounded array';
  }
  if (!Array.isArray(value.servers) || value.servers.length > MCP_SERVER_MAX_SERVERS) {
    return 'MCP Servers must be a bounded array';
  }
  const sourceIds = new Set<string>();
  for (const source of value.installedSources) {
    const sourceError = mcpServerSourceOptionValidationError(source);
    if (sourceError) return sourceError;
    const sourceId = (source as McpServerSourceOption).id;
    if (sourceIds.has(sourceId)) return 'Duplicate MCP Server source ID';
    sourceIds.add(sourceId);
  }
  const serversError = orderedCollectionValidationError(
    value.servers,
    mcpServerValidationError,
    'MCP Server',
  );
  if (serversError) return serversError;
  const names = new Set<string>();
  for (const server of value.servers as McpServer[]) {
    if (server.sourceEntryId !== null && !sourceIds.has(server.sourceEntryId)) {
      return 'MCP Server source reference is not currently installed';
    }
    const normalizedName = server.name.toLocaleLowerCase('en-US');
    if (names.has(normalizedName)) return 'Duplicate MCP Server name';
    names.add(normalizedName);
  }
  return null;
}

export function mcpServerOperationResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server operation result must be an object';
  switch (value.action) {
    case 'create':
      return positiveInteger(value.catalogRevision)
        ? mcpServerValidationError(value.server)
        : 'MCP Server catalog revision must be positive';
    case 'update':
      return serverResultValidationError(value, 'disabled');
    case 'delete':
      return protocolIdValidationError(value.serverId, 'MCP Server ID')
        ?? (positiveInteger(value.serverRevision) ? null : 'MCP Server revision must be positive')
        ?? (positiveInteger(value.catalogRevision) ? null : 'MCP Server catalog revision must be positive');
    case 'enable':
    case 'restart':
      return serverResultValidationError(value, 'running');
    case 'disable':
      return serverResultValidationError(value, 'disabled');
    case 'test-connection': {
      const serverError = serverResultValidationError(value);
      if (serverError) return serverError;
      return (value.server as McpServer).lastTest === null
        ? 'MCP Server connection-test result is incomplete'
        : null;
    }
    case 'run-diagnostics': {
      const serverError = serverResultValidationError(value);
      if (serverError) return serverError;
      return (value.server as McpServer).lastDiagnostics === null
        ? 'MCP Server diagnostic result is incomplete'
        : null;
    }
    case 'list-tools':
      return mcpServerToolsResultValidationError(value);
    default:
      return 'MCP Server operation result action is invalid';
  }
}

export function mcpServerToolsResultValidationError(value: unknown): string | null {
  if (!isRecord(value)) return 'MCP Server tools result must be an object';
  if (value.action !== 'list-tools') return 'MCP Server tools result action is invalid';
  const shapeError = protocolIdValidationError(value.serverId, 'MCP Server ID')
    ?? (positiveInteger(value.serverRevision) ? null : 'MCP Server revision must be positive')
    ?? (positiveInteger(value.toolsRevision) ? null : 'MCP Server tools revision must be positive');
  if (shapeError) return shapeError;
  if (!Array.isArray(value.tools) || value.tools.length > MCP_SERVER_MAX_TOOLS) {
    return 'MCP Server tools must be a bounded array';
  }
  const toolsError = orderedCollectionValidationError(
    value.tools,
    mcpServerToolDefinitionValidationError,
    'MCP Server tool',
  );
  if (toolsError) return toolsError;
  const names = new Set<string>();
  for (const tool of value.tools as McpServerToolDefinition[]) {
    const normalizedName = tool.name.toLocaleLowerCase('en-US');
    if (names.has(normalizedName)) return 'Duplicate MCP Server tool name';
    names.add(normalizedName);
  }
  if (!Number.isInteger(value.total) || value.total !== value.tools.length) {
    return 'MCP Server tools total is inconsistent';
  }
  return value.hasMore === false && value.nextCursor === null
    ? null
    : 'MCP Server tools bounded-result metadata is invalid';
}

export function configuredValuesValidationError(
  value: unknown,
  label: string,
  caseInsensitiveNames: boolean,
): string | null {
  if (!Array.isArray(value) || value.length > MCP_SERVER_MAX_CONFIGURED_VALUES) {
    return `${label} values must be a bounded array`;
  }
  const names = new Set<string>();
  for (const configuredValue of value) {
    const configuredError = mcpServerConfiguredValueValidationError(configuredValue);
    if (configuredError) return configuredError;
    const name = (configuredValue as McpServerConfiguredValue).name;
    const comparisonName = caseInsensitiveNames ? name.toLocaleLowerCase('en-US') : name;
    if (names.has(comparisonName)) return `Duplicate ${label} name`;
    names.add(comparisonName);
  }
  return null;
}

export function materializeConfiguredValues(
  changes: McpServerConfiguredValueChange[],
  current: McpServerConfiguredValue[],
  updatedAt: string,
  allowKeep: boolean,
): McpServerConfiguredValue[] {
  const currentError = configuredValuesValidationError(current, 'MCP Server current configured', false);
  if (currentError) throw new AppError('VALIDATION_ERROR', currentError);
  const currentByName = new Map(current.map((value) => [value.name, value]));
  return changes.map((change) => {
    if (change.action === 'set') {
      return {
        name: change.name,
        status: 'configured',
        updatedAt,
      };
    }
    if (!allowKeep) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configured keep is unavailable');
    }
    const existing = currentByName.get(change.name);
    if (!existing) {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configured keep references an unavailable name');
    }
    if (existing.status !== 'configured') {
      throw new AppError('VALIDATION_ERROR', 'MCP Server configured keep requires a configured value');
    }
    return cloneMcpServerConfiguredValue(existing);
  });
}

export function serverResultValidationError(
  value: Record<string, unknown>,
  expectedStatus?: McpServerLifecycleStatus,
): string | null {
  const serverError = mcpServerValidationError(value.server);
  if (serverError) return serverError;
  const server = value.server as McpServer;
  if (expectedStatus !== undefined && server.lifecycleStatus !== expectedStatus) {
    return 'MCP Server operation final status is invalid';
  }
  return isStableMcpServerStatus(server.lifecycleStatus)
    ? null
    : 'MCP Server operation result cannot retain a transient status';
}

export function validatedOperationInput(input: McpServerOperationInput): McpServerOperationInput {
  const error = mcpServerOperationInputValidationError(input);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return cloneMcpServerOperationInput(input);
}
