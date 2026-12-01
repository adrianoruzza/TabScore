/**
 * Pure, deterministic state machine for tracking real local persistence status.
 *
 * Guarantees:
 * - Starts clean (`saved`) after initial hydration / UI session restore.
 * - Immediately transitions to `dirty` when any persistent school data changes.
 * - Stays colored (`dirty` or `saving`) if a new edit arrives while a previous
 *   save is still in flight, until the write covering the latest revision succeeds.
 * - On persistence failure, stays colored (`error`) and never advances
 *   `persistedRevision`, allowing clean manual or automatic retry.
 */

export type LocalSaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

export interface LocalSaveSnapshot {
  status: LocalSaveStatus;
  dirtyRevision: number;
  persistedRevision: number;
  inFlightRevision: number | null;
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  lastError: string | null;
}

export function createInitialSaveSnapshot(): LocalSaveSnapshot {
  return {
    status: 'saved',
    dirtyRevision: 0,
    persistedRevision: 0,
    inFlightRevision: null,
    hasUnsavedChanges: false,
    isSaving: false,
    lastError: null,
  };
}

export function markSaveDirty(prev: LocalSaveSnapshot): LocalSaveSnapshot {
  const dirtyRevision = prev.dirtyRevision + 1;
  return {
    status: prev.isSaving ? 'saving' : 'dirty',
    dirtyRevision,
    persistedRevision: prev.persistedRevision,
    inFlightRevision: prev.inFlightRevision,
    hasUnsavedChanges: true,
    isSaving: prev.isSaving,
    lastError: null,
  };
}

export function markSaveStarted(prev: LocalSaveSnapshot): LocalSaveSnapshot {
  const targetRevision = prev.dirtyRevision;
  return {
    status: 'saving',
    dirtyRevision: prev.dirtyRevision,
    persistedRevision: prev.persistedRevision,
    inFlightRevision: targetRevision,
    hasUnsavedChanges: prev.dirtyRevision > prev.persistedRevision,
    isSaving: true,
    lastError: null,
  };
}

export function markSaveSucceeded(
  prev: LocalSaveSnapshot,
  writtenRevision: number
): LocalSaveSnapshot {
  const persistedRevision = Math.max(prev.persistedRevision, writtenRevision);
  const hasUnsavedChanges = prev.dirtyRevision > persistedRevision;
  return {
    status: hasUnsavedChanges ? 'dirty' : 'saved',
    dirtyRevision: prev.dirtyRevision,
    persistedRevision,
    inFlightRevision: null,
    hasUnsavedChanges,
    isSaving: false,
    lastError: null,
  };
}

export function markSaveFailed(
  prev: LocalSaveSnapshot,
  errorMessage: string
): LocalSaveSnapshot {
  const hasUnsavedChanges = prev.dirtyRevision > prev.persistedRevision;
  return {
    status: 'error',
    dirtyRevision: prev.dirtyRevision,
    persistedRevision: prev.persistedRevision,
    inFlightRevision: null,
    hasUnsavedChanges: hasUnsavedChanges || true,
    isSaving: false,
    lastError: errorMessage,
  };
}

/**
 * Helper for UI: true whenever the floppy disk icon must be colored
 * (pending edits, in-flight save, or failed save).
 */
export function isSaveIndicatorColored(snapshot: LocalSaveSnapshot): boolean {
  return snapshot.status !== 'saved' || snapshot.hasUnsavedChanges;
}
