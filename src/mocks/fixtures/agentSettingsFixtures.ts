import type { AgentSettingsState } from '../../domain/agentSettings';
import { cloneAgentSettingsState } from '../../domain/agentSettings';

const initialAgentSettingsFixture: AgentSettingsState = {
  revision: 1,
  defaultOrchestratorId: 'orchestrator-main',
  templates: [
    {
      id: 'orchestrator-main',
      kind: 'orchestrator',
      origin: 'built-in',
      enabled: true,
      displayName: 'Nona Orchestrator',
      role: 'Coordinates work and delegates focused tasks',
      description: 'The primary identity for planning handoffs.',
      instructions: 'Clarify the objective, keep the main conversation responsive, and delegate only explicit work.',
      preferredModelId: 'claude-sonnet',
    },
    {
      id: 'research-specialist',
      kind: 'subagent',
      origin: 'built-in',
      enabled: true,
      displayName: 'Research Specialist',
      role: 'Collects source-backed technical evidence',
      description: 'A read-only specialist for focused investigation.',
      instructions: 'Return concise findings with precise source locations and separate facts from inferences.',
      preferredModelId: 'gemini-pro',
    },
    {
      id: 'implementation-specialist',
      kind: 'subagent',
      origin: 'built-in',
      enabled: true,
      displayName: 'Implementation Specialist',
      role: 'Turns an approved design into scoped code changes',
      description: 'A coding identity for scoped implementation; delegation simulation never executes it.',
      instructions: 'Follow the active task boundary, preserve unrelated work, and return verifiable changes.',
      preferredModelId: 'gpt-5-codex',
    },
    {
      id: 'review-specialist',
      kind: 'subagent',
      origin: 'built-in',
      enabled: false,
      displayName: 'Review Specialist',
      role: 'Audits behavior, regressions, and missing evidence',
      description: 'A disabled fixture that demonstrates unavailable delegation routes.',
      instructions: 'Lead with reproducible findings and verify every claim against the current diff.',
      preferredModelId: 'claude-sonnet',
    },
    {
      id: 'release-notes-specialist',
      kind: 'subagent',
      origin: 'custom',
      enabled: true,
      displayName: 'Release Notes Specialist',
      role: 'Summarizes user-visible changes for a release',
      description: 'An editable and removable custom identity fixture.',
      instructions: 'Describe only verified changes and keep internal implementation details concise.',
      preferredModelId: 'gpt-5-codex',
    },
  ],
  routes: [
    {
      id: 'route-research',
      label: 'Research handoff',
      enabled: true,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'research-specialist',
      triggerPolicy: 'confirm',
    },
    {
      id: 'route-implementation',
      label: 'Implementation handoff',
      enabled: true,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'implementation-specialist',
      triggerPolicy: 'explicit',
    },
    {
      id: 'route-review',
      label: 'Review handoff',
      enabled: false,
      sourceAgentId: 'orchestrator-main',
      targetAgentId: 'review-specialist',
      triggerPolicy: 'confirm',
    },
  ],
};

export function createAgentSettingsFixture(): AgentSettingsState {
  return cloneAgentSettingsState(initialAgentSettingsFixture);
}
