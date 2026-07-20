export type ExecutionCoordinationTab = 'policy' | 'messages' | 'todos';

export interface ExecutionCoordinationTabOption {
  id: ExecutionCoordinationTab;
  label: string;
}

export const EXECUTION_COORDINATION_TAB_OPTIONS: readonly ExecutionCoordinationTabOption[] = [
  { id: 'policy', label: '策略' },
  { id: 'messages', label: '消息' },
  { id: 'todos', label: 'Todo' },
];

export const EXECUTION_COORDINATION_TAB_ORDER: readonly ExecutionCoordinationTab[] = (
  EXECUTION_COORDINATION_TAB_OPTIONS.map((option) => option.id)
);
