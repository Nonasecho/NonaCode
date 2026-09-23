import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Mock/Tauri parity (#17, second step): per-contract method-surface symmetry.
 *
 * `implementationParity.test.ts` guards *pairing* (every contract has both an
 * adapter), `createAppServices.test.ts` guards *wiring*, and `implements
 * <Contract>` already makes each adapter satisfy its contract at compile time.
 * What none of them can see is the surface *beyond* the contract: a public method
 * only one adapter grew. UI code holds the contract type, so it cannot call such
 * a method and the compiler never complains — it is reachable only through the
 * concrete type (a mock handed straight to a test, say), which is exactly where a
 * desktop/browser divergence would hide.
 *
 * Sources are parsed through the TypeScript AST rather than a regex: the sibling
 * test's comment notes that `implements` also appears in prose, and method
 * extraction has the same hazard (a comment or a string literal mentioning
 * `foo()`), which would silently invent or hide surface.
 *
 * Attribution caveat: one adapter class may implement several contracts (the
 * agent-settings mock implements both AgentCatalogService and DelegationService)
 * while Tauri splits those into dedicated classes. Comparing raw method sets would
 * blame each contract for its siblings' methods, so the members declared by
 * *every* contract a class implements are subtracted before comparing.
 */

const root = process.cwd();
const contractsDir = join(root, 'src', 'contracts');
const servicesDir = join(root, 'src', 'services');

/**
 * Asymmetries that are intended rather than drift, keyed by method name. They are
 * only ever excused on the *mock* side: a Tauri-only method would mean the desktop
 * adapter offers something the browser runtime cannot, and that is the direction
 * that breaks users, so it is never excused.
 */
const MOCK_ONLY_SURFACE = new Map<string, string>([
  [
    'reset',
    'Mock adapters expose reset() so a test can re-seed its store between cases. When a contract declares it, it is subtracted like any other member; where it is extra, the Tauri adapters have no equivalent because nothing in the app can reach a mock-only method through the contract type.',
  ],
]);

/**
 * Contracts that intentionally have no Tauri adapter, so no cross-family
 * comparison is possible. They are listed rather than silently skipped, and the
 * list is asserted to be exactly what the scan finds: an *unlisted* one-sided
 * contract is precisely the drift this file exists to catch.
 *
 * `implementationParity.test.ts` exempts only CapabilityService, and because it
 * keys off file names it cannot see the second entry - a secondary interface
 * declared inside another contract's file.
 */
const MOCK_ONLY_CONTRACTS = new Map<string, string>([
  [
    'CapabilityService',
    'Built unconditionally as a mock by createAppServices; the desktop layer has no adapter for it by design rather than by omission.',
  ],
  [
    'ChatTurnQueueSnapshotSource',
    'A secondary read-side port declared alongside ChatTurnQueueService in the same file. The mock class implements it; no Tauri counterpart is meant to exist.',
  ],
]);

interface Adapter {
  file: string;
  className: string;
  implements: string[];
  methods: string[];
}

function parseSourceFile(file: string): ts.SourceFile {
  return ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
}

/** Public methods declared by a class: method declarations and function-valued properties. */
function classMethods(node: ts.ClassDeclaration, sf: ts.SourceFile): string[] {
  const names: string[] = [];
  for (const member of node.members) {
    const modifiers = ts.canHaveModifiers(member) ? (ts.getModifiers(member) ?? []) : [];
    const isHidden = modifiers.some(
      (modifier) =>
        modifier.kind === ts.SyntaxKind.PrivateKeyword ||
        modifier.kind === ts.SyntaxKind.ProtectedKeyword,
    );
    if (isHidden) continue;
    if (ts.isMethodDeclaration(member) && member.name) {
      names.push(member.name.getText(sf));
    } else if (ts.isPropertyDeclaration(member) && member.name && member.initializer) {
      const init = member.initializer;
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
        names.push(member.name.getText(sf));
      }
    }
  }
  return names;
}

/** Classes declared in an adapter file, with the contracts they claim and their public methods. */
function readAdapters(fileName: string): Adapter[] {
  const file = join(servicesDir, fileName);
  const sf = parseSourceFile(file);
  const adapters: Adapter[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isClassDeclaration(node) && node.name) {
      const implementsClause = (node.heritageClauses ?? [])
        .filter((clause) => clause.token === ts.SyntaxKind.ImplementsKeyword)
        .flatMap((clause) => clause.types.map((type) => type.expression.getText(sf)));
      adapters.push({
        file: fileName,
        className: node.name.getText(sf),
        implements: implementsClause,
        methods: classMethods(node, sf),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return adapters;
}

/** Method names a contract interface declares. */
function readContractMembers(fileName: string): Map<string, string[]> {
  const sf = parseSourceFile(join(contractsDir, fileName));
  const members = new Map<string, string[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isInterfaceDeclaration(node)) {
      const names: string[] = [];
      for (const member of node.members) {
        if (ts.isMethodSignature(member) && member.name) {
          names.push(member.name.getText(sf));
        } else if (
          ts.isPropertySignature(member) &&
          member.name &&
          member.type &&
          ts.isFunctionTypeNode(member.type)
        ) {
          names.push(member.name.getText(sf));
        }
      }
      members.set(node.name.getText(sf), names);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return members;
}

/** Contract interfaces, keyed by name. A file may declare more than one. */
function readAllContracts(): Map<string, string[]> {
  const all = new Map<string, string[]>();
  for (const name of readdirSync(contractsDir).filter((f) => f.endsWith('Service.ts'))) {
    for (const [contract, members] of readContractMembers(name)) all.set(contract, members);
  }
  return all;
}

/** The part of a class's surface that no contract it implements declares. */
function extraSurface(adapter: Adapter, contractMembers: Map<string, string[]>): string[] {
  const declared = new Set(adapter.implements.flatMap((contract) => contractMembers.get(contract) ?? []));
  return adapter.methods.filter((method) => !declared.has(method));
}

/**
 * Extras that differ between the two sides. Pure, so the self-check below can
 * prove it actually detects an asymmetry instead of trusting the loop that uses it.
 */
function asymmetricExtras(
  mockExtras: Iterable<string>,
  tauriExtras: Iterable<string>,
): { mockOnly: string[]; tauriOnly: string[] } {
  const mocks = new Set(mockExtras);
  const tauri = new Set(tauriExtras);
  return {
    mockOnly: [...mocks].filter((name) => !tauri.has(name) && !MOCK_ONLY_SURFACE.has(name)).sort(),
    tauriOnly: [...tauri].filter((name) => !mocks.has(name)).sort(),
  };
}

function adapterFiles(prefix: 'Mock' | 'Tauri'): string[] {
  return readdirSync(servicesDir)
    .filter((name) => name.startsWith(prefix) && name.endsWith('Service.ts'))
    .sort();
}

describe('service implementation parity · method surfaces', () => {
  const contracts = readAllContracts();
  const mockAdapters = adapterFiles('Mock').flatMap(readAdapters);
  const tauriAdapters = adapterFiles('Tauri').flatMap(readAdapters);

  /** Contract name -> the adapters implementing it, per family. */
  function adaptersByContract(adapters: Adapter[]): Map<string, Adapter[]> {
    const byContract = new Map<string, Adapter[]>();
    for (const adapter of adapters) {
      for (const contract of adapter.implements) {
        byContract.set(contract, [...(byContract.get(contract) ?? []), adapter]);
      }
    }
    return byContract;
  }

  it('finds contracts and both adapter families', () => {
    // Guards the guard: a layout change must fail loudly rather than assert over
    // empty sets and pass forever.
    expect(contracts.size).toBeGreaterThan(20);
    expect(mockAdapters.length).toBeGreaterThan(20);
    expect(tauriAdapters.length).toBeGreaterThan(20);
  });

  it('parses only plausible contract and method names', () => {
    // A parse regression would otherwise surface as a bogus asymmetry.
    for (const adapter of [...mockAdapters, ...tauriAdapters]) {
      for (const contract of adapter.implements) {
        expect(contract, `${adapter.file} parsed an implausible contract name`).toMatch(
          /^[A-Z][A-Za-z0-9]*$/,
        );
      }
      for (const method of adapter.methods) {
        expect(method, `${adapter.file} parsed an implausible method name`).toMatch(
          /^[A-Za-z_$][\w$]*$/,
        );
      }
    }
  });

  it('detects a synthetic asymmetry', () => {
    // Without this, a comparison that always returned empty lists would look like
    // a passing guard.
    const detected = asymmetricExtras(['reset', 'brandNewThing'], []);
    expect(detected.mockOnly).toEqual(['brandNewThing']);
    expect(detected.tauriOnly).toEqual([]);
    // `reset` is excused on the mock side...
    expect(asymmetricExtras(['reset'], []).mockOnly).toEqual([]);
    // ...but never on the Tauri side.
    expect(asymmetricExtras([], ['reset']).tauriOnly).toEqual(['reset']);
    // A method both sides share is not an asymmetry at all.
    expect(asymmetricExtras(['shared'], ['shared'])).toEqual({ mockOnly: [], tauriOnly: [] });
  });

  it('keeps the mock and Tauri method surfaces symmetric for every contract', () => {
    const mocks = adaptersByContract(mockAdapters);
    const tauri = adaptersByContract(tauriAdapters);
    const problems: string[] = [];
    const oneSided: string[] = [];
    let compared = 0;

    for (const contract of [...contracts.keys()].sort()) {
      const mockSide = mocks.get(contract) ?? [];
      const tauriSide = tauri.get(contract) ?? [];
      if (!mockSide.length || !tauriSide.length) {
        // Pairing itself is `implementationParity.test.ts`'s job; here we only
        // record who was skipped so the exemption list below can be asserted.
        oneSided.push(contract);
        continue;
      }
      compared += 1;
      const { mockOnly, tauriOnly } = asymmetricExtras(
        mockSide.flatMap((adapter) => extraSurface(adapter, contracts)),
        tauriSide.flatMap((adapter) => extraSurface(adapter, contracts)),
      );
      if (mockOnly.length) {
        problems.push(`${contract}: mock-only surface ${mockOnly.join(', ')}`);
      }
      if (tauriOnly.length) {
        problems.push(
          `${contract}: Tauri-only surface ${tauriOnly.join(', ')} (the browser runtime cannot serve these)`,
        );
      }
    }

    expect(compared, 'no contract had both adapters, so nothing was compared').toBeGreaterThan(30);
    // Exactly the documented exemptions, no more: a newly one-sided contract fails
    // here instead of quietly leaving the comparison.
    expect(
      oneSided.sort(),
      `contracts with only one adapter that are not documented exemptions: ${oneSided.join(', ')}`,
    ).toEqual([...MOCK_ONLY_CONTRACTS.keys()].sort());
    expect(problems, `asymmetric adapter surface:\n  ${problems.join('\n  ')}`).toEqual([]);
  });
});
