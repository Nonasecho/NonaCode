import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import postcss from 'postcss';

/**
 * Dark-theme CSS rule-shape guard (#9 follow-up).
 *
 * The #9 token refactor deleted the declaration blocks of grouped dark
 * overrides but left the selector lines behind. CSS keeps a selector list
 * open across commas and blank lines, so 24 selectors silently merged into
 * one two-declaration rule and broke the dark theme for ~1400 class usages
 * None of the existing
 * gates can see this: jsdom does not apply stylesheets, vite happily builds
 * structurally valid CSS, and the color-constancy checks only asked whether
 * values still appeared somewhere in the file.
 *
 * This guard parses the stylesheet and fails when a dark-scoped rule groups
 * selectors that set different declaration properties, when the group mixes
 * utility families (bg-/text-/border- with different dark needs), or when a
 * selector line ends in a comma followed by a blank line - the dangling
 * shape the original surgery left behind.
 */

const STYLESHEET = 'src/styles/globals.css';
const DARK_SCOPE = ':root[data-app-theme="dark"]';
// After the dark scope prefix, a selector is either a utility class
// (.bg-*/.text-*/.border-*) or a component class (.icon-button...).
const UTILITY_FAMILY = /\.((?:bg|text|border)-)/;
const PROPS_BY_FAMILY = {
  bg: ['background-color'],
  text: ['color'],
  border: ['border-color'],
};

function familyOf(selector) {
  const match = selector.match(UTILITY_FAMILY);
  return match ? match[1].slice(0, -1) : null; // 'bg', 'text', 'border'
}

function isDanglingCommaShape(source, rule) {
  const lines = source.split(/\r?\n/);
  // The rule's selector region spans from the line before its opening
  // declaration up to the line where the block starts.
  const startLine = rule.source.start.line - 1; // 0-based line of first selector
  const blockLine = rule.nodes?.length
    ? rule.nodes[0].source.start.line - 1
    : rule.source.end.line - 1;
  for (let i = startLine; i < blockLine; i += 1) {
    const text = lines[i]?.trim() ?? '';
    if (!text.endsWith(',')) continue;
    let next = i + 1;
    while (next < blockLine && (lines[next]?.trim() ?? '') === '') next += 1;
    if (next > i + 1) return { line: i + 1, nextLine: next + 1 };
  }
  return null;
}

function declarationProps(rule) {
  return rule.nodes
    .filter((node) => node.type === 'decl')
    .map((node) => node.prop.toLowerCase());
}

/**
 * R19: every --app-* custom property must be defined in BOTH the light
 * :root block and the dark :root[data-app-theme="dark"] block (the cascade
 * renders a mis-placed definition correctly, so value-only checks cannot
 * catch it). Tokens that are legitimately dark-only (e.g. --app-bg, which
 * the light theme expresses as a plain background on :root) are exempted
 * here so the rule tracks paired theme tokens, not every variable.
 */
const DARK_ONLY_TOKENS = new Set(['--app-bg']);

function checkTokenPairing(root) {
  const LIGHT = ':root';
  const collect = (selector) => {
    const block = root.nodes.find(
      (node) => node.type === 'rule' && node.selector === selector,
    );
    if (!block) return null;
    return new Set(
      block.nodes
        .filter((node) => node.type === 'decl' && /^--app-/.test(node.prop))
        .map((node) => node.prop),
    );
  };
  const light = collect(LIGHT);
  const dark = collect(DARK_SCOPE);
  if (!light) return [`${STYLESHEET}: light :root token block not found`];
  if (!dark) return [`${STYLESHEET}: dark token block not found`];
  const problems = [];
  for (const token of light) {
    if (!dark.has(token)) problems.push(`${STYLESHEET}: token ${token} has no dark counterpart`);
  }
  for (const token of dark) {
    if (DARK_ONLY_TOKENS.has(token)) continue;
    if (!light.has(token)) problems.push(`${STYLESHEET}: token ${token} has no light counterpart`);
  }
  return problems;
}

function check(root, source) {
  const problems = [];
  root.walkRules((rule) => {
    if (!rule.selector.includes(DARK_SCOPE)) return;
    const selectors = rule.selectors.filter((selector) => selector.includes(DARK_SCOPE));

    const dangling = isDanglingCommaShape(source, rule);
    if (dangling) {
      problems.push(
        `${rule.source.input.file ?? STYLESHEET}:${dangling.line}: a dark-scope selector line ends with a comma followed by a blank line (selector list would swallow the following rules)`,
      );
    }

    if (selectors.length < 2) return;

    const families = new Set();
    for (const selector of selectors) {
      const family = familyOf(selector);
      if (family) families.add(family);
    }
    if (families.size > 1) {
      problems.push(
        `${STYLESHEET}:${rule.source.start.line}: dark rule mixes utility families ([${[...families].join(', ')}]) in one selector list`,
      );
    }

    for (const family of families) {
      const allowed = PROPS_BY_FAMILY[family] ?? [];
      const props = declarationProps(rule);
      const unexpected = props.filter((prop) => !allowed.includes(prop));
      if (allowed.length > 0 && unexpected.length > 0) {
        problems.push(
          `${STYLESHEET}:${rule.source.start.line}: dark rule for .${family}-* utilities declares [${unexpected.join(', ')}]; expected only [${allowed.join(', ')}]`,
        );
      }
    }
  });
  return problems;
}

export function run() {
  const stylesheet = path.resolve(STYLESHEET);
  if (!existsSync(stylesheet)) {
    console.error(`Dark theme shape guard failed: ${STYLESHEET} not found.`);
    return 2;
  }
  const source = readFileSync(stylesheet, 'utf8');
  const problems = [];
  const ast = postcss.parse(source, { from: stylesheet });
  problems.push(...checkTokenPairing(ast));
  problems.push(...check(ast, source));
  if (problems.length === 0) {
    console.log('Dark theme shape guard passed.');
    return 0;
  }
  for (const problem of problems) console.error(problem);
  console.error(`Dark theme shape guard failed: ${problems.length} problem(s).`);
  return 1;
}

const isCli = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCli) {
  try {
    process.exitCode = run();
  } catch (error) {
    console.error(`Dark theme shape guard configuration error: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
