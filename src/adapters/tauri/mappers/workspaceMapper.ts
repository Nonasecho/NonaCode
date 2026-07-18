import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceKind,
  WorkspaceStatus,
} from '../../../domain/workspace';
import {
  expectArray,
  expectNullableString,
  expectRecord,
  expectString,
  invalidEnum,
} from './validation';

const WORKSPACE_KINDS = new Set<WorkspaceKind>(['default', 'managed', 'history']);
const WORKSPACE_STATUSES = new Set<WorkspaceStatus>(['available', 'missing']);

function mapWorkspaceKind(value: string, context: string): WorkspaceKind {
  if (!WORKSPACE_KINDS.has(value as WorkspaceKind)) return invalidEnum(context, 'kind', value);
  return value as WorkspaceKind;
}

function mapWorkspaceStatus(value: string, context: string): WorkspaceStatus {
  if (!WORKSPACE_STATUSES.has(value as WorkspaceStatus)) return invalidEnum(context, 'status', value);
  return value as WorkspaceStatus;
}

export function mapWorkspaceProjectIpc(value: unknown, index?: number): Workspace {
  const context = index === undefined ? 'workspace project' : `workspace catalog project ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    name: expectString(dto, 'name', context),
    path: expectString(dto, 'path', context),
    kind: mapWorkspaceKind(expectString(dto, 'kind', context), context),
    status: mapWorkspaceStatus(expectString(dto, 'status', context), context),
    lastOpenedAt: expectNullableString(dto, 'lastOpenedAt', context),
  };
}

export function mapWorkspaceCatalogIpc(value: unknown): WorkspaceCatalog {
  const context = 'workspace catalog';
  const dto = expectRecord(value, context);
  return {
    projects: expectArray(dto, 'projects', context).map((project, index) => mapWorkspaceProjectIpc(project, index)),
    activePath: expectString(dto, 'activePath', context),
  };
}
