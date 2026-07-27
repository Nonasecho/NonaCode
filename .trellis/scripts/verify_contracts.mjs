import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const root = process.cwd();
const contractsDir = path.join(root, 'src', 'contracts');
const appServicesPath = path.join(root, 'src', 'app', 'createAppServices.ts');
const roadmapTaskName = '07-26-backend-roadmap-v1-2-atomic';

function resolveRoadmapTaskDir() {
  const activeTaskDir = path.join(root, '.trellis', 'tasks', roadmapTaskName);
  if (fs.existsSync(path.join(activeTaskDir, 'task.json'))) return activeTaskDir;

  const archiveRoot = path.join(root, '.trellis', 'tasks', 'archive');
  if (fs.existsSync(archiveRoot)) {
    const archiveMonths = fs
      .readdirSync(archiveRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort()
      .reverse();
    for (const archiveMonth of archiveMonths) {
      const archivedTaskDir = path.join(archiveRoot, archiveMonth, roadmapTaskName);
      if (fs.existsSync(path.join(archivedTaskDir, 'task.json'))) return archivedTaskDir;
    }
  }

  console.error(`Contract verification failed: roadmap task not found: ${roadmapTaskName}`);
  process.exit(1);
}

const outputPath = path.join(
  resolveRoadmapTaskDir(),
  'research',
  'contract-methods.md',
);

function fail(message) {
  console.error(`Contract verification failed: ${message}`);
  process.exit(1);
}

function parse(filePath) {
  return ts.createSourceFile(
    filePath,
    fs.readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
}

function exportedInterfaces(sourceFile) {
  return sourceFile.statements.filter(
    (node) =>
      ts.isInterfaceDeclaration(node) &&
      node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword),
  );
}

function memberSummary(member, sourceFile) {
  if (ts.isMethodSignature(member) || ts.isPropertySignature(member)) {
    return member
      .getText(sourceFile)
      .replace(/\s+/g, ' ')
      .replace(/;$/, '')
      .replaceAll('|', '\\|');
  }
  return null;
}

const contractFiles = fs
  .readdirSync(contractsDir)
  .filter((name) => name.endsWith('.ts'))
  .sort();

if (contractFiles.length !== 40) {
  fail(`expected 40 contract files, found ${contractFiles.length}`);
}

const interfaces = new Map();
for (const fileName of contractFiles) {
  const filePath = path.join(contractsDir, fileName);
  const sourceFile = parse(filePath);
  for (const declaration of exportedInterfaces(sourceFile)) {
    const name = declaration.name.text;
    if (interfaces.has(name)) fail(`duplicate exported interface ${name}`);
    interfaces.set(name, {
      file: `src/contracts/${fileName}`,
      members: declaration.members
        .map((member) => memberSummary(member, sourceFile))
        .filter(Boolean),
    });
  }
}

const appSource = parse(appServicesPath);
const appServices = appSource.statements.find(
  (node) => ts.isInterfaceDeclaration(node) && node.name.text === 'AppServices',
);
if (!appServices) fail('AppServices interface not found');

const slots = appServices.members.map((member) => {
  if (!ts.isPropertySignature(member) || !member.name || !member.type) {
    fail('AppServices must contain only typed property signatures');
  }
  return {
    slot: member.name.getText(appSource),
    contract: member.type.getText(appSource),
  };
});

if (slots.length !== 40) fail(`expected 40 AppServices slots, found ${slots.length}`);
if (new Set(slots.map(({ slot }) => slot)).size !== slots.length) fail('duplicate AppServices slot');

for (const { slot, contract } of slots) {
  if (!interfaces.has(contract)) fail(`${slot} references missing exported interface ${contract}`);
}

const lines = [
  '# Contract Methods Verification',
  '',
  'Generated from `src/contracts/*.ts` and `src/app/createAppServices.ts` using the TypeScript compiler API.',
  '',
  `- Contract files: ${contractFiles.length}`,
  `- AppServices slots: ${slots.length}`,
  '',
  '| AppServices slot | Contract | Source | Members |',
  '|---|---|---|---|',
];

for (const { slot, contract } of slots) {
  const entry = interfaces.get(contract);
  lines.push(
    `| \`${slot}\` | \`${contract}\` | \`${entry.file}\` | ${entry.members.map((name) => `\`${name}\``).join(', ')} |`,
  );
}

lines.push('');
const output = `${lines.join('\n')}\n`;
const currentOutput = fs.existsSync(outputPath)
  ? fs.readFileSync(outputPath, 'utf8').replaceAll('\r\n', '\n')
  : null;
if (currentOutput !== output) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, output, 'utf8');
}
console.log(`Verified ${contractFiles.length} contract files and ${slots.length} AppServices slots.`);
console.log(`${currentOutput === output ? 'Unchanged' : 'Wrote'} ${path.relative(root, outputPath).replaceAll('\\', '/')}`);
