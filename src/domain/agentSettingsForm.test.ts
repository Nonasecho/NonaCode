import { describe, expect, it } from 'vitest';
import { createProviderModelSettingsFixture } from '../mocks/fixtures/providerModelSettingsFixtures';
import { createAgentSettingsFixture } from '../mocks/fixtures/agentSettingsFixtures';
import { projectAgentSettingsSnapshot } from './agentSettings';
import {
  agentTemplateDraftFromTemplate,
  agentTemplateDraftWithDefaultModel,
  createAgentTemplateMutation,
  createDelegationRouteMutation,
  createEmptyAgentTemplateDraft,
  createEmptyDelegationRouteDraft,
  delegationRouteDraftFromRoute,
  removeAgentTemplateMutation,
  removeDelegationRouteMutation,
  setAgentTemplateEnabledMutation,
  setDefaultOrchestratorMutation,
  setDelegationRouteEnabledMutation,
  updateAgentTemplateMutation,
  updateDelegationRouteMutation,
} from './agentSettingsForm';

describe('agent settings form helpers', () => {
  it('creates detached drafts with deterministic defaults', () => {
    const snapshot = projectAgentSettingsSnapshot(
      createAgentSettingsFixture(),
      createProviderModelSettingsFixture(),
    );
    const template = snapshot.templates[0];
    const route = snapshot.routes[0];
    const templateDraft = agentTemplateDraftFromTemplate(template);
    const routeDraft = delegationRouteDraftFromRoute(route);

    templateDraft.displayName = 'Changed';
    routeDraft.label = 'Changed';
    expect(template.displayName).toBe('Nona Orchestrator');
    expect(route.label).toBe('Research handoff');
    expect(createEmptyAgentTemplateDraft(snapshot.defaultModelId)).toMatchObject({
      kind: 'subagent',
      enabled: true,
      preferredModelId: snapshot.defaultModelId,
    });
    expect(createEmptyDelegationRouteDraft('source', 'target')).toMatchObject({
      sourceAgentId: 'source',
      targetAgentId: 'target',
      triggerPolicy: 'confirm',
    });
    expect(agentTemplateDraftWithDefaultModel(createEmptyAgentTemplateDraft(), snapshot.defaultModelId))
      .toMatchObject({ preferredModelId: snapshot.defaultModelId });
  });

  it('normalizes create and update mutations with both catalog revisions', () => {
    const snapshot = projectAgentSettingsSnapshot(
      createAgentSettingsFixture(),
      createProviderModelSettingsFixture(),
    );
    const templateDraft = {
      ...createEmptyAgentTemplateDraft(snapshot.defaultModelId),
      id: '  team-agent  ',
      displayName: '  Team Agent  ',
      role: '  Focused implementation  ',
      description: '  Team description  ',
      instructions: '  Follow the approved task.  ',
    };
    const routeDraft = {
      ...createEmptyDelegationRouteDraft('  orchestrator-main  ', '  research-specialist  '),
      id: '  route-team  ',
      label: '  Team handoff  ',
    };

    expect(createAgentTemplateMutation(snapshot, templateDraft)).toMatchObject({
      action: 'create-template',
      expectedRevision: snapshot.revision,
      expectedModelCatalogRevision: snapshot.modelCatalogRevision,
      template: {
        id: 'team-agent',
        displayName: 'Team Agent',
        role: 'Focused implementation',
        description: 'Team description',
        instructions: 'Follow the approved task.',
      },
    });
    expect(updateAgentTemplateMutation(snapshot, 'team-agent', templateDraft)).toMatchObject({
      action: 'update-template',
      templateId: 'team-agent',
      displayName: 'Team Agent',
    });
    expect(createDelegationRouteMutation(snapshot, routeDraft)).toMatchObject({
      action: 'create-route',
      route: {
        id: 'route-team',
        label: 'Team handoff',
        sourceAgentId: 'orchestrator-main',
        targetAgentId: 'research-specialist',
      },
    });
    expect(updateDelegationRouteMutation(snapshot, 'route-team', routeDraft)).toMatchObject({
      action: 'update-route',
      routeId: 'route-team',
      label: 'Team handoff',
    });
    expect(setAgentTemplateEnabledMutation(snapshot, 'research-specialist', false)).toMatchObject({
      action: 'set-template-enabled',
      expectedRevision: snapshot.revision,
      expectedModelCatalogRevision: snapshot.modelCatalogRevision,
      templateId: 'research-specialist',
      enabled: false,
    });
    expect(removeAgentTemplateMutation(snapshot, 'research-specialist')).toMatchObject({
      action: 'remove-template',
      templateId: 'research-specialist',
    });
    expect(setDefaultOrchestratorMutation(snapshot, 'orchestrator-main')).toMatchObject({
      action: 'set-default-orchestrator',
      templateId: 'orchestrator-main',
    });
    expect(setDelegationRouteEnabledMutation(snapshot, 'route-research', false)).toMatchObject({
      action: 'set-route-enabled',
      routeId: 'route-research',
      enabled: false,
    });
    expect(removeDelegationRouteMutation(snapshot, 'route-research')).toMatchObject({
      action: 'remove-route',
      routeId: 'route-research',
    });
  });
});
