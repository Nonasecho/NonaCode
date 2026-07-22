import type {
  SkillLibraryHealth,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
} from '../../domain/skillLibrary';
import {
  cloneSkillLibraryPreview,
  cloneSkillLibrarySnapshot,
  skillLibraryPreviewValidationError,
  skillLibrarySnapshotValidationError,
} from '../../domain/skillLibrary';
import { SKILL_VALIDATION_FIXTURE_WARNING_MARKER } from '../../domain/skillAuthoring';

export interface SkillLibraryImportCandidate {
  key: string;
  name: string;
  description: string;
  version: string;
  health: SkillLibraryHealth;
  healthDetail: string | null;
  tags: string[];
  markdown: string | null;
}

export interface SkillLibraryFixture {
  snapshot: SkillLibrarySnapshot;
  previews: SkillLibraryPreview[];
  importCandidates: SkillLibraryImportCandidate[];
}

const fixture: SkillLibraryFixture = {
  snapshot: {
    catalogRevision: 1,
    capabilities: {
      adapter: 'mock-scenario',
      persistence: 'session-only',
      enablement: 'simulated',
      preview: 'fixture',
      import: 'simulated',
      filesystemAccess: 'disabled',
      packageExecution: 'disabled',
      networkAccess: 'disabled',
      authoring: 'simulated',
      validation: 'simulated',
      packaging: 'simulated-artifact',
      stageBinding: 'workspace-simulated',
      scope: 'application',
    },
    skills: [
      {
        id: 'planning-compass',
        revision: 1,
        sortOrder: 10,
        name: 'Planning Compass',
        description: 'Keeps requirement evidence, constraints, and acceptance checks aligned before implementation begins.',
        version: '1.4.0',
        source: 'clawhub',
        enablementPolicy: 'always-on',
        enabled: true,
        health: 'ready',
        healthDetail: null,
        tags: ['planning', 'requirements', 'acceptance'],
        installedAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        checkedAt: '2026-07-18T00:00:00.000Z',
      },
      {
        id: 'change-review',
        revision: 1,
        sortOrder: 20,
        name: 'Change Review',
        description: 'Reviews a bounded change set against local contracts and records evidence for each actionable finding.',
        version: '2.1.0',
        source: 'builtin',
        enablementPolicy: 'user-controlled',
        enabled: true,
        health: 'ready',
        healthDetail: null,
        tags: ['review', 'contracts', 'evidence'],
        installedAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        checkedAt: '2026-07-18T00:00:00.000Z',
      },
      {
        id: 'release-notes',
        revision: 1,
        sortOrder: 30,
        name: 'Release Notes',
        description: 'Builds a concise release summary from accepted work while keeping unresolved checks visible.',
        version: '0.9.2',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'needs-attention',
        healthDetail: 'The stored status reports an optional reference that is not available in this Mock fixture.',
        tags: ['release', 'summary', 'checks'],
        installedAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        checkedAt: '2026-07-18T00:00:00.000Z',
      },
      {
        id: 'legacy-audit',
        revision: 1,
        sortOrder: 40,
        name: 'Legacy Audit',
        description: 'Represents an invalid local Skill so the library can explain stored health without running validation.',
        version: '0.3.0',
        source: 'local',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'invalid',
        healthDetail: 'The stored manifest status is invalid. Active validation is available in the later authoring workflow.',
        tags: ['legacy', 'audit', 'status'],
        installedAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        checkedAt: '2026-07-18T00:00:00.000Z',
      },
      {
        id: 'workspace-map',
        revision: 1,
        sortOrder: 50,
        name: 'Workspace Map',
        description: 'Summarizes package boundaries, ownership, and verification commands for a large local workspace.',
        version: '1.0.3',
        source: 'imported',
        enablementPolicy: 'user-controlled',
        enabled: true,
        health: 'ready',
        healthDetail: null,
        tags: ['workspace', 'architecture', 'long-content'],
        installedAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        checkedAt: '2026-07-18T00:00:00.000Z',
      },
      {
        id: 'dependency-ledger',
        revision: 1,
        sortOrder: 60,
        name: 'Dependency Ledger',
        description: 'Tracks bounded dependency decisions, compatibility notes, and verification evidence for the active task.',
        version: '1.3.0',
        source: 'clawhub',
        enablementPolicy: 'user-controlled',
        enabled: false,
        health: 'ready',
        healthDetail: null,
        tags: ['dependencies', 'compatibility', 'evidence'],
        installedAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        checkedAt: '2026-07-18T00:00:00.000Z',
      },
      {
        id: 'long-context-atlas',
        revision: 1,
        sortOrder: 70,
        name: 'Long Context Atlas',
        description: 'Keeps an always-on bounded context index so replacement protection is visible without host access.',
        version: '2.0.0',
        source: 'builtin',
        enablementPolicy: 'always-on',
        enabled: true,
        health: 'ready',
        healthDetail: null,
        tags: ['context', 'bounded', 'protected'],
        installedAt: '2026-07-18T00:00:00.000Z',
        updatedAt: '2026-07-18T00:00:00.000Z',
        checkedAt: '2026-07-18T00:00:00.000Z',
      },
    ],
  },
  previews: [
    {
      skillId: 'planning-compass',
      skillRevision: 1,
      name: 'Planning Compass',
      description: 'Keeps requirement evidence, constraints, and acceptance checks aligned before implementation begins.',
      version: '1.4.0',
      markdown: '# Planning Compass\n\nCollect repository evidence, list explicit constraints, and map each acceptance criterion to a verification source before editing product code.',
    },
    {
      skillId: 'change-review',
      skillRevision: 1,
      name: 'Change Review',
      description: 'Reviews a bounded change set against local contracts and records evidence for each actionable finding.',
      version: '2.1.0',
      markdown: '# Change Review\n\nReview behavior first, then type safety, deterministic state, accessibility, and the task-specific quality gate.',
    },
    {
      skillId: 'release-notes',
      skillRevision: 1,
      name: 'Release Notes',
      description: 'Builds a concise release summary from accepted work while keeping unresolved checks visible.',
      version: '0.9.2',
      markdown: `# Release Notes\n\nSummarize user-visible changes, validation evidence, compatibility notes, and known constraints without hiding incomplete checks.\n\n${SKILL_VALIDATION_FIXTURE_WARNING_MARKER}`,
    },
    {
      skillId: 'legacy-audit',
      skillRevision: 1,
      name: 'Legacy Audit',
      description: 'Represents an invalid local Skill so the library can explain stored health without running validation.',
      version: '0.3.0',
      markdown: null,
    },
      {
        skillId: 'workspace-map',
      skillRevision: 1,
      name: 'Workspace Map',
      description: 'Summarizes package boundaries, ownership, and verification commands for a large local workspace.',
      version: '1.0.3',
        markdown: '# Workspace Map\n\nBuild a package map from current source evidence.\n\n## Output\n\n- Identify domain owners and replaceable service ports.\n- Trace state from deterministic fixtures through stores and controllers to views.\n- Record focused and full verification commands.\n- Keep long paths, identifiers, and command output inside bounded local presentation surfaces.\n\n## Constraints\n\nDo not invent backend support, durable persistence, network access, or host execution when the active adapter is Mock-only.',
      },
      {
        skillId: 'dependency-ledger',
        skillRevision: 1,
        name: 'Dependency Ledger',
        description: 'Tracks bounded dependency decisions, compatibility notes, and verification evidence for the active task.',
        version: '1.3.0',
        markdown: '# Dependency Ledger\n\nRecord the dependency owner, supported version range, compatibility decision, and verification evidence without performing package operations.',
      },
      {
        skillId: 'long-context-atlas',
        skillRevision: 1,
        name: 'Long Context Atlas',
        description: 'Keeps an always-on bounded context index so replacement protection is visible without host access.',
        version: '2.0.0',
        markdown: '# Long Context Atlas\n\nThis built-in fixture remains always on and cannot be replaced by a ClawHub conflict policy.',
      },
  ],
  importCandidates: [
    {
      key: 'dependency-notes',
      name: 'Dependency Notes',
      description: 'Collects dependency decisions and compatibility evidence for a focused implementation task.',
      version: '1.0.0',
      health: 'ready',
      healthDetail: null,
      tags: ['dependencies', 'compatibility', 'evidence'],
      markdown: '# Dependency Notes\n\nRecord the owning package, supported version range, replacement boundary, and validation evidence for each dependency decision.',
    },
    {
      key: 'release-gate',
      name: 'Release Gate',
      description: 'Tracks deterministic release checks without executing external deployment or package operations.',
      version: '1.1.0',
      health: 'needs-attention',
      healthDetail: 'The stored status indicates that one optional release evidence source is not configured.',
      tags: ['release', 'gate', 'evidence'],
      markdown: '# Release Gate\n\nList required checks, attach current evidence, and leave missing optional evidence visible for review.',
    },
  ],
};

export function createSkillLibraryFixture(): SkillLibraryFixture {
  const snapshotError = skillLibrarySnapshotValidationError(fixture.snapshot);
  if (snapshotError) throw new Error(snapshotError);
  for (const preview of fixture.previews) {
    const previewError = skillLibraryPreviewValidationError(preview);
    if (previewError) throw new Error(previewError);
  }
  return cloneSkillLibraryFixture(fixture);
}

export function cloneSkillLibraryFixture(value: SkillLibraryFixture): SkillLibraryFixture {
  return {
    snapshot: cloneSkillLibrarySnapshot(value.snapshot),
    previews: value.previews.map(cloneSkillLibraryPreview),
    importCandidates: value.importCandidates.map((candidate) => ({
      ...candidate,
      tags: [...candidate.tags],
    })),
  };
}
