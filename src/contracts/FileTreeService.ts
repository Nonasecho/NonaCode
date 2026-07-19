import type {
  CreateFileTreeNodeInput,
  DeleteFileTreeNodeInput,
  FileTreeCapabilities,
  FileTreeMutationResult,
  FileTreeScopeInput,
  FileTreeSnapshot,
  RenameFileTreeNodeInput,
} from '../domain/fileTree';

export interface FileTreeService {
  readonly capabilities: FileTreeCapabilities;
  load(input: FileTreeScopeInput): Promise<FileTreeSnapshot>;
  refresh(input: FileTreeScopeInput): Promise<FileTreeSnapshot>;
  create(input: CreateFileTreeNodeInput): Promise<FileTreeMutationResult>;
  rename(input: RenameFileTreeNodeInput): Promise<FileTreeMutationResult>;
  delete(input: DeleteFileTreeNodeInput): Promise<FileTreeMutationResult>;
}
