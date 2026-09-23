/**
 * Top-level navigation destinations of the application shell.
 *
 * Shell features and their presentational components both need this list, so it
 * lives in the domain layer: a component such as `Sidebar` must be able to
 * describe the active view without importing the shell that renders it.
 */
export const APP_VIEWS = [
  'workbench',
  'memory',
  'files',
  'git',
  'settings',
  'skills',
  'mcp',
] as const;

export type AppView = typeof APP_VIEWS[number];

export function isAppView(value: string): value is AppView {
  return (APP_VIEWS as readonly string[]).includes(value);
}
