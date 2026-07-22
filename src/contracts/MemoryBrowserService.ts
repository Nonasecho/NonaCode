import type {
  MemoryBrowseInput,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryReadInput,
} from '../domain/memory';

export interface MemoryBrowserService {
  browse(input: MemoryBrowseInput): Promise<MemoryBrowsePage>;
  read(input: MemoryReadInput): Promise<MemoryDetail>;
}
