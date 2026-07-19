import { describe, expect, it } from 'vitest';
import { createAgentSettingsFixture } from './agentSettingsFixtures';

describe('agent settings fixtures', () => {
  it('owns deterministic built-in/custom identities and detached routes', () => {
    const first = createAgentSettingsFixture();
    const second = createAgentSettingsFixture();

    expect(first.templates.some((template) => template.origin === 'built-in')).toBe(true);
    expect(first.templates.some((template) => template.origin === 'custom')).toBe(true);
    expect(first.routes.map((route) => route.triggerPolicy)).toEqual(['confirm', 'explicit', 'confirm']);
    first.templates[0].displayName = 'Changed';
    first.routes[0].label = 'Changed';
    expect(second.templates[0].displayName).toBe('Nona Orchestrator');
    expect(second.routes[0].label).toBe('Research handoff');
  });
});
