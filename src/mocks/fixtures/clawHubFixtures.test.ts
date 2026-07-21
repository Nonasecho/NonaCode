import { describe, expect, it } from 'vitest';
import {
  clawHubCatalogStateValidationError,
  clawHubDetailContentValidationError,
} from '../../domain/clawHub';
import { createClawHubFixture } from './clawHubFixtures';

describe('ClawHub fixtures', () => {
  it('provide a complete deterministic catalog with detached bounded details', () => {
    const first = createClawHubFixture();
    const second = createClawHubFixture();
    expect(clawHubCatalogStateValidationError(first.catalog)).toBeNull();
    expect(first.catalog.revision).toBe(1);
    expect(first.catalog.entries).toHaveLength(6);
    expect(new Set(first.catalog.entries.map((entry) => entry.id)).size).toBe(6);
    expect(new Set(first.catalog.entries.map((entry) => entry.slug)).size).toBe(6);
    expect(first.catalog.entries.map((entry) => entry.sortOrder)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(first.details).toHaveLength(first.catalog.entries.length);
    expect(first.details.every((detail) => clawHubDetailContentValidationError(detail) === null)).toBe(true);
    expect(first.details.find((detail) => detail.entryId === 'clawhub.long-context-atlas')?.markdown.length)
      .toBeGreaterThan(900);

    const serialized = JSON.stringify(first);
    expect(serialized).not.toMatch(/https?:\/\//i);
    expect(serialized).not.toMatch(/package (?:downloaded|installed|executed)/i);
    first.catalog.entries[0]!.tags.push('changed');
    first.details[0]!.markdown = 'changed';
    expect(second.catalog.entries[0]!.tags).not.toContain('changed');
    expect(second.details[0]!.markdown).not.toBe('changed');
  });

  it('keeps every latest version in the published list and every detail owned once', () => {
    const fixture = createClawHubFixture();
    expect(fixture.catalog.entries.every((entry) => entry.versions[0] === entry.latestVersion)).toBe(true);
    expect(fixture.details.map((detail) => detail.entryId).sort()).toEqual(
      fixture.catalog.entries.map((entry) => entry.id).sort(),
    );
    expect(fixture.details.find((detail) => detail.entryId === 'clawhub.planning-compass')?.description)
      .toContain('update');
    expect(fixture.details.find((detail) => detail.entryId === 'clawhub.long-context-atlas')?.description)
      .toContain('locally scrollable');
  });
});
