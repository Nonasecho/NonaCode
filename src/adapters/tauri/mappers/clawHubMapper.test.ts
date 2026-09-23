import { describe, expect, it } from 'vitest';
import {
  mapClawHubBrowseResultIpc,
  mapClawHubDetailIpc,
  mapClawHubMutationResultIpc,
} from './clawHubMapper';
import type {
  ClawHubBrowseResultIpcDto,
  ClawHubDetailIpcDto,
  ClawHubEntryProjectionIpcDto,
  ClawHubMutationResultIpcDto,
  ClawHubSkillItemIpcDto,
  ClawHubSkillPreviewIpcDto,
} from '../ipc/clawHub';
import { clawHubTauriCapabilities } from '../../../domain/clawHub';

describe('clawHubMapper', () => {
  it('maps a valid browse result to detached domain data', () => {
    const dto = createBrowseResult();
    const mapped = mapClawHubBrowseResultIpc(dto);

    expect(mapped).not.toBe(dto);
    expect(mapped.entries[0]).not.toBe(dto.entries[0]);
    expect(mapped.capabilities).toEqual(clawHubTauriCapabilities);
    expect(mapped.catalogRevision).toBe(1);
    expect(mapped.libraryCatalogRevision).toBe(1);
    expect(mapped.normalizedQuery).toBe('review');
    expect(mapped.sort).toBe('relevance');
    expect(mapped.total).toBe(1);
    expect(mapped.hasMore).toBe(false);
    expect(mapped.nextCursor).toBeNull();
    expect(mapped.entries[0]).toMatchObject({
      id: 'clawhub.change-review',
      installStatus: 'not-installed',
      installedSkillId: null,
      latestVersion: '2.3.0',
    });
  });

  it('maps a valid detail payload', () => {
    const dto = createDetail();
    const mapped = mapClawHubDetailIpc(dto);

    expect(mapped).not.toBe(dto);
    expect(mapped.description).toBe('A bounded description.');
    expect(mapped.markdown).toBe('# Detail');
    expect(mapped.entry.installStatus).toBe('not-installed');
  });

  it('maps a valid mutation result with the canonical Skill projection', () => {
    const dto = createMutationResult('installed', 'none', 'install', {
      skill: createSkillItem(),
      preview: createSkillPreview(),
    });
    const mapped = mapClawHubMutationResultIpc(dto);

    expect(mapped).not.toBe(dto);
    expect(mapped.outcome).toBe('installed');
    expect(mapped.skill).not.toBe(dto.skill);
    expect(mapped.skill).toMatchObject({
      id: 'clawhub-skill-1',
      source: 'clawhub',
      enablementPolicy: 'user-controlled',
      enabled: false,
      health: 'ready',
    });
    expect(mapped.preview).toMatchObject({ skillId: 'clawhub-skill-1', skillRevision: 1 });
    expect(mapped.entry.installStatus).toBe('installed');
  });

  it('maps a blocked mutation result with null Skill projections', () => {
    const dto = createMutationResult('blocked', 'conflict-blocked', 'install', {
      skill: null,
      preview: null,
    });
    const mapped = mapClawHubMutationResultIpc(dto);

    expect(mapped.outcome).toBe('blocked');
    expect(mapped.skill).toBeNull();
    expect(mapped.preview).toBeNull();
    expect(mapped.entry.installStatus).toBe('conflict');
  });

  it('accepts a truncated page that reports more entries', () => {
    const dto = { ...createBrowseResult(), hasMore: true };
    const mapped = mapClawHubBrowseResultIpc(dto);

    expect(mapped.hasMore).toBe(true);
    expect(mapped.nextCursor).toBeNull();
  });

  it('rejects a bounded-result cursor the contract cannot continue from', () => {
    const dto = { ...createBrowseResult(), hasMore: true, nextCursor: 'cursor' };
    expect(() => mapClawHubBrowseResultIpc(dto))
      .toThrowError(/bounded metadata/);
  });

  it('rejects a malformed scalar field', () => {
    const dto = createBrowseResult();
    expect(() => mapClawHubBrowseResultIpc({ ...dto, catalogRevision: 'one' }))
      .toThrowError(/catalogRevision/);
  });

  it('rejects an invalid enum value', () => {
    const dto = createBrowseResult();
    expect(() => mapClawHubBrowseResultIpc({ ...dto, sort: 'fancy' }))
      .toThrowError(/unsupported sort value/);
    const detail = createDetail();
    expect(() => mapClawHubDetailIpc({
      ...detail,
      entry: { ...detail.entry, installStatus: 'half-installed' },
    })).toThrowError(/unsupported installStatus value/);
  });

  it('rejects wrong nullability', () => {
    const dto = createBrowseResult();
    expect(() => mapClawHubBrowseResultIpc({ ...dto, nextCursor: 42 }))
      .toThrowError(/nextCursor/);
  });

  it('rejects a hostile capabilities combination', () => {
    const dto = createBrowseResult();
    expect(() => mapClawHubBrowseResultIpc({
      ...dto,
      capabilities: { ...dto.capabilities, adapter: 'tauri', catalog: 'fixture' },
    })).toThrowError(/unsupported capabilities value/);
  });

  it('rejects domain-inconsistent results', () => {
    const detail = createDetail();
    // A not-installed entry cannot reference a Skill.
    expect(() => mapClawHubDetailIpc({
      ...detail,
      entry: {
        ...detail.entry,
        installStatus: 'not-installed',
        installedSkillId: 'skill-1',
        installedSkillRevision: 1,
        installedVersion: '1.0.0',
      },
    })).toThrowError(/payload/);
    // A replaced outcome with the wrong resolution.
    const dto = createMutationResult('replaced', 'none', 'install', {
      skill: createSkillItem(),
      preview: createSkillPreview(),
    });
    expect(() => mapClawHubMutationResultIpc(dto)).toThrowError(/payload/);
  });
});

function createEntryProjection(): ClawHubEntryProjectionIpcDto {
  return {
    id: 'clawhub.change-review',
    sortOrder: 10,
    slug: 'change-review',
    name: 'Change Review',
    publisher: 'Northstar Labs',
    summary: 'Reviews bounded changes against local contracts and records evidence.',
    tags: ['review', 'contracts'],
    versions: ['2.3.0', '2.1.0'],
    latestVersion: '2.3.0',
    updatedAt: '2026-07-20T09:30:00.000Z',
    downloads: 18_420,
    installStatus: 'not-installed',
    installedSkillId: null,
    installedSkillRevision: null,
    installedVersion: null,
    conflictReason: null,
  };
}

function createBrowseResult(): ClawHubBrowseResultIpcDto {
  return {
    catalogRevision: 1,
    libraryCatalogRevision: 1,
    capabilities: { ...clawHubTauriCapabilities },
    normalizedQuery: 'review',
    sort: 'relevance',
    entries: [createEntryProjection()],
    total: 1,
    hasMore: false,
    nextCursor: null,
  };
}

function createDetail(): ClawHubDetailIpcDto {
  return {
    catalogRevision: 1,
    libraryCatalogRevision: 1,
    entry: createEntryProjection(),
    description: 'A bounded description.',
    markdown: '# Detail',
  };
}

function createSkillItem(): ClawHubSkillItemIpcDto {
  return {
    id: 'clawhub-skill-1',
    revision: 1,
    sortOrder: 1,
    name: 'Change Review',
    description: 'Reviews bounded changes against local contracts and records evidence.',
    version: '2.3.0',
    source: 'clawhub',
    enablementPolicy: 'user-controlled',
    enabled: false,
    health: 'ready',
    healthDetail: null,
    tags: ['review', 'contracts'],
    installedAt: '2026-07-20T09:30:00.000Z',
    updatedAt: '2026-07-20T09:30:00.000Z',
    checkedAt: '2026-07-20T09:30:00.000Z',
  };
}

function createSkillPreview(): ClawHubSkillPreviewIpcDto {
  return {
    skillId: 'clawhub-skill-1',
    skillRevision: 1,
    name: 'Change Review',
    description: 'Reviews bounded changes against local contracts and records evidence.',
    version: '2.3.0',
    markdown: '# Change Review',
  };
}

function createMutationResult(
  outcome: string,
  conflictResolution: string,
  action: string,
  canonical: { skill: ClawHubSkillItemIpcDto | null; preview: ClawHubSkillPreviewIpcDto | null },
): ClawHubMutationResultIpcDto {
  const skill = canonical.skill ?? createSkillItem();
  return {
    action,
    outcome,
    conflictPolicy: 'backup',
    conflictResolution,
    targetVersion: '2.3.0',
    catalogRevision: 1,
    libraryCatalogRevision: 2,
    entry: {
      ...createEntryProjection(),
      installStatus: outcome === 'blocked' ? 'conflict' : 'installed',
      installedSkillId: skill.id,
      installedSkillRevision: skill.revision,
      installedVersion: skill.version,
      conflictReason: outcome === 'blocked' ? '已存在同名的非 ClawHub Skill。' : null,
    },
    skill: canonical.skill,
    preview: canonical.preview,
  };
}
