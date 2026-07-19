import type { GitReviewService } from '../contracts/GitReviewService';
import type {
  GitDiffInput,
  GitFileDiff,
  GitReviewScopeInput,
  GitReviewState,
  SetGitChangeViewedInput,
} from '../domain/workspaceGit';
import { MockGitRepositoryStore } from '../mocks/MockGitRepositoryStore';
import { mockGitReviewCapabilities } from '../mocks/fixtures/gitRepositoryFixtures';
import type { ScenarioRuntimeLike } from '../mocks/scenarioRuntime';

const DIFF_DELAY_MS = 80;
const REVIEW_DELAY_MS = 50;
const VIEWED_DELAY_MS = 70;

export class MockGitReviewService implements GitReviewService {
  readonly capabilities = mockGitReviewCapabilities;

  constructor(
    private readonly runtime: ScenarioRuntimeLike,
    private readonly store: MockGitRepositoryStore,
  ) {}

  reset(): void {
    this.store.reset();
  }

  async diff(input: GitDiffInput): Promise<GitFileDiff> {
    this.runtime.logEvent('gitReview.diff');
    this.runtime.maybeThrow('gitReview.diff');
    await this.runtime.delay(DIFF_DELAY_MS);
    return this.store.diff(input);
  }

  async review(input: GitReviewScopeInput): Promise<GitReviewState> {
    this.runtime.logEvent('gitReview.review');
    this.runtime.maybeThrow('gitReview.review');
    await this.runtime.delay(REVIEW_DELAY_MS);
    return this.store.review(input);
  }

  async setViewed(input: SetGitChangeViewedInput): Promise<GitReviewState> {
    this.runtime.logEvent('gitReview.setViewed');
    this.runtime.maybeThrow('gitReview.setViewed');
    await this.runtime.delay(VIEWED_DELAY_MS);
    return this.store.setViewed(input);
  }
}
