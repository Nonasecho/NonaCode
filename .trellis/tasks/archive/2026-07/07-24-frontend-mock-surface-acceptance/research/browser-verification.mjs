import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const appUrl = 'http://127.0.0.1:4420/';
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const outputDirectory = dirname(fileURLToPath(import.meta.url));
const viewports = [
  { width: 1440, height: 900, port: 9340 },
  { width: 1024, height: 768, port: 9341 },
];

// Primary sidebar rail views plus the Settings entry. Labels match the Sidebar
// and AppHeader aria-labels/visible text in src/components/Sidebar.tsx and
// src/components/AppHeader.tsx.
const primaryViews = [
  { label: '工作台', id: 'workbench' },
  { label: '文件', id: 'files' },
  { label: 'Git', id: 'git' },
  { label: 'Memory', id: 'memory' },
  { label: 'Skills', id: 'skills' },
  { label: 'MCP', id: 'mcp' },
];

// Settings section tab ids in src/domain/settingsNavigation.ts order.
const settingsSections = ['providers', 'agents', 'stages', 'execution', 'cron', 'app', 'tools'];

const delay = (milliseconds) => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener('message', (event) => this.handleMessage(event.data));
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolveOpen, rejectOpen) => {
      socket.addEventListener('open', resolveOpen, { once: true });
      socket.addEventListener('error', rejectOpen, { once: true });
    });
    return new CdpClient(socket);
  }

  handleMessage(raw) {
    const message = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
    if (message.id) {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
      return;
    }
    for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? [];
    listeners.push(listener);
    this.listeners.set(method, listeners);
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolveCommand, rejectCommand) => {
      this.pending.set(id, { resolve: resolveCommand, reject: rejectCommand });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket.close();
  }
}

async function fetchJson(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return response.json();
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw lastError ?? new Error(`Timed out reading ${url}`);
}

async function evaluate(client, expression) {
  const response = await client.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  });
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
  }
  return response.result.value;
}

async function waitFor(client, expression, description, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(client, expression)) return true;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function clickByText(client, selector, text) {
  const clicked = await evaluate(client, `(() => {
    const normalize = (value) => (value ?? '').replace(/\\s+/g, ' ').trim();
    const target = ${JSON.stringify(text)};
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find((candidate) => {
        const candidateText = normalize(candidate.textContent) || normalize(candidate.getAttribute('aria-label'));
        return candidateText === target;
      });
    if (!element) return false;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    element.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`Could not find ${selector} with text ${text}`);
}

async function dispatchKey(client, key, code, keyCode) {
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  });
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode,
  });
}

async function openSettings(client) {
  await clickByText(client, 'button', '设置');
  await waitFor(client, `document.querySelector('#settings-tab-providers[aria-selected="true"]') !== null`, 'Provider settings tab');
}

async function selectSettingsSection(client, section) {
  // Use roving End/Home + Arrow navigation is view-specific; instead click the
  // tab by id to remain deterministic across the full sweep.
  const clicked = await evaluate(client, `(() => {
    const tab = document.querySelector('#settings-tab-${section}');
    if (!tab) return false;
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    tab.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`Settings section ${section} tab not found`);
  await waitFor(client, `document.querySelector('#settings-tab-${section}[aria-selected="true"]') !== null`, `settings section ${section}`);
  await delay(120);
}

async function runViewport(viewport) {
  const profile = await mkdtemp(join(tmpdir(), `nonacode-i01-${viewport.width}-`));
  const chrome = spawn(chromePath, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-address=127.0.0.1',
    `--remote-debugging-port=${viewport.port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${viewport.width},${viewport.height}`,
    'about:blank',
  ], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let chromeLog = '';
  chrome.stderr.on('data', (chunk) => { chromeLog += chunk.toString(); });

  let client;
  try {
    const version = await fetchJson(`http://127.0.0.1:${viewport.port}/json/version`);
    const targets = await fetchJson(`http://127.0.0.1:${viewport.port}/json/list`);
    const page = targets.find((target) => target.type === 'page');
    if (!page) throw new Error('Chrome did not expose a page target');
    client = await CdpClient.connect(page.webSocketDebuggerUrl);

    const errors = { console: [], page: [], request: [], http: [] };
    const requestUrls = new Map();
    client.on('Runtime.consoleAPICalled', (params) => {
      if (params.type !== 'error') return;
      errors.console.push(params.args.map((argument) => argument.value ?? argument.description ?? '').join(' '));
    });
    client.on('Runtime.exceptionThrown', (params) => {
      errors.page.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    });
    client.on('Network.requestWillBeSent', (params) => requestUrls.set(params.requestId, params.request.url));
    client.on('Network.loadingFailed', (params) => {
      const url = requestUrls.get(params.requestId) ?? '';
      if (!url.endsWith('/favicon.ico')) errors.request.push(`${url}: ${params.errorText}`);
    });
    client.on('Network.responseReceived', (params) => {
      if (params.response.status >= 400 && !params.response.url.endsWith('/favicon.ico')) {
        errors.http.push(`${params.response.status} ${params.response.url}`);
      }
    });

    await Promise.all([
      client.send('Page.enable'),
      client.send('Runtime.enable'),
      client.send('Network.enable'),
    ]);
    await client.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await client.send('Page.navigate', { url: appUrl });
    await waitFor(client, `document.readyState === 'complete'`, 'document readiness');
    await waitFor(client, `document.querySelector('main') !== null`, 'application shell');

    const viewCheckpoints = [];
    for (const view of primaryViews) {
      await clickByText(client, 'button', view.label);
      await delay(150);
      const geometry = await geometryFor(client, 'main');
      viewCheckpoints.push({ view: view.id, label: view.label, geometry });
      assertGeometry(geometry, viewport, `primary view ${view.id} (${view.label})`);
    }

    await openSettings(client);
    const sectionCheckpoints = [];
    for (const section of settingsSections) {
      await selectSettingsSection(client, section);
      const geometry = await geometryFor(client, 'main');
      sectionCheckpoints.push({ section, geometry });
      assertGeometry(geometry, viewport, `settings section ${section}`);
    }

    // Settings tablist keyboard roving: End should reach the last section (tools).
    await evaluate(client, `document.querySelector('#settings-tab-providers')?.focus()`);
    await dispatchKey(client, 'End', 'End', 35);
    await waitFor(client, `document.activeElement?.id === 'settings-tab-tools'`, 'End reaches tools settings tab');
    await dispatchKey(client, 'Home', 'Home', 36);
    await waitFor(client, `document.activeElement?.id === 'settings-tab-providers'`, 'Home returns to providers settings tab');

    // Navigation retention: leave Settings and return, confirm state does not error.
    await clickByText(client, 'button', '工作台');
    await delay(150);
    await openSettings(client);
    await selectSettingsSection(client, 'tools');
    const finalGeometry = await geometryFor(client, 'main');
    assertGeometry(finalGeometry, viewport, 'final return to settings/tools');

    if (errors.console.length || errors.page.length || errors.request.length || errors.http.length) {
      throw new Error(`Application errors detected: ${JSON.stringify(errors)}`);
    }

    const screenshot = await client.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    });
    const screenshotName = `surface-${viewport.width}x${viewport.height}.png`;
    const screenshotPath = join(outputDirectory, screenshotName);
    await writeFile(screenshotPath, Buffer.from(screenshot.data, 'base64'));
    const screenshotBytes = await readFile(screenshotPath);

    return {
      viewport: { width: viewport.width, height: viewport.height },
      browserVersion: version.Browser.replace('Chrome/', ''),
      screenshotFile: screenshotName,
      screenshotSha256: createHash('sha256').update(screenshotBytes).digest('hex'),
      screenshotBytes: screenshotBytes.length,
      viewCheckpoints,
      sectionCheckpoints,
      settingsKeyboardRoving: { endReached: 'settings-tab-tools', homeReturned: 'settings-tab-providers' },
      navigationRetention: true,
      errors,
    };
  } catch (error) {
    throw new Error(`${error.message}\nChrome log:\n${chromeLog.slice(-4000)}`);
  } finally {
    if (client) {
      try {
        await client.send('Browser.close');
      } catch {
        client.close();
      }
    }
    chrome.kill();
    const temporaryRoot = resolve(tmpdir()) + sep;
    const resolvedProfile = resolve(profile);
    if (resolvedProfile.startsWith(temporaryRoot)) {
      await delay(100);
      await rm(resolvedProfile, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

async function geometryFor(client, rootSelector) {
  return evaluate(client, `(() => {
    const round = (value) => Math.round(value * 100) / 100;
    const overflow = (element) => element ? element.scrollWidth - element.clientWidth : null;
    const root = document.querySelector(${JSON.stringify(rootSelector)});
    const documentOverflow = overflow(document.documentElement);
    const bodyOverflow = overflow(document.body);
    const rootOverflow = overflow(document.querySelector('#root'));
    const workspace = root?.closest('section.relative') ?? root;
    const workspaceOverflow = overflow(workspace);
    return {
      viewport: { width: innerWidth, height: innerHeight },
      horizontalOverflow: {
        document: documentOverflow,
        body: bodyOverflow,
        root: rootOverflow,
        workspace: workspaceOverflow,
      },
    };
  })()`);
}

function assertGeometry(geometry, viewport, context) {
  if (geometry.viewport.width !== viewport.width || geometry.viewport.height !== viewport.height) {
    throw new Error(`Viewport drift in ${context}: ${geometry.viewport.width}x${geometry.viewport.height}`);
  }
  const overflow = geometry.horizontalOverflow;
  if (Object.values(overflow).some((value) => value !== 0 && value !== null)) {
    throw new Error(`Horizontal overflow in ${context}: ${JSON.stringify(overflow)}`);
  }
}

async function main() {
  const results = [];
  for (const viewport of viewports) {
    results.push(await runViewport(viewport));
  }

  const report = {
    task: 'I01',
    scope: 'complete mock product surface',
    appUrl,
    browser: chromePath,
    browserVersion: results[0].browserVersion,
    coverageBoundary: 'Mock-only session state; no shell, filesystem, network, MCP, Hook, persistence, installer, Tauri command, C06 approval, Composer, or queue operation was invoked.',
    results,
  };

  await writeFile(
    join(outputDirectory, 'browser-verification.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  );

  console.log(JSON.stringify({
    browserVersion: report.browserVersion,
    viewports: results.map((result) => ({
      viewport: result.viewport,
      primaryViews: result.viewCheckpoints.length,
      settingsSections: result.sectionCheckpoints.length,
      overflowSummaries: [
        ...result.viewCheckpoints.map((c) => c.geometry.horizontalOverflow),
        ...result.sectionCheckpoints.map((c) => c.geometry.horizontalOverflow),
      ],
      errors: Object.values(result.errors).reduce((total, entries) => total + entries.length, 0),
      screenshot: result.screenshotFile,
    })),
  }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
