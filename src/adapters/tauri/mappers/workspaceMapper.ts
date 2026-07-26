import type {
  Workspace,
  WorkspaceCatalog,
  WorkspaceKind,
  WorkspaceStatus,
} from '../../../domain/workspace';
import {
  expectArray,
  expectEnum,
  expectNullableString,
  expectRecord,
  expectString,
} from './validation';

const WORKSPACE_KINDS = ['default', 'managed', 'history'] as const satisfies readonly WorkspaceKind[];
const WORKSPACE_STATUSES = ['available', 'missing'] as const satisfies readonly WorkspaceStatus[];

export function mapWorkspaceProjectIpc(value: unknown, index?: number): Workspace {
  const context = index === undefined ? 'workspace project' : `workspace catalog project ${index}`;
  const dto = expectRecord(value, context);
  return {
    id: expectString(dto, 'id', context),
    name: expectString(dto, 'name', context),
    path: expectString(dto, 'path', context),
    kind: expectEnum(dto, 'kind', WORKSPACE_KINDS, context),
    status: expectEnum(dto, 'status', WORKSPACE_STATUSES, context),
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
