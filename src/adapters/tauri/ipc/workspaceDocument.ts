import type {
  SaveWorkspaceDocumentInput,
  SaveWorkspaceDocumentResult,
  WorkspaceDocument,
  WorkspaceDocumentScopeInput,
} from '../../../domain/workspaceDocument';
import type { FileTreeSnapshotIpcDto } from './fileTree';

export interface WorkspaceDocumentIpcDto {
  workspacePath: string;
  nodeId: string;
  path: string;
  name: string;
  kind: string;
  mimeType: string;
  language: string | null;
  encoding: string | null;
  editable: boolean;
  content: string | null;
  image: unknown;
  revision: number;
  modifiedAt: string;
  sizeBytes: number;
}

export interface SaveWorkspaceDocumentResultIpcDto {
  workspacePath: string;
  document: WorkspaceDocumentIpcDto;
  snapshot: FileTreeSnapshotIpcDto;
}

export interface WorkspaceDocumentScopeIpcArgs extends Record<string, unknown> {
  input: WorkspaceDocumentScopeInput;
}

export interface WorkspaceDocumentSaveIpcArgs extends Record<string, unknown> {
  input: SaveWorkspaceDocumentInput;
}

export type WorkspaceDocumentResult = WorkspaceDocument;
export type SaveWorkspaceDocumentResultResult = SaveWorkspaceDocumentResult;
