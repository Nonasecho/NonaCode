import { readFileSync, writeFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import path from 'node:path';

/**
 * #9 migration helper: swaps raw utility classes for shade tokens.
 *
 * Usage: node scripts/migrate-shade-tokens.mjs <mapping-name> [file-glob...]
 * The replacement preserves Tailwind variant prefixes (hover:, disabled:, ...)
 * by matching the class at word boundaries with a negative lookahead that
 * excludes slash-opacity variants (Tailwind 3 cannot generate /opacity
 * utilities for var()-backed colors - those must keep the raw class, the
 * same precedent as commit 8ec9639).
 *
 * Prints before/after counts per class and a residual count that must equal
 * the registered opacity-variant total; refuses to write if any residual is
 * unexplained.
 */

const MAPPINGS = {
  warm: {
    // stone family - all usages live in CronTaskView.tsx
    files: ['src/features/cron/CronTaskView.tsx'],
    classes: {
      'text-stone-900': 'text-ink-warm-900',
      'text-stone-800': 'text-ink-warm-800',
      'text-stone-600': 'text-ink-warm-600',
      'text-stone-500': 'text-ink-warm-500',
      'border-stone-200': 'border-line-warm-200',
      'bg-stone-50': 'bg-surface-base-warm',
    },
    // slash variants of these classes that intentionally stay raw
    opacityVariants: {},
  },
  bg: {
    files: ['src/**/*.tsx', 'src/**/*.ts'],
    classes: {
      'bg-slate-50': 'bg-surface-base',
      'bg-[#f7f8fb]': 'bg-surface-canvas',
      'bg-slate-200': 'bg-surface-block',
      'bg-slate-200/70': 'bg-surface-block-70',
    },
    opacityVariants: {
      // keep raw: Tailwind cannot build /N from var() colors
      'bg-slate-50/70': 13,
      'bg-slate-50/60': 9,
      'bg-slate-50/50': 2,
    },
  },
  border: {
    files: ['src/**/*.tsx', 'src/**/*.ts'],
    classes: {
      'border-slate-100': 'border-line-100',
      'border-slate-200': 'border-line-200',
      'border-slate-300': 'border-line-300',
    },
    opacityVariants: {
      'border-slate-200/80': 1,
      'border-slate-200/60': 1,
    },
  },
  'text-muted': {
    files: ['src/**/*.tsx', 'src/**/*.ts'],
    classes: {
      'text-slate-600': 'text-ink-muted-600',
      'text-slate-500': 'text-ink-muted-500',
      'text-slate-400': 'text-ink-muted-400',
    },
    opacityVariants: {},
  },
  'text-main': {
    files: ['src/**/*.tsx', 'src/**/*.ts'],
    classes: {
      'text-slate-900': 'text-ink-900',
      'text-slate-800': 'text-ink-800',
      'text-slate-700': 'text-ink-700',
      'text-slate-950': 'text-ink-950',
    },
    opacityVariants: {},
  },
};

const mappingName = process.argv[2];
const mapping = MAPPINGS[mappingName];
if (!mapping) {
  console.error(`Unknown mapping "${mappingName}". Known: ${Object.keys(MAPPINGS).join(', ')}`);
  process.exit(2);
}

const includeTests = process.argv.includes('--with-tests');
const roots = process.argv.slice(3).filter((arg) => !arg.startsWith('--'));
const globRoots = roots.length > 0 ? roots : mapping.files;

const files = [];
for (const pattern of globRoots) {
  for (const file of globSync(pattern, { windowsPathsNoEscape: true })) {
    if (!includeTests && /\.test\./.test(file)) continue;
    if (!files.includes(file)) files.push(file);
  }
}

// Class-boundary-aware replace: the class name must not be part of a longer
// class (no adjacent [A-Za-z0-9-/]) and must not be followed by /<number>
// (opacity variants stay raw).
function buildRegex(cls) {
  const escaped = cls.replace(/[.*+?^${}()|[\]\\#]/g, '\\$&').replace(/\\\//g, '\\/');
  return new RegExp(`(?<![A-Za-z0-9-])${escaped}(?!/?(?:[0-9]|${'opacity'}))`, 'g');
}

function buildExactRegex(cls) {
  const escaped = cls.replace(/[.*+?^${}()|[\]\\#]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9-/])${escaped}(?![A-Za-z0-9-/])`, 'g');
}

let totals = {};
const replacements = [];
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  let next = source;
  let fileCount = 0;
  for (const [from, to] of Object.entries(mapping.classes)) {
    const re = from.includes('/70') ? buildExactRegex(from) : buildRegex(from);
    const hits = next.match(re);
    if (hits) {
      totals[from] = (totals[from] || 0) + hits.length;
      fileCount += hits.length;
      next = next.replace(re, to);
    }
  }
  if (next !== source) replacements.push({ file, next, fileCount });
}

console.log(`mapping=${mappingName}`);
for (const [from, n] of Object.entries(totals)) console.log(`  ${from} -> ${mapping.classes[from]}: ${n}`);

// Residual check: every remaining raw occurrence must be an opacity variant.
let residualOk = true;
for (const file of files) {
  const source = replacements.find((r) => r.file === file)?.next ?? readFileSync(file, 'utf8');
  for (const [from] of Object.entries(mapping.classes)) {
    const re = buildExactRegex(from);
    const hits = source.match(re) ?? [];
    if (hits.length === 0) continue;
    if (!mapping.opacityVariants[from]) {
      console.error(`RESIDUAL ${from} in ${file}: ${hits.length} (no opacity exemption registered)`);
      residualOk = false;
    }
  }
}
for (const [variant, expected] of Object.entries(mapping.opacityVariants)) {
  const base = Object.keys(mapping.classes).find((cls) => variant.startsWith(cls));
  if (!base) continue;
  let seen = 0;
  for (const file of files) {
    const source = replacements.find((r) => r.file === file)?.next ?? readFileSync(file, 'utf8');
    seen += (source.match(buildExactRegex(variant)) ?? []).length;
  }
  if (seen !== expected) {
    console.error(`OPACITY-VARIANT MISMATCH ${variant}: expected ${expected}, found ${seen}`);
    residualOk = false;
  }
}

if (!residualOk) {
  console.error('Refusing to write: unexplained residuals. No files changed.');
  process.exit(1);
}

const dryRun = process.argv.includes('--dry-run');
if (dryRun) {
  console.log(`dry run: would rewrite ${replacements.length} files`);
  process.exit(0);
}
for (const { file, next } of replacements) writeFileSync(file, next);
console.log(`rewrote ${replacements.length} files`);
