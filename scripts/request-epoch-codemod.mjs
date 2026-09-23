#!/usr/bin/env node
/**
 * Codemod: migrate a feature hook's hand-rolled "late async result" guard onto
 * `src/shared/useRequestEpoch.ts`.
 *
 *   node scripts/request-epoch-codemod.mjs <file> <epochRefName> [--as <instanceName>] [--apply]
 *
 * Twelve feature hooks spelled the same guard out by hand. The shapes handled here:
 *
 *   const xEpochRef = useRef(0);        ->  const <instance> = useRequestEpoch();
 *   const x = xEpochRef.current;        ->  const x = <instance>.current();
 *   xEpochRef.current !== x             ->  !<instance>.isCurrent(x)
 *   xEpochRef.current === x             ->  <instance>.isCurrent(x)
 *   xEpochRef.current += 1;   /  = 0;   ->  <instance>.invalidate();
 *
 * `--as` exists because a file may hold more than one epoch ref (useSkillLibraryState has
 * selectionEpochRef and serviceEpochRef); without it the second migration would redeclare the
 * same const. The default instance name is `requestEpoch`.
 *
 * It refuses to write when the ref is not declared exactly once or when a reference survives,
 * and it prints the hit count per shape so the diff can be checked against the dry run.
 */
import fs from 'node:fs';
import path from 'node:path';

const [rel, refName, ...flags] = process.argv.slice(2);
if (!rel || !refName) {
  console.error('usage: node scripts/request-epoch-codemod.mjs <file> <epochRefName> [--as <instanceName>] [--apply]');
  process.exit(2);
}
const apply = flags.includes('--apply');
const asIndex = flags.indexOf('--as');
const instance = asIndex >= 0 ? flags[asIndex + 1] : 'requestEpoch';
if (!instance || !/^[A-Za-z_$][\w$]*$/.test(instance)) throw new Error(`invalid --as name: ${instance}`);

const root = path.resolve(import.meta.dirname, '..');
const target = path.resolve(root, rel);
if (!target.startsWith(path.join(root, 'src'))) throw new Error('refusing to rewrite outside src/');

let text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');

// A captured local may share the instance name (useSkillLibraryState captures `serviceEpoch`),
// which would rewrite `const serviceEpoch = serviceEpochRef.current;` into a self-reference.
const captured = [...text.matchAll(new RegExp(`const (\\w+) = ${refName}\\.current;`, 'g'))].map((match) => match[1]);
if (captured.includes(instance)) {
  throw new Error(`--as ${instance} collides with a captured local of the same name (${captured.join(', ')}); pick another instance name`);
}

const counts = {};
const replaceAll = (pattern, build, label) => {
  text = text.replace(pattern, (...args) => {
    counts[label] = (counts[label] ?? 0) + 1;
    return build(...args);
  });
};

replaceAll(new RegExp(`const ${refName} = useRef\\(0\\);`, 'g'), () => `const ${instance} = useRequestEpoch();`, 'declaration');
replaceAll(new RegExp(`${refName}\\.current !== (\\w+)`, 'g'), (_m, name) => `!${instance}.isCurrent(${name})`, 'staleness');
replaceAll(new RegExp(`${refName}\\.current === (\\w+)`, 'g'), (_m, name) => `${instance}.isCurrent(${name})`, 'freshness');
replaceAll(new RegExp(`${refName}\\.current\\s*\\+=\\s*1\\s*;`, 'g'), () => `${instance}.invalidate();`, 'invalidate');
replaceAll(new RegExp(`${refName}\\.current = 0;`, 'g'), () => `${instance}.invalidate();`, 'reset');
replaceAll(new RegExp(`const (\\w+) = ${refName}\\.current;`, 'g'), (_m, name) => `const ${name} = ${instance}.current();`, 'capture');
replaceAll(new RegExp(`${refName}\\.current`, 'g'), () => `${instance}.current()`, 'bare read');

console.log(`${rel} (${refName} -> ${instance})`);
for (const [label, hits] of Object.entries(counts)) console.log(`  ${label}: ${hits}`);
if ((counts.declaration ?? 0) !== 1) throw new Error(`expected exactly one declaration, found ${counts.declaration ?? 0}`);
if (new RegExp(refName).test(text)) throw new Error(`${refName} left behind`);
if (/const (\w+) = \1\.current\(\);/.test(text)) throw new Error('rewrite produced a self-referential capture');
const declarations = text.split(`const ${instance} = useRequestEpoch();`).length - 1;
if (declarations !== 1) throw new Error(`expected one ${instance} declaration, found ${declarations}`);

if (!/from '.*shared\/useRequestEpoch'/.test(text)) {
  const reactImport = /^import .*from 'react';$/m.exec(text);
  if (!reactImport) throw new Error('no react import to anchor the new import on');
  const depth = path.relative(path.dirname(target), path.join(root, 'src/shared/useRequestEpoch')).split(path.sep).join('/');
  text = text.replace(reactImport[0], `${reactImport[0]}\nimport { useRequestEpoch } from '${depth}';`);
}

if (!apply) {
  console.log('  dry run - pass --apply to write');
  process.exit(0);
}
fs.writeFileSync(target, text, 'utf8');
console.log('  applied');
