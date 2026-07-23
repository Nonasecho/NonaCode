import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const appUrl = 'http://127.0.0.1:1420/';
const chromePath = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const outputDirectory = dirname(fileURLToPath(import.meta.url));
const viewports = [
  { width: 1440, height: 900, port: 9230 },
  { width: 1024, height: 768, port: 9231 },
];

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

async function waitFor(client, expression, description, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await evaluate(client, expression)) return;
    await delay(50);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function normalizedTextExpression(selector, text, exact = true) {
  return `(() => {
    const normalize = (value) => (value ?? '').replace(/\\s+/g, ' ').trim();
    const target = ${JSON.stringify(text)};
    const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find((candidate) => {
        const candidateText = normalize(candidate.textContent) || normalize(candidate.getAttribute('aria-label'));
        return ${exact ? 'candidateText === target' : 'candidateText.includes(target)'};
      });
    if (!element) return false;
    element.scrollIntoView({ block: 'center', inline: 'nearest' });
    element.click();
    return true;
  })()`;
}

async function clickByText(client, selector, text, exact = true) {
  const clicked = await evaluate(client, normalizedTextExpression(selector, text, exact));
  if (!clicked) throw new Error(`Could not find ${selector} with text ${text}`);
}

async function runViewport(viewport) {
  const profile = await mkdtemp(join(tmpdir(), `nonacode-s01-${viewport.width}-`));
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

    await clickByText(client, 'button', '设置');
    await waitFor(client, `document.querySelector('#settings-tab-providers[aria-selected="true"]') !== null`, 'Provider settings tab');
    const focusBefore = await evaluate(client, `(() => {
      const tab = document.querySelector('#settings-tab-providers');
      tab?.focus();
      return document.activeElement?.id ?? null;
    })()`);
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'End',
      code: 'End',
      windowsVirtualKeyCode: 35,
      nativeVirtualKeyCode: 35,
    });
    await client.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'End',
      code: 'End',
      windowsVirtualKeyCode: 35,
      nativeVirtualKeyCode: 35,
    });
    await waitFor(client, `document.querySelector('#settings-tab-app[aria-selected="true"]') !== null`, 'App settings selection');
    await waitFor(client, `document.activeElement?.id === 'settings-tab-app'`, 'App settings focus');
    await waitFor(client, `document.querySelector('[data-testid="app-settings-view"][data-app-settings-version="s01"]') !== null`, 'S01 worktree marker');
    await waitFor(client, `document.body.innerText.includes('Mock Settings Refresh')`, 'settings and update snapshots');

    await clickByText(client, 'button[role="radio"]', '深色', false);
    await waitFor(client, `document.documentElement.dataset.appTheme === 'dark'`, 'dark theme marker');
    await waitFor(client, `document.documentElement.style.colorScheme === 'dark'`, 'dark color scheme');

    const languageChanged = await evaluate(client, `(() => {
      const select = document.querySelector('[data-testid="app-settings-view"] select');
      if (!select || ![...select.options].some((option) => option.value === 'en-US')) return false;
      select.value = 'en-US';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })()`);
    if (!languageChanged) throw new Error('Could not change the language preference');
    await waitFor(client, `document.documentElement.lang === 'en-US'`, 'document language projection');

    const preferenceChanged = await evaluate(client, `(() => {
      const normalize = (value) => (value ?? '').replace(/\\s+/g, ' ').trim();
      const label = [...document.querySelectorAll('label')]
        .find((candidate) => normalize(candidate.textContent).includes('退出前确认'));
      const checkbox = label?.querySelector('input[type="checkbox"]');
      if (!checkbox) return false;
      checkbox.click();
      return true;
    })()`);
    if (!preferenceChanged) throw new Error('Could not change the quit confirmation preference');
    await waitFor(client, `(() => {
      const label = [...document.querySelectorAll('label')].find((candidate) => candidate.textContent.includes('退出前确认'));
      return label?.querySelector('input[type="checkbox"]')?.checked === true;
    })()`, 'general setting mutation');

    await clickByText(client, 'button', '检查更新');
    await waitFor(client, `document.body.innerText.includes('Mock 更新检查已完成')`, 'Mock update check');
    await clickByText(client, 'button', '下载 Mock 更新');
    await waitFor(client, `document.body.innerText.includes('更新已准备好')`, 'Mock update download');

    await clickByText(client, 'button[role="tab"]', 'Cron 任务');
    await waitFor(client, `document.querySelector('#settings-tab-cron[aria-selected="true"]') !== null`, 'Cron tab selection');
    await waitFor(client, `document.querySelector('[data-testid="cron-task-view"]') !== null`, 'Cron view');
    const darkPalette = await evaluate(client, `(() => ({
      root: getComputedStyle(document.documentElement).backgroundColor,
      main: getComputedStyle(document.querySelector('main')).backgroundColor,
      sidebar: getComputedStyle(document.querySelector('aside')).backgroundColor,
      cron: getComputedStyle(document.querySelector('[data-testid="cron-task-view"]')).backgroundColor,
      theme: document.documentElement.dataset.appTheme,
      colorScheme: document.documentElement.style.colorScheme,
      language: document.documentElement.lang,
    }))()`);
    await clickByText(client, 'button[role="tab"]', '应用');
    await waitFor(client, `document.querySelector('[data-testid="app-settings-view"]') !== null`, 'App settings return');
    await waitFor(client, `document.body.innerText.includes('更新已准备好')`, 'retained ready update');

    const interactions = await evaluate(client, `(() => ({
      marker: document.querySelector('[data-testid="app-settings-view"]')?.dataset.appSettingsVersion ?? null,
      focusAfter: document.activeElement?.id ?? null,
      theme: document.documentElement.dataset.appTheme ?? null,
      colorScheme: document.documentElement.style.colorScheme,
      language: document.documentElement.lang,
      selectedTheme: document.querySelector('button[role="radio"][aria-checked="true"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
      confirmBeforeQuit: [...document.querySelectorAll('label')]
        .find((candidate) => candidate.textContent.includes('退出前确认'))
        ?.querySelector('input[type="checkbox"]')?.checked ?? false,
      updateReady: document.body.innerText.includes('更新已准备好'),
      downloadTimestampVisible: document.body.innerText.includes('下载完成 2026-07-18T00:00:00.000Z'),
      settingsRevision: document.querySelector('[data-testid="app-settings-view"] header span')?.textContent?.trim() ?? null,
    }))()`);

    if (viewport.width === 1440) {
      await evaluate(client, `(() => {
        const scroller = document.querySelector('[data-testid="app-settings-view"] > div.overflow-y-auto');
        if (scroller) scroller.scrollTop = 0;
        return true;
      })()`);
    } else {
      await evaluate(client, `(() => {
        document.querySelector('[aria-labelledby="app-update-heading"]')?.scrollIntoView({ block: 'start' });
        return true;
      })()`);
    }
    await delay(100);

    const geometry = await evaluate(client, `(() => {
      const round = (value) => Math.round(value * 100) / 100;
      const rect = (element) => {
        if (!element) return null;
        const value = element.getBoundingClientRect();
        return {
          x: round(value.x), y: round(value.y), width: round(value.width), height: round(value.height),
          right: round(value.right), bottom: round(value.bottom),
        };
      };
      const visible = (element) => {
        const style = getComputedStyle(element);
        const value = element.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0
          && value.width > 0 && value.height > 0 && value.right > 0 && value.bottom > 0
          && value.left < innerWidth && value.top < innerHeight && !element.closest('[hidden]');
      };
      const name = (element) => {
        if (element.getAttribute('aria-label')) return element.getAttribute('aria-label').trim();
        const labelledBy = element.getAttribute('aria-labelledby');
        if (labelledBy) return labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
        const label = element.closest('label') ?? (element.id ? document.querySelector('label[for="' + CSS.escape(element.id) + '"]') : null);
        return (label?.textContent ?? element.textContent ?? element.getAttribute('title') ?? '').replace(/\\s+/g, ' ').trim();
      };
      const surface = document.querySelector('[data-testid="app-settings-view"]');
      const controls = [...surface.querySelectorAll('button, input, select, textarea')].filter(visible);
      const overlaps = [];
      for (let leftIndex = 0; leftIndex < controls.length; leftIndex += 1) {
        for (let rightIndex = leftIndex + 1; rightIndex < controls.length; rightIndex += 1) {
          const left = controls[leftIndex].getBoundingClientRect();
          const right = controls[rightIndex].getBoundingClientRect();
          const overlapWidth = Math.min(left.right, right.right) - Math.max(left.left, right.left);
          const overlapHeight = Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top);
          if (overlapWidth > 1 && overlapHeight > 1
            && !controls[leftIndex].contains(controls[rightIndex])
            && !controls[rightIndex].contains(controls[leftIndex])) {
            overlaps.push([name(controls[leftIndex]), name(controls[rightIndex])]);
          }
        }
      }
      return {
        viewport: { width: innerWidth, height: innerHeight },
        document: {
          clientWidth: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
          clientHeight: document.documentElement.clientHeight,
          scrollHeight: document.documentElement.scrollHeight,
        },
        body: {
          clientWidth: document.body.clientWidth,
          scrollWidth: document.body.scrollWidth,
          clientHeight: document.body.clientHeight,
          scrollHeight: document.body.scrollHeight,
        },
        root: {
          clientWidth: document.querySelector('#root').clientWidth,
          scrollWidth: document.querySelector('#root').scrollWidth,
          clientHeight: document.querySelector('#root').clientHeight,
          scrollHeight: document.querySelector('#root').scrollHeight,
        },
        horizontalOverflow: {
          document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          body: document.body.scrollWidth - document.body.clientWidth,
          root: document.querySelector('#root').scrollWidth - document.querySelector('#root').clientWidth,
        },
        rects: {
          sidebar: rect(document.querySelector('aside')),
          settingsTabs: rect(document.querySelector('#settings-tab-app')?.closest('[role="tablist"]')),
          appPanel: rect(document.querySelector('#settings-panel-app')),
          appSettings: rect(surface),
          appSettingsHeader: rect(surface?.querySelector(':scope > header')),
          update: rect(document.querySelector('[aria-labelledby="app-update-heading"]')),
        },
        overlaps,
        unnamedControls: controls.filter((control) => !name(control)).map((control) => control.outerHTML.slice(0, 160)),
        overflowingButtons: controls
          .filter((control) => control.tagName === 'BUTTON' && control.scrollWidth > control.clientWidth + 1)
          .map((control) => name(control)),
      };
    })()`);

    if (geometry.viewport.width !== viewport.width || geometry.viewport.height !== viewport.height) {
      throw new Error(`Unexpected viewport ${geometry.viewport.width}x${geometry.viewport.height}`);
    }
    if (Object.values(geometry.horizontalOverflow).some((value) => value !== 0)) {
      throw new Error(`Root horizontal overflow detected: ${JSON.stringify(geometry.horizontalOverflow)}`);
    }
    if (geometry.overlaps.length || geometry.unnamedControls.length || geometry.overflowingButtons.length) {
      throw new Error(`Geometry control failure: ${JSON.stringify({
        overlaps: geometry.overlaps,
        unnamedControls: geometry.unnamedControls,
        overflowingButtons: geometry.overflowingButtons,
      })}`);
    }
    if (errors.console.length || errors.page.length || errors.request.length || errors.http.length) {
      throw new Error(`Application errors detected: ${JSON.stringify(errors)}`);
    }
    if (darkPalette.main !== 'rgb(15, 23, 42)'
      || darkPalette.sidebar !== 'rgb(15, 23, 42)'
      || darkPalette.cron !== 'rgb(15, 23, 42)') {
      throw new Error(`Dark palette projection failed: ${JSON.stringify(darkPalette)}`);
    }
    if (interactions.marker !== 's01'
      || interactions.theme !== 'dark'
      || interactions.language !== 'en-US'
      || !interactions.confirmBeforeQuit
      || !interactions.updateReady) {
      throw new Error(`Interaction verification failed: ${JSON.stringify(interactions)}`);
    }

    const screenshotName = viewport.width === 1440
      ? 'app-settings-dark-1440x900.png'
      : 'app-update-ready-1024x768.png';
    const screenshot = await client.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    });
    const screenshotPath = join(outputDirectory, screenshotName);
    await writeFile(screenshotPath, Buffer.from(screenshot.data, 'base64'));
    const screenshotBytes = await readFile(screenshotPath);

    return {
      viewport: { width: viewport.width, height: viewport.height },
      browserVersion: version.Browser.replace('Chrome/', ''),
      screenshotFile: screenshotName,
      screenshotSha256: createHash('sha256').update(screenshotBytes).digest('hex'),
      screenshotBytes: screenshotBytes.length,
      interactions: {
        settingsKeyboardEntry: true,
        focusTransition: {
          before: focusBefore,
          key: 'End',
          after: 'settings-tab-app',
          selected: true,
        },
        ...interactions,
        themePersistedAcrossCron: darkPalette.theme === 'dark',
        languagePersistedAcrossCron: darkPalette.language === 'en-US',
        darkPalette,
      },
      geometry,
      errors,
      ignoredBrowserNoise: ['Chrome favicon 404 is excluded if requested.'],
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

const results = [];
for (const viewport of viewports) results.push(await runViewport(viewport));

const report = {
  task: 'S01',
  marker: 'app-settings-view',
  appUrl,
  browser: chromePath,
  browserVersion: results[0].browserVersion,
  generatedAt: new Date().toISOString(),
  coverageBoundary: 'Mock-only session state; no OS setting, notification, network, filesystem, persistence, installer, restart, Tauri command, or background timer was invoked.',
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
    screenshot: result.screenshotFile,
    overflow: result.geometry.horizontalOverflow,
    overlaps: result.geometry.overlaps.length,
    unnamedControls: result.geometry.unnamedControls.length,
    errors: Object.values(result.errors).reduce((total, entries) => total + entries.length, 0),
  })),
}, null, 2));
