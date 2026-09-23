import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const DEFAULT_TARGETS = ['src', 'vite.config.ts', 'src-tauri/tauri.conf.json', 'package.json'];
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json']);
const EXCLUDED_SEGMENTS = ['/node_modules/', '/dist/', '/target/'];
const DOMAIN_TOKENS = [
  'workspace', 'project', 'thread', 'conversation', 'message', 'history', 'session', 'pipeline', 'stage', 'agent',
  'provider', 'model', 'tool', 'menu', 'prompt', 'skill', 'memory', 'mcp', 'cron', 'capability', 'action',
  'terminal', 'gateway', 'ssh', 'backgroundjob', 'worktree', 'tasksummary', 'workspacepath', 'providerid',
  'modelid', 'stageid', 'attachment', 'notification', 'setting', 'health',
];
const DOMAIN_VALUE_TOKENS = [
  'terminal', 'filetree', 'gitreview', 'gateway', 'ssh', 'background', 'intake', 'design', 'coding', 'review',
  'provider', 'model', 'workspace', 'pipeline', 'skill', 'memory', 'mcp', 'cron', 'mockproject',
];
const WORKFLOW_VALUES = new Set(['created', 'dispatched', 'running', 'completed', 'failed', 'cancelled', 'intake', 'design', 'coding', 'review']);
const EXPRESSION_WRAPPERS = new Set([
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.TypeAssertionExpression,
  ts.SyntaxKind.SatisfiesExpression,
  ts.SyntaxKind.NonNullExpression,
]);

function normalizePath(value) {
  return value.replaceAll('\\', '/');
}

function normalizeMatch(value) {
  return value.trim().replace(/\s+/g, ' ');
}

function normalizeName(value) {
  return value.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
}

function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function isTestFile(file) {
  return /(?:^|\/)(?:__tests__\/.*|.*\.(?:test|spec)\.[cm]?[jt]sx?)$/.test(file);
}

function isExcluded(relativePath) {
  const wrapped = `/${normalizePath(relativePath)}`;
  return EXCLUDED_SEGMENTS.some((segment) => wrapped.includes(segment)) || isTestFile(relativePath);
}

function collectFiles(root, targets) {
  const files = [];
  function visit(absolutePath) {
    if (!existsSync(absolutePath)) return;
    const stats = statSync(absolutePath);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(absolutePath)) visit(path.join(absolutePath, entry));
      return;
    }
    const relativePath = normalizePath(path.relative(root, absolutePath));
    if (isExcluded(relativePath)) return;
    if (SOURCE_EXTENSIONS.has(path.extname(relativePath))) files.push(relativePath);
  }
  for (const target of targets) visit(path.resolve(root, target));
  return files.sort();
}

function isUiSource(file) {
  if (!file.startsWith('src/')) return false;
  if (file.startsWith('src/services/') || file.startsWith('src/shared/') || file.startsWith('src/mocks/')) return false;
  return /\.(?:ts|tsx|js|jsx)$/.test(file) && (
    /\.(?:tsx|jsx)$/.test(file) ||
    file.startsWith('src/features/') ||
    file.startsWith('src/components/') ||
    file === 'src/App.tsx'
  );
}

function isConfigSource(file) {
  return file === 'vite.config.ts' || /(?:^|\/)[^/]+\.config\.[cm]?[jt]s$/.test(file);
}

function isMockAdapterSource(file) {
  return /(?:^|\/)Mock[A-Za-z0-9_-]*(?:Service|Api|Adapter)\.[cm]?[jt]sx?$/.test(file);
}

function isMockFixtureSource(file) {
  return file.startsWith('src/mocks/fixtures/') || file.startsWith('src/mocks/scenarios/');
}

function isMockRuntimeSource(file) {
  return isMockAdapterSource(file) || isMockFixtureSource(file);
}

function isApprovedTauriBoundary(file) {
  return /^src\/services\/Tauri[^/]*\.ts$/.test(file) || /^src\/(?:platform|adapters)\/tauri\/.*\.ts$/.test(file);
}

/**
 * True when the module ships a React surface (JSX, a `react` import or a hook
 * call). Used to keep the `*Presentation.ts` exemption below honest: only a
 * React-free catalog module qualifies, never a view that was renamed.
 */
function containsReactSurface(sourceFile) {
  let found = false;
  function visit(node) {
    if (found) return;
    if (
      ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node) ||
      ts.isJsxOpeningElement(node) || ts.isJsxClosingElement(node) || ts.isJsxAttribute(node)
    ) {
      found = true;
      return;
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === 'react') {
      found = true;
      return;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && /^use[A-Z0-9]/.test(node.expression.text)) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
}

/**
 * A feature-local, React-free `*Presentation.ts` module is the sanctioned
 * destination for a status/label/tone table: both `business-collection-in-ui`
 * and `workflow-mapping-in-ui` ask for a typed catalog, and this module is that
 * catalog rather than another view. The exemption is deliberately narrow — it
 * suppresses only those two rules, and only for a module that renders nothing
 * and calls no hook.
 */
function isPresentationCatalogSource(file, sourceFile) {
  if (!/(?:^|\/)[^/]*Presentation\.ts$/.test(file)) return false;
  return !containsReactSurface(sourceFile);
}

function scriptKind(file) {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (file.endsWith('.js') || file.endsWith('.mjs') || file.endsWith('.cjs')) return ts.ScriptKind.JS;
  if (file.endsWith('.json')) return ts.ScriptKind.JSON;
  return ts.ScriptKind.TS;
}

function nodeNameText(name, sourceFile) {
  if (!name) return '';
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return name.getText(sourceFile);
}

function unwrapExpression(node) {
  let current = node;
  while (current && EXPRESSION_WRAPPERS.has(current.kind)) current = current.expression;
  return current;
}

function ancestorContextNames(node, sourceFile) {
  const names = [];
  let current = node.parent;
  while (current && !ts.isSourceFile(current)) {
    const functionBoundary =
      ts.isArrowFunction(current) || ts.isFunctionExpression(current) || ts.isFunctionDeclaration(current) ||
      ts.isMethodDeclaration(current) || ts.isGetAccessorDeclaration(current) || ts.isSetAccessorDeclaration(current) ||
      ts.isConstructorDeclaration(current);
    if (functionBoundary) {
      const parentCall = current.parent && ts.isCallExpression(current.parent) ? current.parent : null;
      const memoFactory = parentCall && ts.isIdentifier(parentCall.expression) && parentCall.expression.text === 'useMemo';
      if (!memoFactory) break;
    }
    if (
      ts.isVariableDeclaration(current) || ts.isPropertyAssignment(current) || ts.isPropertyDeclaration(current) ||
      ts.isPropertySignature(current) || ts.isMethodDeclaration(current) || ts.isGetAccessorDeclaration(current) ||
      ts.isSetAccessorDeclaration(current) || ts.isBindingElement(current)
    ) {
      names.push(nodeNameText(current.name, sourceFile));
    } else if (ts.isJsxAttribute(current)) {
      names.push(nodeNameText(current.name, sourceFile));
    }
    current = current.parent;
  }
  return names.filter(Boolean);
}

function nearestContextName(node, sourceFile) {
  return ancestorContextNames(node, sourceFile)[0] ?? '';
}

function containsDomainToken(value) {
  const normalized = normalizeName(value);
  return DOMAIN_TOKENS.some((token) => normalized.includes(token));
}

function stringValue(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function propertyNames(node, sourceFile) {
  const names = new Set();
  for (const property of node.properties) {
    if (
      ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property) || ts.isPropertyDeclaration(property) ||
      ts.isPropertySignature(property) || ts.isMethodDeclaration(property) || ts.isGetAccessorDeclaration(property) ||
      ts.isSetAccessorDeclaration(property)
    ) {
      names.add(normalizeName(nodeNameText(property.name, sourceFile)));
    }
  }
  return names;
}

function objectHasBusinessSignature(node, sourceFile) {
  const keys = propertyNames(node, sourceFile);
  const has = (...names) => names.every((name) => keys.has(name));
  const hasAny = (...names) => names.some((name) => keys.has(name));

  if (has('providerid', 'modelid')) return true;
  if (keys.has('id') && hasAny('label', 'title', 'prompt')) return true;
  if (has('id', 'role', 'content')) return true;
  if (has('title', 'subtitle', 'icon')) return true;
  if (keys.has('id') && keys.has('name') && hasAny('path', 'kind', 'status')) return true;
  if (has('name', 'path') && hasAny('kind', 'status')) return true;
  return false;
}

function objectHasDomainProperty(node, sourceFile) {
  return [...propertyNames(node, sourceFile)].some((key) => containsDomainToken(key));
}

function isReactHookDependencyArray(node) {
  if (!ts.isArrayLiteralExpression(node) || !ts.isCallExpression(node.parent)) return false;
  const call = node.parent;
  const argumentIndex = call.arguments.indexOf(node);
  const calleeName = ts.isIdentifier(call.expression)
    ? call.expression.text
    : ts.isPropertyAccessExpression(call.expression)
      ? call.expression.name.text
      : '';
  const dependencyIndex = new Map([
    ['useEffect', 1],
    ['useLayoutEffect', 1],
    ['useInsertionEffect', 1],
    ['useMemo', 1],
    ['useCallback', 1],
    ['useImperativeHandle', 2],
  ]).get(calleeName);
  return dependencyIndex !== undefined && argumentIndex === dependencyIndex;
}

function arrayHasDomainReferences(node, sourceFile) {
  function referenceContainsDomainToken(element) {
    const current = unwrapExpression(element);
    if (ts.isSpreadElement(current)) return referenceContainsDomainToken(current.expression);
    if (ts.isIdentifier(current) || ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
      return containsDomainToken(current.getText(sourceFile));
    }
    if (ts.isCallExpression(current)) return containsDomainToken(current.expression.getText(sourceFile));
    return false;
  }
  return node.elements.some((element) => referenceContainsDomainToken(element));
}

function isVisualTokenString(value) {
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]*\)|var\(--[^)]+\)|-?\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|s|ms)?)$/i.test(trimmed)) return true;
  return trimmed.split(/\s+/).every((token) => (
    /^(?:[a-z-]+:)*!?-?(?:[a-z]+(?:-[a-z0-9.[\]/%#(),]+)*|\[[^\]]+\])$/i.test(token) &&
    /(?:^|:)(?:bg|text|font|border|rounded|shadow|ring|outline|opacity|fill|stroke|h|w|min|max|size|p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|space|flex|grid|items|justify|content|self|place|absolute|relative|fixed|sticky|inset|top|right|bottom|left|z|overflow|block|inline|hidden|visible|transition|duration|delay|ease|animate|cursor|select|pointer|object|whitespace|leading|tracking|truncate|sr-only)(?:-|$)/i.test(token)
  ));
}

function containsOnlyVisualTokens(node) {
  const current = unwrapExpression(node);
  if (!current) return false;
  const literal = stringValue(current);
  if (literal !== null) return isVisualTokenString(literal);
  if (
    ts.isNumericLiteral(current) || current.kind === ts.SyntaxKind.TrueKeyword || current.kind === ts.SyntaxKind.FalseKeyword ||
    current.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(current) || ts.isPropertyAccessExpression(current)
  ) return true;
  if (ts.isArrayLiteralExpression(current)) return current.elements.every((element) => containsOnlyVisualTokens(element));
  if (ts.isConditionalExpression(current)) return containsOnlyVisualTokens(current.whenTrue) && containsOnlyVisualTokens(current.whenFalse);
  if (ts.isObjectLiteralExpression(current)) {
    return current.properties.every((property) => {
      if (ts.isPropertyAssignment(property)) return containsOnlyVisualTokens(property.initializer);
      if (ts.isShorthandPropertyAssignment(property)) return true;
      if (ts.isSpreadAssignment(property)) return containsOnlyVisualTokens(property.expression);
      return false;
    });
  }
  return false;
}

function isVisualTokenCollection(node, sourceFile) {
  const visualContext = ancestorContextNames(node, sourceFile).some((name) => /(?:style|styles|class|classes|tokens|theme)$/i.test(normalizeName(name)));
  return visualContext && containsOnlyVisualTokens(node);
}

function hasInlineLiteralData(node) {
  let found = false;
  function inspect(current) {
    if (found) return;
    const unwrapped = unwrapExpression(current);
    if (unwrapped !== current) {
      inspect(unwrapped);
      return;
    }
    if (
      stringValue(current) !== null || ts.isNumericLiteral(current) || current.kind === ts.SyntaxKind.TrueKeyword ||
      current.kind === ts.SyntaxKind.FalseKeyword || current.kind === ts.SyntaxKind.NullKeyword
    ) {
      found = true;
      return;
    }
    ts.forEachChild(current, inspect);
  }
  inspect(node);
  return found;
}

function collectionHasBusinessShape(node, sourceFile) {
  if (isVisualTokenCollection(node, sourceFile) || isReactHookDependencyArray(node)) return false;
  if (ts.isObjectLiteralExpression(node) && objectHasBusinessSignature(node, sourceFile)) return true;
  if (ts.isArrayLiteralExpression(node) && arrayHasDomainReferences(node, sourceFile)) return true;
  const businessContext = ancestorContextNames(node, sourceFile).some(containsDomainToken);
  if (ts.isArrayLiteralExpression(node) && businessContext && node.elements.length > 0) return true;
  if (!hasInlineLiteralData(node)) return false;
  if (businessContext) return true;
  if (ts.isObjectLiteralExpression(node) && objectHasDomainProperty(node, sourceFile)) return true;

  let matched = false;
  function inspect(current) {
    if (matched) return;
    const unwrapped = unwrapExpression(current);
    if (unwrapped !== current) {
      inspect(unwrapped);
      return;
    }
    if (ts.isObjectLiteralExpression(current) && objectHasBusinessSignature(current, sourceFile)) {
      matched = true;
      return;
    }
    if (
      ts.isPropertyAssignment(current) || ts.isShorthandPropertyAssignment(current) || ts.isPropertySignature(current) ||
      ts.isPropertyDeclaration(current)
    ) {
      if (containsDomainToken(nodeNameText(current.name, sourceFile))) {
        matched = true;
        return;
      }
    }
    const value = stringValue(current);
    if (value) {
      const normalized = normalizeName(value);
      if (DOMAIN_VALUE_TOKENS.some((token) => normalized.includes(token))) {
        matched = true;
        return;
      }
    }
    ts.forEachChild(current, inspect);
  }

  inspect(node);
  return matched;
}

function isSnakeCaseIpcName(value) {
  return /^[a-z][a-z0-9]*_[a-z0-9_]+$/.test(value);
}

function propertyContextName(node, sourceFile) {
  const parent = node.parent;
  if (
    ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertySignature(parent) ||
    ts.isVariableDeclaration(parent) || ts.isBindingElement(parent) || ts.isJsxAttribute(parent)
  ) return nodeNameText(parent.name, sourceFile);
  return nearestContextName(node, sourceFile);
}

function addRawFinding(rawFindings, rule, file, line, match, detail) {
  const normalized = normalizeMatch(match);
  if (!normalized) return;
  rawFindings.push({ rule, file, line, match: normalized, excerpt: normalized.slice(0, 180), detail });
}

function scanAstFile(file, content, rawFindings) {
  const sourceFile = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, scriptKind(file));
  const uiSource = isUiSource(file);
  const configSource = isConfigSource(file);
  const mockAdapterSource = isMockAdapterSource(file);
  const mockRuntimeSource = isMockRuntimeSource(file);
  const approvedTauriBoundary = isApprovedTauriBoundary(file);
  const presentationCatalogSource = isPresentationCatalogSource(file, sourceFile);

  function addNode(rule, node, detail) {
    const start = node.getStart(sourceFile);
    const line = sourceFile.getLineAndCharacterOfPosition(start).line + 1;
    addRawFinding(rawFindings, rule, file, line, node.getText(sourceFile), detail);
  }

  function checkTauriSpecifier(specifier, node) {
    if (specifier.startsWith('@tauri-apps/') && (uiSource || !approvedTauriBoundary)) {
      addNode('tauri-import-outside-platform-boundary', node, 'Tauri imports belong in non-JSX Tauri adapters/platform modules.');
    }
  }

  function checkIpcName(name, node) {
    if (uiSource && isSnakeCaseIpcName(name)) {
      addNode('ipc-shaped-field-in-ui', node, 'snake_case IPC/database fields must be mapped before UI use.');
    }
  }

  function checkNetworkAndPathLiteral(node, literal) {
    const context = normalizeName(propertyContextName(node, sourceFile));
    if (configSource) {
      if (/^(?:https?:\/\/|wss?:\/\/)|(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?/i.test(literal) || (/(?:host|port|url)/.test(context) && literal.length > 0)) {
        addNode('network-config-literal', node, 'Development host/port must have one configuration source.');
      }
      return;
    }
    if (!uiSource) return;
    if (/^(?:https?:\/\/|wss?:\/\/)|(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?/i.test(literal)) {
      addNode('network-literal-in-ui', node, 'Network endpoints must come from runtime configuration.');
    } else if (/(?:host|port|url)/.test(context) && literal.length > 0) {
      addNode('network-context-literal-in-ui', node, 'Host, port and URL values must come from runtime configuration.');
    }
    if (/^(?:[A-Za-z]:[\\/]|\/(?:home|Users|workspace|mock|tmp)\/)/.test(literal) || (/(?:cwd|workspacepath|directory|filepath|path)/.test(context) && /[\\/]/.test(literal))) {
      addNode('absolute-path-in-ui', node, 'Workspace and file paths must come from feature context or fixtures.');
    }
    if (['master', 'main', 'develop', 'development'].includes(literal.toLowerCase()) || (/branch/.test(context) && literal.length > 0)) {
      addNode('fixed-branch-in-ui', node, 'Branch must come from workspace/SCM context.');
    }
    if (/(?:[0-9A-F]{2}:){5}[0-9A-F]{2}|\bWV\d{4,}\b/i.test(literal)) {
      addNode('device-identifier-in-ui', node, 'Device-like identifiers must not be embedded in UI source.');
    }
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      checkTauriSpecifier(specifier, node);
      if (uiSource && /(?:^|\/)(?:ipc|Ipc)(?:\/|$)/.test(specifier)) {
        addNode('ipc-dto-import-in-ui', node, 'UI must not import IPC DTO modules.');
      }
    }

    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      checkTauriSpecifier(node.moduleSpecifier.text, node);
    }

    if (ts.isCallExpression(node)) {
      const dynamicSpecifier = node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0]
        ? stringValue(node.arguments[0])
        : null;
      if (dynamicSpecifier) checkTauriSpecifier(dynamicSpecifier, node);

      const requireSpecifier = ts.isIdentifier(node.expression) && node.expression.text === 'require' && node.arguments[0]
        ? stringValue(node.arguments[0])
        : null;
      if (requireSpecifier) checkTauriSpecifier(requireSpecifier, node);

      const invokedMember = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : ts.isElementAccessExpression(node.expression) && node.expression.argumentExpression
          ? stringValue(node.expression.argumentExpression)
          : null;
      if (uiSource && ((ts.isIdentifier(node.expression) && node.expression.text === 'invoke') || invokedMember === 'invoke')) {
        addNode('invoke-call-in-ui', node, 'UI must call typed feature APIs instead of invoke().');
      }
      if (
        uiSource && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'window' && ['confirm', 'prompt', 'alert'].includes(node.expression.name.text)
      ) {
        addNode('direct-browser-platform-call', node, 'Browser platform interactions must use an injectable platform port.');
      }
      if (uiSource && ts.isIdentifier(node.expression) && ['onCreateTask', 'createPipelineFromPrompt'].includes(node.expression.text)) {
        const prompt = node.arguments[0] && stringValue(node.arguments[0]);
        if (prompt && prompt.length >= 12) addNode('action-prompt-literal-in-ui', node, 'Action prompts must come from a typed quick-action catalog.');
      }
      if (mockRuntimeSource) {
        const expression = node.expression;
        const nondeterministic =
          (ts.isIdentifier(expression) && ['setTimeout', 'setInterval'].includes(expression.text)) ||
          (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) && (
            (expression.expression.text === 'Date' && expression.name.text === 'now') ||
            (expression.expression.text === 'Math' && expression.name.text === 'random') ||
            (expression.expression.text === 'crypto' && expression.name.text === 'randomUUID') ||
            (expression.expression.text === 'performance' && expression.name.text === 'now')
          ));
        if (nondeterministic) addNode('nondeterministic-mock-runtime', node, 'Mock time, IDs and delays must be injected by the scenario runtime.');
      }
    }

    if (
      mockRuntimeSource && ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Date' &&
      (!node.arguments || node.arguments.length === 0)
    ) {
      addNode('nondeterministic-mock-runtime', node, 'Mock wall-clock time must be injected by the scenario runtime.');
    }

    if (uiSource && !presentationCatalogSource && (ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node)) && collectionHasBusinessShape(node, sourceFile)) {
      addNode('business-collection-in-ui', node, 'Business collections must come from typed catalogs or scenario fixtures.');
    }

    if (mockAdapterSource && ts.isObjectLiteralExpression(node) && collectionHasBusinessShape(node, sourceFile)) {
      addNode('business-object-in-mock', node, 'Mock adapters must load business objects from typed scenario fixtures.');
    }

    if (uiSource) {
      if (ts.isPropertyAccessExpression(node)) checkIpcName(node.name.text, node);
      if (ts.isElementAccessExpression(node) && node.argumentExpression) {
        const name = stringValue(node.argumentExpression);
        if (name) checkIpcName(name, node);
      }
      if (ts.isBindingElement(node)) {
        checkIpcName(nodeNameText(node.name, sourceFile), node);
        if (node.propertyName) checkIpcName(nodeNameText(node.propertyName, sourceFile), node);
      }
      if (ts.isPropertyAssignment(node) || ts.isPropertySignature(node) || ts.isPropertyDeclaration(node) || ts.isShorthandPropertyAssignment(node)) {
        checkIpcName(nodeNameText(node.name, sourceFile), node);
      }
    }

    const literal = stringValue(node);
    if (literal !== null) checkNetworkAndPathLiteral(node, literal);

    if ((uiSource || configSource) && ts.isNumericLiteral(node)) {
      const context = normalizeName(propertyContextName(node, sourceFile));
      if (context.includes('port')) {
        addNode(configSource ? 'network-config-literal' : 'network-context-literal-in-ui', node, configSource
          ? 'Development host/port must have one configuration source.'
          : 'Host, port and URL values must come from runtime configuration.');
      }
    }

    if (uiSource && ts.isJsxText(node)) {
      const text = node.getText(sourceFile).trim();
      if (['master', 'main', 'develop', 'development'].includes(text.toLowerCase())) addNode('fixed-branch-in-ui', node, 'Branch must come from workspace/SCM context.');
      if (/(?:[0-9A-F]{2}:){5}[0-9A-F]{2}|\bWV\d{4,}\b/i.test(text)) addNode('device-identifier-in-ui', node, 'Device-like identifiers must not be embedded in UI source.');
    }

    if (uiSource && ts.isCaseClause(node) && node.expression) {
      const value = stringValue(node.expression);
      if (value && WORKFLOW_VALUES.has(value) && !presentationCatalogSource) addNode('workflow-mapping-in-ui', node.expression, 'Workflow state presentation belongs in typed status/stage catalogs.');
    }

    if (uiSource && ts.isBinaryExpression(node)) {
      const leftName = normalizeName(node.left.getText(sourceFile));
      const value = stringValue(node.right);
      if (value && WORKFLOW_VALUES.has(value) && (leftName.includes('stage') || leftName.includes('pipeline') || leftName.includes('status')) && !presentationCatalogSource) {
        addNode('workflow-mapping-in-ui', node, 'Workflow state presentation belongs in typed status/stage catalogs.');
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
}

function scanConfigFile(file, content, rawFindings) {
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const sourceLine = lines[index];
    if (/(?:--host\s+(?:0\.0\.0\.0|127\.0\.0\.1|localhost)|https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?|\b(?:host|port)\s*:\s*(?:['"][^'"]+['"]|\d+))/.test(sourceLine)) {
      addRawFinding(rawFindings, 'network-config-literal', file, index + 1, sourceLine, 'Development host/port must have one configuration source.');
    }
  }
}

export function scanRepository(root, targets = DEFAULT_TARGETS) {
  const rawFindings = [];
  for (const file of collectFiles(root, targets)) {
    const content = readFileSync(path.resolve(root, file), 'utf8');
    if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(file)) scanAstFile(file, content, rawFindings);
    else scanConfigFile(file, content, rawFindings);
  }

  rawFindings.sort((left, right) => left.file.localeCompare(right.file) || left.line - right.line || left.rule.localeCompare(right.rule) || left.match.localeCompare(right.match));
  const occurrences = new Map();
  return rawFindings.map((finding) => {
    const hash = fingerprint(finding.match);
    const occurrenceKey = `${finding.rule}:${finding.file}:${hash}`;
    const occurrence = (occurrences.get(occurrenceKey) ?? 0) + 1;
    occurrences.set(occurrenceKey, occurrence);
    return { ...finding, fingerprint: hash, occurrence, id: `${occurrenceKey}:${occurrence}` };
  });
}

/** How long a newly suggested exemption may live before it must be re-reviewed. */
const REVIEW_WINDOW_DAYS = 180;

function defaultReviewBy(today = new Date()) {
  const due = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + REVIEW_WINDOW_DAYS));
  return due.toISOString().slice(0, 10);
}

function startOfToday(today = new Date()) {
  return Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
}

function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function readBaseline(baselinePath) {
  if (!existsSync(baselinePath)) return { version: 1, entries: [] };
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  if (baseline.version !== 1 || !Array.isArray(baseline.entries)) throw new Error('Baseline must contain version=1 and an entries array.');
  const expandedEntries = [];
  const ids = new Set();
  for (const entry of baseline.entries) {
    for (const field of ['rule', 'file', 'ownerTask', 'removalCondition', 'reviewBy']) {
      if (entry[field] === undefined || entry[field] === null || entry[field] === '') throw new Error(`Baseline entry missing ${field}.`);
    }
    if (!isIsoDate(entry.reviewBy)) {
      throw new Error(`Baseline reviewBy must be an ISO date (YYYY-MM-DD): ${entry.rule}:${entry.file}`);
    }
    const matches = Array.isArray(entry.matches) ? entry.matches : [{ fingerprint: entry.fingerprint, occurrence: entry.occurrence }];
    if (matches.length === 0) throw new Error(`Baseline entry has no matches: ${entry.rule}:${entry.file}`);
    for (const match of matches) {
      for (const field of ['fingerprint', 'occurrence']) {
        if (match[field] === undefined || match[field] === null || match[field] === '') throw new Error(`Baseline match missing ${field}.`);
      }
      if (!Number.isInteger(match.occurrence) || match.occurrence < 1) throw new Error('Baseline occurrence must be a positive integer.');
      const expanded = { ...entry, fingerprint: match.fingerprint, occurrence: match.occurrence };
      delete expanded.matches;
      const id = `${expanded.rule}:${expanded.file}:${expanded.fingerprint}:${expanded.occurrence}`;
      if (ids.has(id)) throw new Error(`Duplicate baseline entry: ${id}`);
      ids.add(id);
      expandedEntries.push(expanded);
    }
  }
  return { version: 1, entries: expandedEntries };
}

function suggestedOwner(finding) {
  if (['tauri-import-outside-platform-boundary', 'direct-browser-platform-call'].includes(finding.rule)) return ['F04', 'Move platform interaction behind Directory/Confirm/System ports.'];
  if (finding.rule.startsWith('ipc-') || finding.rule === 'invoke-call-in-ui') return ['F01', 'Replace IPC-shaped UI access with domain contracts and typed feature APIs.'];
  if (['business-collection-in-ui', 'action-prompt-literal-in-ui'].includes(finding.rule)) return ['F03', 'Load business data from typed capability/catalog APIs.'];
  if (finding.rule === 'workflow-mapping-in-ui') return ['A01', 'Move workflow state presentation into typed status/stage catalogs.'];
  if (finding.rule === 'nondeterministic-mock-runtime') return ['F02', 'Inject clock, ID and scheduler from deterministic scenario runtime.'];
  if (finding.rule === 'business-object-in-mock' && finding.file.includes('Workspace')) return ['W01', 'Move workspace entities into typed workspace fixtures.'];
  if (finding.rule === 'business-object-in-mock' && finding.file.includes('Pipeline')) return ['A01', 'Move pipeline/stage data into typed workflow fixtures.'];
  if (finding.rule === 'business-object-in-mock') return ['F02', 'Move Mock business objects into deterministic typed fixtures.'];
  if (finding.rule === 'fixed-branch-in-ui') return ['W04', 'Read branch from Mock SCM/workspace context.'];
  if (finding.rule === 'device-identifier-in-ui') return ['F06', 'Remove device-like watermark or source it from an explicit fixture.'];
  if (finding.rule.includes('network') || finding.rule === 'absolute-path-in-ui') return ['F05', 'Centralize runtime network/path configuration or source it from workspace context.'];
  return ['G03', 'Remove or move the finding into an approved typed boundary.'];
}

export function createSuggestedBaseline(findings) {
  const groups = new Map();
  for (const finding of findings) {
    const [ownerTask, removalCondition] = suggestedOwner(finding);
    const key = `${finding.rule}:${finding.file}:${ownerTask}:${removalCondition}`;
    const group = groups.get(key) ?? { rule: finding.rule, file: finding.file, ownerTask, removalCondition, reviewBy: defaultReviewBy(), matches: [] };
    group.matches.push({ fingerprint: finding.fingerprint, occurrence: finding.occurrence });
    groups.set(key, group);
  }
  return { version: 1, entries: [...groups.values()] };
}

/**
 * Splits the scan result against the baseline.
 *
 * `expiredEntries` is the mechanism the baseline was missing: an exemption is only
 * a decision to defer, so every entry carries the date by which it must be removed
 * or explicitly re-affirmed. The scan itself cannot tell a deliberate exemption
 * from an abandoned one, and nothing else in the repository would notice either.
 */
export function evaluateFindings(findings, baseline, today = startOfToday()) {
  const actualById = new Map(findings.map((finding) => [finding.id, finding]));
  const baselineById = new Map(baseline.entries.map((entry) => [`${entry.rule}:${entry.file}:${entry.fingerprint}:${entry.occurrence}`, entry]));
  const expiredByFile = new Map();
  for (const entry of baselineById.values()) {
    if (Date.parse(`${entry.reviewBy}T00:00:00Z`) >= today) continue;
    expiredByFile.set(`${entry.rule}:${entry.file}`, entry);
  }
  return {
    newFindings: findings.filter((finding) => !baselineById.has(finding.id)),
    staleEntries: [...baselineById.entries()].filter(([id]) => !actualById.has(id)).map(([, entry]) => entry),
    expiredEntries: [...expiredByFile.values()],
  };
}

function parseArgs(argv) {
  const options = { root: process.cwd(), baseline: null, report: 'text', targets: DEFAULT_TARGETS, printBaseline: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') options.root = path.resolve(argv[++index]);
    else if (arg === '--baseline') options.baseline = argv[++index];
    else if (arg === '--report') options.report = argv[++index];
    else if (arg === '--scan') options.targets = argv[++index].split(',').map((value) => value.trim()).filter(Boolean);
    else if (arg === '--print-baseline') options.printBaseline = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  options.baseline = path.resolve(options.root, options.baseline ?? 'scripts/frontend-hardcoding-baseline.json');
  return options;
}

function printText(findings, newFindings, staleEntries, expiredEntries) {
  if (newFindings.length === 0 && staleEntries.length === 0 && expiredEntries.length === 0) {
    console.log(`Hardcoding guard passed: ${findings.length} baselined finding(s), 0 new, 0 stale, 0 expired.`);
    return;
  }
  for (const finding of newFindings) console.error(`NEW ${finding.rule} ${finding.file}:${finding.line} ${finding.excerpt}`);
  for (const entry of staleEntries) console.error(`STALE ${entry.rule} ${entry.file} ${entry.fingerprint}:${entry.occurrence}`);
  for (const entry of expiredEntries) {
    console.error(`EXPIRED ${entry.rule} ${entry.file} ownerTask=${entry.ownerTask} reviewBy=${entry.reviewBy} — remove the exemption, or re-affirm it with a new reviewBy and a reason.`);
  }
  console.error(`Hardcoding guard failed: ${newFindings.length} new, ${staleEntries.length} stale, ${expiredEntries.length} expired.`);
}

export function run(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const findings = scanRepository(options.root, options.targets);
  if (options.printBaseline) {
    console.log(JSON.stringify(createSuggestedBaseline(findings), null, 2));
    return 0;
  }
  const baseline = readBaseline(options.baseline);
  const { newFindings, staleEntries, expiredEntries } = evaluateFindings(findings, baseline);
  if (options.report === 'json') console.log(JSON.stringify({ findings, newFindings, staleEntries, expiredEntries }, null, 2));
  else printText(findings, newFindings, staleEntries, expiredEntries);
  return newFindings.length === 0 && staleEntries.length === 0 && expiredEntries.length === 0 ? 0 : 1;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  try {
    process.exitCode = run();
  } catch (error) {
    console.error(`Hardcoding guard configuration error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
