import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import ts from 'typescript';

const root = process.cwd();
const roadmapPath = path.join(root, 'BACKEND_ROADMAP.md');
const appServicesPath = path.join(root, 'src', 'app', 'createAppServices.ts');
const roadmap = fs.readFileSync(roadmapPath, 'utf8');
const lines = roadmap.split(/\r?\n/);
const errors = [];

function addError(message) {
  errors.push(message);
}

function almostEqual(left, right) {
  return Math.abs(left - right) < 0.0001;
}

const phaseHeadings = [];
const tasks = [];
let currentPhase = null;

for (let index = 0; index < lines.length; index += 1) {
  const line = lines[index];
  const phaseMatch = line.match(/^## Phase (\d+):\s+(.+)$/);
  if (phaseMatch) {
    currentPhase = Number(phaseMatch[1]);
    phaseHeadings.push({ number: currentPhase, line: index + 1, title: phaseMatch[2] });
    continue;
  }

  const taskMatch = line.match(/^### Task (\d+\.\d+\.\d+):\s+(.+)$/);
  if (taskMatch) {
    tasks.push({ id: taskMatch[1], line: index + 1, index, phase: currentPhase, title: taskMatch[2] });
  }
}

const expectedPhases = Array.from({ length: 11 }, (_, index) => index);
const actualPhases = phaseHeadings.map(({ number }) => number);
if (JSON.stringify(actualPhases) !== JSON.stringify(expectedPhases)) {
  addError(`expected Phase 0-10 exactly once, found ${actualPhases.join(', ')}`);
}

const taskById = new Map();
const phaseStats = new Map(expectedPhases.map((phase) => [phase, { count: 0, min: 0, max: 0 }]));

for (let position = 0; position < tasks.length; position += 1) {
  const task = tasks[position];
  const idPhase = Number(task.id.split('.')[0]);
  if (task.phase === null) addError(`Task ${task.id} at line ${task.line} is outside a phase`);
  if (idPhase !== task.phase) addError(`Task ${task.id} is under Phase ${task.phase}`);
  if (taskById.has(task.id)) addError(`duplicate Task ${task.id} at line ${task.line}`);
  taskById.set(task.id, { ...task, position });

  let endIndex = lines.length;
  for (let next = task.index + 1; next < lines.length; next += 1) {
    if (/^(?:### Task |## )/.test(lines[next])) {
      endIndex = next;
      break;
    }
  }
  const block = lines.slice(task.index, endIndex).join('\n');
  const dependencyLines = block.match(/^\*\*依赖\*\*：.*$/gm) ?? [];
  const estimateMatches = [...block.matchAll(/^\*\*估时\*\*：(XS|S|M|L|XL) \((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?) 人日\)$/gm)];

  if (dependencyLines.length !== 1) {
    addError(`Task ${task.id} must have exactly one dependency line, found ${dependencyLines.length}`);
  } else {
    for (const reference of dependencyLines[0].matchAll(/Task (\d+\.\d+\.\d+)/g)) {
      const dependency = taskById.get(reference[1]);
      if (!dependency) addError(`Task ${task.id} has missing or forward dependency ${reference[1]}`);
    }
  }

  if (estimateMatches.length !== 1) {
    addError(`Task ${task.id} must have exactly one estimate, found ${estimateMatches.length}`);
  } else if (phaseStats.has(task.phase)) {
    const stats = phaseStats.get(task.phase);
    stats.count += 1;
    stats.min += Number(estimateMatches[0][2]);
    stats.max += Number(estimateMatches[0][3]);
  }
}

const summaryRows = new Map();
for (const line of lines) {
  const match = line.match(/^\| Phase (\d+) \| (\d+) \| (\d+(?:\.\d+)?)-(\d+(?:\.\d+)?) \|$/);
  if (match) {
    summaryRows.set(Number(match[1]), {
      count: Number(match[2]),
      min: Number(match[3]),
      max: Number(match[4]),
    });
  }
}

for (const phase of expectedPhases) {
  const actual = phaseStats.get(phase);
  const declared = summaryRows.get(phase);
  if (!declared) {
    addError(`missing estimate summary row for Phase ${phase}`);
    continue;
  }
  if (
    actual.count !== declared.count ||
    !almostEqual(actual.min, declared.min) ||
    !almostEqual(actual.max, declared.max)
  ) {
    addError(
      `Phase ${phase} summary mismatch: tasks=${actual.count} ${actual.min}-${actual.max}, declared=${declared.count} ${declared.min}-${declared.max}`,
    );
  }
}

const total = [...phaseStats.values()].reduce(
  (sum, stats) => ({ count: sum.count + stats.count, min: sum.min + stats.min, max: sum.max + stats.max }),
  { count: 0, min: 0, max: 0 },
);
const totalMatch = roadmap.match(/^\| \*\*总计\*\* \| \*\*(\d+)\*\* \| \*\*(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\*\* \|$/m);
if (!totalMatch) {
  addError('missing total estimate summary row');
} else if (
  total.count !== Number(totalMatch[1]) ||
  !almostEqual(total.min, Number(totalMatch[2])) ||
  !almostEqual(total.max, Number(totalMatch[3]))
) {
  addError(`total summary mismatch: tasks=${total.count} ${total.min}-${total.max}`);
}

const appSource = ts.createSourceFile(
  appServicesPath,
  fs.readFileSync(appServicesPath, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TS,
);
const appServices = appSource.statements.find(
  (node) => ts.isInterfaceDeclaration(node) && node.name.text === 'AppServices',
);
if (!appServices) {
  addError('AppServices interface not found');
}
const expectedSlots = appServices
  ? appServices.members.map((member) => ({
      slot: member.name.getText(appSource),
      contract: member.type.getText(appSource),
    }))
  : [];

const matrixStart = lines.indexOf('<!-- SERVICE-MATRIX:START -->');
const matrixEnd = lines.indexOf('<!-- SERVICE-MATRIX:END -->');
if (matrixStart < 0 || matrixEnd <= matrixStart) addError('service matrix markers are missing or invalid');
const matrixRows = [];
if (matrixStart >= 0 && matrixEnd > matrixStart) {
  for (const line of lines.slice(matrixStart + 1, matrixEnd)) {
    const match = line.match(/^\| `([^`]+)` \| `([^`]+)` \|/);
    if (match) matrixRows.push({ slot: match[1], contract: match[2] });
  }
}

if (matrixRows.length !== expectedSlots.length) {
  addError(`service matrix has ${matrixRows.length} rows, expected ${expectedSlots.length}`);
} else {
  for (let index = 0; index < expectedSlots.length; index += 1) {
    const expected = expectedSlots[index];
    const actual = matrixRows[index];
    if (actual.slot !== expected.slot || actual.contract !== expected.contract) {
      addError(
        `service matrix row ${index + 1} is ${actual.slot}/${actual.contract}, expected ${expected.slot}/${expected.contract}`,
      );
    }
  }
}

if (errors.length > 0) {
  console.error(`Backend roadmap verification failed with ${errors.length} error(s):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

console.log(
  `Verified ${phaseHeadings.length} phases, ${tasks.length} unique tasks, ${total.min}-${total.max} person-days, and ${matrixRows.length} AppServices slots.`,
);
