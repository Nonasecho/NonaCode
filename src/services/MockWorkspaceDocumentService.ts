import type { WorkspaceDocumentService } from '../contracts/WorkspaceDocumentService';
import type {
  SaveWorkspaceDocumentInput,
  SaveWorkspaceDocumentResult,
  WorkspaceDocument,
  WorkspaceDocumentScopeInput,
} from '../domain/workspaceDocument';
import { MockWorkspaceFileStore } from '../mocks/MockWorkspaceFileStore';
import { mockWorkspaceDocumentCapabilities } from '../mocks/fixtures/workspaceDocumentFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';

const LOAD_DELAY_MS = 50;
const SAVE_DELAY_MS = 100;

export class MockWorkspaceDocumentService implements WorkspaceDocumentService {
  readonly capabilities = mockWorkspaceDocumentCapabilities;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockWorkspaceFileStore = new MockWorkspaceFileStore(),
  ) {}

  reset(): void {
    this.store.reset();
  }

  async load(input: WorkspaceDocumentScopeInput): Promise<WorkspaceDocument> {
    this.runtime.logEvent('workspaceDocument.load');
    this.runtime.maybeThrow('workspaceDocument.load');
    await this.runtime.delay(LOAD_DELAY_MS);
    return this.store.loadDocument(input.workspacePath, input.nodeId, input.path);
  }

  async save(input: SaveWorkspaceDocumentInput): Promise<SaveWorkspaceDocumentResult> {
    this.runtime.logEvent('workspaceDocument.save');
    this.runtime.maybeThrow('workspaceDocument.save');
    await this.runtime.delay(SAVE_DELAY_MS);
    return this.store.save(input, this.runtime.isoNow());
  }
}
