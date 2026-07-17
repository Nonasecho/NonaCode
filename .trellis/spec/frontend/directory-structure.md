# Frontend Directory Structure

## Current Product Layout

```text
src/
├── App.tsx
├── main.tsx
└── styles/
    └── globals.css
```

## Boundaries

- `src/main.tsx`: React bootstrap only.
- `src/App.tsx`: current root UI and `health_check` IPC consumption.
- `src/styles/globals.css`: Tailwind directives and global base styles.
- Build config stays at the repository root: `vite.config.ts`, `tsconfig.json`, `tailwind.config.js`, `postcss.config.js`.

## Naming Conventions

- React components use PascalCase filenames when they become separate files.
- Local types may stay near the component until reused by more than one feature.
- Keep CSS utility-first with Tailwind unless a repeated pattern warrants a component or class.

## Anti-Patterns

- Do not place frontend code in `.trellis/`, `.codex/`, `.agents/`, or `src-tauri/`.
- Do not add global state libraries before there is a real cross-feature state need.
- Do not put Tauri backend logic in frontend components.
