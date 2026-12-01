/**
 * Pure, deterministic state machine for tracking real save & persistence status
 * for the top-bar Floppy indicator.
 *
 * Strictly drives two visual states:
 * - Light gray (`isSaveIndicatorDirty(snap) === false`): all persistent data is
 *   confirmed saved in local persistence AND matches the latest saved/restored
 *   checkpoint, with zero pending edits and zero errors.
 * - Dark gray (`isSaveIndicatorDirty(snap) === true`): at least one persistent
 *   modification has not yet been saved cleanly, a save is still in flight, a
 *   save failed, or another edit arrived while a save was running.
 */

export type LocalSaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

export interface LocalSaveSnapshot {
  status: LocalSaveStatus;
  /** Monotonic revision incremented strictly on real persistent data changes */
  dirtyRevision: number;
  /** Highest revision confirmed written to IndexedDB / browser local storage */
  persistedRevision: number;
  /** Highest revision confirmed saved via manual backup OR clean startup/restore */
  savedRevision: number;
  inFlightRevision: number | null;
  /** True whenever the floppy icon must be dark gray */
  hasUnsavedChanges: boolean;
  /** True specifically when local IndexedDB still has unpersisted edits */
  hasUnpersistedLocalChanges: boolean;
  isSaving: boolean;
  lastError: string | null;
}

function deriveSnapshotFlags(
  dirtyRevision: number,
  persistedRevision: number,
  savedRevision: number,
  isSaving: boolean,
  hasError: boolean
): Pick<
  LocalSaveSnapshot,
  'status' | 'hasUnsavedChanges' | 'hasUnpersistedLocalChanges'
> {
  const hasUnpersistedLocalChanges = dirtyRevision > persistedRevision;
  const hasUnsavedChanges =
    hasError || hasUnpersistedLocalChanges || dirtyRevision > savedRevision;
  const status: LocalSaveStatus = hasError
    ? 'error'
    : isSaving
    ? 'saving'
    : hasUnsavedChanges
    ? 'dirty'
    : 'saved';
  return {
    status,
    hasUnsavedChanges,
    hasUnpersistedLocalChanges,
  };
}

export function createInitialSaveSnapshot(): LocalSaveSnapshot {
  return {
    status: 'saved',
    dirtyRevision: 0,
    persistedRevision: 0,
    savedRevision: 0,
    inFlightRevision: null,
    hasUnsavedChanges: false,
    hasUnpersistedLocalChanges: false,
    isSaving: false,
    lastError: null,
  };
}

export function markSaveDirty(prev: LocalSaveSnapshot): LocalSaveSnapshot {
  const dirtyRevision = prev.dirtyRevision + 1;
  const derived = deriveSnapshotFlags(
    dirtyRevision,
    prev.persistedRevision,
    prev.savedRevision,
    prev.isSaving,
    false
  );
  return {
    ...derived,
    dirtyRevision,
    persistedRevision: prev.persistedRevision,
    savedRevision: prev.savedRevision,
    inFlightRevision: prev.inFlightRevision,
    isSaving: prev.isSaving,
    lastError: null,
  };
}

export function markSaveStarted(prev: LocalSaveSnapshot): LocalSaveSnapshot {
  const targetRevision = prev.dirtyRevision;
  const derived = deriveSnapshotFlags(
    prev.dirtyRevision,
    prev.persistedRevision,
    prev.savedRevision,
    true,
    false
  );
  return {
    ...derived,
    dirtyRevision: prev.dirtyRevision,
    persistedRevision: prev.persistedRevision,
    savedRevision: prev.savedRevision,
    inFlightRevision: targetRevision,
    isSaving: true,
    lastError: null,
  };
}

/**
 * Records successful local IndexedDB / browser persistence for `writtenRevision`.
 * Does NOT clear the manual-save dirty indicator unless `alsoMarkCleanCheckpoint`
 * is explicitly true (used only after a restored full backup finishes persisting).
 */
export function markLocalPersistSucceeded(
  prev: LocalSaveSnapshot,
  writtenRevision: number,
  options?: { alsoMarkCleanCheckpoint?: boolean }
): LocalSaveSnapshot {
  const persistedRevision = Math.max(prev.persistedRevision, writtenRevision);
  const savedRevision = options?.alsoMarkCleanCheckpoint
    ? Math.max(prev.savedRevision, writtenRevision)
    : prev.savedRevision;
  const derived = deriveSnapshotFlags(
    prev.dirtyRevision,
    persistedRevision,
    savedRevision,
    false,
    false
  );
  return {
    ...derived,
    dirtyRevision: prev.dirtyRevision,
    persistedRevision,
    savedRevision,
    inFlightRevision: null,
    isSaving: false,
    lastError: null,
  };
}

/**
 * Records successful completion of a manual save (Floppy backup or full backup
 * export) for `savedUpToRevision`. Only clears the floppy indicator to light
 * gray when BOTH local persistence AND manual save cover `dirtyRevision` and
 * no error is active.
 */
export function markManualSaveSucceeded(
  prev: LocalSaveSnapshot,
  savedUpToRevision: number
): LocalSaveSnapshot {
  const savedRevision = Math.max(prev.savedRevision, savedUpToRevision);
  const hasLocalError = prev.status === 'error';
  const derived = deriveSnapshotFlags(
    prev.dirtyRevision,
    prev.persistedRevision,
    savedRevision,
    prev.isSaving,
    hasLocalError
  );
  return {
    ...derived,
    dirtyRevision: prev.dirtyRevision,
    persistedRevision: prev.persistedRevision,
    savedRevision,
    inFlightRevision: prev.inFlightRevision,
    isSaving: prev.isSaving,
    lastError: hasLocalError ? prev.lastError : null,
  };
}

/**
 * Backwards-compatible helper marking both persistence and checkpoint clean
 * for `writtenRevision`.
 */
export function markSaveSucceeded(
  prev: LocalSaveSnapshot,
  writtenRevision: number
): LocalSaveSnapshot {
  return markLocalPersistSucceeded(prev, writtenRevision, {
    alsoMarkCleanCheckpoint: true,
  });
}

export function markSaveFailed(
  prev: LocalSaveSnapshot,
  errorMessage: string
): LocalSaveSnapshot {
  const derived = deriveSnapshotFlags(
    prev.dirtyRevision,
    prev.persistedRevision,
    prev.savedRevision,
    false,
    true
  );
  return {
    ...derived,
    dirtyRevision: prev.dirtyRevision,
    persistedRevision: prev.persistedRevision,
    savedRevision: prev.savedRevision,
    inFlightRevision: null,
    isSaving: false,
    lastError: errorMessage,
  };
}

/**
 * True whenever the floppy icon must be dark gray (unsaved changes, save in
 * progress, or failed save). False only when every persistent change has been
 * cleanly saved.
 */
export function isSaveIndicatorDirty(snapshot: LocalSaveSnapshot): boolean {
  return snapshot.status !== 'saved' || snapshot.hasUnsavedChanges;
}

export const isSaveIndicatorColored = isSaveIndicatorDirty;
