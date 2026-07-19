import type {
  SaveWorkspaceDocumentInput,
  SaveWorkspaceDocumentResult,
  WorkspaceDocument,
  WorkspaceDocumentCapabilities,
  WorkspaceDocumentScopeInput,
} from '../domain/workspaceDocument';

export interface WorkspaceDocumentService {
  readonly capabilities: WorkspaceDocumentCapabilities;
  load(input: WorkspaceDocumentScopeInput): Promise<WorkspaceDocument>;
  save(input: SaveWorkspaceDocumentInput): Promise<SaveWorkspaceDocumentResult>;
}
