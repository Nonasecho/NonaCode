import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SkillLibraryService } from '../../contracts/SkillLibraryService';
import type { DirectoryPort } from '../../contracts/PlatformPort';
import type {
  SkillLibraryEnablementAction,
  SkillLibraryEnablementFilter,
  SkillLibraryHealthFilter,
  SkillLibraryItem,
  SkillLibraryPreview,
  SkillLibrarySnapshot,
  SkillLibrarySourceFilter,
} from '../../domain/skillLibrary';
import {
  createSkillLibraryEnablementInput,
  createSkillLibraryImportInput,
  createSkillLibraryPreviewInput,
  mergeSkillLibraryEnablementResult,
  mergeSkillLibraryImportResult,
  skillLibraryItemMatchesFilters,
} from '../../domain/skillLibrary';
import {
  createEmptySkillLibraryPreviewState,
  createSkillLibraryState,
  createSkillLibraryTargetOperationState,
  type SkillLibraryPreviewState,
  type SkillLibraryState,
  type SkillLibraryTargetOperationState,
} from '../../shared/skillLibraryState';
import { SkillLibraryController } from './SkillLibraryController';

export type {
  SkillLibraryPreviewState,
  SkillLibraryState,
  SkillLibraryTargetOperationState,
} from '../../shared/skillLibraryState';

export function useSkillLibraryState(
  service: SkillLibraryService,
  directoryPort: DirectoryPort,
  active: boolean,
  externalRefreshVersion = 0,
): SkillLibraryState {
  const controller = useMemo(() => new SkillLibraryController(service), [service]);
  const [snapshot, setSnapshot] = useState<SkillLibrarySnapshot | null>(null);
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SkillLibrarySourceFilter>('all');
  const [enablementFilter, setEnablementFilter] = useState<SkillLibraryEnablementFilter>('all');
  const [healthFilter, setHealthFilter] = useState<SkillLibraryHealthFilter>('all');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showingRetainedData, setShowingRetainedData] = useState(false);
  const [targetOperations, setTargetOperations] = useState<
    Record<string, SkillLibraryTargetOperationState>
  >({});
  const [preview, setPreview] = useState<SkillLibraryPreviewState>(createEmptySkillLibraryPreviewState);
  const [directorySelecting, setDirectorySelecting] = useState(false);
  const [importPending, setImportPending] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importRetryAvailable, setImportRetryAvailable] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const snapshotRef = useRef<SkillLibrarySnapshot | null>(null);
  const selectedSkillIdRef = useRef<string | null>(null);
  const selectionEpochRef = useRef(0);
  const previewDataRef = useRef<SkillLibraryPreview | null>(null);
  const activeRef = useRef(active);
  const serviceEpochRef = useRef(0);
  const externalRefreshVersionRef = useRef(externalRefreshVersion);
  const loadTokenRef = useRef<symbol | null>(null);
  const previewTokenRef = useRef<symbol | null>(null);
  const directoryTokenRef = useRef<symbol | null>(null);
  const importTokenRef = useRef<symbol | null>(null);
  const targetTokensRef = useRef(new Map<string, symbol>());
  const retryActionsRef = useRef(new Map<string, SkillLibraryEnablementAction>());
  const importRetryPathRef = useRef<string | null>(null);

  activeRef.current = active;

  const applySnapshot = useCallback((next: SkillLibrarySnapshot | null, preferredSkillId?: string) => {
    const previousSelection = selectedSkillIdRef.current;
    snapshotRef.current = next;
    setSnapshot(next);
    const currentId = preferredSkillId ?? previousSelection;
    const nextSelection = currentId && next?.skills.some((skill) => skill.id === currentId)
      ? currentId
      : next?.skills[0]?.id ?? null;
    const nextSelectedRevision = next?.skills.find((skill) => skill.id === nextSelection)?.revision ?? null;
    const previewOwnershipChanged = previewDataRef.current !== null
      && (previewDataRef.current.skillId !== nextSelection
        || previewDataRef.current.skillRevision !== nextSelectedRevision);
    if (nextSelection !== previousSelection || previewOwnershipChanged) {
      if (nextSelection !== previousSelection) selectionEpochRef.current += 1;
      previewTokenRef.current = null;
      previewDataRef.current = null;
      setPreview(createEmptySkillLibraryPreviewState());
    }
    selectedSkillIdRef.current = nextSelection;
    setSelectedSkillId(nextSelection);
    if (next) {
      const visibleIds = new Set(next.skills.map((skill) => skill.id));
      setTargetOperations((current) => Object.fromEntries(
        Object.entries(current).filter(([skillId]) => visibleIds.has(skillId)),
      ));
    } else {
      setTargetOperations({});
    }
  }, []);

  const updateTargetOperation = useCallback((
    skillId: string,
    next: SkillLibraryTargetOperationState | null,
  ) => {
    setTargetOperations((current) => {
      const copy = { ...current };
      if (next) copy[skillId] = next;
      else delete copy[skillId];
      return copy;
    });
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current) return false;
    const token = Symbol('skill-library-load');
    const serviceEpoch = serviceEpochRef.current;
    loadTokenRef.current = token;
    setLoading(true);
    setLoadError(null);
    setShowingRetainedData(false);
    try {
      const next = await controller.load();
      if (!next
        || loadTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || !activeRef.current) return false;
      applySnapshot(next);
      return true;
    } catch (cause) {
      if (loadTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && activeRef.current) {
        setLoadError(String(cause));
        setShowingRetainedData(snapshotRef.current !== null);
      }
      return false;
    } finally {
      if (loadTokenRef.current === token) {
        loadTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [applySnapshot, controller]);

  const setEnablement = useCallback(async (
    skillId: string,
    action: SkillLibraryEnablementAction,
  ): Promise<boolean> => {
    const current = snapshotRef.current;
    const skill = current?.skills.find((candidate) => candidate.id === skillId);
    if (!activeRef.current
      || !current
      || !skill
      || targetTokensRef.current.has(skillId)
      || skill.enablementPolicy === 'always-on'
      || (action === 'enable' && (skill.enabled || skill.health === 'invalid'))
      || (action === 'disable' && !skill.enabled)) return false;
    const input = createSkillLibraryEnablementInput(action, skillId, skill.revision);
    const token = Symbol(`skill-${action}`);
    const serviceEpoch = serviceEpochRef.current;
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    updateTargetOperation(
      skillId,
      createSkillLibraryTargetOperationState(action, null, null, false),
    );
    setSuccessMessage(null);
    try {
      const result = await controller.setEnablement(input);
      if (!result
        || targetTokensRef.current.get(skillId) !== token
        || serviceEpochRef.current !== serviceEpoch) return false;
      const latest = snapshotRef.current;
      if (!latest) return false;
      applySnapshot(mergeSkillLibraryEnablementResult(latest, result));
      updateTargetOperation(skillId, null);
      setSuccessMessage(action === 'enable' ? 'Skill 已启用。' : 'Skill 已停用。');
      return true;
    } catch (cause) {
      if (targetTokensRef.current.get(skillId) === token
        && serviceEpochRef.current === serviceEpoch) {
        retryActionsRef.current.set(skillId, action);
        updateTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, action, String(cause), true),
        );
      }
      return false;
    } finally {
      if (targetTokensRef.current.get(skillId) === token) {
        targetTokensRef.current.delete(skillId);
        setTargetOperations((currentOperations) => {
          const operation = currentOperations[skillId];
          if (!operation?.pendingAction) return currentOperations;
          const copy = { ...currentOperations };
          delete copy[skillId];
          return copy;
        });
      }
    }
  }, [applySnapshot, controller, updateTargetOperation]);

  const retryEnablement = useCallback((skillId: string): Promise<boolean> => {
    const action = retryActionsRef.current.get(skillId);
    return action ? setEnablement(skillId, action) : Promise.resolve(false);
  }, [setEnablement]);

  const loadPreview = useCallback(async (skill: SkillLibraryItem): Promise<boolean> => {
    if (!activeRef.current || selectedSkillIdRef.current !== skill.id) return false;
    const retained = previewDataRef.current?.skillId === skill.id
      && previewDataRef.current.skillRevision === skill.revision
      ? previewDataRef.current
      : null;
    const input = createSkillLibraryPreviewInput(skill.id, skill.revision);
    const token = Symbol('skill-preview');
    const serviceEpoch = serviceEpochRef.current;
    previewTokenRef.current = token;
    setPreview({ data: retained, loading: true, error: null, showingRetainedData: false });
    try {
      const result = await controller.loadPreview(input);
      if (!result
        || previewTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || !activeRef.current
        || selectedSkillIdRef.current !== skill.id) return false;
      const currentSkill = snapshotRef.current?.skills.find((candidate) => candidate.id === skill.id);
      if (!currentSkill || currentSkill.revision !== input.expectedSkillRevision) return false;
      if (result.name !== currentSkill.name
        || result.description !== currentSkill.description
        || result.version !== currentSkill.version) {
        throw new Error('Skill preview metadata does not match the selected Skill');
      }
      previewDataRef.current = result;
      setPreview({ data: result, loading: false, error: null, showingRetainedData: false });
      return true;
    } catch (cause) {
      if (previewTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && activeRef.current
        && selectedSkillIdRef.current === skill.id) {
        previewDataRef.current = retained;
        setPreview({
          data: retained,
          loading: false,
          error: String(cause),
          showingRetainedData: retained !== null,
        });
      }
      return false;
    } finally {
      if (previewTokenRef.current === token) previewTokenRef.current = null;
    }
  }, [controller]);

  const runImport = useCallback(async (sourcePath: string): Promise<boolean> => {
    const current = snapshotRef.current;
    if (!current || importTokenRef.current) return false;
    const selectionAtStart = selectedSkillIdRef.current;
    const selectionEpochAtStart = selectionEpochRef.current;
    const input = createSkillLibraryImportInput(sourcePath, current.catalogRevision);
    const token = Symbol('skill-import');
    const serviceEpoch = serviceEpochRef.current;
    importTokenRef.current = token;
    importRetryPathRef.current = null;
    setImportPending(true);
    setImportError(null);
    setImportRetryAvailable(false);
    setSuccessMessage(null);
    try {
      const result = await controller.importSkill(input);
      if (!result
        || importTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch) return false;
      const latest = snapshotRef.current;
      if (!latest || latest.catalogRevision !== input.expectedCatalogRevision) {
        if (activeRef.current) void refresh();
        return false;
      }
      const next = mergeSkillLibraryImportResult(latest, result);
      if (selectedSkillIdRef.current === selectionAtStart
        && selectionEpochRef.current === selectionEpochAtStart) {
        applySnapshot(next, result.skill.id);
      }
      else applySnapshot(next);
      setSuccessMessage(`已导入 ${result.skill.name}。`);
      return true;
    } catch (cause) {
      if (importTokenRef.current === token && serviceEpochRef.current === serviceEpoch) {
        importRetryPathRef.current = sourcePath;
        setImportError(String(cause));
        setImportRetryAvailable(true);
      }
      return false;
    } finally {
      if (importTokenRef.current === token) {
        importTokenRef.current = null;
        setImportPending(false);
      }
    }
  }, [applySnapshot, controller, refresh]);

  const importFromDirectory = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current
      || directoryTokenRef.current
      || importTokenRef.current
      || snapshotRef.current === null) return false;
    const token = Symbol('skill-directory');
    const serviceEpoch = serviceEpochRef.current;
    directoryTokenRef.current = token;
    setDirectorySelecting(true);
    setImportError(null);
    setImportRetryAvailable(false);
    importRetryPathRef.current = null;
    try {
      const sourcePath = await directoryPort.pickDirectory('导入 Skill 目录');
      if (directoryTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || !activeRef.current
        || sourcePath === null) return false;
      return await runImport(sourcePath);
    } catch {
      if (directoryTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && activeRef.current) {
        setImportError('无法选择 Skill 目录。');
      }
      return false;
    } finally {
      if (directoryTokenRef.current === token) {
        directoryTokenRef.current = null;
        setDirectorySelecting(false);
      }
    }
  }, [directoryPort, runImport]);

  const retryImport = useCallback((): Promise<boolean> => {
    const sourcePath = importRetryPathRef.current;
    return sourcePath ? runImport(sourcePath) : Promise.resolve(false);
  }, [runImport]);

  const clearImportError = useCallback(() => {
    importRetryPathRef.current = null;
    setImportError(null);
    setImportRetryAvailable(false);
  }, []);

  const selectSkill = useCallback((skillId: string) => {
    if (!snapshotRef.current?.skills.some((skill) => skill.id === skillId)) return;
    if (selectedSkillIdRef.current === skillId) return;
    previewTokenRef.current = null;
    previewDataRef.current = null;
    setPreview(createEmptySkillLibraryPreviewState());
    selectionEpochRef.current += 1;
    selectedSkillIdRef.current = skillId;
    setSelectedSkillId(skillId);
  }, []);

  const clearFilters = useCallback(() => {
    setQuery('');
    setSourceFilter('all');
    setEnablementFilter('all');
    setHealthFilter('all');
  }, []);

  useEffect(() => {
    serviceEpochRef.current += 1;
    externalRefreshVersionRef.current = externalRefreshVersion;
    controller.cancelAll();
    loadTokenRef.current = null;
    previewTokenRef.current = null;
    directoryTokenRef.current = null;
    importTokenRef.current = null;
    targetTokensRef.current.clear();
    retryActionsRef.current.clear();
    importRetryPathRef.current = null;
    snapshotRef.current = null;
    selectedSkillIdRef.current = null;
    selectionEpochRef.current += 1;
    previewDataRef.current = null;
    setSnapshot(null);
    setSelectedSkillId(null);
    setQuery('');
    setSourceFilter('all');
    setEnablementFilter('all');
    setHealthFilter('all');
    setLoading(false);
    setLoadError(null);
    setShowingRetainedData(false);
    setTargetOperations({});
    setPreview(createEmptySkillLibraryPreviewState());
    setDirectorySelecting(false);
    setImportPending(false);
    setImportError(null);
    setImportRetryAvailable(false);
    setSuccessMessage(null);
    return () => controller.cancelAll();
  }, [controller, service]);

  useEffect(() => {
    if (!active) {
      controller.cancelReads();
      loadTokenRef.current = null;
      previewTokenRef.current = null;
      directoryTokenRef.current = null;
      setLoading(false);
      setDirectorySelecting(false);
      setPreview((current) => ({ ...current, loading: false }));
      return;
    }
    void refresh();
    return () => {
      controller.cancelReads();
      loadTokenRef.current = null;
      previewTokenRef.current = null;
      directoryTokenRef.current = null;
    };
  }, [active, controller, refresh]);

  useEffect(() => {
    if (externalRefreshVersionRef.current === externalRefreshVersion) return;
    externalRefreshVersionRef.current = externalRefreshVersion;
    if (active) void refresh();
  }, [active, externalRefreshVersion, refresh]);

  const selectedSkill = useMemo(
    () => snapshot?.skills.find((skill) => skill.id === selectedSkillId) ?? null,
    [selectedSkillId, snapshot],
  );
  const selectedSkillRevision = selectedSkill?.revision ?? null;

  useEffect(() => {
    if (!active || !selectedSkillId || selectedSkillRevision === null) {
      if (!selectedSkillId) {
        previewDataRef.current = null;
        setPreview(createEmptySkillLibraryPreviewState());
      }
      return;
    }
    const currentSkill = snapshotRef.current?.skills.find((skill) => (
      skill.id === selectedSkillId && skill.revision === selectedSkillRevision
    ));
    if (currentSkill) void loadPreview(currentSkill);
  }, [active, loadPreview, selectedSkillId, selectedSkillRevision]);

  const visibleSkills = useMemo(() => snapshot?.skills.filter((skill) => (
    skillLibraryItemMatchesFilters(skill, query, sourceFilter, enablementFilter, healthFilter)
  )) ?? [], [enablementFilter, healthFilter, query, snapshot, sourceFilter]);

  const retryPreview = useCallback(
    (): Promise<boolean> => selectedSkill ? loadPreview(selectedSkill) : Promise.resolve(false),
    [loadPreview, selectedSkill],
  );

  return createSkillLibraryState(
    snapshot,
    visibleSkills,
    selectedSkillId,
    selectedSkill,
    query,
    sourceFilter,
    enablementFilter,
    healthFilter,
    loading,
    loadError,
    showingRetainedData,
    targetOperations,
    preview,
    directorySelecting,
    importPending,
    importError,
    importRetryAvailable,
    successMessage,
    setQuery,
    setSourceFilter,
    setEnablementFilter,
    setHealthFilter,
    clearFilters,
    selectSkill,
    refresh,
    setEnablement,
    retryEnablement,
    retryPreview,
    importFromDirectory,
    retryImport,
    clearImportError,
  );
}
