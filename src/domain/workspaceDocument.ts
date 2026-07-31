import {
  cloneFileTreeSnapshot,
  fileTreeSnapshotValidationError,
  findFileTreeNode,
  type FileTreeSnapshot,
} from './fileTree';

export type WorkspaceDocumentKind = 'text' | 'markdown' | 'code' | 'image' | 'unsupported';
export type WorkspaceDocumentEncoding = 'utf-8' | null;

export interface WorkspaceDocumentCapabilities {
  source: 'mock-scenario' | 'filesystem';
  persistence: 'memory' | 'filesystem';
  save: 'explicit';
}

export const workspaceDocumentTauriCapabilities: WorkspaceDocumentCapabilities = {
  source: 'filesystem',
  persistence: 'filesystem',
  save: 'explicit',
};

export interface WorkspaceDocumentImage {
  src: string;
  alt: string;
  width: number;
  height: number;
}

export interface WorkspaceDocument {
  workspacePath: string;
  nodeId: string;
  path: string;
  name: string;
  kind: WorkspaceDocumentKind;
  mimeType: string;
  language: string | null;
  encoding: WorkspaceDocumentEncoding;
  editable: boolean;
  content: string | null;
  image: WorkspaceDocumentImage | null;
  revision: number;
  modifiedAt: string;
  sizeBytes: number;
}

export interface WorkspaceDocumentScopeInput {
  workspacePath: string;
  nodeId: string;
  path: string;
}

export interface SaveWorkspaceDocumentInput extends WorkspaceDocumentScopeInput {
  baseRevision: number;
  content: string;
}

export interface SaveWorkspaceDocumentResult {
  workspacePath: string;
  document: WorkspaceDocument;
  snapshot: FileTreeSnapshot;
}

export interface WorkspaceDocumentPresentation {
  kind: WorkspaceDocumentKind;
  mimeType: string;
  language: string | null;
  encoding: WorkspaceDocumentEncoding;
  editable: boolean;
}

export const MAX_WORKSPACE_DOCUMENT_BYTES = 1_048_576;

const MARKDOWN_EXTENSIONS = new Set(['md', 'mdown', 'markdown']);
const IMAGE_MIME_TYPES: Readonly<Record<string, string>> = {
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
const CODE_PRESENTATIONS: Readonly<Record<string, { mimeType: string; language: string }>> = {
  css: { mimeType: 'text/css', language: 'css' },
  html: { mimeType: 'text/html', language: 'html' },
  js: { mimeType: 'text/javascript', language: 'javascript' },
  json: { mimeType: 'application/json', language: 'json' },
  jsx: { mimeType: 'text/javascript', language: 'javascriptreact' },
  py: { mimeType: 'text/x-python', language: 'python' },
  rs: { mimeType: 'text/x-rust', language: 'rust' },
  toml: { mimeType: 'application/toml', language: 'toml' },
  ts: { mimeType: 'text/typescript', language: 'typescript' },
  tsx: { mimeType: 'text/typescript', language: 'typescriptreact' },
  yaml: { mimeType: 'application/yaml', language: 'yaml' },
  yml: { mimeType: 'application/yaml', language: 'yaml' },
};
const TEXT_MIME_TYPES: Readonly<Record<string, string>> = {
  csv: 'text/csv',
  log: 'text/plain',
  txt: 'text/plain',
};

export function workspaceDocumentScopeInput(
  workspacePath: string,
  nodeId: string,
  path: string,
): WorkspaceDocumentScopeInput {
  return { workspacePath, nodeId, path };
}

export function saveWorkspaceDocumentInput(
  workspacePath: string,
  nodeId: string,
  path: string,
  baseRevision: number,
  content: string,
): SaveWorkspaceDocumentInput {
  return { workspacePath, nodeId, path, baseRevision, content };
}

export function classifyWorkspaceDocumentName(name: string): WorkspaceDocumentPresentation {
  const extension = workspaceDocumentExtension(name);
  if (MARKDOWN_EXTENSIONS.has(extension)) {
    return editablePresentation('markdown', 'text/markdown', 'markdown');
  }
  const code = CODE_PRESENTATIONS[extension];
  if (code) return editablePresentation('code', code.mimeType, code.language);
  const textMimeType = TEXT_MIME_TYPES[extension];
  if (textMimeType) return editablePresentation('text', textMimeType, 'plaintext');
  const imageMimeType = IMAGE_MIME_TYPES[extension];
  if (imageMimeType) {
    return {
      kind: 'image',
      mimeType: imageMimeType,
      language: null,
      encoding: null,
      editable: false,
    };
  }
  return {
    kind: 'unsupported',
    mimeType: 'application/octet-stream',
    language: null,
    encoding: null,
    editable: false,
  };
}

export function classifyEditableWorkspaceDocumentName(name: string): WorkspaceDocumentPresentation {
  const presentation = classifyWorkspaceDocumentName(name);
  return presentation.editable
    ? presentation
    : editablePresentation('text', 'text/plain', 'plaintext');
}

export function workspaceDocumentUtf8Size(content: string): number {
  return new TextEncoder().encode(content).byteLength;
}

export function cloneWorkspaceDocument(document: WorkspaceDocument): WorkspaceDocument {
  return {
    ...document,
    image: document.image ? { ...document.image } : null,
  };
}

export function cloneSaveWorkspaceDocumentResult(
  result: SaveWorkspaceDocumentResult,
): SaveWorkspaceDocumentResult {
  return {
    ...result,
    document: cloneWorkspaceDocument(result.document),
    snapshot: cloneFileTreeSnapshot(result.snapshot),
  };
}

export function workspaceDocumentValidationError(
  document: WorkspaceDocument,
  expected: Partial<WorkspaceDocumentScopeInput> = {},
): string | null {
  if (!document.workspacePath || document.workspacePath !== (expected.workspacePath ?? document.workspacePath)) {
    return 'Workspace document belongs to another workspace';
  }
  if (!document.nodeId || document.nodeId !== (expected.nodeId ?? document.nodeId)) {
    return 'Workspace document node identity does not match the request';
  }
  if (!document.path || document.path !== (expected.path ?? document.path)) {
    return 'Workspace document path does not match the request';
  }
  if (!document.name.trim() || document.name !== document.name.trim()) {
    return 'Workspace document name must be canonical';
  }
  if (!document.mimeType || !document.modifiedAt) {
    return 'Workspace document MIME type and modified time are required';
  }
  if (!Number.isInteger(document.revision) || document.revision < 1) {
    return 'Workspace document revision must be a positive integer';
  }
  if (!Number.isInteger(document.sizeBytes) || document.sizeBytes < 0) {
    return 'Workspace document size must be a non-negative integer';
  }

  if (document.kind === 'text' || document.kind === 'markdown' || document.kind === 'code') {
    const presentation = classifyEditableWorkspaceDocumentName(document.name);
    if (!document.editable || document.encoding !== 'utf-8' || typeof document.content !== 'string') {
      return 'Editable workspace documents require UTF-8 string content';
    }
    if (document.image !== null) return 'Editable workspace documents cannot include image metadata';
    if (
      document.kind !== presentation.kind
      || document.mimeType !== presentation.mimeType
      || document.language !== presentation.language
    ) {
      return 'Editable workspace document presentation does not match its name';
    }
    if (workspaceDocumentUtf8Size(document.content) !== document.sizeBytes) {
      return 'Workspace document size does not match its UTF-8 content';
    }
    return null;
  }

  if (document.editable || document.encoding !== null || document.content !== null) {
    return 'Binary workspace documents must be read-only';
  }
  if (document.kind === 'image') {
    if (!document.mimeType.startsWith('image/') || document.language !== null || !document.image) {
      return 'Image workspace documents require image metadata';
    }
    if (
      !document.image.src
      || !document.image.alt
      || !Number.isInteger(document.image.width)
      || document.image.width < 1
      || !Number.isInteger(document.image.height)
      || document.image.height < 1
    ) {
      return 'Workspace document image metadata is invalid';
    }
    return null;
  }

  if (document.kind !== 'unsupported' || document.language !== null || document.image !== null) {
    return 'Unsupported workspace document metadata is invalid';
  }
  return null;
}

export function saveWorkspaceDocumentResultValidationError(
  result: SaveWorkspaceDocumentResult,
  input: SaveWorkspaceDocumentInput,
): string | null {
  if (result.workspacePath !== input.workspacePath) {
    return 'Workspace document save returned another workspace';
  }
  const documentError = workspaceDocumentValidationError(result.document, input);
  if (documentError) return documentError;
  if (!result.document.editable || result.document.content !== input.content) {
    return 'Workspace document save returned different content';
  }
  if (result.document.revision !== input.baseRevision + 1) {
    return 'Workspace document save returned an invalid revision';
  }
  const snapshotError = fileTreeSnapshotValidationError(result.snapshot, input.workspacePath);
  if (snapshotError) return snapshotError;
  const node = findFileTreeNode(result.snapshot.root, input.path);
  if (!node || node.id !== input.nodeId || node.kind !== 'file') {
    return 'Workspace document save returned an invalid file tree node';
  }
  if (
    node.sizeBytes !== result.document.sizeBytes
    || node.modifiedAt !== result.document.modifiedAt
    || node.name !== result.document.name
  ) {
    return 'Workspace document save did not atomically update file metadata';
  }
  return null;
}

function editablePresentation(
  kind: Extract<WorkspaceDocumentKind, 'text' | 'markdown' | 'code'>,
  mimeType: string,
  language: string,
): WorkspaceDocumentPresentation {
  return {
    kind,
    mimeType,
    language,
    encoding: 'utf-8',
    editable: true,
  };
}

function workspaceDocumentExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index > 0 && index < name.length - 1 ? name.slice(index + 1).toLocaleLowerCase() : '';
}
