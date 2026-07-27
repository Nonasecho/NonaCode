# Tauri v2 Runtime Routing Root Cause

## Finding

The default desktop app is misclassified as a browser. `src/app/runtimeConfig.ts:69-70` checks only `window.__TAURI__`, while `src-tauri/tauri.conf.json:12-25` keeps Tauri v2's default `withGlobalTauri: false`. The npm module API's supported availability probe is `@tauri-apps/api/core.isTauri()`, which checks the `globalThis.isTauri` marker supplied by Tauri v2.

## Impact Chain

```text
Tauri desktop (isTauri=true, no window.__TAURI__)
  -> isTauriAvailable() false
  -> default source Mock
  -> Health/Workspace/Pipeline/Conversation/Transcript/Search/Provider/Platform Mock
  -> fixture versions, /mock/workspace, fixture conversations and pipelines
  -> Mock directory picker returns null
  -> add-workspace action exits without visible work
```

`src/App.tsx:5-8` has no explicit override, and `src/app/createAppServices.ts:150-205,275-277` uses the false availability result for every completed route.

## Test Blind Spot

`src/app/runtimeConfig.test.ts` and `src/app/createAppServices.test.ts` create `window.__TAURI__` manually. Those tests model the opt-in global-API configuration rather than this repository's actual Tauri v2 configuration. Required regression shape:

```text
globalThis.isTauri = true
window.__TAURI__ = undefined
```

## Decision

Use the official module API probe behind `src/adapters/tauri/`; do not enable the global API. Keep environment fallback centralized in `resolveEffectiveDataSource`. Add a real desktop smoke because transport/composition unit tests cannot prove packaged/dev WebView behavior.
