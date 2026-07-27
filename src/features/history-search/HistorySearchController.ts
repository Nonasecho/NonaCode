import type { HistorySearchService } from '../../contracts/HistorySearchService';
import type {
  HistoryMessageSegment,
  HistorySearchInput,
  HistorySearchPage,
  LoadHistorySegmentInput,
} from '../../domain/historySearch';
import { emptyHistorySearchPage, historySearchInput } from '../../domain/historySearch';
import { AppError } from '../../shared/types';

export class HistorySearchController {
  private activeWorkspacePath: string | null = null;
  private searchEpoch = 0;
  private locatorEpoch = 0;

  constructor(private readonly service: HistorySearchService) {}

  setActiveWorkspacePath(path: string | null): void {
    if (path === this.activeWorkspacePath) {
      return;
    }
    this.activeWorkspacePath = path;
    this.searchEpoch += 1;
    this.locatorEpoch += 1;
  }

  cancelPending(): void {
    this.searchEpoch += 1;
    this.locatorEpoch += 1;
  }

  cancelSearch(): void {
    this.searchEpoch += 1;
  }

  async search(input: HistorySearchInput): Promise<HistorySearchPage | null> {
    this.assertActiveWorkspace(input.workspacePath);
    const normalizedQuery = input.query.trim();
    const epoch = ++this.searchEpoch;
    if (!normalizedQuery) {
      return emptyHistorySearchPage(input.workspacePath, '', input.conversationId ?? null);
    }
    try {
      const page = await this.service.search(historySearchInput(
        input.workspacePath,
        normalizedQuery,
        input.conversationId,
        input.cursor,
        input.limit,
      ));
      if (epoch !== this.searchEpoch || this.activeWorkspacePath !== input.workspacePath) {
        return null;
      }
      return page;
    } catch (error) {
      if (epoch !== this.searchEpoch || this.activeWorkspacePath !== input.workspacePath) {
        return null;
      }
      throw error;
    }
  }

  async loadSegment(input: LoadHistorySegmentInput): Promise<HistoryMessageSegment | null> {
    this.assertActiveWorkspace(input.workspacePath);
    const epoch = ++this.locatorEpoch;
    try {
      const segment = await this.service.loadSegment(input);
      if (epoch !== this.locatorEpoch || this.activeWorkspacePath !== input.workspacePath) {
        return null;
      }
      return segment;
    } catch (error) {
      if (epoch !== this.locatorEpoch || this.activeWorkspacePath !== input.workspacePath) {
        return null;
      }
      throw error;
    }
  }

  private assertActiveWorkspace(workspacePath: string): void {
    if (this.activeWorkspacePath !== workspacePath) {
      throw new AppError('VALIDATION_ERROR', 'History search request is outside the active workspace', {
        expectedWorkspacePath: this.activeWorkspacePath,
        requestedWorkspacePath: workspacePath,
      });
    }
  }
}
