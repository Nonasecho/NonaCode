import { describe, expect, it } from 'vitest';
import conformanceCases from '../../resources/model-protocol-catalog/conformance-cases.json';
import {
  CURRENT_MODEL_PROTOCOL_CATALOG,
  suggestModelProtocol,
  type ModelProtocolCatalog,
} from './modelProtocolCatalog';
import type { ModelProtocolSuggestionSource } from './providerModelSettings';

describe('model protocol catalog resolver', () => {
  it('embeds the same generated snapshot the Rust runtime uses', () => {
    expect(CURRENT_MODEL_PROTOCOL_CATALOG.catalogVersion).toBe('v1-earendil-works-pi-ai-0.84.2');
    expect(CURRENT_MODEL_PROTOCOL_CATALOG.providers.length).toBeGreaterThan(0);
    const anthropic = CURRENT_MODEL_PROTOCOL_CATALOG.providers.find(
      (provider) => provider.id === 'anthropic',
    );
    expect(anthropic?.models.length).toBeGreaterThan(0);
  });

  it('executes the shared conformance cases (mirrors the Rust suite)', () => {
    const cases = conformanceCases.cases;
    expect(cases.length).toBeGreaterThanOrEqual(8);
    for (const testCase of cases) {
      const suggestion = suggestModelProtocol(
        CURRENT_MODEL_PROTOCOL_CATALOG,
        testCase.providerId,
        testCase.modelId,
      );
      if (testCase.expectedProtocol === null || testCase.expectedSource === null) {
        expect(suggestion, `${testCase.providerId} + ${testCase.modelId} (${testCase.name})`).toBeNull();
        continue;
      }
      expect(suggestion, `${testCase.providerId} + ${testCase.modelId} (${testCase.name})`).toEqual({
        protocol: testCase.expectedProtocol,
        source: testCase.expectedSource,
        catalogVersion: CURRENT_MODEL_PROTOCOL_CATALOG.catalogVersion,
      });
    }
  });

  it('never suggests unsupported upstream apis', () => {
    // google's catalog is uniformly google-generative-ai, which NonaCode
    // cannot speak: it must not be coerced into a supported protocol.
    const catalog: ModelProtocolCatalog = {
      catalogVersion: 'test',
      providers: [
        { id: 'google', models: [{ id: 'gemini-x', api: 'google-generative-ai' }] },
      ],
    };
    expect(suggestModelProtocol(catalog, 'google', 'gemini-x')).toBeNull();
    expect(suggestModelProtocol(catalog, 'google', 'gemini-y')).toBeNull();
    expect(suggestModelProtocol(catalog, 'custom-relay', 'gemini-x')).toBeNull();
  });

  it('keeps known providers from borrowing other catalogs (no cross-provider leak)', () => {
    const catalog: ModelProtocolCatalog = {
      catalogVersion: 'test',
      providers: [
        // Mixed APIs under a known provider: unknown models get nothing.
        {
          id: 'xai',
          models: [
            { id: 'grok-a', api: 'openai-completions' },
            { id: 'grok-b', api: 'openai-responses' },
          ],
        },
      ],
    };
    expect(suggestModelProtocol(catalog, 'xai', 'grok-future')).toBeNull();
    // An exact hit still resolves even when the catalog is mixed.
    expect(suggestModelProtocol(catalog, 'xai', 'grok-a')).toEqual({
      protocol: 'openai-completions',
      source: 'provider-model-exact',
      catalogVersion: 'test',
    });
  });

  it('labels suggestion sources with stable wire values', () => {
    const sources: ModelProtocolSuggestionSource[] = [
      'provider-model-exact',
      'provider-catalog-uniform',
      'global-model-consensus',
    ];
    for (const source of sources) {
      expect(typeof source).toBe('string');
    }
  });
});
