import type { FileTreeService } from '../../contracts/FileTreeService';
import {
  cloneFileTreeMutationResult,
  cloneFileTreeSnapshot,
  fileTreeSnapshotValidationError,
  findFileTreeNode,
  type CreateFileTreeNodeInput,
  type DeleteFileTreeNodeInput,
  type FileTreeCapabilities,
  type FileTreeMutationResult,
  type FileTreeScopeInput,
  type FileTreeSnapshot,
  type RenameFileTreeNodeInput,
} from '../../domain/fileTree';
import { AppError } from '../../shared/types';

export class FileTreeController {
  private activeWorkspacePath: string | null = null;
  private readEpoch = 0;
  private mutationEpoch = 0;

  constructor(private readonly service: FileTreeService) {}

  getCapabilities(): FileTreeCapabilities {
    return { ...this.service.capabilities };
  }

  setActiveWorkspacePath(workspacePath: string | null): void {
    if (workspacePath === this.activeWorkspacePath) return;
    this.activeWorkspacePath = workspacePath;
    this.readEpoch += 1;
    this.mutationEpoch += 1;
  }

  getActiveWorkspacePath(): string | null {
    return this.activeWorkspacePath;
  }

  load(input: FileTreeScopeInput): Promise<FileTreeSnapshot | null> {
    return this.runRead(input, () => this.service.load(input));
  }

  refresh(input: FileTreeScopeInput): Promise<FileTreeSnapshot | null> {
    return this.runRead(input, () => this.service.refresh(input));
  }

  create(input: CreateFileTreeNodeInput): Promise<FileTreeMutationResult | null> {
    return this.runMutation(input, () => this.service.create(input));
  }

  rename(input: RenameFileTreeNodeInput): Promise<FileTreeMutationResult | null> {
    return this.runMutation(input, () => this.service.rename(input));
  }

  delete(input: DeleteFileTreeNodeInput): Promise<FileTreeMutationResult | null> {
    return this.runMutation(input, () => this.service.delete(input));
  }

  private async runRead(
    input: FileTreeScopeInput,
    operation: () => Promise<FileTreeSnapshot>,
  ): Promise<FileTreeSnapshot | null> {
    this.assertActiveWorkspace(input.workspacePath);
    const epoch = ++this.readEpoch;
    try {
      const snapshot = await operation();
      if (!this.isCurrentRead(epoch, input.workspacePath)) return null;
      this.validateSnapshot(snapshot, input.workspacePath);
      return cloneFileTreeSnapshot(snapshot);
    } catch (error) {
      if (!this.isCurrentRead(epoch, input.workspacePath)) return null;
      throw error;
    }
  }

  private async runMutation(
    input: FileTreeScopeInput,
    operation: () => Promise<FileTreeMutationResult>,
  ): Promise<FileTreeMutationResult | null> {
    this.assertActiveWorkspace(input.workspacePath);
    const epoch = ++this.mutationEpoch;
    try {
      const result = await operation();
      if (!this.isCurrentMutation(epoch, input.workspacePath)) return null;
      this.validateMutationResult(result, input.workspacePath);
      return cloneFileTreeMutationResult(result);
    } catch (error) {
      if (!this.isCurrentMutation(epoch, input.workspacePath)) return null;
      throw error;
    }
  }

  private validateSnapshot(snapshot: FileTreeSnapshot, workspacePath: string): void {
    const error = fileTreeSnapshotValidationError(snapshot, workspacePath);
    if (error) throw new AppError('VALIDATION_ERROR', error);
  }

  private validateMutationResult(result: FileTreeMutationResult, workspacePath: string): void {
    if (result.workspacePath !== workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'File tree mutation returned another workspace');
    }
    this.validateSnapshot(result.snapshot, workspacePath);
    if (!findFileTreeNode(result.snapshot.root, result.selectedPath)) {
      throw new AppError('VALIDATION_ERROR', 'File tree mutation returned an invalid next selection');
    }
  }

  private assertActiveWorkspace(workspacePath: string): void {
    if (workspacePath !== this.activeWorkspacePath) {
      throw new AppError('VALIDATION_ERROR', 'File tree request is outside the active workspace', {
        expectedWorkspacePath: this.activeWorkspacePath,
        requestedWorkspacePath: workspacePath,
      });
    }
  }

  private isCurrentRead(epoch: number, workspacePath: string): boolean {
    return epoch === this.readEpoch && workspacePath === this.activeWorkspacePath;
  }

  private isCurrentMutation(epoch: number, workspacePath: string): boolean {
    return epoch === this.mutationEpoch && workspacePath === this.activeWorkspacePath;
  }
}
