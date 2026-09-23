#!/usr/bin/env node
/**
 * View props arity guard.
 *
 * A "view" component that takes a flat bag of props cannot be re-composed: every new field is a
 * new call-site argument, and the two worst offenders (#7: `WorkspaceGitView` 36, `RightSidebar`
 * 30) both grew that way one prop at a time. The review's rule is therefore: **an exported view
 * component takes at most 12 props; anything wider takes a single `state` object** (the
 * four-part shape the feature views use).
 *
 * This mirrors the hardcoding guard: the count is not a hard ban on legacy components - it is a
 * ratchet. A component above the threshold must be recorded in `view-props-baseline.json` with a
 * reason; a baseline entry that is missing, whose count grew, or that is now small enough to
 * drop, fails the guard.
 *
 * Usage:
 *   node scripts/view-props-guard.mjs            # verify against the baseline
 *   node scripts/view-props-guard.mjs --report   # print every view component's prop count
 */
import fs from 'node:fs';
import path from 'node:path';

const rootFlag = process.argv.indexOf('--root');
const ROOT = rootFlag >= 0 ? path.resolve(process.argv[rootFlag + 1]) : path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'src');
const THRESHOLD = 12;
const BASELINE_PATH = path.join(ROOT, 'scripts', 'view-props-baseline.json');
const report = process.argv.includes('--report');

/** View files: TSX under features/ and components/, excluding tests and generated files. */
function collect(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (entry.name.endsWith('.tsx') && !/\.(test|spec|gen)\.tsx$/.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Split a field list on top-level separators - commas, semicolons and line breaks - ignoring
 * anything inside <> () {} [] or quotes. A destructured parameter separates with commas, an
 * interface/type body usually separates with newlines and semicolons, so both must work.
 */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = '';
  for (const char of text) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; current += char; continue; }
    if ('<({['.includes(char)) depth += 1;
    if ('>)}]'.includes(char)) depth -= 1;
    if ((char === ',' || char === ';' || char === '\n') && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** The balanced span starting at `open` (which must be `(` or `{`). */
function balanced(text, open) {
  const closers = { '(': ')', '{': '}', '[': ']', '<': '>' };
  const closer = closers[text[open]];
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === text[open]) depth += 1;
    else if (text[i] === closer) {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return null;
}

/** Field names of a same-file `interface X {…}` / `type X = {…}` declaration. */
function typeFields(text, name) {
  const decl = new RegExp(`(?:export\\s+)?(?:interface\\s+${name}\\s*\\{|type\\s+${name}\\s*=\\s*\\{)`).exec(text);
  if (!decl) return null;
  const open = text.indexOf('{', decl.index);
  const body = balanced(text, open);
  if (body === null) return null;
  return splitTopLevel(body).length;
}

/** Every exported component in the file, with the number of props it destructures. */
function componentsIn(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const found = [];
  const pattern = /export\s+function\s+([A-Z]\w*)\s*\(/g;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const name = match[1];
    const open = text.indexOf('(', match.index);
    const params = balanced(text, open);
    if (params === null) continue;
    const head = params.trim();
    if (head.startsWith('{')) {
      const body = balanced(head, 0);
      if (body === null) continue;
      const names = splitTopLevel(body)
        .map((part) => part.replace(/^\.\.\./, '').split(/[=:]/)[0].trim())
        // anything left that is not a plain identifier is a comment or an annotation fragment
        .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
      found.push({ name, props: names.length, kind: 'destructured' });
      continue;
    }
    // `function X(props: Props)` - resolve a same-file type when we can, otherwise report unknown.
    const typed = /^\w+\s*:\s*([\w.]+)/.exec(head);
    if (typed) {
      const count = typeFields(text, typed[1]);
      if (count !== null) found.push({ name, props: count, kind: 'typed' });
    }
  }
  return found;
}

const baseline = fs.existsSync(BASELINE_PATH)
  ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'))
  : { entries: [] };
const baselineByKey = new Map(baseline.entries.map((entry) => [`${entry.path}::${entry.component}`, entry]));

const rows = [];
for (const file of collect(SRC)) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  for (const component of componentsIn(file)) rows.push({ path: rel, ...component });
}

const offenders = rows.filter((row) => row.props > THRESHOLD);
if (report) {
  const width = Math.max(...rows.map((row) => `${row.path}::${row.name}`.length), 10);
  for (const row of [...rows].sort((a, b) => b.props - a.props)) {
    console.log(`${`${row.path}::${row.name}`.padEnd(width)}  props=${String(row.props).padStart(3)}${row.props > THRESHOLD ? '  <-- above threshold' : ''}`);
  }
  console.log(`\n${rows.length} exported view component(s), ${offenders.length} above ${THRESHOLD}.`);
  process.exit(0);
}

const problems = [];
const seen = new Set();
for (const row of offenders) {
  const key = `${row.path}::${row.name}`;
  seen.add(key);
  const entry = baselineByKey.get(key);
  if (!entry) problems.push(`NEW    ${key}: ${row.props} props (> ${THRESHOLD}) - take a single \`state\` object instead`);
  else if (row.props > entry.props) problems.push(`GROWN  ${key}: ${entry.props} -> ${row.props} props`);
}
const liveKeys = new Set(rows.map((row) => `${row.path}::${row.name}`));
for (const entry of baseline.entries) {
  const key = `${entry.path}::${entry.component}`;
  if (!liveKeys.has(key)) problems.push(`STALE  ${key}: component no longer exists - drop the baseline entry`);
  else if (!seen.has(key)) problems.push(`STALE  ${key}: now within ${THRESHOLD} props - drop the baseline entry`);
  else if (!entry.reason) problems.push(`BASELINE ${key}: an exemption needs a reason`);
}

if (problems.length > 0) {
  console.error('View props guard failed:\n');
  for (const problem of problems) console.error(`  ${problem}`);
  console.error(`\n${offenders.length} component(s) above ${THRESHOLD} props, ${baseline.entries.length} baselined.`);
  process.exit(1);
}
console.log(`View props guard passed: ${rows.length} exported view component(s) scanned, ${offenders.length} above ${THRESHOLD} props, all baselined.`);
