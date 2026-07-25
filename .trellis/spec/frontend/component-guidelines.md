# Component Guidelines

> How components are built in NonaCode (React 19 + TypeScript + Tauri 2).

---

## Overview

Components are **function components only** — no `React.forwardRef`, no `React.memo`, no class components. Props are always destructured in the signature; `props.foo` access is never used. Styling is Tailwind utility classes applied inline. Accessibility discipline is strong and consistent (`aria-*`, semantic HTML, `role="alert"/"status"`).

Every feature follows the **Controller + View + `use*State` triad**: the View is a pure presentational component that consumes a single `*State` object prop (state + actions) produced by a hook. See [hook-guidelines](./hook-guidelines.md) for the hook side.

---

## Component Structure

Consistent file order: (1) React imports + `type` imports; (2) `lucide-react` icons; (3) domain type imports via `import type`; (4) feature/controller imports; (5) shared imports. Type aliases declared inline above the component, `export function ComponentName` declared, then private sub-components in the same file (not exported, PascalCase).

Two prop-declaration forms coexist (see Props below). Example of the extracted-alias form (`features/cron/CronTaskView.tsx:56-61`):

```tsx
interface CronTaskViewProps {
  state: CronTaskState;
  runState?: CronRunState;
}
export function CronTaskView({ state, runState = undefined }: CronTaskViewProps) {
```

Sub-components (`CronTaskRailItem`, `CronTaskDetail`, `CronTaskEditorForm`, `LabeledInput`, `ActionButton`) live in the same file below the export (`CronTaskView.tsx:323, 354, 651, 862, 915`).

---

## Props Conventions

### Two declaration patterns

- **Inline object type** for small/leaf components, destructured in the parameter list (`components/common.tsx:4-14`):

```tsx
export function SidebarButton({ icon: Icon, label, active = false, onClick }: {
  icon: LucideIcon; label: string; active?: boolean; onClick: () => void;
}) { ... }
```

- **Extracted `interface XProps`** for large/feature components (`features/chat/ChatTranscriptPanel.tsx:16-29` → `:44`; `features/chat-composer/ChatComposer.tsx:37-62` → `:91`; `features/cron/CronTaskView.tsx:56-59` → `:61`).

### Optional vs required

Optional props use `?` with **default values destructured inline**. `features/chat/ChatTranscriptPanel.tsx:21-28` declares `refreshVersion?: number; ... onRetryAssistant?: (message: ChatMessage) => void;`, matched by `:36-43` `refreshVersion = 0, ... onRetryAssistant`.

### Naming

- **Event handlers**: `on*` — `onRetryAssistant`, `onDraftChange`, `onSent`, `onToolDecision`.
- **State-holding props**: nouns — `controller`, `snapshot`, `draft`, `liveMessage`.
- **Boolean state props**: flat adjectives — `disabled`, `loading`, `active`.

### Children

Typed as `React.ReactNode` and used as slots for composition (`features/chat-composer/ChatComposer.tsx:565` — `children: React.ReactNode;`). Example: `ChatTranscriptPanel.tsx:288-290` passes `<ChatMessageContent>` as children into `ChatAssistantResponsePanel`.

---

## Composition Patterns

- **Children as slots** — `ChatAssistantResponsePanel` wraps `ChatMessageContent` via children (`features/chat/ChatTranscriptPanel.tsx:282-290`).
- **Render-prop / function-as-prop** — `components/RightSidebar.tsx:170` passes `renderSurface={renderSurface}` to `ToolDockView`; `renderSurface` is a switch (`:96-146`) returning different sub-components per `surfaceId`. `app/AppShell.tsx:193-198` defines a `FeatureSlot` interface with `render: () => React.ReactNode`.
- **Exhaustiveness via `assertNever`** — local `function assertNever(value: never): never` forces switch exhaustiveness (`components/RightSidebar.tsx:335-337`; `features/memory/useMemoryBrowserState.ts:779-781`).
- **Prop-shape reuse via `Omit<Parameters<...>>`** — `components/RightSidebar.tsx:201-210` types `PipelineDockSurface` props as `Omit<Parameters<typeof RightSidebar>[0], 'dockCatalog' | ...>`, reusing the parent's prop shape without re-listing fields.

---

## Styling Patterns

**Tailwind utility classes**, applied inline. Three conditional-class idioms coexist:

1. **Array-join** (`components/common.tsx:17-20`, `components/AppHeader.tsx:39-44`, `components/Sidebar.tsx:167-170`):

```tsx
className={['flex h-10 ...', active ? 'bg-white ...' : 'hover:bg-white/75'].join(' ')}
```

2. **Template literal** (`features/chat/ChatTranscriptPanel.tsx:271`, `features/cron/CronTaskView.tsx:334-336`):

```tsx
className={`flex min-w-0 gap-3 px-3 py-4 ${user ? 'bg-sky-50/45' : 'bg-white'}`}
```

3. **Ternary helper constant** (`features/cron/CronTaskView.tsx:645-648`) — compute `const className = status === 'succeeded' ? '...' : '...'` then interpolate.

Arbitrary values are common: `text-[13px]`, `rounded-[8px]`, `max-w-[820px]`, `h-[84px]`. Custom component-class shortcuts live in `globals.css` (referenced by `src/main.tsx:4`): `icon-button`, `brand-mark`, `panel-toggle`, `settings-primary-button`, `settings-secondary-button`, `settings-input`, `settings-mini-button`.

---

## Accessibility

Strong, consistent a11y discipline — treat these as required, not optional:

- **`aria-label` on every icon-only button** — `components/common.tsx:47,83-84,94-95`; `components/AppHeader.tsx:51,57,62`; `features/cron/CronTaskView.tsx:229,687,735,815,830`; `features/chat-composer/ChatComposer.tsx:399,484,500,535,545`.
- **`aria-pressed`** for toggle/active state — `components/AppHeader.tsx:52,63`; `features/cron/CronTaskView.tsx:337`; `features/chat-composer/ChatComposer.tsx:433`.
- **`aria-haspopup` / `aria-expanded`** for menus — `features/chat-composer/ChatComposer.tsx:399-400,413-414,485-486`.
- **`aria-busy`** for pending — `features/cron/CronTaskView.tsx:142,189,524,679`; `features/chat-composer/ChatComposer.tsx:546`.
- **`role="alert"` / `role="status"` / `aria-live="polite"`** for errors and async feedback — `features/cron/CronTaskView.tsx:141 (role="status"), 151 (role="alert"), 218, 227, 236, 245, 420, 426, 435, 532, 605, 611, 693`; `features/chat/ChatTranscriptPanel.tsx:222, 257, 331`.
- **Semantic HTML** — `<header>`, `<nav>`, `<main>`, `<aside>`, `<section>`, `<article>`, `<dl>/<dt>/<dd>`, `<ol>/<li>`, `<time>`, `<form>`, `<fieldset>/<legend>`. See `components/Sidebar.tsx:92,99,114,127,136`; `features/cron/CronTaskView.tsx:167-172, 267, 281, 444-451, 541, 713, 755`. `aria-labelledby` ties headings to sections (`features/cron/CronTaskView.tsx:170, 442, 452, 513`).
- **`aria-hidden="true"` on decorative icons** — `features/cron/CronTaskView.tsx:142, 175, 190, 346, 421, 526, 533, 606, 623, 633, 688, 805, 833, 854, 933`; `shared/markdown/MarkdownContent.tsx:75`.
- **`title`** for tooltips — `components/AppHeader.tsx:31`; `components/Sidebar.tsx:178, 212`; `features/cron/CronTaskView.tsx:228, 403, 413, 590`.
- **`data-testid`** is rare but used for stable test hooks — `features/cron/CronTaskView.tsx:169` (`data-testid="cron-task-view"`); `data-message-id` on transcript rows (`features/chat/ChatTranscriptPanel.tsx:272`).

> **Note**: aria-labels in this codebase are **Chinese** (e.g. `正在加载对话记录`, `重试`). They are the test contract — role/label queries in tests assert against them (`features/chat/ChatTranscriptPanel.test.tsx` uses `screen.getByLabelText('正在加载对话记录')`, `screen.getByRole('button', { name: '重试' })`). Do not translate them without updating the tests.

---

## Common Mistakes

- **Late-arriving pages / stale scope** is the dominant correctness concern. `features/chat/ChatTranscriptPanel.test.tsx:148-188` explicitly tests "drops a late page after the conversation scope changes" — the panel guards via `controller.cancelPending()` in effect cleanup (`ChatTranscriptPanel.tsx:94`) and token/epoch checks. This is a known failure mode; the pattern is repeated everywhere because it is easy to get wrong.
- **Inline prop types on sub-components re-declare types** instead of sharing — `features/cron/CronTaskView.tsx:323-328, 365-376, 562-567, 661-671` each inline-declare prop types. `components/RightSidebar.tsx:201-210` shows the better `Omit<Parameters<...>>` pattern; prefer it for sub-components that mirror a parent prop shape.
- **`String(cause)` for errors** can leak raw error text. `features/chat/ChatTranscriptPanel.tsx:86, 182` uses raw `String(cause)`, while `features/cron/useCronTaskState.ts:403-409` and `features/app-settings/useAppSettingsState.ts` sanitize via `AppError` checks first. **Always sanitize at the boundary** — `features/app-settings/useAppSettingsState.test.tsx:147-153` asserts the error string does NOT contain `'private payload'`.
- **Conditional class arrays via `.join(' ')`** can produce stray spaces from empty strings (`components/common.tsx:50` produces leading/trailing spaces). Prefer the template-literal form for new code.
