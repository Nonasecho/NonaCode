import type {
  MemoryAcceptInput,
  MemoryAcceptResult,
  MemoryCreateInput,
  MemoryCreateResult,
  MemoryDeleteInput,
  MemoryDeleteResult,
  MemoryUpdateInput,
  MemoryUpdateResult,
} from '../domain/memory';

export interface MemoryMutationService {
  create(input: MemoryCreateInput): Promise<MemoryCreateResult>;
  update(input: MemoryUpdateInput): Promise<MemoryUpdateResult>;
  delete(input: MemoryDeleteInput): Promise<MemoryDeleteResult>;
  accept(input: MemoryAcceptInput): Promise<MemoryAcceptResult>;
}
