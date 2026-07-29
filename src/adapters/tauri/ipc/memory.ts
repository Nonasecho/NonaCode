export interface MemorySummaryIpcDto {
  id: string;
  revision: number;
  slug: string;
  scope: string;
  workspacePath: string | null;
  type: string;
  description: string;
  confidence: string;
  confidenceAutoDowngraded: boolean;
  reviewStatus: string;
  sourceQuote: string | null;
  createdAt: string;
  updatedAt: string;
  relationCounts: { supersedes: number; conflictsWith: number };
}

export interface MemoryRelationIpcDto {
  kind: string;
  targetId: string | null;
  targetSlug: string;
  targetDescription: string | null;
  availability: string;
}

export interface MemoryDetailIpcDto extends MemorySummaryIpcDto {
  body: string;
  reasoning: string | null;
  aliases: string[];
  relations: MemoryRelationIpcDto[];
}

export interface MemoryMatchIpcDto {
  field: string;
  excerpt: string;
}

export interface MemoryBrowseItemIpcDto {
  memory: MemorySummaryIpcDto;
  matchField: MemoryMatchIpcDto | null;
}

export interface MemoryBrowsePageIpcDto {
  catalogRevision: number;
  workspacePath: string;
  normalizedQuery: string;
  scopeFilter: string;
  typeFilter: string;
  items: MemoryBrowseItemIpcDto[];
  total: number;
  nextCursor: string | null;
}

export interface MemoryBrowseIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    query: string;
    scopeFilter: string;
    typeFilter: string;
    cursor: string | null;
    limit: number;
  };
}

export interface MemoryReadIpcArgs extends Record<string, unknown> {
  input: {
    workspacePath: string;
    memoryId: string;
  };
}

export interface MemoryRelationDraftIpcDto {
  kind: string;
  targetSlug: string;
}

export interface MemoryEditableDraftIpcDto {
  description: string;
  body: string;
  confidence: string;
  sourceQuote: string | null;
  reasoning: string | null;
  aliases: string[];
  relations: MemoryRelationDraftIpcDto[];
}

export interface MemoryCreateIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    workspacePath: string;
    expectedCatalogRevision: number;
    draft: {
      slug: string;
      scope: string;
      type: string;
      description: string;
      body: string;
      confidence: string;
      sourceQuote: string | null;
      reasoning: string | null;
      aliases: string[];
      relations: MemoryRelationDraftIpcDto[];
    };
  };
}

export interface MemoryCreateResultIpcDto {
  action: string;
  catalogRevision: number;
  memory: MemoryDetailIpcDto;
}

export interface MemoryUpdateIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    workspacePath: string;
    memoryId: string;
    expectedMemoryRevision: number;
    draft: MemoryEditableDraftIpcDto;
  };
}

export interface MemoryUpdateResultIpcDto {
  action: string;
  catalogRevision: number;
  memory: MemoryDetailIpcDto;
}

export interface MemoryDeleteIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    workspacePath: string;
    memoryId: string;
    expectedCatalogRevision: number;
    expectedMemoryRevision: number;
  };
}

export interface MemoryDeleteResultIpcDto {
  action: string;
  catalogRevision: number;
  deletedMemoryId: string;
}

export interface MemoryAcceptIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    workspacePath: string;
    memoryId: string;
    expectedMemoryRevision: number;
  };
}

export interface MemoryAcceptResultIpcDto {
  action: string;
  catalogRevision: number;
  memory: MemoryDetailIpcDto;
}
