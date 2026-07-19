import type { FileTreeService } from '../contracts/FileTreeService';
import type {
  CreateFileTreeNodeInput,
  DeleteFileTreeNodeInput,
  FileTreeMutationResult,
  FileTreeScopeInput,
  FileTreeSnapshot,
  RenameFileTreeNodeInput,
} from '../domain/fileTree';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { mockFileTreeCapabilities } from '../mocks/fixtures/fileTreeFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';

const READ_DELAY_MS = 50;
const REFRESH_DELAY_MS = 75;
const MUTATION_DELAY_MS = 100;

export class MockFileTreeService implements FileTreeService {
  readonly capabilities = mockFileTreeCapabilities;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockWorkspaceFileStore = new MockWorkspaceFileStore(),
  ) {}

  reset(): void {
    this.store.reset();
  }

  async load(input: FileTreeScopeInput): Promise<FileTreeSnapshot> {
    this.runtime.logEvent('fileTree.load');
    this.runtime.maybeThrow('fileTree.load');
    await this.runtime.delay(READ_DELAY_MS);
    return this.store.loadTree(input.workspacePath);
  }

  async refresh(input: FileTreeScopeInput): Promise<FileTreeSnapshot> {
    this.runtime.logEvent('fileTree.refresh');
    this.runtime.maybeThrow('fileTree.refresh');
    await this.runtime.delay(REFRESH_DELAY_MS);
    return this.store.loadTree(input.workspacePath);
  }

  async create(input: CreateFileTreeNodeInput): Promise<FileTreeMutationResult> {
    this.runtime.logEvent('fileTree.create');
    this.runtime.maybeThrow('fileTree.create');
    await this.runtime.delay(MUTATION_DELAY_MS);
    return this.store.create(
      input,
      this.runtime.nextId(input.kind === 'directory' ? 'mock-folder' : 'mock-file'),
      this.runtime.isoNow(),
    );
  }

  async rename(input: RenameFileTreeNodeInput): Promise<FileTreeMutationResult> {
    this.runtime.logEvent('fileTree.rename');
    this.runtime.maybeThrow('fileTree.rename');
    await this.runtime.delay(MUTATION_DELAY_MS);
    return this.store.rename(input, this.runtime.isoNow());
  }

  async delete(input: DeleteFileTreeNodeInput): Promise<FileTreeMutationResult> {
    this.runtime.logEvent('fileTree.delete');
    this.runtime.maybeThrow('fileTree.delete');
    await this.runtime.delay(MUTATION_DELAY_MS);
    return this.store.delete(input);
  }
}
