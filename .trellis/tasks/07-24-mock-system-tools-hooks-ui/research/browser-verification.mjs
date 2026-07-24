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
  { width: 1440, height: 900, port: 9330, finalPanel: 'permissions' },
  { width: 1024, height: 768, port: 9331, finalPanel: 'hooks' },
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

function normalizedTextExpression(selector, text) {
  return `(() => {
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
  })()`;
}

async function clickByText(client, selector, text) {
  const clicked = await evaluate(client, normalizedTextExpression(selector, text));
  if (!clicked) throw new Error(`Could not find ${selector} with text ${text}`);
}

async function clickByAriaLabel(client, label) {
  const clicked = await evaluate(client, `(() => {
    const element = document.querySelector('[aria-label=' + JSON.stringify(${JSON.stringify(label)}) + ']');
    if (!element || element.disabled) return false;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    element.click();
    return true;
  })()`);
  if (!clicked) throw new Error(`Could not click control labelled ${label}`);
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

async function setSelectValue(client, ariaLabel, value) {
  const changed = await evaluate(client, `(() => {
    const select = document.querySelector('select[aria-label=${JSON.stringify(ariaLabel)}]');
    if (!select || select.disabled || ![...select.options].some((option) => option.value === ${JSON.stringify(value)})) {
      return false;
    }
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  if (!changed) throw new Error(`Could not set ${ariaLabel} to ${value}`);
}

async function focusElement(client, selector) {
  return evaluate(client, `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    element?.focus();
    return document.activeElement?.id ?? null;
  })()`);
}

async function runViewport(viewport) {
  const profile = await mkdtemp(join(tmpdir(), `nonacode-s02-${viewport.width}-`));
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
    const settingsFocusBefore = await focusElement(client, '#settings-tab-providers');
    await dispatchKey(client, 'End', 'End', 35);
    await waitFor(client, `document.querySelector('#settings-tab-tools[aria-selected="true"]') !== null`, 'System Tools settings selection');
    await waitFor(client, `document.activeElement?.id === 'settings-tab-tools'`, 'System Tools settings focus');
    await waitFor(client, `document.querySelector('[data-testid="system-tools-view"][data-system-tools-version="s02"]') !== null`, 'S02 worktree marker');
    await waitFor(client, `document.querySelector('select[aria-label="系统工具权限 文件读取"]:not(:disabled)') !== null`, 'system-tool snapshot');

    const initialPermission = await evaluate(client, `document.querySelector('select[aria-label="系统工具权限 文件读取"]')?.value ?? null`);
    await setSelectValue(client, '系统工具权限 文件读取', 'allow-always');
    await waitFor(client, `document.querySelector('select[aria-label="系统工具权限 文件读取"]')?.value === 'allow-always'`, 'permission mutation');
    await waitFor(client, `document.querySelector('[data-testid="system-tools-view"] > header')?.innerText.includes('工具 revision 2')`, 'permission revision 2');
    await clickByAriaLabel(client, '恢复系统工具默认值');
    await waitFor(client, `document.querySelector('select[aria-label="系统工具权限 文件读取"]')?.value === 'ask'`, 'permission reset');
    await waitFor(client, `document.querySelector('[data-testid="system-tools-view"] > header')?.innerText.includes('工具 revision 3')`, 'permission revision 3');

    const localFocusBefore = await focusElement(client, '#system-tools-tab-permissions');
    await dispatchKey(client, 'End', 'End', 35);
    await waitFor(client, `document.querySelector('#system-tools-tab-hooks[aria-selected="true"]') !== null`, 'Hooks local tab');
    await waitFor(client, `document.activeElement?.id === 'system-tools-tab-hooks'`, 'Hooks local tab focus');
    await waitFor(client, `document.querySelector('input[aria-label="启用 助手响应后"]:not(:disabled)') !== null`, 'Hook snapshot');
    const initialHookEnabled = await evaluate(client, `document.querySelector('input[aria-label="启用 助手响应后"]')?.checked ?? null`);
    await clickByAriaLabel(client, '启用 助手响应后');
    await waitFor(client, `document.querySelector('input[aria-label="启用 助手响应后"]')?.checked === true`, 'Hook mutation');
    await waitFor(client, `document.querySelector('[data-testid="system-tools-view"] > header')?.innerText.includes('Hooks revision 2')`, 'Hook revision 2');
    await clickByAriaLabel(client, '恢复 Hooks 默认值');
    await waitFor(client, `document.querySelector('input[aria-label="启用 助手响应后"]')?.checked === false`, 'Hook reset');
    await waitFor(client, `document.querySelector('[data-testid="system-tools-view"] > header')?.innerText.includes('Hooks revision 3')`, 'Hook revision 3');

    await dispatchKey(client, 'Home', 'Home', 36);
    await waitFor(client, `document.querySelector('#system-tools-tab-permissions[aria-selected="true"]') !== null`, 'permissions local tab return');
    await waitFor(client, `document.activeElement?.id === 'system-tools-tab-permissions'`, 'permissions local tab focus');

    if (viewport.finalPanel === 'permissions') {
      await setSelectValue(client, '系统工具权限 文件读取', 'allow-always');
      await waitFor(client, `document.querySelector('select[aria-label="系统工具权限 文件读取"]')?.value === 'allow-always'`, 'final permission state');
      await waitFor(client, `document.querySelector('[data-testid="system-tools-view"] > header')?.innerText.includes('工具 revision 4')`, 'permission revision 4');
    } else {
      await dispatchKey(client, 'End', 'End', 35);
      await waitFor(client, `document.querySelector('#system-tools-tab-hooks[aria-selected="true"]') !== null`, 'final Hooks panel');
      await clickByAriaLabel(client, '启用 助手响应后');
      await waitFor(client, `document.querySelector('input[aria-label="启用 助手响应后"]')?.checked === true`, 'final Hook state');
      await waitFor(client, `document.querySelector('[data-testid="system-tools-view"] > header')?.innerText.includes('Hooks revision 4')`, 'Hook revision 4');
    }

    await clickByText(client, 'button[role="tab"]', '应用');
    await waitFor(client, `document.querySelector('[data-testid="app-settings-view"]') !== null`, 'Application Settings navigation');
    await clickByText(client, 'button[role="tab"]', '工具与 Hooks');
    await waitFor(client, `document.querySelector('[data-testid="system-tools-view"][data-system-tools-version="s02"]') !== null`, 'S02 return');
    await waitFor(client, `document.querySelector('#system-tools-tab-${viewport.finalPanel}[aria-selected="true"]') !== null`, 'local tab retention');
    if (viewport.finalPanel === 'permissions') {
      await waitFor(client, `document.querySelector('select[aria-label="系统工具权限 文件读取"]')?.value === 'allow-always'`, 'permission retention');
    } else {
      await waitFor(client, `document.querySelector('input[aria-label="启用 助手响应后"]')?.checked === true`, 'Hook retention');
    }

    if (viewport.finalPanel === 'permissions') {
      await evaluate(client, `(() => {
        const scroller = document.querySelector('[data-testid="system-tools-view"] > div.overflow-y-auto');
        if (scroller) scroller.scrollTop = 0;
        return true;
      })()`);
    } else {
      await evaluate(client, `(() => {
        const surface = document.querySelector('[data-testid="system-tools-view"]');
        const scroller = surface?.querySelector(':scope > div.overflow-y-auto');
        const card = document.querySelector('input[aria-label="启用 助手响应后"]')?.closest('article');
        if (scroller && card) {
          const scrollerRect = scroller.getBoundingClientRect();
          const cardRect = card.getBoundingClientRect();
          scroller.scrollTop += cardRect.top - scrollerRect.top
            - Math.max(0, (scroller.clientHeight - cardRect.height) / 2);
        }
        return true;
      })()`);
    }
    await delay(100);

    const interactions = await evaluate(client, `(() => {
      const surface = document.querySelector('[data-testid="system-tools-view"]');
      const headerText = surface?.querySelector(':scope > header')?.innerText ?? '';
      return {
        marker: surface?.dataset.systemToolsVersion ?? null,
        boundaryVisible: surface?.innerText.includes('session-only Mock 配置')
          && surface.innerText.includes('不会执行 shell、文件系统、网络或 MCP 操作')
          && surface.innerText.includes('不会持久化或改变 C06 一次性审批、Chat、Composer 与队列'),
        selectedSettingsTab: document.querySelector('#settings-tab-tools')?.getAttribute('aria-selected'),
        selectedLocalTab: surface?.querySelector('[role="tab"][aria-selected="true"]')?.id ?? null,
        toolsRevision: Number(headerText.match(/工具 revision (\\d+)/)?.[1] ?? 0),
        hooksRevision: Number(headerText.match(/Hooks revision (\\d+)/)?.[1] ?? 0),
        permissionValue: document.querySelector('select[aria-label="系统工具权限 文件读取"]')?.value ?? null,
        hookEnabled: document.querySelector('input[aria-label="启用 助手响应后"]')?.checked ?? null,
      };
    })()`);

    const evidenceSelector = viewport.finalPanel === 'permissions'
      ? 'select[aria-label="系统工具权限 文件读取"]'
      : 'input[aria-label="启用 助手响应后"]';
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
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0
          || value.width <= 0 || value.height <= 0 || value.right <= 0 || value.bottom <= 0
          || value.left >= innerWidth || value.top >= innerHeight || element.closest('[hidden]')) {
          return false;
        }
        const clipped = new Set(['auto', 'scroll', 'hidden', 'clip']);
        for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
          const ancestorStyle = getComputedStyle(ancestor);
          const ancestorRect = ancestor.getBoundingClientRect();
          if (clipped.has(ancestorStyle.overflowX)
            && (value.right <= ancestorRect.left || value.left >= ancestorRect.right)) return false;
          if (clipped.has(ancestorStyle.overflowY)
            && (value.bottom <= ancestorRect.top || value.top >= ancestorRect.bottom)) return false;
        }
        return true;
      };
      const name = (element) => {
        if (element.getAttribute('aria-label')) return element.getAttribute('aria-label').trim();
        const labelledBy = element.getAttribute('aria-labelledby');
        if (labelledBy) return labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
        const label = element.closest('label') ?? (element.id ? document.querySelector('label[for="' + CSS.escape(element.id) + '"]') : null);
        return (label?.textContent ?? element.textContent ?? element.getAttribute('title') ?? '').replace(/\\s+/g, ' ').trim();
      };
      const overflow = (element) => element ? element.scrollWidth - element.clientWidth : null;
      const surface = document.querySelector('[data-testid="system-tools-view"]');
      const toolsPanel = document.querySelector('#settings-panel-tools');
      const settingsRoot = toolsPanel?.parentElement ?? null;
      const workspace = surface?.closest('section.relative') ?? null;
      const content = surface?.querySelector(':scope > div.overflow-y-auto') ?? null;
      const evidenceControl = document.querySelector(${JSON.stringify(evidenceSelector)});
      const controlRoot = settingsRoot ?? surface;
      const controls = [...controlRoot.querySelectorAll('button, input, select, textarea')].filter(visible);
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
            overlaps.push({
              left: name(controls[leftIndex]),
              leftRect: rect(controls[leftIndex]),
              right: name(controls[rightIndex]),
              rightRect: rect(controls[rightIndex]),
            });
          }
        }
      }
      const workspaceRect = workspace?.getBoundingClientRect() ?? null;
      const panelRect = toolsPanel?.getBoundingClientRect() ?? null;
      const surfaceRect = surface?.getBoundingClientRect() ?? null;
      const within = (child, parent) => Boolean(child && parent
        && child.left >= parent.left - 1 && child.top >= parent.top - 1
        && child.right <= parent.right + 1 && child.bottom <= parent.bottom + 1);
      return {
        viewport: { width: innerWidth, height: innerHeight },
        horizontalOverflow: {
          document: overflow(document.documentElement),
          body: overflow(document.body),
          root: overflow(document.querySelector('#root')),
          workspace: overflow(workspace),
          settingsRoot: overflow(settingsRoot),
          toolsPanel: overflow(toolsPanel),
          surface: overflow(surface),
        },
        verticalScroll: {
          surface: surface.scrollHeight - surface.clientHeight,
          content: content?.scrollHeight - content?.clientHeight,
        },
        scrollOffsets: {
          workspace: { left: workspace?.scrollLeft ?? null, top: workspace?.scrollTop ?? null },
          settingsRoot: { left: settingsRoot?.scrollLeft ?? null, top: settingsRoot?.scrollTop ?? null },
          toolsPanel: { left: toolsPanel?.scrollLeft ?? null, top: toolsPanel?.scrollTop ?? null },
          surface: { left: surface?.scrollLeft ?? null, top: surface?.scrollTop ?? null },
          content: {
            left: content?.scrollLeft ?? null,
            top: content?.scrollTop ?? null,
          },
        },
        rects: {
          workspace: rect(workspace),
          settingsTabs: rect(document.querySelector('#settings-tab-tools')?.closest('[role="tablist"]')?.parentElement),
          toolsPanel: rect(toolsPanel),
          surface: rect(surface),
          surfaceHeader: rect(surface?.querySelector(':scope > header')),
          localTabs: rect(surface?.querySelector('[role="tablist"]')),
          content: rect(content),
          evidenceControl: rect(evidenceControl),
        },
        panelWithinWorkspace: within(panelRect, workspaceRect),
        surfaceWithinWorkspace: within(surfaceRect, workspaceRect),
        evidenceControlWithinContent: within(
          evidenceControl?.getBoundingClientRect() ?? null,
          content?.getBoundingClientRect() ?? null,
        ),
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
      throw new Error(`Horizontal overflow detected: ${JSON.stringify(geometry.horizontalOverflow)}`);
    }
    if (!geometry.panelWithinWorkspace || !geometry.surfaceWithinWorkspace
      || !geometry.evidenceControlWithinContent) {
      throw new Error(`Workspace bounds failure: ${JSON.stringify(geometry.rects)}`);
    }
    if (geometry.overlaps.length || geometry.unnamedControls.length || geometry.overflowingButtons.length) {
      throw new Error(`Geometry control failure: ${JSON.stringify({
        overlaps: geometry.overlaps,
        unnamedControls: geometry.unnamedControls,
        overflowingButtons: geometry.overflowingButtons,
        rects: geometry.rects,
        scrollOffsets: geometry.scrollOffsets,
      })}`);
    }
    if (errors.console.length || errors.page.length || errors.request.length || errors.http.length) {
      throw new Error(`Application errors detected: ${JSON.stringify(errors)}`);
    }
    const finalStateMatches = viewport.finalPanel === 'permissions'
      ? interactions.permissionValue === 'allow-always' && interactions.toolsRevision === 4
      : interactions.hookEnabled === true && interactions.hooksRevision === 4;
    if (initialPermission !== 'ask' || initialHookEnabled !== false
      || interactions.marker !== 's02' || !interactions.boundaryVisible
      || interactions.selectedSettingsTab !== 'true'
      || interactions.selectedLocalTab !== `system-tools-tab-${viewport.finalPanel}`
      || !finalStateMatches) {
      throw new Error(`Interaction verification failed: ${JSON.stringify({
        initialPermission,
        initialHookEnabled,
        interactions,
      })}`);
    }

    const screenshotName = viewport.finalPanel === 'permissions'
      ? 'system-tools-permissions-1440x900.png'
      : 'system-tools-hooks-1024x768.png';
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
        settingsFocusTransition: {
          before: settingsFocusBefore,
          key: 'End',
          after: 'settings-tab-tools',
        },
        localKeyboardNavigation: {
          before: localFocusBefore,
          end: 'system-tools-tab-hooks',
          home: 'system-tools-tab-permissions',
        },
        permission: {
          initial: initialPermission,
          mutated: 'allow-always',
          reset: 'ask',
        },
        hook: {
          initial: initialHookEnabled,
          mutated: true,
          reset: false,
        },
        navigationRetention: true,
        ...interactions,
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
  task: 'S02',
  marker: 'system-tools-view',
  appUrl,
  browser: chromePath,
  browserVersion: results[0].browserVersion,
  generatedAt: new Date().toISOString(),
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
    screenshot: result.screenshotFile,
    sha256: result.screenshotSha256,
    overflow: result.geometry.horizontalOverflow,
    overlaps: result.geometry.overlaps.length,
    unnamedControls: result.geometry.unnamedControls.length,
    overflowingButtons: result.geometry.overflowingButtons.length,
    errors: Object.values(result.errors).reduce((total, entries) => total + entries.length, 0),
  })),
}, null, 2));
