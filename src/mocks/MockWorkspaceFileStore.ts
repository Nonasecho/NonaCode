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
  type FileTreeSnapshot,
  type RenameFileTreeNodeInput,
} from '../domain/fileTree';
import {
  MAX_WORKSPACE_DOCUMENT_BYTES,
  classifyEditableWorkspaceDocumentName,
  cloneSaveWorkspaceDocumentResult,
  cloneWorkspaceDocument,
  workspaceDocumentUtf8Size,
  workspaceDocumentValidationError,
  type SaveWorkspaceDocumentInput,
  type SaveWorkspaceDocumentResult,
  type WorkspaceDocument,
} from '../domain/workspaceDocument';
import { AppError } from '../shared/types';
import {
  createRuntimeFileTreeNodeFixture,
  initialFileTreeFixtures,
} from './fixtures/fileTreeFixtures';
import {
  cloneWorkspaceDocumentFixturePayload,
  initialWorkspaceDocumentFixtures,
  type WorkspaceDocumentFixturePayload,
} from './fixtures/workspaceDocumentFixtures';

export class MockWorkspaceFileStore {
  private snapshots = new Map<string, FileTreeSnapshot>();
  private documents = new Map<string, Map<string, WorkspaceDocumentFixturePayload>>();

  constructor(
    private readonly treeFixtures: readonly FileTreeSnapshot[] = initialFileTreeFixtures,
    private readonly documentFixtures: readonly WorkspaceDocumentFixturePayload[] = initialWorkspaceDocumentFixtures,
  ) {
    this.reset();
  }

  reset(): void {
    const snapshots = new Map<string, FileTreeSnapshot>();
    for (const fixture of this.treeFixtures) {
      const snapshot = cloneFileTreeSnapshot(fixture);
      const error = fileTreeSnapshotValidationError(snapshot);
      if (error) throw new Error('Invalid file tree fixture: ' + error);
      if (snapshots.has(snapshot.workspacePath)) {
        throw new Error('Duplicate file tree workspace fixture: ' + snapshot.workspacePath);
      }
      snapshots.set(snapshot.workspacePath, snapshot);
    }

    const documents = new Map<string, Map<string, WorkspaceDocumentFixturePayload>>();
    for (const fixture of this.documentFixtures) {
      const snapshot = snapshots.get(fixture.workspacePath);
      if (!snapshot) throw new Error('Workspace document fixture has no tree: ' + fixture.workspacePath);
      const node = findFileTreeNodeById(snapshot.root, fixture.nodeId);
      if (!node || node.kind !== 'file') {
        throw new Error('Workspace document fixture has no file node: ' + fixture.nodeId);
      }
      let workspaceDocuments = documents.get(fixture.workspacePath);
      if (!workspaceDocuments) {
        workspaceDocuments = new Map();
        documents.set(fixture.workspacePath, workspaceDocuments);
      }
      if (workspaceDocuments.has(fixture.nodeId)) {
        throw new Error('Duplicate workspace document fixture: ' + fixture.nodeId);
      }
      const clonedFixture = cloneWorkspaceDocumentFixturePayload(fixture);
      const document = projectWorkspaceDocument(snapshot, node, clonedFixture);
      const error = workspaceDocumentValidationError(document);
      if (error) throw new Error('Invalid workspace document fixture: ' + error);
      if (node.sizeBytes !== document.sizeBytes || node.modifiedAt !== document.modifiedAt) {
        throw new Error('Workspace document fixture metadata differs from its tree node: ' + fixture.nodeId);
      }
      workspaceDocuments.set(fixture.nodeId, clonedFixture);
    }

    for (const snapshot of snapshots.values()) {
      const workspaceDocuments = documents.get(snapshot.workspacePath) ?? new Map();
      forEachFileNode(snapshot.root, (node) => {
        if (!workspaceDocuments.has(node.id)) {
          throw new Error('File tree node has no workspace document fixture: ' + node.id);
        }
      });
    }

    this.snapshots = snapshots;
    this.documents = documents;
  }

  loadTree(workspacePath: string): FileTreeSnapshot {
    return cloneFileTreeSnapshot(this.requireSnapshot(workspacePath));
  }

  loadDocument(workspacePath: string, nodeId: string, path: string): WorkspaceDocument {
    const snapshot = this.requireSnapshot(workspacePath);
    const node = this.requireFileNode(snapshot, nodeId, path);
    const fixture = this.requireDocumentFixture(workspacePath, nodeId);
    return cloneWorkspaceDocument(projectWorkspaceDocument(snapshot, node, fixture));
  }

  loadDocuments(workspacePath: string): WorkspaceDocument[] {
    const snapshot = this.requireSnapshot(workspacePath);
    const documents: WorkspaceDocument[] = [];
    forEachFileNode(snapshot.root, (node) => {
      const fixture = this.requireDocumentFixture(workspacePath, node.id);
      documents.push(cloneWorkspaceDocument(projectWorkspaceDocument(snapshot, node, fixture)));
    });
    return documents.sort((left, right) => left.path === right.path ? 0 : left.path < right.path ? -1 : 1);
  }

  create(
    input: CreateFileTreeNodeInput,
    nodeId: string,
    modifiedAt: string,
  ): FileTreeMutationResult {
    const snapshot = this.mutableSnapshot(input.workspacePath);
    const documents = this.mutableDocuments(input.workspacePath);
    const name = validateName(input.name, snapshot);
    const parent = findFileTreeNode(snapshot.root, input.parentPath);
    if (!parent) throw new AppError('NOT_FOUND', 'Parent folder not found: ' + input.parentPath);
    if (parent.kind !== 'directory') {
      throw new AppError('VALIDATION_ERROR', 'Files cannot contain child nodes');
    }
    ensureSiblingNameAvailable(parent, name, snapshot);
    if (findFileTreeNodeById(snapshot.root, nodeId)) {
      throw new AppError('VALIDATION_ERROR', 'File tree node ID already exists: ' + nodeId);
    }

    const path = joinFileTreePath(parent.path, name, snapshot.separator);
    const node = createRuntimeFileTreeNodeFixture(
      nodeId,
      snapshot.workspacePath,
      parent.path,
      path,
      name,
      input.kind,
      modifiedAt,
    );
    parent.children.push(node);
    sortFileTreeChildren(parent, snapshot.separator);
    snapshot.revision += 1;
    if (node.kind === 'file') {
      documents.set(node.id, {
        workspacePath: snapshot.workspacePath,
        nodeId: node.id,
        storageKind: 'text',
        content: '',
        revision: 1,
        modifiedAt,
      });
    }
    return this.commitMutation(snapshot, documents, path);
  }

  rename(input: RenameFileTreeNodeInput, modifiedAt: string): FileTreeMutationResult {
    const snapshot = this.mutableSnapshot(input.workspacePath);
    const documents = this.mutableDocuments(input.workspacePath);
    if (input.path === snapshot.root.path) {
      throw new AppError('VALIDATION_ERROR', 'The workspace root cannot be renamed');
    }
    const node = findFileTreeNode(snapshot.root, input.path);
    if (!node) throw new AppError('NOT_FOUND', 'File tree node not found: ' + input.path);
    const parent = findFileTreeParent(snapshot.root, input.path);
    if (!parent) throw new AppError('VALIDATION_ERROR', 'File tree node has no parent folder');

    const name = validateName(input.name, snapshot);
    ensureSiblingNameAvailable(parent, name, snapshot, node.id);
    node.name = name;
    node.modifiedAt = modifiedAt;
    rewriteNodePaths(node, parent.path, snapshot.separator);
    sortFileTreeChildren(parent, snapshot.separator);
    snapshot.revision += 1;
    return this.commitMutation(snapshot, documents, node.path);
  }

  delete(input: DeleteFileTreeNodeInput): FileTreeMutationResult {
    const snapshot = this.mutableSnapshot(input.workspacePath);
    const documents = this.mutableDocuments(input.workspacePath);
    if (input.path === snapshot.root.path) {
      throw new AppError('VALIDATION_ERROR', 'The workspace root cannot be deleted');
    }
    const parent = findFileTreeParent(snapshot.root, input.path);
    if (!parent) throw new AppError('NOT_FOUND', 'File tree node not found: ' + input.path);
    const index = parent.children.findIndex((child) => child.path === input.path);
    if (index < 0) throw new AppError('NOT_FOUND', 'File tree node not found: ' + input.path);
    collectNodeIds(parent.children[index]).forEach((nodeId) => documents.delete(nodeId));
    parent.children.splice(index, 1);
    snapshot.revision += 1;
    return this.commitMutation(snapshot, documents, parent.path);
  }

  save(input: SaveWorkspaceDocumentInput, modifiedAt: string): SaveWorkspaceDocumentResult {
    if (!Number.isInteger(input.baseRevision) || input.baseRevision < 1) {
      throw new AppError('VALIDATION_ERROR', 'Document base revision must be a positive integer');
    }
    if (typeof input.content !== 'string') {
      throw new AppError('VALIDATION_ERROR', 'Document content must be a string');
    }
    const sizeBytes = workspaceDocumentUtf8Size(input.content);
    if (sizeBytes > MAX_WORKSPACE_DOCUMENT_BYTES) {
      throw new AppError('VALIDATION_ERROR', 'Document content exceeds the Mock editor size limit');
    }

    const snapshot = this.mutableSnapshot(input.workspacePath);
    const documents = this.mutableDocuments(input.workspacePath);
    const node = this.requireFileNode(snapshot, input.nodeId, input.path);
    const fixture = documents.get(input.nodeId);
    if (!fixture) throw new AppError('NOT_FOUND', 'Workspace document not found: ' + input.nodeId);
    if (fixture.storageKind !== 'text') {
      throw new AppError('UNSUPPORTED_OPERATION', 'This workspace document is preview-only');
    }
    if (fixture.revision !== input.baseRevision) {
      throw new AppError('VALIDATION_ERROR', 'Workspace document revision is stale');
    }

    const nextFixture: WorkspaceDocumentFixturePayload = {
      ...fixture,
      content: input.content,
      revision: fixture.revision + 1,
      modifiedAt,
    };
    documents.set(input.nodeId, nextFixture);
    node.modifiedAt = modifiedAt;
    node.sizeBytes = sizeBytes;
    snapshot.revision += 1;

    const result: SaveWorkspaceDocumentResult = {
      workspacePath: input.workspacePath,
      document: projectWorkspaceDocument(snapshot, node, nextFixture),
      snapshot,
    };
    const treeError = fileTreeSnapshotValidationError(snapshot, input.workspacePath);
    const documentError = workspaceDocumentValidationError(result.document, input);
    if (treeError || documentError) {
      throw new AppError('VALIDATION_ERROR', treeError ?? documentError ?? 'Invalid document save');
    }
    this.snapshots.set(input.workspacePath, snapshot);
    this.documents.set(input.workspacePath, documents);
    return cloneSaveWorkspaceDocumentResult(result);
  }

  private requireSnapshot(workspacePath: string): FileTreeSnapshot {
    const snapshot = this.snapshots.get(workspacePath);
    if (!snapshot) throw new AppError('NOT_FOUND', 'File tree workspace not found: ' + workspacePath);
    return snapshot;
  }

  private mutableSnapshot(workspacePath: string): FileTreeSnapshot {
    return cloneFileTreeSnapshot(this.requireSnapshot(workspacePath));
  }

  private mutableDocuments(workspacePath: string): Map<string, WorkspaceDocumentFixturePayload> {
    const documents = this.documents.get(workspacePath) ?? new Map();
    return new Map(
      [...documents.entries()].map(([nodeId, fixture]) => [
        nodeId,
        cloneWorkspaceDocumentFixturePayload(fixture),
      ]),
    );
  }

  private requireFileNode(snapshot: FileTreeSnapshot, nodeId: string, path: string): FileTreeNode {
    const node = findFileTreeNode(snapshot.root, path);
    if (!node || node.id !== nodeId) {
      throw new AppError('NOT_FOUND', 'Workspace file node not found: ' + path);
    }
    if (node.kind !== 'file') {
      throw new AppError('VALIDATION_ERROR', 'Workspace documents cannot target directories');
    }
    return node;
  }

  private requireDocumentFixture(
    workspacePath: string,
    nodeId: string,
  ): WorkspaceDocumentFixturePayload {
    const fixture = this.documents.get(workspacePath)?.get(nodeId);
    if (!fixture) throw new AppError('NOT_FOUND', 'Workspace document not found: ' + nodeId);
    return fixture;
  }

  private commitMutation(
    snapshot: FileTreeSnapshot,
    documents: Map<string, WorkspaceDocumentFixturePayload>,
    selectedPath: string,
  ): FileTreeMutationResult {
    const error = fileTreeSnapshotValidationError(snapshot);
    if (error) throw new AppError('VALIDATION_ERROR', error);
    this.snapshots.set(snapshot.workspacePath, snapshot);
    this.documents.set(snapshot.workspacePath, documents);
    return cloneFileTreeMutationResult({
      workspacePath: snapshot.workspacePath,
      snapshot,
      selectedPath,
    });
  }
}

function projectWorkspaceDocument(
  snapshot: FileTreeSnapshot,
  node: FileTreeNode,
  fixture: WorkspaceDocumentFixturePayload,
): WorkspaceDocument {
  if (fixture.storageKind === 'text') {
    const presentation = classifyEditableWorkspaceDocumentName(node.name);
    return {
      workspacePath: snapshot.workspacePath,
      nodeId: node.id,
      path: node.path,
      name: node.name,
      ...presentation,
      content: fixture.content,
      image: null,
      revision: fixture.revision,
      modifiedAt: node.modifiedAt,
      sizeBytes: workspaceDocumentUtf8Size(fixture.content),
    };
  }
  if (fixture.storageKind === 'image') {
    return {
      workspacePath: snapshot.workspacePath,
      nodeId: node.id,
      path: node.path,
      name: node.name,
      kind: 'image',
      mimeType: fixture.mimeType,
      language: null,
      encoding: null,
      editable: false,
      content: null,
      image: { ...fixture.image },
      revision: fixture.revision,
      modifiedAt: node.modifiedAt,
      sizeBytes: fixture.sizeBytes,
    };
  }
  return {
    workspacePath: snapshot.workspacePath,
    nodeId: node.id,
    path: node.path,
    name: node.name,
    kind: 'unsupported',
    mimeType: fixture.mimeType,
    language: null,
    encoding: null,
    editable: false,
    content: null,
    image: null,
    revision: fixture.revision,
    modifiedAt: node.modifiedAt,
    sizeBytes: fixture.sizeBytes,
  };
}

function validateName(name: string, snapshot: FileTreeSnapshot): string {
  const error = fileTreeNameValidationError(name, snapshot.separator);
  if (error) throw new AppError('VALIDATION_ERROR', error);
  return name.trim();
}

function ensureSiblingNameAvailable(
  parent: FileTreeNode,
  name: string,
  snapshot: FileTreeSnapshot,
  excludedNodeId?: string,
): void {
  const key = fileTreeSiblingKey(name, snapshot.separator);
  const collision = parent.children.some((child) => (
    child.id !== excludedNodeId && fileTreeSiblingKey(child.name, snapshot.separator) === key
  ));
  if (collision) throw new AppError('VALIDATION_ERROR', 'A sibling named "' + name + '" already exists');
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

function findFileTreeNodeById(root: FileTreeNode, nodeId: string): FileTreeNode | null {
  if (root.id === nodeId) return root;
  for (const child of root.children) {
    const match = findFileTreeNodeById(child, nodeId);
    if (match) return match;
  }
  return null;
}

function forEachFileNode(node: FileTreeNode, visit: (file: FileTreeNode) => void): void {
  if (node.kind === 'file') {
    visit(node);
    return;
  }
  node.children.forEach((child) => forEachFileNode(child, visit));
}

function collectNodeIds(node: FileTreeNode): string[] {
  return [node.id, ...node.children.flatMap(collectNodeIds)];
}
