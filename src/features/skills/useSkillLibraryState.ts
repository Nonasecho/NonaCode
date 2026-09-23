import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useRequestEpoch } from '../../shared/useRequestEpoch';
import type { SkillLibraryService } from '../../contracts/SkillLibraryService';
import type { ConfirmPort, DirectoryPort } from '../../contracts/PlatformPort';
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
  skillLibrarySurfaceCapabilities,
} from '../../domain/skillLibrary';
import type {
} from '../../domain/skillAuthoring';
import {
  createSkillLibraryCreateInput,
  createSkillLibraryDeleteInput,
  createSkillLibraryPackageInput,
  createSkillLibraryValidationInput,
  mergeSkillLibraryCreateResult,
  mergeSkillLibraryDeleteResult,
  mergeSkillLibraryValidationResult,
} from '../../domain/skillAuthoring';
import {
  createEmptySkillLibraryPreviewState,
  createSkillLibraryState,
  createSkillLibraryTargetOperationState,
  type SkillLibraryCreateDraft,
  type SkillLibraryPreviewState,
  type SkillLibraryState,
  type SkillLibraryStateExtras,
  type SkillLibraryTargetAction,
  type SkillLibraryTargetOperationState,
} from '../../shared/skillLibraryState';
import { SkillLibraryController } from './SkillLibraryController';
import {
  createSkillLibrarySelectionState,
  skillLibrarySelectionActions,
  skillLibrarySelectionReducer,
} from '../../shared/skillLibrarySelection';
import {
  createSkillLibraryLoadingState,
  skillLibraryLoadingActions,
  skillLibraryLoadingReducer,
} from '../../shared/skillLibraryLoading';
import {
  createSkillLibraryImportState,
  skillLibraryImportActions,
  skillLibraryImportReducer,
} from '../../shared/skillLibraryImport';
import {
  createSkillLibraryCreateState,
  skillLibraryCreateActions,
  skillLibraryCreateReducer,
} from '../../shared/skillLibraryCreate';
import {
  bumpMutationVersion,
  createFailedPreviewState,
  createLoadedPreviewState,
  createLoadingPreviewState,
} from '../../shared/skillLibraryData';
import { useSkillLibraryData } from './useSkillLibraryData';
import { selectSkillById, selectTargetEntry, selectVisibleSkills } from './skillLibraryDerived';
import { useI18n } from '../../i18n';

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
  confirmPort?: ConfirmPort,
): SkillLibraryState {
  const { t } = useI18n();
  const controller = useMemo(() => new SkillLibraryController(service), [service]);
  const capabilities = useMemo(() => service.getCapabilities(), [service]);
  const surfaces = useMemo(() => skillLibrarySurfaceCapabilities(capabilities), [capabilities]);
  const [snapshot, setSnapshot] = useState<SkillLibrarySnapshot | null>(null);
  const [selection, dispatchSelection] = useReducer(
    skillLibrarySelectionReducer,
    undefined,
    createSkillLibrarySelectionState,
  );
  const { selectedSkillId, query, sourceFilter, enablementFilter, healthFilter } = selection;
  // The five setters keep their original names and signatures, so every call site, the
  // SkillLibraryState type and the views stay untouched.
  const setSelectedSkillId = useCallback(
    (skillId: string | null) => dispatchSelection(skillLibrarySelectionActions.select(skillId)),
    [],
  );
  const setQuery = useCallback(
    (value: string) => dispatchSelection(skillLibrarySelectionActions.setQuery(value)),
    [],
  );
  const setSourceFilter = useCallback(
    (filter: SkillLibrarySourceFilter) => dispatchSelection(skillLibrarySelectionActions.setSourceFilter(filter)),
    [],
  );
  const setEnablementFilter = useCallback(
    (filter: SkillLibraryEnablementFilter) => dispatchSelection(skillLibrarySelectionActions.setEnablementFilter(filter)),
    [],
  );
  const setHealthFilter = useCallback(
    (filter: SkillLibraryHealthFilter) => dispatchSelection(skillLibrarySelectionActions.setHealthFilter(filter)),
    [],
  );
  const [loadingState, dispatchLoading] = useReducer(
    skillLibraryLoadingReducer,
    undefined,
    createSkillLibraryLoadingState,
  );
  const { loading, loadError, showingRetainedData } = loadingState;
  // Same contract as the state they replace: same names, same signatures, every call site intact.
  const setLoading = useCallback(
    (value: boolean) => dispatchLoading(skillLibraryLoadingActions.setLoading(value)),
    [],
  );
  const setLoadError = useCallback(
    (error: string | null) => dispatchLoading(skillLibraryLoadingActions.setLoadError(error)),
    [],
  );
  const setShowingRetainedData = useCallback(
    (value: boolean) => dispatchLoading(skillLibraryLoadingActions.setShowingRetainedData(value)),
    [],
  );
  const [preview, setPreview] = useState<SkillLibraryPreviewState>(createEmptySkillLibraryPreviewState);
  const [importState, dispatchImport] = useReducer(
    skillLibraryImportReducer,
    undefined,
    createSkillLibraryImportState,
  );
  const { directorySelecting, importPending, importError, importRetryAvailable } = importState;
  // Same contract as the state they replace: same names, same signatures, every call site intact.
  const setDirectorySelecting = useCallback(
    (value: boolean) => dispatchImport(skillLibraryImportActions.setDirectorySelecting(value)),
    [],
  );
  const setImportPending = useCallback(
    (value: boolean) => dispatchImport(skillLibraryImportActions.setImportPending(value)),
    [],
  );
  const setImportError = useCallback(
    (error: string | null) => dispatchImport(skillLibraryImportActions.setImportError(error)),
    [],
  );
  const setImportRetryAvailable = useCallback(
    (value: boolean) => dispatchImport(skillLibraryImportActions.setImportRetryAvailable(value)),
    [],
  );
  const [createState, dispatchCreate] = useReducer(
    skillLibraryCreateReducer,
    undefined,
    createSkillLibraryCreateState,
  );
  const { createPending, createError, createRetryAvailable } = createState;
  // Same contract as the state they replace: same names, same signatures, every call site intact.
  const setCreatePending = useCallback(
    (value: boolean) => dispatchCreate(skillLibraryCreateActions.setCreatePending(value)),
    [],
  );
  const setCreateError = useCallback(
    (error: string | null) => dispatchCreate(skillLibraryCreateActions.setCreateError(error)),
    [],
  );
  const setCreateRetryAvailable = useCallback(
    (value: boolean) => dispatchCreate(skillLibraryCreateActions.setCreateRetryAvailable(value)),
    [],
  );
  const [libraryMutationVersion, setLibraryMutationVersion] = useState(0);
  const {
    successMessage,
    clearFeedback,
    reportSuccess,
    validationReports,
    packageArtifacts,
    pruneTargetEntries,
    clearTargetEntries,
    recordValidation,
    recordArtifact,
    dropValidation,
    dropArtifact,
    targetOperations,
    setTargetOperation,
    clearTargetOperations,
    pruneTargetOperations,
    dropTargetOperationIfPending,
  } = useSkillLibraryData();

  const snapshotRef = useRef<SkillLibrarySnapshot | null>(null);
  const selectedSkillIdRef = useRef<string | null>(null);
  const selectionRequestEpoch = useRequestEpoch();
  const previewDataRef = useRef<SkillLibraryPreview | null>(null);
  const activeRef = useRef(active);
  const serviceRequestEpoch = useRequestEpoch();
  const externalRefreshVersionRef = useRef(externalRefreshVersion);
  const loadTokenRef = useRef<symbol | null>(null);
  const previewTokenRef = useRef<symbol | null>(null);
  const directoryTokenRef = useRef<symbol | null>(null);
  const importTokenRef = useRef<symbol | null>(null);
  const createTokenRef = useRef<symbol | null>(null);
  const deleteTokenRef = useRef<symbol | null>(null);
  const targetTokensRef = useRef(new Map<string, symbol>());
  const retryActionsRef = useRef(new Map<string, SkillLibraryTargetAction>());
  const importRetryPathRef = useRef<string | null>(null);
  const createRetryDraftRef = useRef<SkillLibraryCreateDraft | null>(null);

  activeRef.current = active;

  const applySnapshot = useCallback((next: SkillLibrarySnapshot | null, preferredSkillId?: string) => {
    const previousSelection = selectedSkillIdRef.current;
    snapshotRef.current = next;
    setSnapshot(next);
    const currentId = preferredSkillId ?? previousSelection;
    const nextSelection = currentId && next?.skills.some((skill) => skill.id === currentId)
      ? currentId
      : next?.skills[0]?.id ?? null;
    const nextSelectedRevision = selectSkillById(next, nextSelection)?.revision ?? null;
    const previewOwnershipChanged = previewDataRef.current !== null
      && (previewDataRef.current.skillId !== nextSelection
        || previewDataRef.current.skillRevision !== nextSelectedRevision);
    if (nextSelection !== previousSelection || previewOwnershipChanged) {
      if (nextSelection !== previousSelection) selectionRequestEpoch.invalidate();
      previewTokenRef.current = null;
      previewDataRef.current = null;
      setPreview(createEmptySkillLibraryPreviewState());
    }
    selectedSkillIdRef.current = nextSelection;
    setSelectedSkillId(nextSelection);
    if (next) {
      const visibleIds = new Set(next.skills.map((skill) => skill.id));
      pruneTargetOperations(visibleIds);
      pruneTargetEntries(next.skills);
    } else {
      clearTargetOperations();
      clearTargetEntries();
    }
  }, []);

  const refresh = useCallback(async (): Promise<boolean> => {
    if (!activeRef.current) return false;
    const token = Symbol('skill-library-load');
    const serviceEpoch = serviceRequestEpoch.current();
    loadTokenRef.current = token;
    setLoading(true);
    setLoadError(null);
    setShowingRetainedData(false);
    try {
      const next = await controller.load();
      if (!next
        || loadTokenRef.current !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)
        || !activeRef.current) return false;
      applySnapshot(next);
      return true;
    } catch {
      if (loadTokenRef.current === token
        && serviceRequestEpoch.isCurrent(serviceEpoch)
        && activeRef.current) {
        setLoadError(t('skills.error.load'));
        setShowingRetainedData(snapshotRef.current !== null);
      }
      return false;
    } finally {
      if (loadTokenRef.current === token) {
        loadTokenRef.current = null;
        setLoading(false);
      }
    }
  }, [applySnapshot, controller, t]);

  const setEnablement = useCallback(async (
    skillId: string,
    action: SkillLibraryEnablementAction,
  ): Promise<boolean> => {
    const current = snapshotRef.current;
    const skill = selectSkillById(current, skillId);
    if (!activeRef.current
      || !current
      || !skill
      || targetTokensRef.current.has(skillId)
      || skill.enablementPolicy === 'always-on'
      || (action === 'enable' && (skill.enabled || skill.health === 'invalid'))
      || (action === 'disable' && !skill.enabled)) return false;
    const input = createSkillLibraryEnablementInput(action, skillId, skill.revision);
    const token = Symbol(`skill-${action}`);
    const serviceEpoch = serviceRequestEpoch.current();
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    setTargetOperation(
      skillId,
      createSkillLibraryTargetOperationState(action, null, null, false),
    );
    clearFeedback();
    try {
      const result = await controller.setEnablement(input);
      if (!result
        || targetTokensRef.current.get(skillId) !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)) return false;
      const latest = snapshotRef.current;
      if (!latest) return false;
      applySnapshot(mergeSkillLibraryEnablementResult(latest, result));
      setTargetOperation(skillId, null);
      reportSuccess(t(action === 'enable' ? 'skills.feedback.enabled' : 'skills.feedback.disabled'));
      return true;
    } catch {
      if (targetTokensRef.current.get(skillId) === token
        && serviceRequestEpoch.isCurrent(serviceEpoch)) {
        retryActionsRef.current.set(skillId, action);
        setTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, action, t('skills.error.enablement'), true),
        );
      }
      return false;
    } finally {
      if (targetTokensRef.current.get(skillId) === token) {
        targetTokensRef.current.delete(skillId);
        dropTargetOperationIfPending(skillId);
      }
    }
  }, [applySnapshot, controller, t, setTargetOperation]);

  const retryEnablement = useCallback((skillId: string): Promise<boolean> => {
    const action = retryActionsRef.current.get(skillId);
    return action === 'enable' || action === 'disable'
      ? setEnablement(skillId, action)
      : Promise.resolve(false);
  }, [setEnablement]);

  const createSkill = useCallback(async (draft: SkillLibraryCreateDraft): Promise<boolean> => {
    const current = snapshotRef.current;
    if (
      !surfaces.authoring
      || !activeRef.current
      || !current
      || createTokenRef.current
      || deleteTokenRef.current
      || importTokenRef.current
    ) return false;
    let input;
    try {
      input = createSkillLibraryCreateInput({
        ...draft,
        tags: [...draft.tags],
        expectedCatalogRevision: current.catalogRevision,
      });
    } catch {
      setCreateError(t('skills.error.create'));
      setCreateRetryAvailable(false);
      return false;
    }
    const token = Symbol('skill-create');
    const serviceEpoch = serviceRequestEpoch.current();
    createTokenRef.current = token;
    createRetryDraftRef.current = null;
    setCreatePending(true);
    setCreateError(null);
    setCreateRetryAvailable(false);
    clearFeedback();
    try {
      const result = await controller.createSkill(input);
      if (
        !result
        || createTokenRef.current !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)
      ) return false;
      const latest = snapshotRef.current;
      if (!latest || latest.catalogRevision !== input.expectedCatalogRevision) {
        if (activeRef.current) void refresh();
        return false;
      }
      const next = mergeSkillLibraryCreateResult(latest, result);
      applySnapshot(next, result.skill.id);
      previewDataRef.current = result.preview;
      setPreview(createLoadedPreviewState(result.preview));
      reportSuccess(t('skills.feedback.created', { name: result.skill.name }));
      setLibraryMutationVersion(bumpMutationVersion);
      return true;
    } catch {
      if (createTokenRef.current === token && serviceRequestEpoch.isCurrent(serviceEpoch)) {
        createRetryDraftRef.current = { ...draft, tags: [...draft.tags] };
        setCreateError(t('skills.error.create'));
        setCreateRetryAvailable(true);
      }
      return false;
    } finally {
      if (createTokenRef.current === token) {
        createTokenRef.current = null;
        setCreatePending(false);
      }
    }
  }, [applySnapshot, controller, refresh, surfaces.authoring, t]);

  const retryCreate = useCallback(
    (): Promise<boolean> => createRetryDraftRef.current
      ? createSkill(createRetryDraftRef.current)
      : Promise.resolve(false),
    [createSkill],
  );

  const clearCreateError = useCallback(() => {
    createRetryDraftRef.current = null;
    setCreateError(null);
    setCreateRetryAvailable(false);
  }, []);

  const validateSkill = useCallback(async (skillId: string): Promise<boolean> => {
    const current = snapshotRef.current;
    const skill = selectSkillById(current, skillId);
    if (
      !surfaces.validation
      || !activeRef.current
      || !current
      || !skill
      || targetTokensRef.current.has(skillId)
    ) return false;
    let input;
    try {
      input = createSkillLibraryValidationInput(skill.id, skill.revision);
    } catch {
      setTargetOperation(skillId, createSkillLibraryTargetOperationState(null, 'validate', t('skills.error.validation'), false));
      return false;
    }
    const token = Symbol('skill-validate');
    const serviceEpoch = serviceRequestEpoch.current();
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    setTargetOperation(skillId, createSkillLibraryTargetOperationState('validate', null, null, false));
    clearFeedback();
    try {
      const result = await controller.validateSkill(input);
      if (
        !result
        || targetTokensRef.current.get(skillId) !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)
      ) return false;
      const latest = snapshotRef.current;
      if (!latest) return false;
      const next = mergeSkillLibraryValidationResult(latest, result);
      applySnapshot(next);
      recordValidation(skillId, result.report);
      dropArtifact(skillId);
      if (selectedSkillIdRef.current === skillId) {
        previewDataRef.current = result.preview;
        setPreview(createLoadedPreviewState(result.preview));
      }
      reportSuccess(t('skills.feedback.validated', { name: result.skill.name }));
      setLibraryMutationVersion(bumpMutationVersion);
      setTargetOperation(skillId, null);
      return true;
    } catch {
      if (targetTokensRef.current.get(skillId) === token && serviceRequestEpoch.isCurrent(serviceEpoch)) {
        retryActionsRef.current.set(skillId, 'validate');
        setTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, 'validate', t('skills.error.validation'), true),
        );
      }
      return false;
    } finally {
      if (targetTokensRef.current.get(skillId) === token) {
        targetTokensRef.current.delete(skillId);
        dropTargetOperationIfPending(skillId);
      }
    }
  }, [applySnapshot, controller, surfaces.validation, t, setTargetOperation]);

  const retryValidation = useCallback((skillId: string): Promise<boolean> => (
    retryActionsRef.current.get(skillId) === 'validate'
      ? validateSkill(skillId)
      : Promise.resolve(false)
  ), [validateSkill]);

  const packageSkill = useCallback(async (skillId: string): Promise<boolean> => {
    const current = snapshotRef.current;
    const skill = selectSkillById(current, skillId);
    const previewForSkill = previewDataRef.current?.skillId === skillId
      && previewDataRef.current.skillRevision === skill?.revision
      ? previewDataRef.current
      : null;
    if (!surfaces.packaging || !activeRef.current || !current || !skill || targetTokensRef.current.has(skillId)) return false;
    if (!previewForSkill) {
      setTargetOperation(
        skillId,
        createSkillLibraryTargetOperationState(null, 'package', t('skills.error.packagePreviewRequired'), false),
      );
      return false;
    }
    let input;
    try {
      input = createSkillLibraryPackageInput(skill.id, skill.revision, previewForSkill.skillRevision);
    } catch {
      setTargetOperation(skillId, createSkillLibraryTargetOperationState(null, 'package', t('skills.error.package'), false));
      return false;
    }
    const token = Symbol('skill-package');
    const serviceEpoch = serviceRequestEpoch.current();
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    setTargetOperation(skillId, createSkillLibraryTargetOperationState('package', null, null, false));
    clearFeedback();
    try {
      const artifact = await controller.packageSkill(input);
      if (
        !artifact
        || targetTokensRef.current.get(skillId) !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)
      ) return false;
      recordArtifact(skillId, artifact);
      reportSuccess(t(
        artifact.format === 'local-skill-directory'
          ? 'skills.feedback.packagedPersisted'
          : 'skills.feedback.packagedMock',
        { name: skill.name },
      ));
      setTargetOperation(skillId, null);
      return true;
    } catch {
      if (targetTokensRef.current.get(skillId) === token && serviceRequestEpoch.isCurrent(serviceEpoch)) {
        retryActionsRef.current.set(skillId, 'package');
        setTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, 'package', t('skills.error.package'), true),
        );
      }
      return false;
    } finally {
      if (targetTokensRef.current.get(skillId) === token) {
        targetTokensRef.current.delete(skillId);
        dropTargetOperationIfPending(skillId);
      }
    }
  }, [controller, surfaces.packaging, t, setTargetOperation]);

  const retryPackage = useCallback((skillId: string): Promise<boolean> => (
    retryActionsRef.current.get(skillId) === 'package'
      ? packageSkill(skillId)
      : Promise.resolve(false)
  ), [packageSkill]);

  const deleteSkill = useCallback(async (skillId: string): Promise<boolean> => {
    const current = snapshotRef.current;
    const skill = selectSkillById(current, skillId);
    if (
      !surfaces.authoring
      || !activeRef.current
      || !current
      || !skill
      || createTokenRef.current
      || deleteTokenRef.current
      || importTokenRef.current
      || targetTokensRef.current.has(skillId)
    ) return false;
    const confirmationEpoch = serviceRequestEpoch.current();
    let confirmation = false;
    try {
      confirmation = confirmPort
        ? await confirmPort.confirm(t('skills.delete.confirm', { name: skill.name }))
        : false;
    } catch {
      return false;
    }
    if (
      !confirmation
      || !serviceRequestEpoch.isCurrent(confirmationEpoch)
      || snapshotRef.current?.catalogRevision !== current.catalogRevision
      || createTokenRef.current
      || deleteTokenRef.current
      || importTokenRef.current
      || targetTokensRef.current.has(skillId)
    ) return false;
    let input;
    try {
      input = createSkillLibraryDeleteInput(skill.id, current.catalogRevision, skill.revision);
    } catch {
      setTargetOperation(skillId, createSkillLibraryTargetOperationState(null, 'delete', t('skills.error.delete'), false));
      return false;
    }
    const token = Symbol('skill-delete');
    const serviceEpoch = serviceRequestEpoch.current();
    deleteTokenRef.current = token;
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    setTargetOperation(skillId, createSkillLibraryTargetOperationState('delete', null, null, false));
    clearFeedback();
    try {
      const result = await controller.deleteSkill(input);
      if (
        !result
        || deleteTokenRef.current !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)
      ) return false;
      const latest = snapshotRef.current;
      if (!latest) return false;
      const next = mergeSkillLibraryDeleteResult(latest, result);
      applySnapshot(next);
      dropValidation(skillId);
      dropArtifact(skillId);
      reportSuccess(t('skills.feedback.deleted', { name: skill.name }));
      setLibraryMutationVersion(bumpMutationVersion);
      return true;
    } catch {
      if (deleteTokenRef.current === token && serviceRequestEpoch.isCurrent(serviceEpoch)) {
        retryActionsRef.current.set(skillId, 'delete');
        setTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, 'delete', t('skills.error.delete'), true),
        );
      }
      return false;
    } finally {
      if (deleteTokenRef.current === token) {
        deleteTokenRef.current = null;
        if (targetTokensRef.current.get(skillId) === token) targetTokensRef.current.delete(skillId);
        dropTargetOperationIfPending(skillId);
      }
    }
  }, [applySnapshot, confirmPort, controller, surfaces.authoring, t, setTargetOperation]);

  const retryDelete = useCallback((skillId: string): Promise<boolean> => (
    retryActionsRef.current.get(skillId) === 'delete'
      ? deleteSkill(skillId)
      : Promise.resolve(false)
  ), [deleteSkill]);

  const loadPreview = useCallback(async (skill: SkillLibraryItem): Promise<boolean> => {
    if (!surfaces.preview || !activeRef.current || selectedSkillIdRef.current !== skill.id) return false;
    const retained = previewDataRef.current?.skillId === skill.id
      && previewDataRef.current.skillRevision === skill.revision
      ? previewDataRef.current
      : null;
    const input = createSkillLibraryPreviewInput(skill.id, skill.revision);
    const token = Symbol('skill-preview');
    const serviceEpoch = serviceRequestEpoch.current();
    previewTokenRef.current = token;
    setPreview(createLoadingPreviewState(retained));
    try {
      const result = await controller.loadPreview(input);
      if (!result
        || previewTokenRef.current !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)
        || !activeRef.current
        || selectedSkillIdRef.current !== skill.id) return false;
      const currentSkill = selectSkillById(snapshotRef.current, skill.id);
      if (!currentSkill || currentSkill.revision !== input.expectedSkillRevision) return false;
      if (result.name !== currentSkill.name
        || result.description !== currentSkill.description
        || result.version !== currentSkill.version) {
        throw new Error('Skill preview metadata does not match the selected Skill');
      }
      previewDataRef.current = result;
      setPreview(createLoadedPreviewState(result));
      return true;
    } catch {
      if (previewTokenRef.current === token
        && serviceRequestEpoch.isCurrent(serviceEpoch)
        && activeRef.current
        && selectedSkillIdRef.current === skill.id) {
        previewDataRef.current = retained;
        setPreview(createFailedPreviewState(retained, t('skills.error.preview')));
      }
      return false;
    } finally {
      if (previewTokenRef.current === token) previewTokenRef.current = null;
    }
  }, [controller, surfaces.preview, t]);

  const runImport = useCallback(async (sourcePath: string): Promise<boolean> => {
    const current = snapshotRef.current;
    if (!surfaces.import
      || !current
      || importTokenRef.current
      || createTokenRef.current
      || deleteTokenRef.current) return false;
    const selectionAtStart = selectedSkillIdRef.current;
    const selectionEpochAtStart = selectionRequestEpoch.current();
    const input = createSkillLibraryImportInput(sourcePath, current.catalogRevision);
    const token = Symbol('skill-import');
    const serviceEpoch = serviceRequestEpoch.current();
    importTokenRef.current = token;
    importRetryPathRef.current = null;
    setImportPending(true);
    setImportError(null);
    setImportRetryAvailable(false);
    clearFeedback();
    try {
      const result = await controller.importSkill(input);
      if (!result
        || importTokenRef.current !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)) return false;
      const latest = snapshotRef.current;
      if (!latest || latest.catalogRevision !== input.expectedCatalogRevision) {
        if (activeRef.current) void refresh();
        return false;
      }
      const next = mergeSkillLibraryImportResult(latest, result);
      if (selectedSkillIdRef.current === selectionAtStart
        && selectionRequestEpoch.isCurrent(selectionEpochAtStart)) {
        applySnapshot(next, result.skill.id);
      }
      else applySnapshot(next);
      reportSuccess(t('skills.feedback.imported', { name: result.skill.name }));
      setLibraryMutationVersion(bumpMutationVersion);
      return true;
    } catch {
      if (importTokenRef.current === token && serviceRequestEpoch.isCurrent(serviceEpoch)) {
        importRetryPathRef.current = sourcePath;
        setImportError(t('skills.error.import'));
        setImportRetryAvailable(true);
      }
      return false;
    } finally {
      if (importTokenRef.current === token) {
        importTokenRef.current = null;
        setImportPending(false);
      }
    }
  }, [applySnapshot, controller, refresh, surfaces.import, t]);

  const importFromDirectory = useCallback(async (): Promise<boolean> => {
    if (!surfaces.import
      || !activeRef.current
      || directoryTokenRef.current
      || importTokenRef.current
      || createTokenRef.current
      || deleteTokenRef.current
      || snapshotRef.current === null) return false;
    const token = Symbol('skill-directory');
    const serviceEpoch = serviceRequestEpoch.current();
    directoryTokenRef.current = token;
    setDirectorySelecting(true);
    setImportError(null);
    setImportRetryAvailable(false);
    importRetryPathRef.current = null;
    try {
      const sourcePath = await directoryPort.pickDirectory(t('skills.import.directoryTitle'));
      if (directoryTokenRef.current !== token
        || !serviceRequestEpoch.isCurrent(serviceEpoch)
        || !activeRef.current
        || sourcePath === null) return false;
      return await runImport(sourcePath);
    } catch {
      if (directoryTokenRef.current === token
        && serviceRequestEpoch.isCurrent(serviceEpoch)
        && activeRef.current) {
        setImportError(t('skills.error.directory'));
      }
      return false;
    } finally {
      if (directoryTokenRef.current === token) {
        directoryTokenRef.current = null;
        setDirectorySelecting(false);
      }
    }
  }, [directoryPort, runImport, surfaces.import, t]);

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
    selectionRequestEpoch.invalidate();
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
    serviceRequestEpoch.invalidate();
    externalRefreshVersionRef.current = externalRefreshVersion;
    controller.cancelAll();
    loadTokenRef.current = null;
    previewTokenRef.current = null;
    directoryTokenRef.current = null;
    importTokenRef.current = null;
    createTokenRef.current = null;
    deleteTokenRef.current = null;
    targetTokensRef.current.clear();
    retryActionsRef.current.clear();
    importRetryPathRef.current = null;
    createRetryDraftRef.current = null;
    snapshotRef.current = null;
    selectedSkillIdRef.current = null;
    selectionRequestEpoch.invalidate();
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
    clearTargetOperations();
    setPreview(createEmptySkillLibraryPreviewState());
    setDirectorySelecting(false);
    setImportPending(false);
    setImportError(null);
    setImportRetryAvailable(false);
    setCreatePending(false);
    setCreateError(null);
    setCreateRetryAvailable(false);
    clearTargetEntries();
    setLibraryMutationVersion(0);
    clearFeedback();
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
    () => selectSkillById(snapshot, selectedSkillId),
    [selectedSkillId, snapshot],
  );
  const selectedSkillRevision = selectedSkill?.revision ?? null;

  useEffect(() => {
    if (!surfaces.preview || !active || !selectedSkillId || selectedSkillRevision === null) {
      if (!surfaces.preview || !selectedSkillId) {
        previewDataRef.current = null;
        setPreview(createEmptySkillLibraryPreviewState());
      }
      return;
    }
    const currentSkill = snapshotRef.current?.skills.find((skill) => (
      skill.id === selectedSkillId && skill.revision === selectedSkillRevision
    ));
    if (!currentSkill) return;
    if (
      previewDataRef.current?.skillId === currentSkill.id
      && previewDataRef.current.skillRevision === currentSkill.revision
    ) return;
    void loadPreview(currentSkill);
  }, [active, loadPreview, selectedSkillId, selectedSkillRevision, surfaces.preview]);

  const visibleSkills = useMemo(() => selectVisibleSkills(snapshot, {
    query,
    sourceFilter,
    enablementFilter,
    healthFilter,
  }), [enablementFilter, healthFilter, query, snapshot, sourceFilter]);

  const retryPreview = useCallback(
    (): Promise<boolean> => surfaces.preview && selectedSkill
      ? loadPreview(selectedSkill)
      : Promise.resolve(false),
    [loadPreview, selectedSkill, surfaces.preview],
  );

  const selectedValidationReport = selectTargetEntry(validationReports, selectedSkillId);
  const selectedPackageArtifact = selectTargetEntry(packageArtifacts, selectedSkillId);
  const extras: SkillLibraryStateExtras = {
    createPending,
    createError,
    createRetryAvailable,
    validationReports,
    packageArtifacts,
    selectedValidationReport,
    selectedPackageArtifact,
    libraryMutationVersion,
    createSkill,
    retryCreate,
    clearCreateError,
    validateSkill,
    retryValidation,
    packageSkill,
    retryPackage,
    deleteSkill,
    retryDelete,
  };

  return createSkillLibraryState(
    snapshot,
    capabilities,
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
    extras,
  );
}
