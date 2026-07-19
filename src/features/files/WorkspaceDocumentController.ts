import type { WorkspaceDocumentService } from '../../contracts/WorkspaceDocumentService';
import {
  cloneSaveWorkspaceDocumentResult,
  cloneWorkspaceDocument,
  saveWorkspaceDocumentResultValidationError,
  workspaceDocumentValidationError,
  type SaveWorkspaceDocumentInput,
  type SaveWorkspaceDocumentResult,
  type WorkspaceDocument,
  type WorkspaceDocumentCapabilities,
  type WorkspaceDocumentScopeInput,
} from '../../domain/workspaceDocument';
import { AppError } from '../../shared/types';

interface SelectedDocumentScope {
  nodeId: string;
  path: string;
}

export class WorkspaceDocumentController {
  private activeWorkspacePath: string | null = null;
  private selectedScope: SelectedDocumentScope | null = null;
  private loadEpoch = 0;
  private saveEpoch = 0;

  constructor(private readonly service: WorkspaceDocumentService) {}

  getCapabilities(): WorkspaceDocumentCapabilities {
    return { ...this.service.capabilities };
  }

  setActiveSelection(
    workspacePath: string | null,
    selection: SelectedDocumentScope | null,
  ): void {
    if (
      workspacePath === this.activeWorkspacePath
      && selection?.nodeId === this.selectedScope?.nodeId
      && selection?.path === this.selectedScope?.path
    ) {
      return;
    }
    this.activeWorkspacePath = workspacePath;
    this.selectedScope = selection ? { ...selection } : null;
    this.loadEpoch += 1;
    this.saveEpoch += 1;
  }

  isActiveSelection(workspacePath: string, nodeId: string, path: string): boolean {
    return (
      workspacePath === this.activeWorkspacePath
      && nodeId === this.selectedScope?.nodeId
      && path === this.selectedScope.path
    );
  }

  async load(input: WorkspaceDocumentScopeInput): Promise<WorkspaceDocument | null> {
    this.assertActiveScope(input);
    const epoch = ++this.loadEpoch;
    try {
      const document = await this.service.load(input);
      if (!this.isCurrentLoad(epoch, input)) return null;
      const error = workspaceDocumentValidationError(document, input);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneWorkspaceDocument(document);
    } catch (error) {
      if (!this.isCurrentLoad(epoch, input)) return null;
      throw error;
    }
  }

  async save(input: SaveWorkspaceDocumentInput): Promise<SaveWorkspaceDocumentResult | null> {
    this.assertActiveScope(input);
    const epoch = ++this.saveEpoch;
    try {
      const result = await this.service.save(input);
      if (!this.isCurrentSave(epoch, input)) return null;
      const error = saveWorkspaceDocumentResultValidationError(result, input);
      if (error) throw new AppError('VALIDATION_ERROR', error);
      return cloneSaveWorkspaceDocumentResult(result);
    } catch (error) {
      if (!this.isCurrentSave(epoch, input)) return null;
      throw error;
    }
  }

  private assertActiveScope(input: WorkspaceDocumentScopeInput): void {
    if (
      input.workspacePath !== this.activeWorkspacePath
      || input.nodeId !== this.selectedScope?.nodeId
      || input.path !== this.selectedScope.path
    ) {
      throw new AppError('VALIDATION_ERROR', 'Workspace document request is outside the active selection');
    }
  }

  private isCurrentLoad(epoch: number, input: WorkspaceDocumentScopeInput): boolean {
    return epoch === this.loadEpoch && this.matchesActiveScope(input);
  }

  private isCurrentSave(epoch: number, input: WorkspaceDocumentScopeInput): boolean {
    return epoch === this.saveEpoch && this.matchesActiveScope(input);
  }

  private matchesActiveScope(input: WorkspaceDocumentScopeInput): boolean {
    return (
      input.workspacePath === this.activeWorkspacePath
      && input.nodeId === this.selectedScope?.nodeId
      && input.path === this.selectedScope.path
    );
  }
}
