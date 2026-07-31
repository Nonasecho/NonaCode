import type {
  SaveWorkspaceDocumentResult,
  WorkspaceDocument,
  WorkspaceDocumentKind,
} from '../../../domain/workspaceDocument';
import {
  cloneSaveWorkspaceDocumentResult,
  cloneWorkspaceDocument,
  saveWorkspaceDocumentResultValidationError,
  workspaceDocumentValidationError,
} from '../../../domain/workspaceDocument';
import { AppError } from '../../../shared/types';
import {
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectString,
} from './validation';
import { mapFileTreeSnapshotRaw } from './fileTreeMapper';

const WORKSPACE_DOCUMENT_KINDS = [
  'text',
  'markdown',
  'code',
  'image',
  'unsupported',
] as const satisfies readonly WorkspaceDocumentKind[];

export function mapWorkspaceDocumentIpc(value: unknown): WorkspaceDocument {
  return cloneWorkspaceDocument(mapWorkspaceDocumentRaw(value));
}

export function mapSaveWorkspaceDocumentResultIpc(value: unknown): SaveWorkspaceDocumentResult {
  return cloneSaveWorkspaceDocumentResult(mapSaveWorkspaceDocumentResultRaw(value));
}

function mapWorkspaceDocumentRaw(value: unknown): WorkspaceDocument {
  const context = 'workspace document';
  const dto = expectRecord(value, context);
  const encoding = expectNullableString(dto, 'encoding', context);
  if (encoding !== null && encoding !== 'utf-8') {
    throw invalidDomain(context, 'Workspace document encoding must be UTF-8');
  }
  const document: WorkspaceDocument = {
    workspacePath: expectString(dto, 'workspacePath', context),
    nodeId: expectString(dto, 'nodeId', context),
    path: expectString(dto, 'path', context),
    name: expectString(dto, 'name', context),
    kind: expectEnum(dto, 'kind', WORKSPACE_DOCUMENT_KINDS, context),
    mimeType: expectString(dto, 'mimeType', context),
    language: expectNullableString(dto, 'language', context),
    encoding: encoding as 'utf-8' | null,
    editable: expectBoolean(dto, 'editable', context),
    content: expectNullableString(dto, 'content', context),
    image: null,
    revision: expectNumber(dto, 'revision', context),
    modifiedAt: expectString(dto, 'modifiedAt', context),
    sizeBytes: expectNumber(dto, 'sizeBytes', context),
  };
  const error = workspaceDocumentValidationError(document);
  if (error) throw invalidDomain(context, error);
  return document;
}

function mapSaveWorkspaceDocumentResultRaw(value: unknown): SaveWorkspaceDocumentResult {
  const context = 'workspace document save result';
  const dto = expectRecord(value, context);
  const document = mapWorkspaceDocumentRaw(dto.document);
  const snapshot = mapFileTreeSnapshotRaw(dto.snapshot);
  const result: SaveWorkspaceDocumentResult = {
    workspacePath: expectString(dto, 'workspacePath', context),
    document,
    snapshot,
  };
  // Validate the full result, then re-check with the save input shape. The
  // backend guarantees baseRevision+1 and matching content; the mapper only
  // has the returned document, so it asserts the structural invariants the
  // save validator enforces without an input (workspace + node identity).
  const error = saveWorkspaceDocumentResultValidationError(result, {
    workspacePath: result.workspacePath,
    nodeId: document.nodeId,
    path: document.path,
    baseRevision: document.revision - 1,
    content: document.content ?? '',
  });
  if (error) throw invalidDomain(context, error);
  return result;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
