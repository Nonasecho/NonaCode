import type { FileTreeService } from '../contracts/FileTreeService';
import {
  cloneFileTreeMutationResult,
  cloneFileTreeSnapshot,
  fileTreeNameValidationError,
  fileTreeSiblingKey,
  fileTreeSnapshotValidationError,
  findFileTreeNode,
  findFileTreeParent,
  joinFileTreePath,
  sortFileTreeChildren,
  type CreateFileTreeNodeInput,
  type DeleteFileTreeNodeInput,
  type FileTreeMutationResult,
  type FileTreeNode,
  type FileTreeScopeInput,
  type FileTreeSnapshot,
  type RenameFileTreeNodeInput,
} from '../domain/fileTree';
import {
  createRuntimeFileTreeNodeFixture,
  initialFileTreeFixtures,
  mockFileTreeCapabilities,
} from '../mocks/fixtures/fileTreeFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';
import { AppError } from '../shared/types';

const READ_DELAY_MS = 50;
const REFRESH_DELAY_MS = 75;
const MUTATION_DELAY_MS = 100;

export class MockFileTreeService implements FileTreeService {
  readonly capabilities = mockFileTreeCapabilities;

  private snapshots = new Map<string, FileTreeSnapshot>();

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly fixtures: readonly FileTreeSnapshot[] = initialFileTreeFixtures,
  ) {
    this.reset();
  }

  reset(): void {
    this.snapshots = new Map();
    for (const fixture of this.fixtures) {
      const snapshot = cloneFileTreeSnapshot(fixture);
      const error = fileTreeSnapshotValidationError(snapshot);
      if (error) throw new Error(`Invalid file tree fixture: ${error}`);
      this.snapshots.set(snapshot.workspacePath, snapshot);
    }
  }

  async load(input: FileTreeScopeInput): Promise<FileTreeSnapshot> {
    this.runtime.logEvent('fileTree.load');
    this.runtime.maybeThrow('fileTree.load');
    await this.runtime.delay(READ_DELAY_MS);
    return cloneFileTreeSnapshot(this.requireSnapshot(input.workspacePath));
  }

  async refresh(input: FileTreeScopeInput): Promise<FileTreeSnapshot> {
    this.runtime.logEvent('fileTree.refresh');
    this.runtime.maybeThrow('fileTree.refresh');
    await this.runtime.delay(REFRESH_DELAY_MS);
    return cloneFileTreeSnapshot(this.requireSnapshot(input.workspacePath));
  }

  async create(input: CreateFileTreeNodeInput): Promise<FileTreeMutationResult> {
    this.runtime.logEvent('fileTree.create');
    this.runtime.maybeThrow('fileTree.create');
    await this.runtime.delay(MUTATION_DELAY_MS);

    const snapshot = this.mutableSnapshot(input.workspacePath);
    const name = this.validateName(input.name, snapshot);
    const parent = findFileTreeNode(snapshot.root, input.parentPath);
    if (!parent) throw new AppError('NOT_FOUND', `Parent folder not found: ${input.parentPath}`);
    if (parent.kind !== 'directory') {
      throw new AppError('VALIDATION_ERROR', 'Files cannot contain child nodes');
    }
    this.ensureSiblingNameAvailable(parent, name, snapshot);

    const path = joinFileTreePath(parent.path, name, snapshot.separator);
    const node: FileTreeNode = createRuntimeFileTreeNodeFixture(
      this.runtime.nextId(input.kind === 'directory' ? 'mock-folder' : 'mock-file'),
      snapshot.workspacePath,
      parent.path,
      path,
      name,
      input.kind,
      this.runtime.isoNow(),
    );
    parent.children.push(node);
    sortFileTreeChildren(parent, snapshot.separator);
    snapshot.revision += 1;

    return this.storeMutation(snapshot, path);
  }

  async rename(input: RenameFileTreeNodeInput): Promise<FileTreeMutationResult> {
    this.runtime.logEvent('fileTree.rename');
    this.runtime.maybeThrow('fileTree.rename');
    await this.runtime.delay(MUTATION_DELAY_MS);

    const snapshot = this.mutableSnapshot(input.workspacePath);
    if (input.path === snapshot.root.path) {
      throw new AppError('VALIDATION_ERROR', 'The workspace root cannot be renamed');
    }
    const node = findFileTreeNode(snapshot.root, input.path);
    if (!node) throw new AppError('NOT_FOUND', `File tree node not found: ${input.path}`);
    const parent = findFileTreeParent(snapshot.root, input.path);
    if (!parent) throw new AppError('VALIDATION_ERROR', 'File tree node has no parent folder');

    const name = this.validateName(input.name, snapshot);
    this.ensureSiblingNameAvailable(parent, name, snapshot, node.id);
    node.name = name;
    node.modifiedAt = this.runtime.isoNow();
    rewriteNodePaths(node, parent.path, snapshot.separator);
    sortFileTreeChildren(parent, snapshot.separator);
    snapshot.revision += 1;

    return this.storeMutation(snapshot, node.path);
  }

  async delete(input: DeleteFileTreeNodeInput): Promise<FileTreeMutationResult> {
    this.runtime.logEvent('fileTree.delete');
    this.runtime.maybeThrow('fileTree.delete');
    await this.runtime.delay(MUTATION_DELAY_MS);

    const snapshot = this.mutableSnapshot(input.workspacePath);
    if (input.path === snapshot.root.path) {
      throw new AppError('VALIDATION_ERROR', 'The workspace root cannot be deleted');
    }
    const parent = findFileTreeParent(snapshot.root, input.path);
    if (!parent) throw new AppError('NOT_FOUND', `File tree node not found: ${input.path}`);
    const index = parent.children.findIndex((child) => child.path === input.path);
    if (index < 0) throw new AppError('NOT_FOUND', `File tree node not found: ${input.path}`);
    parent.children.splice(index, 1);
    snapshot.revision += 1;

    return this.storeMutation(snapshot, parent.path);
  }

  private requireSnapshot(workspacePath: string): FileTreeSnapshot {
    const snapshot = this.snapshots.get(workspacePath);
    if (!snapshot) throw new AppError('NOT_FOUND', `File tree workspace not found: ${workspacePath}`);
    return snapshot;
  }

  private mutableSnapshot(workspacePath: string): FileTreeSnapshot {
    return cloneFileTreeSnapshot(this.requireSnapshot(workspacePath));
  }

  private validateName(name: string, snapshot: FileTreeSnapshot): string {
    const error = fileTreeNameValidationError(name, snapshot.separator);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    return name.trim();
  }

  private ensureSiblingNameAvailable(
    parent: FileTreeNode,
    name: string,
    snapshot: FileTreeSnapshot,
    excludedNodeId?: string,
  ): void {
    const key = fileTreeSiblingKey(name, snapshot.separator);
    const collision = parent.children.some((child) => (
      child.id !== excludedNodeId && fileTreeSiblingKey(child.name, snapshot.separator) === key
    ));
    if (collision) throw new AppError('VALIDATION_ERROR', `A sibling named "${name}" already exists`);
  }

  private storeMutation(snapshot: FileTreeSnapshot, selectedPath: string): FileTreeMutationResult {
    const error = fileTreeSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.snapshots.set(snapshot.workspacePath, snapshot);
    return cloneFileTreeMutationResult({
      workspacePath: snapshot.workspacePath,
      snapshot,
      selectedPath,
    });
  }
}

function rewriteNodePaths(
  node: FileTreeNode,
  parentPath: string,
  separator: FileTreeSnapshot['separator'],
): void {
  node.parentPath = parentPath;
  node.path = joinFileTreePath(parentPath, node.name, separator);
  for (const child of node.children) rewriteNodePaths(child, node.path, separator);
}
