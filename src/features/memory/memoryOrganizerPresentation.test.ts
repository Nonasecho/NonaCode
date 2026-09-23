import { describe, expect, it } from 'vitest';
import { createMemoryOrganizerFixtures } from '../../mocks/fixtures/memoryOrganizerFixtures';
import {
  MEMORY_ORGANIZER_ACTIONS,
  MEMORY_ORGANIZER_APPLY_STATES,
  MEMORY_ORGANIZER_FREQUENCIES,
  MEMORY_ORGANIZER_HISTORY_FILTERS,
  MEMORY_ORGANIZER_MODES,
  MEMORY_ORGANIZER_RISKS,
  MEMORY_ORGANIZER_RUN_STATUSES,
  MEMORY_ORGANIZER_TARGET_SCOPES,
  MEMORY_QUOTA_LEVELS,
} from '../../domain/memoryOrganizer';
import {
  MEMORY_ORGANIZER_WEEKDAY_OPTIONS,
  memoryOrganizerActionPresentation,
  memoryOrganizerApplyStatePresentation,
  memoryOrganizerFrequencyLabel,
  memoryOrganizerHistoryFilterLabel,
  memoryOrganizerModeLabel,
  memoryOrganizerRiskPresentation,
  memoryOrganizerRunCanApply,
  memoryOrganizerRunStatusPresentation,
  memoryOrganizerTargetScopeLabel,
  memoryQuotaLevelPresentation,
} from './memoryOrganizerPresentation';

describe('memoryOrganizerPresentation', () => {
  it('owns complete labels and tones for every Organizer catalog', () => {
    const presentations = [
      ...MEMORY_ORGANIZER_RUN_STATUSES.map(memoryOrganizerRunStatusPresentation),
      ...MEMORY_ORGANIZER_ACTIONS.map(memoryOrganizerActionPresentation),
      ...MEMORY_ORGANIZER_RISKS.map(memoryOrganizerRiskPresentation),
      ...MEMORY_ORGANIZER_APPLY_STATES.map(memoryOrganizerApplyStatePresentation),
      ...MEMORY_QUOTA_LEVELS.map(memoryQuotaLevelPresentation),
    ];
    expect(presentations.every(({ label, tone }) => label.length > 0 && tone.length > 0)).toBe(true);
    expect(MEMORY_ORGANIZER_HISTORY_FILTERS.map(memoryOrganizerHistoryFilterLabel))
      .toEqual(['全部状态', '运行中', '已完成', '失败']);
    expect(MEMORY_ORGANIZER_FREQUENCIES.map(memoryOrganizerFrequencyLabel))
      .toEqual(['不运行', '每天', '每周']);
    expect(MEMORY_ORGANIZER_TARGET_SCOPES.map(memoryOrganizerTargetScopeLabel))
      .toEqual(['全部范围', '仅 Global', '全部项目', '当前项目']);
    expect(MEMORY_ORGANIZER_MODES.map(memoryOrganizerModeLabel)).toEqual(['保守', '标准', '积极']);
    expect(MEMORY_ORGANIZER_WEEKDAY_OPTIONS.map(({ value }) => value))
      .toEqual([1, 2, 3, 4, 5, 6, 0]);
  });

  it('allows apply only for completed reports', () => {
    const runs = createMemoryOrganizerFixtures().runs;
    expect(runs.filter(memoryOrganizerRunCanApply).map(({ status }) => status)).toEqual(['completed']);
  });
});
