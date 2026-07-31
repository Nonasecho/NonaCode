import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const REQUIRED_SERVICE_GATES = ['fileTree', 'hook', 'mcp', 'scm', 'terminal', 'tunnel'];

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function sortedStrings(values) {
  return [...new Set(values.filter((value) => typeof value === 'string'))].sort();
}

function sameStrings(left, right) {
  return JSON.stringify(sortedStrings(left)) === JSON.stringify(sortedStrings(right));
}

function isPinnedImplementation(value) {
  return Boolean(value) && typeof value.constructor === 'string' && typeof value.module === 'string';
}

function samePinnedImplementation(left, right) {
  if (!left || !right) return !left && !right;
  return left.constructor === right.constructor && left.module === right.module;
}

function collectCargoDependencies(root, metadataFile) {
  const manifestPath = path.resolve(root, 'src-tauri/Cargo.toml');
  const metadata = metadataFile
    ? readJson(path.resolve(metadataFile))
    : JSON.parse(execFileSync('cargo', [
      'metadata',
      '--no-deps',
      '--format-version',
      '1',
      '--manifest-path',
      manifestPath,
    ], { cwd: root, encoding: 'utf8' }));
  const normalizeManifest = (value) => {
    const normalized = path.normalize(value);
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  };
  const normalizedManifest = normalizeManifest(manifestPath);
  const targetPackage = metadata.packages?.find((entry) => (
    typeof entry.manifest_path === 'string'
      && normalizeManifest(entry.manifest_path) === normalizedManifest
  ));
  if (!targetPackage || !Array.isArray(targetPackage.dependencies)) {
    throw new Error('Cargo metadata did not contain the target package dependencies');
  }
  return sortedStrings(targetPackage.dependencies
    .map((dependency) => dependency.name)
    .filter((name) => name === 'tauri' || name === 'tauri-build' || name.startsWith('tauri-plugin-')));
}

function collectRuntimeFeatureKeys(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  for (const statement of source.statements) {
    if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== 'RuntimeConfig') continue;
    const features = statement.members.find((member) => (
      ts.isPropertySignature(member) && member.name.getText(source) === 'features'
    ));
    if (!features || !features.type || !ts.isTypeLiteralNode(features.type)) return [];
    return sortedStrings(features.type.members
      .filter(ts.isPropertySignature)
      .map((member) => member.name.getText(source).replace(/^['"]|['"]$/g, '')));
  }
  return [];
}

function collectCompositionInventory(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const tauriImports = [];
  const importSources = new Map();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const moduleName = statement.moduleSpecifier.text;
    if (statement.importClause?.name) {
      importSources.set(statement.importClause.name.text, moduleName);
      if (moduleName.includes('/Tauri')) tauriImports.push(statement.importClause.name.text);
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        importSources.set(element.name.text, moduleName);
        if (moduleName.includes('/Tauri')) tauriImports.push(element.name.text);
      }
    } else if (bindings && ts.isNamespaceImport(bindings)) {
      importSources.set(bindings.name.text, moduleName);
      if (moduleName.includes('/Tauri')) tauriImports.push(bindings.name.text);
    }
  }

  const readConstruction = (expression) => {
    if (!ts.isNewExpression(expression) || !ts.isIdentifier(expression.expression)) return undefined;
    const constructor = expression.expression.text;
    return { constructor, module: importSources.get(constructor) };
  };
  const readImplementation = (expression) => {
    const direct = readConstruction(expression);
    if (direct) return direct;
    if (!ts.isConditionalExpression(expression)) return undefined;
    const primary = readConstruction(expression.whenFalse);
    const mockFallback = readConstruction(expression.whenTrue);
    return primary && mockFallback ? { ...primary, mockFallback } : undefined;
  };

  const constructors = new Map();
  const implementations = {};
  const visitFunction = (statement) => {
    if (!ts.isFunctionDeclaration(statement) || statement.name?.text !== 'createAppServices' || !statement.body) return;
    for (const bodyStatement of statement.body.statements) {
      if (ts.isVariableStatement(bodyStatement)) {
        for (const declaration of bodyStatement.declarationList.declarations) {
          if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
          const declared = readImplementation(declaration.initializer);
          if (declared) constructors.set(declaration.name.text, declared);
        }
      }
      if (!ts.isReturnStatement(bodyStatement) || !bodyStatement.expression
        || !ts.isObjectLiteralExpression(bodyStatement.expression)) continue;
      for (const property of bodyStatement.expression.properties) {
        let slot;
        let binding;
        let implementation;
        if (ts.isShorthandPropertyAssignment(property)) {
          slot = property.name.text;
          binding = property.name.text;
        } else if (ts.isPropertyAssignment(property)) {
          slot = property.name.getText(source).replace(/^['"]|['"]$/g, '');
          if (ts.isIdentifier(property.initializer)) binding = property.initializer.text;
          else implementation = readImplementation(property.initializer);
        }
        implementation ??= binding ? constructors.get(binding) : undefined;
        if (slot && implementation) implementations[slot] = implementation;
      }
    }
  };
  source.statements.forEach(visitFunction);
  return { tauriImports: sortedStrings(tauriImports), implementations };
}

export function collectSecurityInventory(root, options = {}) {
  const capabilityDirectory = path.resolve(root, 'src-tauri/capabilities');
  const capabilities = {};
  for (const entry of readdirSync(capabilityDirectory, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.json')) {
      capabilities[entry.name] = readJson(path.join(capabilityDirectory, entry.name));
    }
  }
  const packageJson = readJson(path.resolve(root, 'package.json'));
  const dependencySections = [
    packageJson.dependencies,
    packageJson.devDependencies,
    packageJson.optionalDependencies,
    packageJson.peerDependencies,
  ];
  const javascriptDependencies = [];
  for (const section of dependencySections) {
    if (!section || typeof section !== 'object') continue;
    for (const [name, requested] of Object.entries(section)) {
      if (name.startsWith('@tauri-apps/')) javascriptDependencies.push(name);
      if (typeof requested === 'string') {
        const alias = /^npm:(@tauri-apps\/[^@]+)(?:@|$)/.exec(requested);
        if (alias) javascriptDependencies.push(alias[1]);
      }
    }
  }
  const composition = collectCompositionInventory(path.resolve(root, 'src/app/createAppServices.ts'));

  return {
    csp: readJson(path.resolve(root, 'src-tauri/tauri.conf.json')).app?.security?.csp,
    capabilities,
    javascriptDependencies: sortedStrings(javascriptDependencies),
    rustDependencies: collectCargoDependencies(root, options.cargoMetadataFile),
    runtimeFeatureKeys: collectRuntimeFeatureKeys(path.resolve(root, 'src/app/runtimeConfig.ts')),
    compositionImports: composition.tauriImports,
    compositionImplementations: composition.implementations,
  };
}

function addFinding(findings, rule, file, detail) {
  findings.push({ rule, file, detail });
}

function validateRisk(findings, policy, riskId, source) {
  const risk = policy.acceptedRisks?.[riskId];
  if (!risk || typeof risk.ownerTask !== 'string' || !risk.ownerTask.trim()
    || typeof risk.reason !== 'string' || !risk.reason.trim()
    || typeof risk.removalCondition !== 'string' || !risk.removalCondition.trim()) {
    addFinding(findings, 'invalid-risk-record', 'scripts/security-capability-policy.json', source);
  }
}

export function evaluateSecurityInventory(inventory, policy) {
  const findings = [];
  const expectedCapabilities = policy.tauri?.capabilities ?? {};
  const actualCapabilityFiles = Object.keys(inventory.capabilities).sort();
  const expectedCapabilityFiles = Object.keys(expectedCapabilities).sort();
  if (!sameStrings(actualCapabilityFiles, expectedCapabilityFiles)) {
    addFinding(findings, 'capability-file-set', 'src-tauri/capabilities', 'Capability files differ from the approved set');
  }

  for (const [file, capability] of Object.entries(inventory.capabilities)) {
    const expected = expectedCapabilities[file];
    if (!expected) continue;
    if (capability.identifier !== expected.identifier) {
      addFinding(findings, 'capability-identifier', `src-tauri/capabilities/${file}`, 'Capability identifier differs from policy');
    }
    if (!sameStrings(capability.windows ?? [], expected.windows ?? [])) {
      addFinding(findings, 'capability-window-set', `src-tauri/capabilities/${file}`, 'Capability windows differ from policy');
    }
    const approvedCapabilityKeys = new Set(['$schema', 'description', ...Object.keys(expected)]);
    for (const key of Object.keys(capability)) {
      if (!approvedCapabilityKeys.has(key)) {
        addFinding(findings, 'unreviewed-capability-field', `src-tauri/capabilities/${file}`, key);
      }
    }
    const permissions = Array.isArray(capability.permissions) ? capability.permissions : [];
    if (permissions.some((permission) => typeof permission !== 'string')) {
      addFinding(findings, 'unsupported-permission-entry', `src-tauri/capabilities/${file}`, 'Object permissions require an explicit policy extension');
    }
    if (!sameStrings(permissions, expected.permissions ?? [])) {
      addFinding(findings, 'capability-permission-set', `src-tauri/capabilities/${file}`, 'Permissions differ from the approved set');
    }
    for (const permission of permissions) {
      if (typeof permission !== 'string') continue;
      if (permission.includes('*')) {
        addFinding(findings, 'wildcard-permission', `src-tauri/capabilities/${file}`, permission);
      }
      if ((policy.tauri?.forbiddenPermissionPrefixes ?? []).some((prefix) => permission.startsWith(prefix))) {
        addFinding(findings, 'forbidden-permission', `src-tauri/capabilities/${file}`, permission);
      }
      const riskId = policy.tauri?.permissionRisks?.[permission];
      if (permission === 'core:default' && !riskId) {
        addFinding(findings, 'missing-risk-record', 'scripts/security-capability-policy.json', permission);
      } else if (riskId) {
        validateRisk(findings, policy, riskId, permission);
      }
    }
    if (Array.isArray(capability.remote?.urls) && capability.remote.urls.length > 0) {
      addFinding(findings, 'remote-capability-url', `src-tauri/capabilities/${file}`, 'Remote capability URLs are not approved');
    }
  }

  const dependencyChecks = [
    ['javascript-tauri-dependency-set', 'package.json', inventory.javascriptDependencies, policy.tauri?.javascriptDependencies ?? []],
    ['rust-tauri-dependency-set', 'src-tauri/Cargo.toml', inventory.rustDependencies, policy.tauri?.rustDependencies ?? []],
  ];
  for (const [rule, file, actual, expected] of dependencyChecks) {
    if (!sameStrings(actual, expected)) addFinding(findings, rule, file, 'Direct Tauri dependencies differ from policy');
    for (const dependency of actual) {
      if ((policy.tauri?.forbiddenPluginNames ?? []).includes(dependency)) {
        addFinding(findings, 'forbidden-tauri-plugin', file, dependency);
      }
    }
  }

  if (!sameStrings(inventory.runtimeFeatureKeys, policy.tauri?.runtimeFeatureKeys ?? [])) {
    addFinding(findings, 'runtime-feature-set', 'src/app/runtimeConfig.ts', 'Runtime feature keys differ from policy');
  }
  if (!sameStrings(inventory.compositionImports, policy.tauri?.compositionImports ?? [])) {
    addFinding(findings, 'tauri-composition-import-set', 'src/app/createAppServices.ts', 'Tauri composition imports differ from policy');
  }

  if (JSON.stringify(inventory.csp) !== JSON.stringify(policy.tauri?.csp?.expected)) {
    addFinding(findings, 'csp-policy-drift', 'src-tauri/tauri.conf.json', 'CSP differs from the reviewed policy state');
  }
  if (policy.tauri?.csp?.expected === null) {
    validateRisk(findings, policy, policy.tauri?.csp?.acceptedRisk, 'csp:null');
  }

  for (const gateName of REQUIRED_SERVICE_GATES) {
    const gate = policy.serviceGates?.[gateName];
    const hasImplementations = gate && Array.isArray(gate.serviceSlots)
      && gate.serviceSlots.every((slot) => {
        const expected = gate.implementations?.[slot];
        return isPinnedImplementation(expected)
          && (expected.mockFallback === undefined || isPinnedImplementation(expected.mockFallback));
      });
    if (!gate || gate.enabled !== false
      || !Array.isArray(gate.serviceSlots) || gate.serviceSlots.length === 0
      || !hasImplementations
      || !Array.isArray(gate.ownerTasks) || gate.ownerTasks.length === 0
      || !Array.isArray(gate.prerequisites) || gate.prerequisites.length === 0
      || !Array.isArray(gate.denialTests) || gate.denialTests.length === 0) {
      addFinding(findings, 'invalid-service-gate', 'scripts/security-capability-policy.json', gateName);
    }
    if (hasImplementations) {
      for (const slot of gate.serviceSlots) {
        const expected = gate.implementations[slot];
        const actual = inventory.compositionImplementations?.[slot];
        if (!samePinnedImplementation(actual, expected)
          || !samePinnedImplementation(actual.mockFallback, expected.mockFallback)) {
          addFinding(findings, 'high-risk-composition-implementation', 'src/app/createAppServices.ts', slot);
        }
      }
    }
  }

  return findings.sort((left, right) => (
    left.file.localeCompare(right.file) || left.rule.localeCompare(right.rule) || left.detail.localeCompare(right.detail)
  ));
}

function parseArguments(argv) {
  const options = { root: process.cwd(), report: 'text', cargoMetadataFile: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--root') options.root = path.resolve(argv[++index]);
    else if (value === '--report') options.report = argv[++index];
    else if (value === '--cargo-metadata-file') options.cargoMetadataFile = path.resolve(argv[++index]);
    else throw new Error(`Unknown argument: ${value}`);
  }
  if (options.report !== 'text' && options.report !== 'json') throw new Error('Report must be text or json');
  return options;
}

export function runSecurityCapabilityGate(options) {
  const policyPath = path.resolve(options.root, 'scripts/security-capability-policy.json');
  if (!existsSync(policyPath)) throw new Error('Security capability policy is missing');
  const policy = readJson(policyPath);
  const inventory = collectSecurityInventory(options.root, options);
  const findings = evaluateSecurityInventory(inventory, policy);
  return { findings, inventory };
}

function main() {
  try {
    const options = parseArguments(process.argv.slice(2));
    const result = runSecurityCapabilityGate(options);
    if (options.report === 'json') {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    } else if (result.findings.length === 0) {
      process.stdout.write('Security capability gate passed.\n');
    } else {
      for (const finding of result.findings) {
        process.stderr.write(`${finding.rule}: ${finding.file}: ${finding.detail}\n`);
      }
    }
    process.exitCode = result.findings.length === 0 ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Security capability gate failed';
    process.stderr.write(`security-gate-error: ${message}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
