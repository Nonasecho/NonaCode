#!/usr/bin/env node
// Generates the versioned model-protocol catalog consumed by NonaCode.
//
// The catalog is the ONLY protocol directory in the product: model forms,
// import materialization, discovery pre-selection and migration 028 backfill
// all read the generated JSON (Rust embeds it via include_str!, the TS mock
// imports it directly). It is derived from the pi-ai builtin provider/model
// catalog at the exact version pinned in package.json devDependencies.
//
// Rules (protocol-ownership decision, §9.1 of the archived plan):
// - The file records the source package/version, generator schema version,
//   a content digest and the catalog rows themselves. No hand-written copies.
// - Versioning is append-only: upgrading pi-ai adds `v2-...generated.json`
//   and updates CATALOG_VERSION below; v1 is never overwritten or deleted.
// - Published migrations keep referencing the snapshot they shipped with.
// - CI regenerates and checks `git diff --exit-code`, so catalog upgrades
//   must go through an explicit dependency bump + review.
//
// Usage: node scripts/generate-model-protocol-catalog.mjs

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getBuiltinModelDataGeneratedAt,
  getBuiltinModels,
  getBuiltinProviders,
} from '@earendil-works/pi-ai/providers/all';

const CATALOG_VERSION = 'v1';
const SOURCE_PACKAGE = '@earendil-works/pi-ai';
const SCHEMA_VERSION = 1;

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(repoRoot, 'resources', 'model-protocol-catalog');
// package.json is not part of the package's `exports` map (and the subpaths
// only expose ESM conditions), so locate it by walking up from the resolved
// ESM entry instead of require.resolve('<pkg>/package.json').
const piAiEntryUrl = import.meta.resolve(`${SOURCE_PACKAGE}/providers/all`);
const piAiRoot = path.resolve(path.dirname(fileURLToPath(piAiEntryUrl)), '../..');
const piAiPackageJson = path.join(piAiRoot, 'package.json');
const piAiVersion = JSON.parse(await readFile(piAiPackageJson, 'utf8')).version;

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

async function main() {
  const providerIds = getBuiltinProviders();
  if (providerIds.length === 0) {
    throw new Error('pi-ai builtin provider catalog is empty');
  }

  const providers = [];
  let modelCount = 0;
  for (const providerId of providerIds) {
    const models = getBuiltinModels(providerId)
      .map((model) => ({ id: String(model.id), api: String(model.api) }))
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const seen = new Set();
    for (const model of models) {
      if (!model.id || !model.api) {
        throw new Error(`provider ${providerId} has a model without id/api`);
      }
      if (seen.has(model.id)) {
        throw new Error(`provider ${providerId} has duplicate model id ${model.id}`);
      }
      seen.add(model.id);
    }
    modelCount += models.length;
    providers.push({ id: providerId, models });
  }
  providers.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  // Deterministic content: the catalog body drives the digest so an upgrade
  // that only reshuffles formatting does not silently change catalog identity.
  const content = { providers };
  const contentJson = JSON.stringify(content);
  const digest = sha256Hex(contentJson);

  const catalog = {
    schemaVersion: SCHEMA_VERSION,
    catalogVersion: `${CATALOG_VERSION}-${SOURCE_PACKAGE.replace(/^@/, '').replace(/[/-]/g, '-')}-${piAiVersion}`,
    source: {
      package: SOURCE_PACKAGE,
      version: piAiVersion,
      generatedAt: getBuiltinModelDataGeneratedAt() ?? null,
    },
    counts: { providers: providers.length, models: modelCount },
    contentDigest: `sha256:${digest}`,
    ...content,
  };

  const fileName = `${CATALOG_VERSION}-${SOURCE_PACKAGE.replace(/^@/, '').replace(/[/-]/g, '-')}-${piAiVersion}.generated.json`;
  const outputPath = path.join(outputDir, fileName);
  const body = `${JSON.stringify(catalog, null, 2)}\n`;

  let unchanged = false;
  try {
    unchanged = (await readFile(outputPath, 'utf8')) === body;
  } catch {
    unchanged = false;
  }

  await mkdir(outputDir, { recursive: true });

  // Keep the attribution record next to the generated data so the required
  // pi-ai MIT notice travels with every catalog snapshot. The published
  // package ships no LICENSE file, so the notice is reconstructed from the
  // package.json metadata (author/license/repository).
  await writeFile(
    path.join(outputDir, 'ATTRIBUTION.md'),
    `# Model Protocol Catalog — Attribution\n\n` +
      `The generated \`v*-*.generated.json\` files in this directory are derived from the\n` +
      `builtin provider/model catalog of [\`${SOURCE_PACKAGE}\`](https://github.com/earendil-works/pi)\n` +
      `(version ${piAiVersion}), (c) Mario Zechner, licensed under the MIT License below.\n` +
      `NonaCode consumes only the provider id, model id and \`model.api\` fields at build time;\n` +
      `no pi-ai code runs inside the application.\n\n` +
      `## MIT License\n\n` +
      `Permission is hereby granted, free of charge, to any person obtaining a copy\n` +
      `of this software and associated documentation files (the "Software"), to deal\n` +
      `in the Software without restriction, including without limitation the rights\n` +
      `to use, copy, modify, merge, publish, distribute, sublicense, and/or sell\n` +
      `copies of the Software, and to permit persons to whom the Software is\n` +
      `furnished to do so, subject to the following conditions:\n\n` +
      `The above copyright notice and this permission notice shall be included in all\n` +
      `copies or substantial portions of the Software.\n\n` +
      `THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\n` +
      `IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\n` +
      `FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\n` +
      `AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\n` +
      `LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\n` +
      `OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\n` +
      `SOFTWARE.\n`,
    'utf8',
  );

  if (unchanged) {
    console.log(`model protocol catalog already up to date: ${fileName}`);
    return;
  }

  await writeFile(outputPath, body, 'utf8');
  console.log(`wrote ${path.relative(repoRoot, outputPath)} (${providers.length} providers, ${modelCount} models)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
