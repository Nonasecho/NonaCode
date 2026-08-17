import type { ScmService } from '../contracts/ScmService';
import type {
  DiscardGitChangeInput,
  GitHistoryInput,
  GitHistorySnapshot,
  GitRemoteOpInput,
  GitRemoteOpResult,
  ScmScopeInput,
  ScmWorkspaceSnapshot,
} from '../domain/workspaceGit';
import { AppError } from '../shared/types';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { mockScmCapabilities } from '../mocks/fixtures/gitRepositoryFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';

const LOAD_DELAY_MS = 75;
const HISTORY_DELAY_MS = 90;
const REMOTE_DELAY_MS = 90;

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
    // Parity with the Tauri backend: history stays light (no per-commit file
    // lists or line counts). The selected commit's changes arrive via the
    // review projection, exercising the same enrichment path as production.
    const snapshot = this.store.history(input);
    return {
      ...snapshot,
      commits: snapshot.commits.map((commit) => ({
        ...commit,
        additions: 0,
        deletions: 0,
        changes: [],
      })),
    };
  }

  async discardChange(_input: DiscardGitChangeInput): Promise<void> {
    // The mock repository is a static fixture; discarding would mutate the
    // shared workspace store. Keep it a no-op here — the real (Tauri) backend
    // supports discarding, and the mock remains read-only for content writes.
    throw AppError.unsupported('discard change');
  }

  async pullRemote(_input: GitRemoteOpInput): Promise<GitRemoteOpResult> {
    this.runtime.logEvent('scm.pull');
    this.runtime.maybeThrow('scm.pull');
    await this.runtime.delay(REMOTE_DELAY_MS);
    return { success: true, message: 'Mock pull: no remote configured; branch is up to date.' };
  }

  async pushRemote(_input: GitRemoteOpInput): Promise<GitRemoteOpResult> {
    this.runtime.logEvent('scm.push');
    this.runtime.maybeThrow('scm.push');
    await this.runtime.delay(REMOTE_DELAY_MS);
    return { success: true, message: 'Mock push: no remote configured; nothing to push.' };
  }
}
