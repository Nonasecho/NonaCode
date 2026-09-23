import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Mock/Tauri parity (#17, first step): a *structural* parity guard.
 *
 * The repo pairs service contracts in `src/contracts/` with adapters in
 * `src/services/` - a mock one (`Mock*Service.ts`) and the Tauri one
 * (`Tauri*Service.ts`). Wiring is already asserted in `createAppServices.test.ts`
 * (which instance is picked per feature), and each adapter's *method surface* is
 * guaranteed at compile time because the adapters declare `implements <Contract>`.
 *
 * What nothing checked until now is the pairing itself: a contract added without a
 * mock (or without a Tauri adapter) silently escapes both of the above. That is what
 * this file guards. It reads sources instead of instantiating anything, so it is
 * deterministic and needs no runtime.
 *
 * Reading sources means parsing them: `implements` also occurs in prose comments
 * (e.g. "Task 3.2.1 implements the read-side of ..."), so comments are stripped and
 * the match is anchored to a `class` declaration. Getting that wrong silently turned
 * a comment into a "contract name".
 */

const root = process.cwd();
const contractsDir = join(root, 'src', 'contracts');
const servicesDir = join(root, 'src', 'services');

/**
 * Contracts intentionally served by the mock only. `createAppServices` builds the
 * capability service unconditionally as a mock
 * (`const capabilityService: CapabilityService = new MockCapabilityService(runtime)`),
 * so the Tauri layer has no adapter for it by design rather than by omission.
 */
const MOCK_ONLY_CONTRACTS = new Set(['CapabilityService']);

const IMPLEMENTS = /^\s*(?:export\s+)?(?:abstract\s+)?class\s+[\w$]+[^{]*?\bimplements\s+([\w$,\s]+)\{/gm;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Contract interfaces are the `*Service.ts` files in `src/contracts/`. */
function readContractNames(): string[] {
  return readdirSync(contractsDir)
    .filter((name) => name.endsWith('Service.ts'))
    .map((name) => name.replace(/\.ts$/, ''))
    .sort();
}

/** Parses `class X implements A, B {` and returns the implemented contract names. */
function readImplementedContracts(fileName: string): string[] {
  const source = stripComments(readFileSync(join(servicesDir, fileName), 'utf8'));
  // One file may declare several adapters (the agent-settings mock implements both
  // AgentCatalogService and DelegationService), so collect every clause.
  return [...source.matchAll(IMPLEMENTS)].flatMap((match) =>
    match[1]
      .split(',')
      .map((clause) => clause.trim())
      .filter(Boolean),
  );
}

function adapterFiles(prefix: 'Mock' | 'Tauri'): string[] {
  return readdirSync(servicesDir)
    .filter((name) => name.startsWith(prefix) && name.endsWith('Service.ts'))
    .sort();
}

function adaptersByContract(files: string[]): Map<string, string[]> {
  const byContract = new Map<string, string[]>();
  for (const file of files) {
    for (const contract of readImplementedContracts(file)) {
      const existing = byContract.get(contract) ?? [];
      existing.push(file);
      byContract.set(contract, existing);
    }
  }
  return byContract;
}

describe('service implementation parity', () => {
  const contracts = readContractNames();
  const mockFiles = adapterFiles('Mock');
  const tauriFiles = adapterFiles('Tauri');
  const mocks = adaptersByContract(mockFiles);
  const tauri = adaptersByContract(tauriFiles);

  it('finds service contracts and both adapter families', () => {
    // Guards the guard: if the layout changes, fail loudly instead of silently
    // asserting over empty sets.
    expect(contracts.length).toBeGreaterThan(20);
    expect(mockFiles.length).toBeGreaterThan(20);
    expect(tauriFiles.length).toBeGreaterThan(20);
  });

  it('parses a plausible contract name out of every adapter it reads', () => {
    // A parse regression (rather than a missing adapter) would otherwise surface as
    // a bogus missing-contract failure, so assert the parsed surface directly.
    for (const file of [...mockFiles, ...tauriFiles]) {
      for (const contract of readImplementedContracts(file)) {
        expect(contract, `${file} parsed an implausible contract name (expected PascalCase)`).toMatch(/^[A-Z][A-Za-z0-9]*$/);
      }
    }
  });

  it('gives every service contract a mock implementation', () => {
    const missing = contracts.filter((contract) => !mocks.has(contract));
    expect(missing, `contracts without a Mock*Service implementation: ${missing.join(', ')}`).toEqual([]);
  });

  it('gives every non-mock-only contract a Tauri implementation', () => {
    const missing = contracts.filter(
      (contract) => !MOCK_ONLY_CONTRACTS.has(contract) && !tauri.has(contract),
    );
    expect(missing, `contracts without a Tauri*Service implementation: ${missing.join(', ')}`).toEqual([]);
  });

  it('implements every contract through a class that names it explicitly', () => {
    // An adapter that omits `implements` can drift from its contract without the
    // compiler noticing, so require the clause to be explicit.
    for (const file of [...mockFiles, ...tauriFiles]) {
      expect(readImplementedContracts(file), `${file} declares no implements clause`).not.toEqual([]);
    }
  });
});