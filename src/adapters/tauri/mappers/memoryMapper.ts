import type {
  MemoryBrowseItem,
  MemoryBrowsePage,
  MemoryDetail,
  MemoryMatch,
  MemoryRelation,
  MemoryRelationCounts,
  MemorySummary,
} from '../../../domain/memory';
import {
  MEMORY_CONFIDENCE_LEVELS,
  MEMORY_MATCH_FIELDS,
  MEMORY_RELATION_AVAILABILITY,
  MEMORY_RELATION_KINDS,
  MEMORY_REVIEW_STATUSES,
  MEMORY_SCOPE_FILTERS,
  MEMORY_SCOPES,
  MEMORY_TYPE_FILTERS,
  MEMORY_TYPES,
  memoryBrowsePageValidationError,
} from '../../../domain/memory';
import { AppError } from '../../../shared/types';
import {
  expectArray,
  expectBoolean,
  expectEnum,
  expectNullableString,
  expectNumber,
  expectRecord,
  expectRecordField,
  expectString,
  invalidEnum,
} from './validation';

export function mapMemoryBrowsePageIpc(value: unknown): MemoryBrowsePage {
  const context = 'memory browse page';
  const dto = expectRecord(value, context);
  const page: MemoryBrowsePage = {
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    workspacePath: expectString(dto, 'workspacePath', context),
    normalizedQuery: expectString(dto, 'normalizedQuery', context),
    scopeFilter: expectEnum(dto, 'scopeFilter', MEMORY_SCOPE_FILTERS, context),
    typeFilter: expectEnum(dto, 'typeFilter', MEMORY_TYPE_FILTERS, context),
    items: expectArray(dto, 'items', context).map((item, index) => mapMemoryBrowseItem(item, index)),
    total: expectNumber(dto, 'total', context),
    nextCursor: expectNullableString(dto, 'nextCursor', context),
  };
  const error = memoryBrowsePageValidationError(page);
  if (error) throw invalidDomain(context, error);
  return page;
}

export function mapMemoryDetailIpc(value: unknown): MemoryDetail {
  const context = 'memory detail';
  const dto = expectRecord(value, context);
  const summary = mapMemorySummaryFields(dto, context);
  const detail: MemoryDetail = {
    ...summary,
    body: expectString(dto, 'body', context),
    reasoning: expectNullableString(dto, 'reasoning', context),
    aliases: expectArray(dto, 'aliases', context).map((alias, index) => expectStringLike(alias, `memory alias ${index}`)),
    relations: expectArray(dto, 'relations', context).map((relation, index) => mapMemoryRelation(relation, index)),
  };
  return detail;
}

export function mapMemoryCreateResultIpc(value: unknown): { action: 'create'; catalogRevision: number; memory: MemoryDetail } {
  const context = 'memory create result';
  const dto = expectRecord(value, context);
  const action = expectEnum(dto, 'action', ['create'] as const, context);
  return {
    action,
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    memory: mapMemoryDetailIpc(expectRecordField(dto, 'memory', context)),
  };
}

export function mapMemoryUpdateResultIpc(value: unknown): { action: 'update'; catalogRevision: number; memory: MemoryDetail } {
  const context = 'memory update result';
  const dto = expectRecord(value, context);
  const action = expectEnum(dto, 'action', ['update'] as const, context);
  return {
    action,
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    memory: mapMemoryDetailIpc(expectRecordField(dto, 'memory', context)),
  };
}

export function mapMemoryAcceptResultIpc(value: unknown): { action: 'accept'; catalogRevision: number; memory: MemoryDetail } {
  const context = 'memory accept result';
  const dto = expectRecord(value, context);
  const action = expectEnum(dto, 'action', ['accept'] as const, context);
  return {
    action,
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    memory: mapMemoryDetailIpc(expectRecordField(dto, 'memory', context)),
  };
}

export function mapMemoryDeleteResultIpc(value: unknown): { action: 'delete'; catalogRevision: number; deletedMemoryId: string } {
  const context = 'memory delete result';
  const dto = expectRecord(value, context);
  return {
    action: expectEnum(dto, 'action', ['delete'] as const, context),
    catalogRevision: expectNumber(dto, 'catalogRevision', context),
    deletedMemoryId: expectString(dto, 'deletedMemoryId', context),
  };
}

function mapMemoryBrowseItem(value: unknown, index: number): MemoryBrowseItem {
  const context = `memory browse item ${index}`;
  const dto = expectRecord(value, context);
  const matchField = dto.matchField;
  const match = matchField === null || matchField === undefined
    ? null
    : mapMemoryMatch(matchField, context);
  return {
    memory: mapMemorySummaryFields(expectRecordField(dto, 'memory', context), context),
    match,
  };
}

function mapMemoryMatch(value: unknown, context: string): MemoryMatch {
  const dto = expectRecord(value, context);
  return {
    field: expectEnum(dto, 'field', MEMORY_MATCH_FIELDS, context),
    excerpt: expectString(dto, 'excerpt', context),
  };
}

function mapMemorySummaryFields(dto: Record<string, unknown>, context: string): MemorySummary {
  const relationCountsDto = expectRecordField(dto, 'relationCounts', context);
  const relationCounts: MemoryRelationCounts = {
    supersedes: expectNumber(relationCountsDto, 'supersedes', context),
    conflictsWith: expectNumber(relationCountsDto, 'conflictsWith', context),
  };
  return {
    id: expectString(dto, 'id', context),
    revision: expectNumber(dto, 'revision', context),
    slug: expectString(dto, 'slug', context),
    scope: expectEnum(dto, 'scope', MEMORY_SCOPES, context),
    workspacePath: expectNullableString(dto, 'workspacePath', context),
    type: expectEnum(dto, 'type', MEMORY_TYPES, context),
    description: expectString(dto, 'description', context),
    confidence: expectEnum(dto, 'confidence', MEMORY_CONFIDENCE_LEVELS, context),
    confidenceAutoDowngraded: expectBoolean(dto, 'confidenceAutoDowngraded', context),
    reviewStatus: expectEnum(dto, 'reviewStatus', MEMORY_REVIEW_STATUSES, context),
    sourceQuote: expectNullableString(dto, 'sourceQuote', context),
    createdAt: expectString(dto, 'createdAt', context),
    updatedAt: expectString(dto, 'updatedAt', context),
    relationCounts,
  };
}

function mapMemoryRelation(value: unknown, index: number): MemoryRelation {
  const context = `memory relation ${index}`;
  const dto = expectRecord(value, context);
  return {
    kind: expectEnum(dto, 'kind', MEMORY_RELATION_KINDS, context),
    targetId: expectNullableString(dto, 'targetId', context),
    targetSlug: expectString(dto, 'targetSlug', context),
    targetDescription: expectNullableString(dto, 'targetDescription', context),
    availability: expectEnum(dto, 'availability', MEMORY_RELATION_AVAILABILITY, context),
  };
}

function expectStringLike(value: unknown, context: string): string {
  if (typeof value !== 'string') {
    throw invalidEnum(context, 'value', typeof value);
  }
  return value;
}

function invalidDomain(context: string, detail: string): AppError {
  return new AppError('IPC_ERROR', `Invalid ${context} payload`, { context, detail });
}
