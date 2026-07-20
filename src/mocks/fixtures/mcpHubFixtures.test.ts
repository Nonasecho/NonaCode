import { describe, expect, it } from 'vitest';
import { mcpHubCatalogStateValidationError } from '../../domain/mcpHub';
import { createMcpHubFixture } from './mcpHubFixtures';

describe('MCP Hub fixtures', () => {
  it('returns original, valid, detached catalog data with coverage states', () => {
    const first = createMcpHubFixture();
    const second = createMcpHubFixture();
    expect(mcpHubCatalogStateValidationError(first)).toBeNull();
    expect(first.categories.length).toBeGreaterThanOrEqual(4);
    expect(first.entries.some((entry) => entry.installationStatus === 'available')).toBe(true);
    expect(first.entries.some((entry) => entry.installationStatus === 'installed')).toBe(true);
    expect(first.entries.some((entry) => entry.categoryIds.length > 1)).toBe(true);
    expect(first.entries.some((entry) => entry.tags.length > 3)).toBe(true);
    expect(first).not.toBe(second);
    expect(first.entries[0]).not.toBe(second.entries[0]);
    first.entries[0].name = 'Changed';
    expect(second.entries[0].name).toBe('Repo Navigator');
  });
});
