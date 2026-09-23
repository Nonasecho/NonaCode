import { AppError } from '../../shared/types';
import { assertNever, cloneMcpServer, correspondingServerResult } from './foundation';
import { cloneMcpServerSnapshot, mcpServerDraftCorrespondenceError, mcpServerOperationInputValidationError, mcpServerOperationResultValidationError, mcpServerSnapshotValidationError } from './model';
import { type McpServerCanonicalMutationResult, type McpServerOperationInput, type McpServerOperationResult, type McpServerSnapshot } from './types';

/**
 * The canonical result of an operation: merging an adapter result with the domain value, and the correspondence check between the two.
 *
 * Part of the split of the former 1 905-line `domain/mcpServer.ts`. The modules are
 * banded by the dependency order of the original declarations (the helper graph is
 * braided, so a cut by line ranges could not be acyclic); no symbol changed name or kind.
 */
export function mergeMcpServerCanonicalResult(
  snapshot: McpServerSnapshot,
  result: McpServerCanonicalMutationResult,
): McpServerSnapshot {
  const snapshotError = mcpServerSnapshotValidationError(snapshot);
  if (snapshotError) throw new AppError('VALIDATION_ERROR', snapshotError);
  const resultError = mcpServerOperationResultValidationError(result);
  if (resultError) throw new AppError('VALIDATION_ERROR', resultError);

  let next: McpServerSnapshot;
  switch (result.action) {
    case 'create':
      if (result.catalogRevision !== snapshot.catalogRevision + 1) {
        throw new AppError('VALIDATION_ERROR', 'Created MCP Server catalog revision is not current');
      }
      if (snapshot.servers.some((server) => server.id === result.server.id)) {
        throw new AppError('VALIDATION_ERROR', 'Created MCP Server is already present in the current snapshot');
      }
      next = {
        ...cloneMcpServerSnapshot(snapshot),
        catalogRevision: result.catalogRevision,
        servers: [...snapshot.servers.map(cloneMcpServer), cloneMcpServer(result.server)],
      };
      break;
    case 'delete': {
      const current = snapshot.servers.find((server) => server.id === result.serverId);
      if (!current) {
        throw new AppError('VALIDATION_ERROR', 'Deleted MCP Server is not present in the current snapshot');
      }
      if (result.serverRevision !== current.revision
        || result.catalogRevision !== snapshot.catalogRevision + 1) {
        throw new AppError('VALIDATION_ERROR', 'Deleted MCP Server result is stale');
      }
      next = {
        ...cloneMcpServerSnapshot(snapshot),
        catalogRevision: result.catalogRevision,
        servers: snapshot.servers
          .filter((server) => server.id !== result.serverId)
          .map(cloneMcpServer),
      };
      break;
    }
    case 'update':
    case 'enable':
    case 'disable':
    case 'restart':
    case 'test-connection':
    case 'run-diagnostics': {
      const current = snapshot.servers.find((server) => server.id === result.server.id);
      if (!current) {
        throw new AppError('VALIDATION_ERROR', 'Updated MCP Server is not present in the current snapshot');
      }
      if (result.server.revision !== current.revision + 1) {
        throw new AppError('VALIDATION_ERROR', 'Updated MCP Server result is stale');
      }
      if (result.action === 'test-connection'
        && current.lastTest?.id === result.server.lastTest?.id) {
        throw new AppError('VALIDATION_ERROR', 'MCP Server connection-test receipt was not advanced');
      }
      if (result.action === 'run-diagnostics'
        && current.lastDiagnostics?.id === result.server.lastDiagnostics?.id) {
        throw new AppError('VALIDATION_ERROR', 'MCP Server diagnostic report was not advanced');
      }
      next = {
        ...cloneMcpServerSnapshot(snapshot),
        servers: snapshot.servers.map((server) => server.id === result.server.id
          ? cloneMcpServer(result.server)
          : cloneMcpServer(server)),
      };
      break;
    }
    default:
      return assertNever(result);
  }

  const nextError = mcpServerSnapshotValidationError(next);
  if (nextError) throw new AppError('VALIDATION_ERROR', nextError);
  return next;
}

export function mcpServerOperationResultCorrespondenceError(
  input: McpServerOperationInput,
  result: McpServerOperationResult,
): string | null {
  const inputError = mcpServerOperationInputValidationError(input);
  if (inputError) return inputError;
  const resultError = mcpServerOperationResultValidationError(result);
  if (resultError) return resultError;
  if (input.action !== result.action) return 'MCP Server operation result action does not correspond';

  switch (input.action) {
    case 'create': {
      if (result.action !== 'create') return 'MCP Server create result action does not correspond';
      if (result.catalogRevision !== input.expectedCatalogRevision + 1) {
        return 'MCP Server create catalog revision does not correspond';
      }
      if (result.server.revision !== 1 || result.server.lifecycleStatus !== 'disabled') {
        return 'Created MCP Server state does not correspond';
      }
      return mcpServerDraftCorrespondenceError(input.draft, result.server);
    }
    case 'update': {
      if (result.action !== 'update') return 'MCP Server update result action does not correspond';
      if (result.server.id !== input.serverId
        || result.server.revision !== input.expectedServerRevision + 1
        || result.server.lifecycleStatus !== 'disabled') {
        return 'Updated MCP Server state does not correspond';
      }
      return mcpServerDraftCorrespondenceError(input.draft, result.server);
    }
    case 'delete':
      if (result.action !== 'delete') return 'MCP Server delete result action does not correspond';
      return result.serverId === input.serverId
        && result.serverRevision === input.expectedServerRevision
        && result.catalogRevision === input.expectedCatalogRevision + 1
        ? null
        : 'Deleted MCP Server result does not correspond';
    case 'enable':
      return correspondingServerResult(
        result,
        'enable',
        input.serverId,
        input.expectedServerRevision,
        'running',
      );
    case 'disable':
      return correspondingServerResult(
        result,
        'disable',
        input.serverId,
        input.expectedServerRevision,
        'disabled',
      );
    case 'restart':
      return correspondingServerResult(
        result,
        'restart',
        input.serverId,
        input.expectedServerRevision,
        'running',
      );
    case 'test-connection': {
      const correspondence = correspondingServerResult(
        result,
        'test-connection',
        input.serverId,
        input.expectedServerRevision,
      );
      if (correspondence) return correspondence;
      return result.action === 'test-connection' && result.server.lastTest !== null
        ? null
        : 'MCP Server connection-test result is incomplete';
    }
    case 'run-diagnostics': {
      const correspondence = correspondingServerResult(
        result,
        'run-diagnostics',
        input.serverId,
        input.expectedServerRevision,
      );
      if (correspondence) return correspondence;
      return result.action === 'run-diagnostics' && result.server.lastDiagnostics !== null
        ? null
        : 'MCP Server diagnostic result is incomplete';
    }
    case 'list-tools':
      if (result.action !== 'list-tools') return 'MCP Server tools result action does not correspond';
      return result.serverId === input.serverId && result.serverRevision === input.expectedServerRevision
        ? null
        : 'MCP Server tools result does not correspond';
    default:
      return assertNever(input);
  }
}
