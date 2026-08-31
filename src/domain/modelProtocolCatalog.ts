/**
 * Model protocol catalog — the TypeScript mirror of
 * `src-tauri/src/model_protocol_catalog.rs`.
 *
 * Both consume the SAME generated snapshot under
 * `resources/model-protocol-catalog/` (produced by
 * `scripts/generate-model-protocol-catalog.mjs` from the pinned pi-ai
 * builtin provider/model table), so the mock service, the real Tauri
 * backend and migration 028 resolve identical suggestions for identical
 * inputs. Conformance cases live in
 * `resources/model-protocol-catalog/conformance-cases.json` and are executed
 * by both the Rust and TypeScript test suites.
 *
 * Resolution rules (§9.1 of the archived protocol-ownership plan): case-sensitive exact
 * ids only — no name/label matching, no prefixes, no base-URL guessing.
 */
import catalogJson from '../../resources/model-protocol-catalog/v1-earendil-works-pi-ai-0.84.2.generated.json';
import type { ModelProtocol, ModelProtocolSuggestion, ModelProtocolSuggestionSource } from './providerModelSettings';
import { MODEL_PROTOCOLS } from './providerModelSettings';

interface CatalogModel {
  id: string;
  /** Raw upstream API string, kept verbatim for conflict detection. */
  api: string;
}

interface CatalogProvider {
  id: string;
  models: CatalogModel[];
}

export interface ModelProtocolCatalog {
  catalogVersion: string;
  providers: CatalogProvider[];
}

function parseCatalog(value: typeof catalogJson): ModelProtocolCatalog {
  return {
    catalogVersion: value.catalogVersion,
    providers: value.providers,
  };
}

/** The current embedded catalog snapshot (compile-time import, no runtime I/O). */
export const CURRENT_MODEL_PROTOCOL_CATALOG: ModelProtocolCatalog = parseCatalog(catalogJson);

function distinctApis(models: CatalogModel[]): string[] {
  const apis: string[] = [];
  for (const model of models) {
    if (!apis.includes(model.api)) apis.push(model.api);
  }
  return apis;
}

/**
 * Deterministic protocol resolution, identical in behavior to the Rust
 * resolver:
 * 1. `provider-model-exact` — provider id AND model id hit the catalog with a
 *    supported API;
 * 2. `provider-catalog-uniform` — provider id hits, model id does not, and
 *    every model of that provider catalog uses one supported API;
 * 3. `global-model-consensus` — provider id has no catalog entry and every
 *    exact model-id hit across the whole catalog agrees on one supported API;
 * 4. otherwise `null` — the user must choose manually.
 */
export function suggestModelProtocol(
  catalog: ModelProtocolCatalog,
  providerId: string,
  modelId: string,
): ModelProtocolSuggestion | null {
  const provider = catalog.providers.find((entry) => entry.id === providerId) ?? null;
  if (provider) {
    const exact = provider.models.find((model) => model.id === modelId) ?? null;
    if (exact) {
      return isSupportedProtocol(exact.api)
        ? {
          protocol: exact.api as ModelProtocol,
          source: 'provider-model-exact',
          catalogVersion: catalog.catalogVersion,
        }
        : null;
    }
    const apis = distinctApis(provider.models);
    if (apis.length === 1 && isSupportedProtocol(apis[0])) {
      return {
        protocol: apis[0] as ModelProtocol,
        source: 'provider-catalog-uniform',
        catalogVersion: catalog.catalogVersion,
      };
    }
    return null;
  }
  const apis = distinctApis(
    catalog.providers.flatMap((entry) => entry.models.filter((model) => model.id === modelId)),
  );
  if (apis.length === 1 && isSupportedProtocol(apis[0])) {
    return {
      protocol: apis[0] as ModelProtocol,
      source: 'global-model-consensus',
      catalogVersion: catalog.catalogVersion,
    };
  }
  return null;
}

function isSupportedProtocol(api: string): api is ModelProtocol {
  return (MODEL_PROTOCOLS as readonly string[]).includes(api);
}

/** Convenience wrapper resolving against the current embedded snapshot. */
export function suggestModelProtocolFromCurrentCatalog(
  providerId: string,
  modelId: string,
): ModelProtocolSuggestion | null {
  return suggestModelProtocol(CURRENT_MODEL_PROTOCOL_CATALOG, providerId, modelId);
}

export function modelProtocolSuggestionSourceLabel(source: ModelProtocolSuggestionSource): string {
  switch (source) {
    case 'provider-model-exact':
      return 'provider-model-exact';
    case 'provider-catalog-uniform':
      return 'provider-catalog-uniform';
    case 'global-model-consensus':
      return 'global-model-consensus';
    default:
      return source;
  }
}
