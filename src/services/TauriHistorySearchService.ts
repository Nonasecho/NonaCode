import { invoke } from '@tauri-apps/api/core';
import { HistorySearchService } from '../contracts/HistorySearchService';
import {
  HistorySearchInput,
  HistorySearchPage,
  LoadHistorySegmentInput,
  HistoryMessageSegment,
} from '../domain/historySearch';
import { AppError } from '../shared/types';
import { mapHistoryMessageSegment, mapHistorySearchPage } from '../adapters/tauri/mappers/historySearchMapper';
import { toIpcError } from '../adapters/tauri/invokeAndMap';

export class TauriHistorySearchService implements HistorySearchService {
  async search(input: HistorySearchInput): Promise<HistorySearchPage> {
    try {
      const dto: unknown = await invoke('history_search_search', {
        workspacePath: input.workspacePath,
        query: input.query,
        conversationId: input.conversationId ?? null,
        cursor: input.cursor ?? null,
        limit: input.limit ?? null,
      });
      return mapHistorySearchPage(dto);
    } catch (error) {
      throw toIpcError(error);
    }
  }

  async loadSegment(input: LoadHistorySegmentInput): Promise<HistoryMessageSegment> {
    try {
      const dto: unknown = await invoke('history_search_load_segment', {
        workspacePath: input.workspacePath,
        conversationId: input.locator.conversationId,
        messageId: input.locator.messageId,
        sequence: input.locator.sequence,
        radius: input.radius ?? null,
      });
      return mapHistoryMessageSegment(dto);
    } catch (error) {
      throw toIpcError(error);
    }
  }
}
