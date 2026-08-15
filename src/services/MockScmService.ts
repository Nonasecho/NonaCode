import type { ScmService } from '../contracts/ScmService';
import type {
  DiscardGitChangeInput,
  GitHistoryInput,
  GitHistorySnapshot,
  ScmScopeInput,
  ScmWorkspaceSnapshot,
} from '../domain/workspaceGit';
import { AppError } from '../shared/types';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { mockScmCapabilities } from '../mocks/fixtures/gitRepositoryFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';

const LOAD_DELAY_MS = 75;
const HISTORY_DELAY_MS = 90;

export class MockScmService implements ScmService {
  readonly capabilities = mockScmCapabilities;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockGitRepositoryStore,
  ) {}

  reset(): void {
    this.store.reset();
  }

  async load(input: ScmScopeInput): Promise<ScmWorkspaceSnapshot> {
    this.runtime.logEvent('scm.load');
    this.runtime.maybeThrow('scm.load');
    await this.runtime.delay(LOAD_DELAY_MS);
    return this.store.load(input);
  }

  async history(input: GitHistoryInput): Promise<GitHistorySnapshot> {
    this.runtime.logEvent('scm.history');
    this.runtime.maybeThrow('scm.history');
    await this.runtime.delay(HISTORY_DELAY_MS);
    return this.store.history(input);
  }

  async discardChange(_input: DiscardGitChangeInput): Promise<void> {
    // The mock repository is a static fixture; discarding would mutate the
    // shared workspace store. Kept read-only — the real (Tauri) backend
    // supports discarding, and the capability gate hides the button under mock.
    throw AppError.unsupported('discard change');
  }
}
