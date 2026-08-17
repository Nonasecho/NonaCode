export type ExecutionCoordinationTab = 'policy' | 'messages' | 'todos';

export interface ExecutionCoordinationTabOption {
  id: ExecutionCoordinationTab;
}

export const EXECUTION_COORDINATION_TAB_OPTIONS: readonly ExecutionCoordinationTabOption[] = [
  { id: 'policy' },
  { id: 'messages' },
  { id: 'todos' },
];

export const EXECUTION_COORDINATION_TAB_ORDER: readonly ExecutionCoordinationTab[] = (
  EXECUTION_COORDINATION_TAB_OPTIONS.map((option) => option.id)
);
