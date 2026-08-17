import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  skillLibraryItemMatchesFilters,
  skillLibrarySurfaceCapabilities,
} from '../../domain/skillLibrary';
import type {
  SkillValidationReport,
  SkillPackageArtifact,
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
  const [createPending, setCreatePending] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createRetryAvailable, setCreateRetryAvailable] = useState(false);
  const [validationReports, setValidationReports] = useState<Record<string, SkillValidationReport>>({});
  const [packageArtifacts, setPackageArtifacts] = useState<Record<string, SkillPackageArtifact>>({});
  const [libraryMutationVersion, setLibraryMutationVersion] = useState(0);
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
      setValidationReports((current) => Object.fromEntries(
        Object.entries(current).filter(([skillId, report]) => {
          const skill = next.skills.find((candidate) => candidate.id === skillId);
          return skill?.revision === report.skillRevision;
        }),
      ));
      setPackageArtifacts((current) => Object.fromEntries(
        Object.entries(current).filter(([skillId, artifact]) => {
          const skill = next.skills.find((candidate) => candidate.id === skillId);
          return skill?.revision === artifact.skillRevision;
        }),
      ));
    } else {
      setTargetOperations({});
      setValidationReports({});
      setPackageArtifacts({});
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
    } catch {
      if (loadTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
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
      setSuccessMessage(t(action === 'enable' ? 'skills.feedback.enabled' : 'skills.feedback.disabled'));
      return true;
    } catch {
      if (targetTokensRef.current.get(skillId) === token
        && serviceEpochRef.current === serviceEpoch) {
        retryActionsRef.current.set(skillId, action);
        updateTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, action, t('skills.error.enablement'), true),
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
  }, [applySnapshot, controller, t, updateTargetOperation]);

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
    const serviceEpoch = serviceEpochRef.current;
    createTokenRef.current = token;
    createRetryDraftRef.current = null;
    setCreatePending(true);
    setCreateError(null);
    setCreateRetryAvailable(false);
    setSuccessMessage(null);
    try {
      const result = await controller.createSkill(input);
      if (
        !result
        || createTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
      ) return false;
      const latest = snapshotRef.current;
      if (!latest || latest.catalogRevision !== input.expectedCatalogRevision) {
        if (activeRef.current) void refresh();
        return false;
      }
      const next = mergeSkillLibraryCreateResult(latest, result);
      applySnapshot(next, result.skill.id);
      previewDataRef.current = result.preview;
      setPreview({ data: result.preview, loading: false, error: null, showingRetainedData: false });
      setSuccessMessage(t('skills.feedback.created', { name: result.skill.name }));
      setLibraryMutationVersion((version) => version + 1);
      return true;
    } catch {
      if (createTokenRef.current === token && serviceEpochRef.current === serviceEpoch) {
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
    const skill = current?.skills.find((candidate) => candidate.id === skillId);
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
      updateTargetOperation(skillId, createSkillLibraryTargetOperationState(null, 'validate', t('skills.error.validation'), false));
      return false;
    }
    const token = Symbol('skill-validate');
    const serviceEpoch = serviceEpochRef.current;
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    updateTargetOperation(skillId, createSkillLibraryTargetOperationState('validate', null, null, false));
    setSuccessMessage(null);
    try {
      const result = await controller.validateSkill(input);
      if (
        !result
        || targetTokensRef.current.get(skillId) !== token
        || serviceEpochRef.current !== serviceEpoch
      ) return false;
      const latest = snapshotRef.current;
      if (!latest) return false;
      const next = mergeSkillLibraryValidationResult(latest, result);
      applySnapshot(next);
      setValidationReports((reports) => ({ ...reports, [skillId]: result.report }));
      setPackageArtifacts((artifacts) => {
        const copy = { ...artifacts };
        delete copy[skillId];
        return copy;
      });
      if (selectedSkillIdRef.current === skillId) {
        previewDataRef.current = result.preview;
        setPreview({ data: result.preview, loading: false, error: null, showingRetainedData: false });
      }
      setSuccessMessage(t('skills.feedback.validated', { name: result.skill.name }));
      setLibraryMutationVersion((version) => version + 1);
      updateTargetOperation(skillId, null);
      return true;
    } catch {
      if (targetTokensRef.current.get(skillId) === token && serviceEpochRef.current === serviceEpoch) {
        retryActionsRef.current.set(skillId, 'validate');
        updateTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, 'validate', t('skills.error.validation'), true),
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
  }, [applySnapshot, controller, surfaces.validation, t, updateTargetOperation]);

  const retryValidation = useCallback((skillId: string): Promise<boolean> => (
    retryActionsRef.current.get(skillId) === 'validate'
      ? validateSkill(skillId)
      : Promise.resolve(false)
  ), [validateSkill]);

  const packageSkill = useCallback(async (skillId: string): Promise<boolean> => {
    const current = snapshotRef.current;
    const skill = current?.skills.find((candidate) => candidate.id === skillId);
    const previewForSkill = previewDataRef.current?.skillId === skillId
      && previewDataRef.current.skillRevision === skill?.revision
      ? previewDataRef.current
      : null;
    if (!surfaces.packaging || !activeRef.current || !current || !skill || targetTokensRef.current.has(skillId)) return false;
    if (!previewForSkill) {
      updateTargetOperation(
        skillId,
        createSkillLibraryTargetOperationState(null, 'package', t('skills.error.packagePreviewRequired'), false),
      );
      return false;
    }
    let input;
    try {
      input = createSkillLibraryPackageInput(skill.id, skill.revision, previewForSkill.skillRevision);
    } catch {
      updateTargetOperation(skillId, createSkillLibraryTargetOperationState(null, 'package', t('skills.error.package'), false));
      return false;
    }
    const token = Symbol('skill-package');
    const serviceEpoch = serviceEpochRef.current;
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    updateTargetOperation(skillId, createSkillLibraryTargetOperationState('package', null, null, false));
    setSuccessMessage(null);
    try {
      const artifact = await controller.packageSkill(input);
      if (
        !artifact
        || targetTokensRef.current.get(skillId) !== token
        || serviceEpochRef.current !== serviceEpoch
      ) return false;
      setPackageArtifacts((artifacts) => ({ ...artifacts, [skillId]: artifact }));
      setSuccessMessage(t(
        artifact.format === 'local-skill-directory'
          ? 'skills.feedback.packagedPersisted'
          : 'skills.feedback.packagedMock',
        { name: skill.name },
      ));
      updateTargetOperation(skillId, null);
      return true;
    } catch {
      if (targetTokensRef.current.get(skillId) === token && serviceEpochRef.current === serviceEpoch) {
        retryActionsRef.current.set(skillId, 'package');
        updateTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, 'package', t('skills.error.package'), true),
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
  }, [controller, surfaces.packaging, t, updateTargetOperation]);

  const retryPackage = useCallback((skillId: string): Promise<boolean> => (
    retryActionsRef.current.get(skillId) === 'package'
      ? packageSkill(skillId)
      : Promise.resolve(false)
  ), [packageSkill]);

  const deleteSkill = useCallback(async (skillId: string): Promise<boolean> => {
    const current = snapshotRef.current;
    const skill = current?.skills.find((candidate) => candidate.id === skillId);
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
    const confirmationEpoch = serviceEpochRef.current;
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
      || serviceEpochRef.current !== confirmationEpoch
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
      updateTargetOperation(skillId, createSkillLibraryTargetOperationState(null, 'delete', t('skills.error.delete'), false));
      return false;
    }
    const token = Symbol('skill-delete');
    const serviceEpoch = serviceEpochRef.current;
    deleteTokenRef.current = token;
    targetTokensRef.current.set(skillId, token);
    retryActionsRef.current.delete(skillId);
    updateTargetOperation(skillId, createSkillLibraryTargetOperationState('delete', null, null, false));
    setSuccessMessage(null);
    try {
      const result = await controller.deleteSkill(input);
      if (
        !result
        || deleteTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
      ) return false;
      const latest = snapshotRef.current;
      if (!latest) return false;
      const next = mergeSkillLibraryDeleteResult(latest, result);
      applySnapshot(next);
      setValidationReports((reports) => {
        const copy = { ...reports };
        delete copy[skillId];
        return copy;
      });
      setPackageArtifacts((artifacts) => {
        const copy = { ...artifacts };
        delete copy[skillId];
        return copy;
      });
      setSuccessMessage(t('skills.feedback.deleted', { name: skill.name }));
      setLibraryMutationVersion((version) => version + 1);
      return true;
    } catch {
      if (deleteTokenRef.current === token && serviceEpochRef.current === serviceEpoch) {
        retryActionsRef.current.set(skillId, 'delete');
        updateTargetOperation(
          skillId,
          createSkillLibraryTargetOperationState(null, 'delete', t('skills.error.delete'), true),
        );
      }
      return false;
    } finally {
      if (deleteTokenRef.current === token) {
        deleteTokenRef.current = null;
        if (targetTokensRef.current.get(skillId) === token) targetTokensRef.current.delete(skillId);
        setTargetOperations((currentOperations) => {
          const operation = currentOperations[skillId];
          if (!operation?.pendingAction) return currentOperations;
          const copy = { ...currentOperations };
          delete copy[skillId];
          return copy;
        });
      }
    }
  }, [applySnapshot, confirmPort, controller, surfaces.authoring, t, updateTargetOperation]);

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
    } catch {
      if (previewTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
        && activeRef.current
        && selectedSkillIdRef.current === skill.id) {
        previewDataRef.current = retained;
        setPreview({
          data: retained,
          loading: false,
          error: t('skills.error.preview'),
          showingRetainedData: retained !== null,
        });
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
      setSuccessMessage(t('skills.feedback.imported', { name: result.skill.name }));
      setLibraryMutationVersion((version) => version + 1);
      return true;
    } catch {
      if (importTokenRef.current === token && serviceEpochRef.current === serviceEpoch) {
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
    const serviceEpoch = serviceEpochRef.current;
    directoryTokenRef.current = token;
    setDirectorySelecting(true);
    setImportError(null);
    setImportRetryAvailable(false);
    importRetryPathRef.current = null;
    try {
      const sourcePath = await directoryPort.pickDirectory(t('skills.import.directoryTitle'));
      if (directoryTokenRef.current !== token
        || serviceEpochRef.current !== serviceEpoch
        || !activeRef.current
        || sourcePath === null) return false;
      return await runImport(sourcePath);
    } catch {
      if (directoryTokenRef.current === token
        && serviceEpochRef.current === serviceEpoch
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
    createTokenRef.current = null;
    deleteTokenRef.current = null;
    targetTokensRef.current.clear();
    retryActionsRef.current.clear();
    importRetryPathRef.current = null;
    createRetryDraftRef.current = null;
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
    setCreatePending(false);
    setCreateError(null);
    setCreateRetryAvailable(false);
    setValidationReports({});
    setPackageArtifacts({});
    setLibraryMutationVersion(0);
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

  const visibleSkills = useMemo(() => snapshot?.skills.filter((skill) => (
    skillLibraryItemMatchesFilters(skill, query, sourceFilter, enablementFilter, healthFilter)
  )) ?? [], [enablementFilter, healthFilter, query, snapshot, sourceFilter]);

  const retryPreview = useCallback(
    (): Promise<boolean> => surfaces.preview && selectedSkill
      ? loadPreview(selectedSkill)
      : Promise.resolve(false),
    [loadPreview, selectedSkill, surfaces.preview],
  );

  const selectedValidationReport = selectedSkillId
    ? validationReports[selectedSkillId] ?? null
    : null;
  const selectedPackageArtifact = selectedSkillId
    ? packageArtifacts[selectedSkillId] ?? null
    : null;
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
