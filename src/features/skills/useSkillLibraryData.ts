import { useCallback, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { SkillPackageArtifact, SkillValidationReport } from '../../domain/skillAuthoring';
import { pickRecordEntries, pruneRecordEntriesToSkills, withOptionalRecordEntry, withoutRecordEntry } from '../../shared/skillLibraryData';
import type { SkillLibraryTargetOperationState } from '../../shared/skillLibraryState';

/**
 * Extraction boundary for the E cluster (step 4 of the skill-library state split).
 *
 * The manual's verdict after the `successMessage` reconnaissance: moving a `useState` into a
 * sub-hook is a change of address and line-neutral — what actually shrinks `useSkillLibraryState` is
 * moving the *async flows that write the state* here. So this hook starts deliberately small, holding
 * just the success feedback, with an API that maps 1:1 onto the thirteen write sites it replaces:
 * `clearFeedback()` for the "clear at the start of a flow" sites and `reportSuccess(text)` for the
 * "write the message on success" sites.
 *
 * The external `SkillLibraryState` shape must not change (hard constraint): callers still read
 * `successMessage`, and the state hook still returns it under the same name.
 *
 * Step 2 (this revision): the flow-level APIs for the two revision-keyed caches are added *without
 * changing any call site yet*, so the addition is purely additive and cannot regress behaviour. The
 * eight write sites measured in the manual (L244/L245, L248/L249, L468/L469, L544, L636/L641,
 * L873/L874 of `useSkillLibraryState.ts`) are rewritten onto these APIs one at a time, each followed
 * by `vitest run src/features/skills`.
 */
export interface SkillLibraryDataBinding {
  successMessage: string | null;
  clearFeedback: () => void;
  reportSuccess: (message: string) => void;
  validationReports: Record<string, SkillValidationReport>;
  setValidationReports: Dispatch<SetStateAction<Record<string, SkillValidationReport>>>;
  packageArtifacts: Record<string, SkillPackageArtifact>;
  setPackageArtifacts: Dispatch<SetStateAction<Record<string, SkillPackageArtifact>>>;
  /** Drop cache entries whose skill is gone, keyed on the snapshot's current skill list. */
  pruneTargetEntries: (skills: readonly { id: string; revision: unknown }[]) => void;
  /** Empty both caches (the delete flow and the clear flow). */
  clearTargetEntries: () => void;
  /** Record one validation report for a skill. */
  recordValidation: (skillId: string, report: SkillValidationReport) => void;
  /** Record one package artifact for a skill. */
  recordArtifact: (skillId: string, artifact: SkillPackageArtifact) => void;
  /** Drop one skill's validation report (the delete flow). */
  dropValidation: (skillId: string) => void;
  /** Drop one skill's package artifact (the delete flow, and re-validation). */
  dropArtifact: (skillId: string) => void;
  targetOperations: Record<string, SkillLibraryTargetOperationState>;
  /** Set or clear one skill's in-flight operation marker. */
  setTargetOperation: (skillId: string, next: SkillLibraryTargetOperationState | null) => void;
  /** Drop every skill's operation marker (snapshot reset, delete reset). */
  clearTargetOperations: () => void;
  /** Keep only the markers whose skill is still visible. */
  pruneTargetOperations: (visibleIds: ReadonlySet<string>) => void;
  /** Clear a marker only if it still carries a pending action (the `finally` cleanup). */
  dropTargetOperationIfPending: (skillId: string) => void;
}

export function useSkillLibraryData(): SkillLibraryDataBinding {
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // The two revision-keyed caches. Their pruning logic already lives in shared/skillLibraryData.ts
  // (pruneRecordEntriesToSkills), so only the addresses move here for now; flow-level APIs come when
  // the flows themselves move.
  const [validationReports, setValidationReports] = useState<Record<string, SkillValidationReport>>({});
  const [packageArtifacts, setPackageArtifacts] = useState<Record<string, SkillPackageArtifact>>({});
  const [targetOperations, setTargetOperations] = useState<Record<string, SkillLibraryTargetOperationState>>({});

  // Identities are stable: these sit in the state hook's dependency arrays.
  const clearFeedback = useCallback(() => setSuccessMessage(null), []);
  const reportSuccess = useCallback((message: string) => setSuccessMessage(message), []);

  const pruneTargetEntries = useCallback(
    (skills: readonly { id: string; revision: unknown }[]) => {
      setValidationReports((current) => pruneRecordEntriesToSkills(current, skills));
      setPackageArtifacts((current) => pruneRecordEntriesToSkills(current, skills));
    },
    [],
  );
  const clearTargetEntries = useCallback(() => {
    setValidationReports({});
    setPackageArtifacts({});
  }, []);
  const recordValidation = useCallback((skillId: string, report: SkillValidationReport) => {
    setValidationReports((reports) => ({ ...reports, [skillId]: report }));
  }, []);
  const recordArtifact = useCallback((skillId: string, artifact: SkillPackageArtifact) => {
    setPackageArtifacts((artifacts) => ({ ...artifacts, [skillId]: artifact }));
  }, []);
  const dropValidation = useCallback((skillId: string) => {
    setValidationReports((reports) => {
      const copy = { ...reports };
      delete copy[skillId];
      return copy;
    });
  }, []);
  const dropArtifact = useCallback((skillId: string) => {
    setPackageArtifacts((artifacts) => {
      const copy = { ...artifacts };
      delete copy[skillId];
      return copy;
    });
  }, []);

  const setTargetOperation = useCallback((
    skillId: string,
    next: SkillLibraryTargetOperationState | null,
  ) => {
    setTargetOperations((current) => withOptionalRecordEntry(current, skillId, next));
  }, []);
  const clearTargetOperations = useCallback(() => setTargetOperations({}), []);
  const pruneTargetOperations = useCallback((visibleIds: ReadonlySet<string>) => {
    setTargetOperations((current) => pickRecordEntries(current, ([skillId]) => visibleIds.has(skillId)));
  }, []);
  const dropTargetOperationIfPending = useCallback((skillId: string) => {
    setTargetOperations((current) => {
      const operation = current[skillId];
      if (!operation?.pendingAction) return current;
      return withoutRecordEntry(current, skillId);
    });
  }, []);

  return {
    successMessage,
    clearFeedback,
    reportSuccess,
    validationReports,
    setValidationReports,
    packageArtifacts,
    setPackageArtifacts,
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
  };
}
