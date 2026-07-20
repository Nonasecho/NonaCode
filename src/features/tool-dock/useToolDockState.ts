import { useCallback, useEffect, useState } from 'react';
import {
  createEmptyToolDockSnapshot,
  reconcileToolDockSnapshot,
  reduceToolDockSnapshot,
  type ToolDockAction,
  type ToolDockSnapshot,
  type ToolDockSurfaceCatalog,
} from '../../domain/toolDock';

export interface ToolDockStateController {
  snapshot: ToolDockSnapshot;
  dispatch: (action: ToolDockAction) => void;
}

export function useToolDockState(catalog: ToolDockSurfaceCatalog | null): ToolDockStateController {
  const [snapshot, setSnapshot] = useState<ToolDockSnapshot>(createEmptyToolDockSnapshot);

  useEffect(() => {
    if (!catalog) return;
    setSnapshot((current) => reconcileToolDockSnapshot(current, catalog));
  }, [catalog]);

  const dispatch = useCallback((action: ToolDockAction) => {
    if (action.type === 'reconcile') {
      setSnapshot((current) => reconcileToolDockSnapshot(current, action.catalog));
      return;
    }
    if (!catalog) return;
    setSnapshot((current) => reduceToolDockSnapshot(current, action, catalog));
  }, [catalog]);

  return { snapshot, dispatch };
}
