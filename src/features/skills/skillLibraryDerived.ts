import type {
  SkillLibraryEnablementFilter,
  SkillLibraryHealthFilter,
  SkillLibraryItem,
  SkillLibrarySnapshot,
  SkillLibrarySourceFilter,
} from '../../domain/skillLibrary';
import { skillLibraryItemMatchesFilters } from '../../domain/skillLibrary';

/**
 * The four filters the library view owns.
 *
 * Extracted from `useSkillLibraryState` (step 1 of the skill-library state split):
 * the hook kept these projections inline between its effects, which made them untestable without
 * mounting React. They are pure and are covered by `skillLibraryDerived.test.ts`.
 */
export interface SkillLibraryFilters {
  query: string;
  sourceFilter: SkillLibrarySourceFilter;
  enablementFilter: SkillLibraryEnablementFilter;
  healthFilter: SkillLibraryHealthFilter;
}

/**
 * The skill the detail pane shows. `null` while no snapshot has arrived, or when the selection
 * points at a skill the latest snapshot dropped - the same rule the hook applied inline.
 */
export function selectSkillById(
  snapshot: SkillLibrarySnapshot | null,
  selectedSkillId: string | null,
): SkillLibraryItem | null {
  return snapshot?.skills.find((skill) => skill.id === selectedSkillId) ?? null;
}

/** The skills the list shows, in snapshot order, under the active filters. */
export function selectVisibleSkills(
  snapshot: SkillLibrarySnapshot | null,
  filters: SkillLibraryFilters,
): SkillLibraryItem[] {
  return snapshot?.skills.filter((skill) => (
    skillLibraryItemMatchesFilters(
      skill,
      filters.query,
      filters.sourceFilter,
      filters.enablementFilter,
      filters.healthFilter,
    )
  )) ?? [];
}

/**
 * Target-keyed projection: the entry a per-skill record holds for the current selection, or
 * `null` without a selection. Used for the selected validation report and package artifact.
 * A present-but-falsy entry is returned as-is (`?? null` would collapse it).
 */
export function selectTargetEntry<T>(
  records: Record<string, T>,
  selectedSkillId: string | null,
): T | null {
  if (!selectedSkillId) return null;
  const entry = records[selectedSkillId];
  return entry === undefined ? null : entry;
}
