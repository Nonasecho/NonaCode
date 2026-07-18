import type {
  HistoryMessageSegment,
  HistorySearchInput,
  HistorySearchPage,
  LoadHistorySegmentInput,
} from '../domain/historySearch';

export interface HistorySearchService {
  search(input: HistorySearchInput): Promise<HistorySearchPage>;
  loadSegment(input: LoadHistorySegmentInput): Promise<HistoryMessageSegment>;
}
