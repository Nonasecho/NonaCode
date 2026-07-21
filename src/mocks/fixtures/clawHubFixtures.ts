import type {
  ClawHubCatalogState,
  ClawHubDetailContent,
} from '../../domain/clawHub';
import {
  clawHubCatalogStateValidationError,
  clawHubDetailContentValidationError,
  cloneClawHubCatalogState,
  cloneClawHubDetailContent,
} from '../../domain/clawHub';

export interface ClawHubFixture {
  catalog: ClawHubCatalogState;
  details: ClawHubDetailContent[];
}

const fixture: ClawHubFixture = {
  catalog: {
    revision: 1,
    entries: [
      {
        id: 'clawhub.change-review',
        sortOrder: 10,
        slug: 'change-review',
        name: 'Change Review',
        publisher: 'Northstar Labs',
        summary: 'Reviews bounded changes against local contracts and records evidence for actionable findings.',
        tags: ['review', 'contracts', 'evidence'],
        versions: ['2.3.0', '2.1.0', '1.9.0'],
        latestVersion: '2.3.0',
        updatedAt: '2026-07-20T09:30:00.000Z',
        downloads: 18_420,
      },
      {
        id: 'clawhub.dependency-ledger',
        sortOrder: 20,
        slug: 'dependency-ledger',
        name: 'Dependency Ledger',
        publisher: 'Frame Works',
        summary: 'Tracks dependency choices, compatibility notes, and verification evidence without package execution.',
        tags: ['dependencies', 'compatibility', 'evidence'],
        versions: ['1.3.0', '1.2.0', '1.0.0'],
        latestVersion: '1.3.0',
        updatedAt: '2026-07-19T14:10:00.000Z',
        downloads: 9_860,
      },
      {
        id: 'clawhub.planning-compass',
        sortOrder: 30,
        slug: 'planning-compass',
        name: 'Planning Compass',
        publisher: 'Northstar Labs',
        summary: 'Aligns requirement evidence, constraints, and acceptance checks before implementation begins.',
        tags: ['planning', 'requirements', 'acceptance'],
        versions: ['1.6.0', '1.4.0'],
        latestVersion: '1.6.0',
        updatedAt: '2026-07-18T16:00:00.000Z',
        downloads: 25_100,
      },
      {
        id: 'clawhub.release-notes',
        sortOrder: 40,
        slug: 'release-notes',
        name: 'Release Notes',
        publisher: 'Signal Craft',
        summary: 'Produces compact release summaries while keeping incomplete validation visible for reviewers.',
        tags: ['release', 'summary', 'checks'],
        versions: ['1.2.0', '1.0.0', '0.9.2'],
        latestVersion: '1.2.0',
        updatedAt: '2026-07-17T11:45:00.000Z',
        downloads: 12_640,
      },
      {
        id: 'clawhub.context-lens',
        sortOrder: 50,
        slug: 'context-lens',
        name: 'Context Lens',
        publisher: 'Frame Works',
        summary: 'Summarizes bounded repository context and highlights ownership boundaries for implementation work.',
        tags: ['context', 'architecture', 'ownership'],
        versions: ['1.4.0', '1.2.0', '1.0.0'],
        latestVersion: '1.4.0',
        updatedAt: '2026-07-16T08:15:00.000Z',
        downloads: 7_210,
      },
      {
        id: 'clawhub.long-context-atlas',
        sortOrder: 60,
        slug: 'long-context-atlas',
        name: 'Long Context Atlas',
        publisher: 'Boundary Studio',
        summary: 'Exercises locally contained catalog and detail rendering with deliberately long but bounded operational content.',
        tags: ['long-content', 'boundaries', 'verification'],
        versions: ['3.0.0', '2.5.0', '2.0.0'],
        latestVersion: '3.0.0',
        updatedAt: '2026-07-15T06:20:00.000Z',
        downloads: 4_320,
      },
    ],
  },
  details: [
    {
      entryId: 'clawhub.change-review',
      description: 'Change Review walks a bounded change set through contracts, race handling, accessibility, and verification evidence. This Mock listing provides metadata and source preview only; it does not execute a review or access repository files.',
      markdown: '# Change Review\n\nInspect behavior, type safety, deterministic state, accessibility, and task-specific gates.\n\n## Boundaries\n\n- No repository read or write is performed by this Mock installation.\n- No package is downloaded or executed.\n- Installed metadata remains in the session-only Skill library.',
    },
    {
      entryId: 'clawhub.dependency-ledger',
      description: 'Dependency Ledger keeps a concise record of dependency ownership, supported versions, compatibility decisions, and verification evidence without invoking a package manager.',
      markdown: '# Dependency Ledger\n\nFor each dependency, record the owner, supported range, replacement boundary, and current evidence.\n\nThis fixture never contacts a registry and never modifies a lockfile.',
    },
    {
      entryId: 'clawhub.planning-compass',
      description: 'Planning Compass demonstrates an update to an installed ClawHub Skill. The canonical Skill remains always-on while its version and read-only preview advance in place.',
      markdown: '# Planning Compass\n\nCollect evidence, constraints, and acceptance criteria before editing product code.\n\nThe installed Skill keeps its stable identity and always-on policy during this simulated update.',
    },
    {
      entryId: 'clawhub.release-notes',
      description: 'Release Notes demonstrates explicit conflict handling against an existing non-ClawHub Skill. Backup is a simulated path-free outcome, and overwrite requires confirmation before mutation.',
      markdown: '# Release Notes\n\nSummarize user-visible changes, verification evidence, compatibility notes, and unresolved checks.\n\nNo release artifact or backup archive is created.',
    },
    {
      entryId: 'clawhub.context-lens',
      description: 'Context Lens demonstrates a clean first install. Users may choose any published version, after which the canonical Skill library owns the disabled ready Skill and its read-only preview.',
      markdown: '# Context Lens\n\nBuild a bounded context map from explicit inputs.\n\n## Output\n\n- Domain owners\n- Replaceable service boundaries\n- Validation gates\n\nInstallation is simulated and session-only.',
    },
    {
      entryId: 'clawhub.long-context-atlas',
      description: 'Long Context Atlas contains intentionally extended operational prose so narrow desktop layouts can prove that names, identifiers, descriptions, tags, version controls, timestamps, outcomes, errors, and Markdown remain wrapped or locally scrollable without increasing the application root width.',
      markdown: '# Long Context Atlas\n\nThis source preview is intentionally long but bounded.\n\n## Ownership map\n\n1. Catalog fixtures own discoverable metadata and published versions.\n2. The ClawHub store owns detached browse and detail projections.\n3. The canonical Skill library owns installed membership, revisions, enablement, health, and previews.\n4. Controllers reject obsolete or non-corresponding results.\n5. Hooks retain only safe stable retry intent.\n6. Views wrap or scroll dynamic values inside bounded panes.\n\n## Verification\n\nCheck search, sorting, detail replacement, version selection, conflict policies, confirmation cancellation, injected failure, retry, navigation completion, service replacement, and root overflow at both supported desktop viewports.\n\nNo network request, filesystem backup, package download, package execution, subprocess, IPC command, Rust handler, database write, or durable persistence occurs.',
    },
  ],
};

export function createClawHubFixture(): ClawHubFixture {
  const catalogError = clawHubCatalogStateValidationError(fixture.catalog);
  if (catalogError) throw new Error(catalogError);
  const entryIds = new Set(fixture.catalog.entries.map((entry) => entry.id));
  const detailIds = new Set<string>();
  for (const detail of fixture.details) {
    const error = clawHubDetailContentValidationError(detail);
    if (error) throw new Error(error);
    if (!entryIds.has(detail.entryId) || detailIds.has(detail.entryId)) {
      throw new Error(`ClawHub detail ownership is invalid: ${detail.entryId}`);
    }
    detailIds.add(detail.entryId);
  }
  if (detailIds.size !== entryIds.size) throw new Error('Every ClawHub entry requires detail content');
  return cloneClawHubFixture(fixture);
}

export function cloneClawHubFixture(value: ClawHubFixture): ClawHubFixture {
  return {
    catalog: cloneClawHubCatalogState(value.catalog),
    details: value.details.map(cloneClawHubDetailContent),
  };
}
