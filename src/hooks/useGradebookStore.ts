import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuditCategory,
  AuditLogEntry,
  ClassData,
  ClassSettings,
  FolderDelivery,
  FolderDeliveryStatus,
  FolderStudentRecord,
  FullBackupArchive,
  GradebookStoreState,
  Plate,
  PlateEvaluation,
  PlateStatus,
  SingleClassArchive,
  Student,
  StudentSupportTag,
} from '../types/gradebook';
import {
  computeLiveFolderEvaluation,
  EMPTY_EVALUATION,
  EMPTY_FOLDER_RECORD,
  formatGradeLabel,
  formatPlateInterval,
  shiftPlateTitle,
  sortPlates,
} from '../utils/calculations';
import { computeNextCellEvaluation } from '../utils/gradeScale';
import { pickNextDistinctClassColorId } from '../utils/classColors';
import {
  flushArchiveEmergencySync,
  hydrateLocalArchive,
  isIndexedDbAvailable,
  persistArchiveLocally,
  requestPersistentStorageBestEffort,
  type PersistenceEngine,
} from '../utils/localDatabase';
import {
  buildStudentDedupeKey,
  normalizeNameValue,
  sortStudentsAlphabeticallyIt,
} from '../utils/studentImport';
import {
  createInitialSaveSnapshot,
  isSaveIndicatorDirty,
  markLocalPersistSucceeded,
  markManualSaveSucceeded,
  markSaveDirty,
  markSaveFailed,
  markSaveStarted,
  type LocalSaveSnapshot,
} from '../utils/saveStateTracker';
import {
  createEmptyShellState,
  createId,
  DEFAULT_CLASS_SETTINGS,
  normalizeClassData,
  sortAndNormalizeClasses,
} from '../utils/storage';
import {
  applyStudentTransfer,
  insertStudentRespectingOrder,
  type StudentTransferResult,
} from '../utils/studentTransfer';
import {
  flushUiSessionNow,
  loadUiSession,
  reconcileUiSessionWithClasses,
  replaceUiSession,
  sanitizeUiSession,
  updateUiSession,
  type UiSessionState,
} from '../utils/uiSessionState';

function makeLog(
  classId: string | null,
  className: string,
  category: AuditCategory,
  action: string,
  details: string
): AuditLogEntry {
  return {
    id: createId('log'),
    timestamp: new Date().toISOString(),
    classId,
    className,
    category,
    action,
    details,
  };
}

export type PlateImportMode = 'append' | 'replace';

export interface PlateImportResult {
  ok: boolean;
  importedCount: number;
  skippedCount: number;
  error?: string;
}

export interface HistoryEntry {
  state: GradebookStoreState;
  label: string;
  timestamp: number;
  coalesceKey?: string;
}

export interface StoreHistoryState {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const EMPTY_STORE_HISTORY: StoreHistoryState = {
  past: [],
  future: [],
};

export const MAX_UNDO_HISTORY = 50;
export const UNDO_COALESCE_WINDOW_MS = 1200;

export function pushHistoryEntry(
  history: StoreHistoryState,
  prevState: GradebookStoreState,
  nextState: GradebookStoreState,
  options?: {
    label?: string;
    coalesceKey?: string;
    nowMs?: number;
  }
): StoreHistoryState {
  const nowMs = options?.nowMs ?? Date.now();
  const inferredLabel =
    options?.label ||
    (nextState.auditLog[0] &&
    nextState.auditLog[0].id !== prevState.auditLog[0]?.id
      ? nextState.auditLog[0].action
      : 'Modifica dati');

  const coalesceKey = options?.coalesceKey;
  if (coalesceKey && history.past.length > 0) {
    const top = history.past[history.past.length - 1];
    if (
      top.coalesceKey === coalesceKey &&
      nowMs - top.timestamp <= UNDO_COALESCE_WINDOW_MS
    ) {
      const nextPast = [...history.past];
      nextPast[nextPast.length - 1] = {
        ...top,
        label: inferredLabel,
        timestamp: nowMs,
      };
      return {
        past: nextPast,
        future: [],
      };
    }
  }

  const nextPast = [
    ...history.past,
    {
      state: prevState,
      label: inferredLabel,
      timestamp: nowMs,
      ...(coalesceKey ? { coalesceKey } : {}),
    },
  ];
  return {
    past:
      nextPast.length > MAX_UNDO_HISTORY
        ? nextPast.slice(nextPast.length - MAX_UNDO_HISTORY)
        : nextPast,
    future: [],
  };
}

export function applyUndoHistory(
  currentState: GradebookStoreState,
  history: StoreHistoryState,
  nowMs: number = Date.now()
): {
  state: GradebookStoreState;
  history: StoreHistoryState;
  label: string;
} | null {
  if (history.past.length === 0) return null;
  const entry = history.past[history.past.length - 1];
  const nextPast = history.past.slice(0, -1);
  const nextFuture = [
    ...history.future,
    {
      state: currentState,
      label: entry.label,
      timestamp: nowMs,
    },
  ];
  return {
    state: entry.state,
    history: {
      past: nextPast,
      future:
        nextFuture.length > MAX_UNDO_HISTORY
          ? nextFuture.slice(nextFuture.length - MAX_UNDO_HISTORY)
          : nextFuture,
    },
    label: entry.label,
  };
}

export function applyRedoHistory(
  currentState: GradebookStoreState,
  history: StoreHistoryState,
  nowMs: number = Date.now()
): {
  state: GradebookStoreState;
  history: StoreHistoryState;
  label: string;
} | null {
  if (history.future.length === 0) return null;
  const entry = history.future[history.future.length - 1];
  const nextFuture = history.future.slice(0, -1);
  const nextPast = [
    ...history.past,
    {
      state: currentState,
      label: entry.label,
      timestamp: nowMs,
    },
  ];
  return {
    state: entry.state,
    history: {
      past:
        nextPast.length > MAX_UNDO_HISTORY
          ? nextPast.slice(nextPast.length - MAX_UNDO_HISTORY)
          : nextPast,
      future: nextFuture,
    },
    label: entry.label,
  };
}

function normalizePlateTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function realignFolderPlateIdsBySlots(
  folders: FolderDelivery[],
  oldSortedPlates: Plate[],
  newSortedPlates: Plate[]
): FolderDelivery[] {
  const oldIndexByPlateId = new Map<string, number>();
  oldSortedPlates.forEach((p, idx) => {
    oldIndexByPlateId.set(p.id, idx);
  });

  return folders.map((folder) => {
    const slotIndices = Array.from(
      new Set(
        folder.plateIds
          .map((pid) => oldIndexByPlateId.get(pid))
          .filter((idx): idx is number => idx !== undefined)
      )
    ).sort((a, b) => a - b);

    const nextPlateIds: string[] = [];
    for (const slotIdx of slotIndices) {
      if (slotIdx >= 0 && slotIdx < newSortedPlates.length) {
        nextPlateIds.push(newSortedPlates[slotIdx].id);
      }
    }

    return {
      ...folder,
      plateIds: nextPlateIds,
    };
  });
}

function pruneFolderRecordsExtraMissing(
  folderRecords: ClassData['folderRecords'],
  validPlateIds: Set<string>
): ClassData['folderRecords'] {
  const next: ClassData['folderRecords'] = {};
  for (const [stuId, byFolder] of Object.entries(folderRecords)) {
    const nextByFolder: Record<string, FolderStudentRecord> = {};
    for (const [folderId, rec] of Object.entries(byFolder)) {
      if (
        Array.isArray(rec.extraMissingPlateIds) &&
        rec.extraMissingPlateIds.some((pid) => !validPlateIds.has(pid))
      ) {
        nextByFolder[folderId] = {
          ...rec,
          extraMissingPlateIds: rec.extraMissingPlateIds.filter((pid) =>
            validPlateIds.has(pid)
          ),
        };
      } else {
        nextByFolder[folderId] = rec;
      }
    }
    next[stuId] = nextByFolder;
  }
  return next;
}

export function applyDeletePlate(
  prevState: GradebookStoreState,
  classId: string,
  plateId: string,
  now: string = new Date().toISOString()
): GradebookStoreState {
  const target = prevState.classes.find((c) => c.id === classId);
  const plate = target?.plates.find((p) => p.id === plateId);
  if (!target || !plate) return prevState;

  const oldSortedPlates = sortPlates(target.plates);
  const remainingPlates = oldSortedPlates.filter((p) => p.id !== plateId);
  const renumberedPlates: Plate[] = remainingPlates.map((p, idx) => ({
    ...p,
    number: idx + 1,
    order: idx,
  }));

  const validPlateIds = new Set(renumberedPlates.map((p) => p.id));

  const nextEvals: ClassData['evaluations'] = {};
  for (const [stuId, map] of Object.entries(target.evaluations)) {
    const copy = { ...map };
    delete copy[plateId];
    nextEvals[stuId] = copy;
  }

  const nextFolders = realignFolderPlateIdsBySlots(
    target.folders,
    oldSortedPlates,
    renumberedPlates
  );

  const nextFolderRecords = pruneFolderRecordsExtraMissing(
    target.folderRecords,
    validPlateIds
  );

  const renumberedCount = oldSortedPlates.filter(
    (p, idx) =>
      p.id !== plateId &&
      idx > oldSortedPlates.findIndex((x) => x.id === plateId)
  ).length;
  const renumberDetail =
    renumberedCount > 0
      ? ` Rinumerate ${renumberedCount} ${
          renumberedCount === 1 ? 'tavola successiva' : 'tavole successive'
        }${
          target.folders.length > 0
            ? ' e riallineati gli intervalli delle cartelline'
            : ''
        }.`
      : '';

  return {
    ...prevState,
    classes: prevState.classes.map((c) =>
      c.id === classId
        ? {
            ...c,
            plates: renumberedPlates,
            evaluations: nextEvals,
            folders: nextFolders,
            folderRecords: nextFolderRecords,
            updatedAt: now,
          }
        : c
    ),
    auditLog: [
      makeLog(
        classId,
        target.name,
        'tavola',
        'Eliminazione tavola',
        `Eliminata Tavola ${plate.number}: "${plate.title}".${renumberDetail}`
      ),
      ...prevState.auditLog,
    ].slice(0, 500),
  };
}

export function clonePlatesForImport(
  sourcePlates: Plate[],
  options?: {
    includeAttachments?: boolean;
    startOrder?: number;
    startNumber?: number;
    reservedNumbers?: Set<number>;
    preservePlateSlots?: Plate[];
  }
): Plate[] {
  const sorted = sortPlates(sourcePlates);
  const startOrder = options?.startOrder ?? 0;
  const usedNumbers = new Set<number>(options?.reservedNumbers ?? []);
  const includeAttachments = Boolean(options?.includeAttachments);
  const preservePlateSlots = options?.preservePlateSlots ?? [];
  let nextNumber = Math.max(1, options?.startNumber ?? 1);

  return sorted.map((src, idx) => {
    while (usedNumbers.has(nextNumber)) {
      nextNumber += 1;
    }
    const assignedNumber = nextNumber;
    usedNumbers.add(assignedNumber);
    nextNumber += 1;

    const existingSlot = preservePlateSlots[idx];

    const cloned: Plate = {
      id: existingSlot ? existingSlot.id : createId('plt'),
      number: assignedNumber,
      order: startOrder + idx,
      title: src.title.trim(),
      assignedDate: existingSlot ? existingSlot.assignedDate : '',
      dueDate: existingSlot ? existingSlot.dueDate : '',
      notes: src.notes,
      ...(includeAttachments && src.imageDataUrl
        ? {
            imageDataUrl: src.imageDataUrl,
            ...(src.imageName ? { imageName: src.imageName } : {}),
          }
        : {}),
    };
    return cloned;
  });
}

export function applyImportPlatesFromClass(
  prevState: GradebookStoreState,
  input: {
    targetClassId: string;
    sourceClassId: string;
    mode: PlateImportMode;
    includeAttachments?: boolean;
    now?: string;
  }
): { nextState: GradebookStoreState; result: PlateImportResult } {
  const { targetClassId, sourceClassId, mode, includeAttachments } = input;
  if (targetClassId === sourceClassId) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        importedCount: 0,
        skippedCount: 0,
        error: 'Seleziona una classe sorgente diversa dalla classe di destinazione.',
      },
    };
  }

  const targetClass = prevState.classes.find((c) => c.id === targetClassId);
  const sourceClass = prevState.classes.find((c) => c.id === sourceClassId);
  if (!targetClass || !sourceClass) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        importedCount: 0,
        skippedCount: 0,
        error: 'Classe di origine o destinazione non trovata.',
      },
    };
  }

  const sortedSource = sortPlates(sourceClass.plates);
  if (sortedSource.length === 0) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        importedCount: 0,
        skippedCount: 0,
        error: `La classe "${sourceClass.name}" non contiene tavole da importare.`,
      },
    };
  }

  const now = input.now ?? new Date().toISOString();

  if (mode === 'replace') {
    const oldSortedPlates = sortPlates(targetClass.plates);
    const clonedPlates = clonePlatesForImport(sortedSource, {
      includeAttachments,
      startOrder: 0,
      startNumber: 1,
      preservePlateSlots: oldSortedPlates,
    });
    const validPlateIds = new Set(clonedPlates.map((p) => p.id));

    // Preserve recorded evaluations for surviving plate slots; remove only pruned trailing slots
    const nextEvaluations: ClassData['evaluations'] = {};
    for (const [stuId, stuMap] of Object.entries(targetClass.evaluations)) {
      const kept: Record<string, PlateEvaluation> = {};
      for (const [pid, ev] of Object.entries(stuMap)) {
        if (validPlateIds.has(pid)) {
          kept[pid] = ev;
        }
      }
      nextEvaluations[stuId] = kept;
    }

    // Preserve ALL existing destination folders, their order, names, and plate intervals
    const nextFolders = realignFolderPlateIdsBySlots(
      targetClass.folders,
      oldSortedPlates,
      clonedPlates
    );

    const nextFolderRecords = pruneFolderRecordsExtraMissing(
      targetClass.folderRecords,
      validPlateIds
    );

    const nextState: GradebookStoreState = {
      ...prevState,
      classes: prevState.classes.map((c) =>
        c.id === targetClassId
          ? {
              ...c,
              plates: clonedPlates,
              evaluations: nextEvaluations,
              folders: nextFolders,
              folderRecords: nextFolderRecords,
              updatedAt: now,
            }
          : c
      ),
      auditLog: [
        makeLog(
          targetClass.id,
          targetClass.name,
          'tavola',
          'Sostituzione elenco tavole',
          `Aggiornato elenco con ${clonedPlates.length} tavole da "${sourceClass.name}" (cartelline, intervalli, consegne e dati esistenti preservati).`
        ),
        ...prevState.auditLog,
      ].slice(0, 500),
    };

    return {
      nextState,
      result: {
        ok: true,
        importedCount: clonedPlates.length,
        skippedCount: 0,
      },
    };
  }

  // Append mode: deduplicate by normalized plate title, reconstruct progressive numbering,
  // and leave existing destination plates, folders, intervals, evaluations and folderRecords untouched.
  const existingTitles = new Set(
    targetClass.plates.map((p) => normalizePlateTitleKey(p.title))
  );
  const platesToAppend = sortedSource.filter(
    (p) => !existingTitles.has(normalizePlateTitleKey(p.title))
  );
  const skippedCount = sortedSource.length - platesToAppend.length;

  if (platesToAppend.length === 0) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        importedCount: 0,
        skippedCount,
        error: 'Tutte le tavole della classe selezionata sono già presenti in questa classe.',
      },
    };
  }

  const maxOrder = targetClass.plates.reduce(
    (max, p, idx) => Math.max(max, p.order ?? idx),
    -1
  );
  const maxNumber = targetClass.plates.reduce(
    (max, p) => Math.max(max, p.number),
    0
  );
  const reservedNumbers = new Set(targetClass.plates.map((p) => p.number));
  const clonedPlates = clonePlatesForImport(platesToAppend, {
    includeAttachments,
    startOrder: maxOrder + 1,
    startNumber: maxNumber + 1,
    reservedNumbers,
  });

  const nextState: GradebookStoreState = {
    ...prevState,
    classes: prevState.classes.map((c) =>
      c.id === targetClassId
        ? {
            ...c,
            plates: [...c.plates, ...clonedPlates],
            updatedAt: now,
          }
        : c
    ),
    auditLog: [
      makeLog(
        targetClass.id,
        targetClass.name,
        'tavola',
        'Importazione elenco tavole',
        `Aggiunte ${clonedPlates.length} tavole da "${sourceClass.name}"${
          skippedCount > 0 ? ` (${skippedCount} già presenti saltate)` : ''
        } (cartelline esistenti preservate).`
      ),
      ...prevState.auditLog,
    ].slice(0, 500),
  };

  return {
    nextState,
    result: {
      ok: true,
      importedCount: clonedPlates.length,
      skippedCount,
    },
  };
}

export interface ExternalPlateEntry {
  title: string;
  number?: number;
}

export function buildPlatesFromExternalEntries(
  entries: ExternalPlateEntry[],
  options?: {
    startOrder?: number;
    reservedNumbers?: Set<number>;
    existingTitleKeys?: Set<string>;
  }
): { plates: Plate[]; skippedCount: number } {
  const startOrder = options?.startOrder ?? 0;
  const usedNumbers = new Set<number>(options?.reservedNumbers ?? []);
  const existingKeys = new Set<string>(options?.existingTitleKeys ?? []);
  const batchKeys = new Set<string>();
  let nextSeq =
    usedNumbers.size > 0 ? Math.max(...Array.from(usedNumbers)) + 1 : 1;

  const plates: Plate[] = [];
  let skippedCount = 0;

  for (const raw of entries) {
    const title = raw.title.replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const key = normalizePlateTitleKey(title);
    if (existingKeys.has(key) || batchKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    batchKeys.add(key);

    let assignedNumber: number;
    if (
      typeof raw.number === 'number' &&
      Number.isInteger(raw.number) &&
      raw.number >= 1 &&
      !usedNumbers.has(raw.number)
    ) {
      assignedNumber = raw.number;
      if (assignedNumber >= nextSeq) {
        nextSeq = assignedNumber + 1;
      }
    } else {
      while (usedNumbers.has(nextSeq)) {
        nextSeq += 1;
      }
      assignedNumber = nextSeq;
      nextSeq += 1;
    }
    usedNumbers.add(assignedNumber);

    plates.push({
      id: createId('plt'),
      number: assignedNumber,
      order: startOrder + plates.length,
      title,
      assignedDate: '',
      dueDate: '',
      notes: '',
    });
  }

  return { plates, skippedCount };
}

export function applyImportPlatesFromExternalList(
  prevState: GradebookStoreState,
  input: {
    targetClassId: string;
    entries: ExternalPlateEntry[];
    mode: PlateImportMode;
    sourceFileName?: string;
    now?: string;
  }
): { nextState: GradebookStoreState; result: PlateImportResult } {
  const { targetClassId, entries, mode, sourceFileName } = input;
  const targetClass = prevState.classes.find((c) => c.id === targetClassId);
  if (!targetClass) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        importedCount: 0,
        skippedCount: 0,
        error: 'Classe di destinazione non trovata.',
      },
    };
  }

  if (entries.length === 0) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        importedCount: 0,
        skippedCount: 0,
        error: 'Nessuna tavola valida selezionata per l’importazione.',
      },
    };
  }

  const now = input.now ?? new Date().toISOString();
  const fileLabel = sourceFileName?.trim()
    ? ` dal file "${sourceFileName.trim()}"`
    : ' da file esterno';

  if (mode === 'replace') {
    const oldSortedPlates = sortPlates(targetClass.plates);
    const { plates: rawBuiltPlates, skippedCount } = buildPlatesFromExternalEntries(
      entries,
      { startOrder: 0 }
    );
    if (rawBuiltPlates.length === 0) {
      return {
        nextState: prevState,
        result: {
          ok: false,
          importedCount: 0,
          skippedCount,
          error: 'Nessun titolo di tavola valido da importare.',
        },
      };
    }

    const builtPlates: Plate[] = rawBuiltPlates.map((p, idx) => {
      const existingSlot = oldSortedPlates[idx];
      if (!existingSlot) return p;
      return {
        ...p,
        id: existingSlot.id,
        assignedDate: existingSlot.assignedDate,
        dueDate: existingSlot.dueDate,
      };
    });
    const validPlateIds = new Set(builtPlates.map((p) => p.id));

    const nextEvaluations: ClassData['evaluations'] = {};
    for (const [stuId, stuMap] of Object.entries(targetClass.evaluations)) {
      const kept: Record<string, PlateEvaluation> = {};
      for (const [pid, ev] of Object.entries(stuMap)) {
        if (validPlateIds.has(pid)) {
          kept[pid] = ev;
        }
      }
      nextEvaluations[stuId] = kept;
    }
    const nextFolders = realignFolderPlateIdsBySlots(
      targetClass.folders,
      oldSortedPlates,
      builtPlates
    );
    const nextFolderRecords = pruneFolderRecordsExtraMissing(
      targetClass.folderRecords,
      validPlateIds
    );

    const nextState: GradebookStoreState = {
      ...prevState,
      classes: prevState.classes.map((c) =>
        c.id === targetClassId
          ? {
              ...c,
              plates: builtPlates,
              evaluations: nextEvaluations,
              folders: nextFolders,
              folderRecords: nextFolderRecords,
              updatedAt: now,
            }
          : c
      ),
      auditLog: [
        makeLog(
          targetClass.id,
          targetClass.name,
          'tavola',
          'Sostituzione elenco tavole da file',
          `Importate ${builtPlates.length} ${
            builtPlates.length === 1 ? 'tavola' : 'tavole'
          }${fileLabel} in modalità sostituzione (studenti, cartelline e intervalli preservati).`
        ),
        ...prevState.auditLog,
      ].slice(0, 500),
    };

    return {
      nextState,
      result: {
        ok: true,
        importedCount: builtPlates.length,
        skippedCount,
      },
    };
  }

  // Append mode: deduplicate against existing plates & avoid number collisions
  const existingTitleKeys = new Set(
    targetClass.plates.map((p) => normalizePlateTitleKey(p.title))
  );
  const reservedNumbers = new Set(targetClass.plates.map((p) => p.number));
  const maxOrder = targetClass.plates.reduce(
    (max, p, idx) => Math.max(max, p.order ?? idx),
    -1
  );

  const { plates: builtPlates, skippedCount } = buildPlatesFromExternalEntries(
    entries,
    {
      startOrder: maxOrder + 1,
      reservedNumbers,
      existingTitleKeys,
    }
  );

  if (builtPlates.length === 0) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        importedCount: 0,
        skippedCount,
        error:
          'Tutte le tavole selezionate sono già presenti in questa classe.',
      },
    };
  }

  const nextState: GradebookStoreState = {
    ...prevState,
    classes: prevState.classes.map((c) =>
      c.id === targetClassId
        ? {
            ...c,
            plates: [...c.plates, ...builtPlates],
            updatedAt: now,
          }
        : c
    ),
    auditLog: [
      makeLog(
        targetClass.id,
        targetClass.name,
        'tavola',
        'Importazione elenco tavole da file',
        `Aggiunte ${builtPlates.length} ${
          builtPlates.length === 1 ? 'tavola' : 'tavole'
        }${fileLabel}${
          skippedCount > 0 ? ` (${skippedCount} già presenti saltate)` : ''
        }.`
      ),
      ...prevState.auditLog,
    ].slice(0, 500),
  };

  return {
    nextState,
    result: {
      ok: true,
      importedCount: builtPlates.length,
      skippedCount,
    },
  };
}

export interface CreateClassInput {
  name: string;
  schoolYear: string;
  color?: string;
  sourcePlatesClassId?: string;
  includePlateAttachments?: boolean;
  initialPlates?: ExternalPlateEntry[];
  initialPlatesSourceFile?: string;
  initialStudents?: Array<{ lastName: string; firstName: string }>;
  initialStudentsSourceFile?: string;
}

export function applyCreateClass(
  prev: GradebookStoreState,
  input: CreateClassInput,
  createdId: string = createId('cls')
): GradebookStoreState {
  const now = new Date().toISOString();
  const chosenColor =
    input.color ||
    pickNextDistinctClassColorId(prev.classes.map((c) => c.color));
  const sourceClass = input.sourcePlatesClassId
    ? prev.classes.find((c) => c.id === input.sourcePlatesClassId)
    : undefined;
  const importedPlates =
    input.initialPlates && input.initialPlates.length > 0
      ? buildPlatesFromExternalEntries(input.initialPlates, { startOrder: 0 })
          .plates
      : sourceClass
      ? clonePlatesForImport(sourceClass.plates, {
          includeAttachments: input.includePlateAttachments,
        })
      : [];

  // Deduplicate & sanitize initial students (only lastName + firstName, alphabetical)
  const batchKeys = new Set<string>();
  const cleanInitialEntries: Array<{ lastName: string; firstName: string }> = [];
  for (const raw of input.initialStudents ?? []) {
    const lastName = normalizeNameValue(raw.lastName);
    const firstName = normalizeNameValue(raw.firstName);
    if (!lastName && !firstName) continue;
    const key = buildStudentDedupeKey(lastName, firstName);
    if (batchKeys.has(key)) continue;
    batchKeys.add(key);
    cleanInitialEntries.push({ lastName, firstName });
  }
  const sortedInitial = sortStudentsAlphabeticallyIt(cleanInitialEntries);
  const initialStudents: Student[] = sortedInitial.map((entry, idx) => ({
    id: createId('stu'),
    lastName: entry.lastName,
    firstName: entry.firstName,
    order: idx,
  }));

  const maxOrder = prev.classes.reduce(
    (max, c, idx) =>
      Math.max(
        max,
        typeof c.order === 'number' && Number.isFinite(c.order) ? c.order : idx
      ),
    -1
  );

  const newClass: ClassData = {
    id: createdId,
    name: input.name.trim(),
    schoolYear: input.schoolYear.trim() || '2026/2027',
    order: maxOrder + 1,
    color: chosenColor,
    createdAt: now,
    updatedAt: now,
    settings: { ...DEFAULT_CLASS_SETTINGS },
    students: initialStudents,
    plates: importedPlates,
    evaluations: {},
    folders: [],
    folderRecords: {},
  };

  const platesNote =
    input.initialPlates && input.initialPlates.length > 0 && importedPlates.length > 0
      ? ` Con ${importedPlates.length} ${
          importedPlates.length === 1 ? 'tavola importata' : 'tavole importate'
        }${
          input.initialPlatesSourceFile?.trim()
            ? ` da "${input.initialPlatesSourceFile.trim()}"`
            : ' da file esterno'
        }.`
      : sourceClass && importedPlates.length > 0
      ? ` Con ${importedPlates.length} tavole importate da "${sourceClass.name}".`
      : '';
  const studentsNote =
    initialStudents.length > 0
      ? ` Con ${initialStudents.length} ${
          initialStudents.length === 1 ? 'studente importato' : 'studenti importati'
        }${
          input.initialStudentsSourceFile?.trim()
            ? ` da "${input.initialStudentsSourceFile.trim()}"`
            : ''
        }.`
      : '';

  return {
    ...prev,
    activeClassId: newClass.id,
    classes: [...prev.classes, newClass],
    auditLog: [
      makeLog(
        newClass.id,
        newClass.name,
        'classe',
        'Creazione classe',
        `Creata nuova classe "${newClass.name}" (${newClass.schoolYear}).${studentsNote}${platesNote}`
      ),
      ...prev.auditLog,
    ],
  };
}

export function applyReorderClasses(
  prev: GradebookStoreState,
  fromIndex: number,
  toIndex: number
): GradebookStoreState {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= prev.classes.length ||
    toIndex >= prev.classes.length ||
    fromIndex === toIndex
  ) {
    return prev;
  }

  const nextClasses = [...prev.classes];
  const [moved] = nextClasses.splice(fromIndex, 1);
  nextClasses.splice(toIndex, 0, moved);
  const now = new Date().toISOString();

  const normalized = nextClasses.map((cls, idx) => {
    const prevOrder = cls.order;
    const orderChanged = prevOrder !== idx;
    if (cls.id === moved.id || orderChanged) {
      return {
        ...cls,
        order: idx,
        updatedAt: now,
      };
    }
    return cls;
  });

  return {
    ...prev,
    classes: normalized,
    auditLog: [
      makeLog(
        moved.id,
        moved.name,
        'classe',
        'Riordino classi',
        `Spostata classe "${moved.name}" dalla posizione ${fromIndex + 1} alla posizione ${toIndex + 1}.`
      ),
      ...prev.auditLog,
    ],
  };
}

export function useGradebookStore() {
  // Always start with an in-memory placeholder shell while IndexedDB hydrates.
  // Never generate or write demo data synchronously before reading IndexedDB.
  const [storeRecord, setStoreRecord] = useState<{
    state: GradebookStoreState;
    history: StoreHistoryState;
  }>(() => ({
    state: createEmptyShellState(),
    history: EMPTY_STORE_HISTORY,
  }));
  const [storageReady, setStorageReady] = useState<boolean>(false);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [hydrationAttempt, setHydrationAttempt] = useState<number>(0);
  const [storageEngine, setStorageEngine] = useState<PersistenceEngine>(() =>
    isIndexedDbAvailable() ? 'indexeddb' : 'localstorage'
  );
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [saveSnapshot, setSaveSnapshot] = useState<LocalSaveSnapshot>(() =>
    createInitialSaveSnapshot()
  );
  const [uiSessionSyncVersion, setUiSessionSyncVersion] = useState<number>(0);

  const state = storeRecord.state;
  const stateRef = useRef(state);
  stateRef.current = state;
  const historyRef = useRef<StoreHistoryState>(storeRecord.history);
  historyRef.current = storeRecord.history;
  const canPersistRef = useRef(false);
  const saveSnapRef = useRef<LocalSaveSnapshot>(saveSnapshot);
  saveSnapRef.current = saveSnapshot;
  const persistTimerRef = useRef<number | null>(null);
  const inFlightPersistRef = useRef<Promise<boolean> | null>(null);
  const pendingCleanCheckpointRevRef = useRef<number | null>(null);
  const silentPersistPendingRef = useRef<boolean>(false);

  const updateSaveSnap = useCallback(
    (updater: (prev: LocalSaveSnapshot) => LocalSaveSnapshot) => {
      const next = updater(saveSnapRef.current);
      saveSnapRef.current = next;
      setSaveSnapshot(next);
      return next;
    },
    []
  );

  const runPersistCycle = useCallback((): Promise<boolean> => {
    if (!canPersistRef.current) return Promise.resolve(true);
    if (inFlightPersistRef.current) {
      return inFlightPersistRef.current;
    }

    const cycle = (async (): Promise<boolean> => {
      let lastOk = true;
      while (canPersistRef.current) {
        const snap = saveSnapRef.current;
        const needsLocalWrite =
          snap.dirtyRevision > snap.persistedRevision ||
          snap.status === 'error' ||
          silentPersistPendingRef.current;
        if (!needsLocalWrite) {
          break;
        }
        const targetRevision = snap.dirtyRevision;
        const isSilentOnly =
          snap.dirtyRevision <= snap.persistedRevision &&
          snap.status !== 'error' &&
          silentPersistPendingRef.current;
        silentPersistPendingRef.current = false;
        const payload = stateRef.current;

        if (!isSilentOnly) {
          updateSaveSnap((prev) => markSaveStarted(prev));
        }

        try {
          const res = await persistArchiveLocally(payload, {
            trustedNormalized: true,
            uiSession: loadUiSession(),
            undoHistory: historyRef.current,
          });
          if (!canPersistRef.current) {
            return false;
          }
          if (res.ok) {
            setStorageEngine(res.engine);
            setLastSavedAt(res.savedAt);
            setStorageError(null);

            if (!isSilentOnly) {
              const cleanRev = pendingCleanCheckpointRevRef.current;
              const alsoMarkCleanCheckpoint =
                cleanRev !== null &&
                targetRevision >= cleanRev &&
                saveSnapRef.current.dirtyRevision === cleanRev;
              if (cleanRev !== null && targetRevision >= cleanRev) {
                pendingCleanCheckpointRevRef.current = null;
              }
              const after = updateSaveSnap((prev) =>
                markLocalPersistSucceeded(prev, targetRevision, {
                  alsoMarkCleanCheckpoint,
                })
              );
              lastOk = true;
              if (
                after.dirtyRevision > after.persistedRevision ||
                silentPersistPendingRef.current
              ) {
                continue;
              }
            } else {
              lastOk = true;
              if (
                saveSnapRef.current.dirtyRevision >
                  saveSnapRef.current.persistedRevision ||
                silentPersistPendingRef.current
              ) {
                continue;
              }
            }
            break;
          } else {
            const errMsg =
              res.error ||
              'Errore durante il salvataggio locale dei dati sul dispositivo.';
            setStorageError(errMsg);
            pendingCleanCheckpointRevRef.current = null;
            updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
            lastOk = false;
            break;
          }
        } catch {
          const errMsg =
            'Errore durante il salvataggio locale dei dati sul dispositivo.';
          setStorageError(errMsg);
          pendingCleanCheckpointRevRef.current = null;
          updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
          lastOk = false;
          break;
        }
      }
      return lastOk;
    })().finally(() => {
      inFlightPersistRef.current = null;
      if (
        canPersistRef.current &&
        ((saveSnapRef.current.dirtyRevision >
          saveSnapRef.current.persistedRevision &&
          saveSnapRef.current.status !== 'error') ||
          silentPersistPendingRef.current)
      ) {
        if (persistTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
        void runPersistCycle();
      }
    });

    inFlightPersistRef.current = cycle;
    return cycle;
  }, [updateSaveSnap]);

  const enqueuePersist = useCallback(
    (
      _nextState: GradebookStoreState,
      options?: { immediate?: boolean; cleanCheckpointOnPersist?: boolean }
    ): Promise<boolean> => {
      if (!canPersistRef.current) return Promise.resolve(false);
      const nextSnap = updateSaveSnap((prev) => markSaveDirty(prev));
      if (options?.cleanCheckpointOnPersist) {
        pendingCleanCheckpointRevRef.current = nextSnap.dirtyRevision;
      } else {
        // Any subsequent user edit invalidates a pending clean-restore checkpoint
        pendingCleanCheckpointRevRef.current = null;
      }

      if (persistTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }

      if (inFlightPersistRef.current) {
        return inFlightPersistRef.current.then(() => {
          if (
            saveSnapRef.current.dirtyRevision >
            saveSnapRef.current.persistedRevision
          ) {
            return runPersistCycle();
          }
          return saveSnapRef.current.status !== 'error';
        });
      }

      const delayMs = options?.immediate ? 0 : 180;
      if (delayMs === 0 || typeof window === 'undefined') {
        return runPersistCycle();
      }
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        void runPersistCycle();
      }, delayMs);
      return Promise.resolve(true);
    },
    [runPersistCycle, updateSaveSnap]
  );

  const retryLocalSave = useCallback(async (): Promise<boolean> => {
    if (!canPersistRef.current) return false;
    if (persistTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const snap = saveSnapRef.current;
    if (
      snap.dirtyRevision <= snap.persistedRevision &&
      snap.status !== 'error' &&
      !silentPersistPendingRef.current
    ) {
      return true;
    }
    return runPersistCycle();
  }, [runPersistCycle]);

  const getDirtyRevision = useCallback(
    () => saveSnapRef.current.dirtyRevision,
    []
  );

  const markPreferencesDirty = useCallback(() => {
    if (!canPersistRef.current) return;
    void enqueuePersist(stateRef.current, { immediate: false });
  }, [enqueuePersist]);

  /**
   * Authoritative, unconditional full local save triggered by the Floppy button
   * or Archive modal. Persists ALL classes, students, grades, plates, attachments,
   * folders, settings, audit log, Undo/Redo history, and UI preferences in one
   * atomic IndexedDB transaction + immediate localStorage sync.
   */
  const saveAllLocallyNow = useCallback(async (): Promise<{
    ok: boolean;
    snapshot: {
      state: GradebookStoreState;
      history: StoreHistoryState;
      uiSession: UiSessionState;
      targetRevision: number;
    };
    error?: string;
  }> => {
    if (!canPersistRef.current) {
      return {
        ok: false,
        snapshot: {
          state: stateRef.current,
          history: historyRef.current,
          uiSession: loadUiSession(),
          targetRevision: saveSnapRef.current.dirtyRevision,
        },
        error: 'Archivio locale non ancora pronto.',
      };
    }

    if (persistTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    if (inFlightPersistRef.current) {
      try {
        await inFlightPersistRef.current;
      } catch {
        // Proceed with an authoritative fresh write below
      }
    }

    flushUiSessionNow();
    const uiSession = loadUiSession();
    const latestState = stateRef.current;
    const latestHistory = historyRef.current;
    const targetRevision = saveSnapRef.current.dirtyRevision;
    silentPersistPendingRef.current = false;

    updateSaveSnap((prev) => markSaveStarted(prev));

    try {
      const res = await persistArchiveLocally(latestState, {
        trustedNormalized: true,
        uiSession,
        undoHistory: latestHistory,
        syncMirrorImmediately: true,
      });

      if (!canPersistRef.current) {
        return {
          ok: false,
          snapshot: {
            state: latestState,
            history: latestHistory,
            uiSession,
            targetRevision,
          },
          error: 'Salvataggio interrotto.',
        };
      }

      if (!res.ok) {
        const errMsg =
          res.error ||
          'Errore durante il salvataggio integrale nell’archivio locale del dispositivo.';
        setStorageError(errMsg);
        updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
        return {
          ok: false,
          snapshot: {
            state: latestState,
            history: latestHistory,
            uiSession,
            targetRevision,
          },
          error: errMsg,
        };
      }

      setStorageEngine(res.engine);
      setLastSavedAt(res.savedAt);
      setStorageError(null);
      updateSaveSnap((prev) => markLocalPersistSucceeded(prev, targetRevision));

      return {
        ok: true,
        snapshot: {
          state: latestState,
          history: latestHistory,
          uiSession,
          targetRevision,
        },
      };
    } catch {
      const errMsg =
        'Errore durante il salvataggio integrale nell’archivio locale del dispositivo.';
      setStorageError(errMsg);
      updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
      return {
        ok: false,
        snapshot: {
          state: latestState,
          history: latestHistory,
          uiSession,
          targetRevision,
        },
        error: errMsg,
      };
    }
  }, [updateSaveSnap]);

  const completeManualSave = useCallback(
    async (
      savedUpToRevision: number,
      audit?: {
        classId: string | null;
        className: string;
        category: AuditCategory;
        action: string;
        details: string;
      }
    ): Promise<boolean> => {
      if (!canPersistRef.current) return false;

      if (inFlightPersistRef.current) {
        try {
          await inFlightPersistRef.current;
        } catch {
          // Continue and verify fresh write
        }
      }

      if (audit) {
        const current = stateRef.current;
        const nextState: GradebookStoreState = {
          ...current,
          auditLog: [
            makeLog(
              audit.classId,
              audit.className,
              audit.category,
              audit.action,
              audit.details
            ),
            ...current.auditLog,
          ].slice(0, 500),
        };
        stateRef.current = nextState;
        setStoreRecord((prev) => ({
          state: nextState,
          history: prev.history,
        }));

        flushUiSessionNow();
        try {
          const finalPersist = await persistArchiveLocally(nextState, {
            trustedNormalized: true,
            uiSession: loadUiSession(),
            undoHistory: historyRef.current,
            syncMirrorImmediately: true,
          });
          if (!finalPersist.ok) {
            const errMsg =
              finalPersist.error ||
              'Errore durante il completamento del salvataggio locale.';
            setStorageError(errMsg);
            updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
            return false;
          }
          setStorageEngine(finalPersist.engine);
          setLastSavedAt(finalPersist.savedAt);
          setStorageError(null);
        } catch {
          const errMsg =
            'Errore durante il completamento del salvataggio locale.';
          setStorageError(errMsg);
          updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
          return false;
        }
      }

      updateSaveSnap((prev) => {
        const persisted = markLocalPersistSucceeded(prev, savedUpToRevision);
        return markManualSaveSucceeded(persisted, savedUpToRevision);
      });
      return true;
    },
    [updateSaveSnap]
  );

  useEffect(() => {
    let active = true;
    canPersistRef.current = false;
    pendingCleanCheckpointRevRef.current = null;
    silentPersistPendingRef.current = false;
    if (persistTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    setStorageReady(false);
    setHydrationError(null);

    void requestPersistentStorageBestEffort();
    void hydrateLocalArchive()
      .then((res) => {
        if (!active) return;
        setStorageEngine(res.engine);
        if (res.savedAt) {
          setLastSavedAt(res.savedAt);
        }
        if (res.warning) {
          setStorageError(res.warning);
        }
        // Restore last viewed class from UI session state in memory without modifying the school archive
        const savedUiSession = res.uiSession ?? loadUiSession();
        if (res.uiSession) {
          setUiSessionSyncVersion((v) => v + 1);
        }
        const restoredActiveClassId =
          savedUiSession.activeClassId &&
          res.state.classes.some((c) => c.id === savedUiSession.activeClassId)
            ? savedUiSession.activeClassId
            : res.state.activeClassId;
        const hydratedState =
          restoredActiveClassId !== res.state.activeClassId
            ? { ...res.state, activeClassId: restoredActiveClassId }
            : res.state;
        const hydratedHistory: StoreHistoryState =
          res.undoHistory &&
          (res.undoHistory.past.length > 0 || res.undoHistory.future.length > 0)
            ? res.undoHistory
            : EMPTY_STORE_HISTORY;

        stateRef.current = hydratedState;
        historyRef.current = hydratedHistory;
        setStoreRecord({
          state: hydratedState,
          history: hydratedHistory,
        });
        const cleanSnap = createInitialSaveSnapshot();
        saveSnapRef.current = cleanSnap;
        setSaveSnapshot(cleanSnap);
        canPersistRef.current = true;
        setHydrationError(null);
        setStorageReady(true);
      })
      .catch((err) => {
        if (!active) return;
        canPersistRef.current = false;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Impossibile caricare i dati salvati da IndexedDB. I dati esistenti non sono stati cancellati.';
        setHydrationError(message);
        setStorageReady(true);
      });

    return () => {
      active = false;
      if (persistTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
    };
  }, [hydrationAttempt]);

  // Emergency save on tab close / reload / app backgrounding — only flushes if unpersisted local edits exist
  useEffect(() => {
    const flushNow = () => {
      if (!canPersistRef.current) return;
      const snap = saveSnapRef.current;
      if (
        !snap.hasUnpersistedLocalChanges &&
        snap.status !== 'error' &&
        !silentPersistPendingRef.current
      ) {
        return;
      }
      if (persistTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      flushUiSessionNow();
      flushArchiveEmergencySync(stateRef.current, {
        trustedNormalized: true,
        uiSession: loadUiSession(),
        undoHistory: historyRef.current,
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushNow();
      }
    };

    window.addEventListener('beforeunload', flushNow);
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', flushNow);
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const retryHydration = useCallback(() => {
    setHydrationAttempt((n) => n + 1);
  }, []);

  const clearStorageError = useCallback(() => setStorageError(null), []);

  const commit = useCallback(
    (
      updater: (prev: GradebookStoreState) => GradebookStoreState,
      options?: {
        recordHistory?: boolean;
        label?: string;
        coalesceKey?: string;
        immediatePersist?: boolean;
        cleanCheckpointOnPersist?: boolean;
      }
    ): Promise<boolean> => {
      if (!canPersistRef.current) return Promise.resolve(false);
      const recordHistory = options?.recordHistory !== false;
      const currentState = stateRef.current;
      const rawNext = updater(currentState);
      if (rawNext === currentState) return Promise.resolve(true);

      const next =
        rawNext.auditLog.length > 500
          ? { ...rawNext, auditLog: rawNext.auditLog.slice(0, 500) }
          : rawNext;
      const nextHistory = recordHistory
        ? pushHistoryEntry(historyRef.current, currentState, next, {
            label: options?.label,
            coalesceKey: options?.coalesceKey,
          })
        : historyRef.current;

      stateRef.current = next;
      historyRef.current = nextHistory;
      setStoreRecord({
        state: next,
        history: nextHistory,
      });

      return enqueuePersist(next, {
        immediate: options?.immediatePersist,
        cleanCheckpointOnPersist: options?.cleanCheckpointOnPersist,
      });
    },
    [enqueuePersist]
  );

  const undo = useCallback(() => {
    if (!canPersistRef.current) return;
    const result = applyUndoHistory(stateRef.current, historyRef.current);
    if (!result) return;
    stateRef.current = result.state;
    historyRef.current = result.history;
    setStoreRecord({
      state: result.state,
      history: result.history,
    });
    void enqueuePersist(result.state);
  }, [enqueuePersist]);

  const redo = useCallback(() => {
    if (!canPersistRef.current) return;
    const result = applyRedoHistory(stateRef.current, historyRef.current);
    if (!result) return;
    stateRef.current = result.state;
    historyRef.current = result.history;
    setStoreRecord({
      state: result.state,
      history: result.history,
    });
    void enqueuePersist(result.state);
  }, [enqueuePersist]);

  const canUndo = storeRecord.history.past.length > 0;
  const canRedo = storeRecord.history.future.length > 0;
  const undoLabel = canUndo
    ? storeRecord.history.past[storeRecord.history.past.length - 1].label
    : null;
  const redoLabel = canRedo
    ? storeRecord.history.future[storeRecord.history.future.length - 1].label
    : null;

  const activeClass = useMemo(
    () =>
      state.classes.find((c) => c.id === state.activeClassId) ??
      state.classes[0] ??
      null,
    [state.classes, state.activeClassId]
  );

  // --- CLASS OPERATIONS ---
  // Switching active class is UI navigation (saved in UI session state), never a dirty school-data write.
  const setActiveClass = useCallback((classId: string) => {
    updateUiSession(
      (prev) =>
        prev.activeClassId === classId ? prev : { ...prev, activeClassId: classId },
      { immediate: true }
    );
    setStoreRecord((prev) => {
      if (prev.state.activeClassId === classId) return prev;
      const nextState: GradebookStoreState = {
        ...prev.state,
        activeClassId: classId,
      };
      stateRef.current = nextState;
      return {
        ...prev,
        state: nextState,
      };
    });
  }, []);

  const createClass = useCallback(
    (input: CreateClassInput) => {
      const createdId = createId('cls');
      commit((prev) => applyCreateClass(prev, input, createdId));
      return createdId;
    },
    [commit]
  );

  const updateClass = useCallback(
    (
      classId: string,
      input: { name: string; schoolYear: string; color?: string }
    ) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const nextName = input.name.trim();
        const nextSchoolYear = input.schoolYear.trim();
        const nextColor = input.color ?? target.color;
        if (
          target.name === nextName &&
          target.schoolYear === nextSchoolYear &&
          target.color === nextColor &&
          target.subject === undefined
        ) {
          return prev;
        }
        return {
          ...prev,
          classes: prev.classes.map((c) => {
            if (c.id !== classId) return c;
            const nextClass: ClassData = {
              ...c,
              name: nextName,
              schoolYear: nextSchoolYear,
              color: nextColor,
              updatedAt: new Date().toISOString(),
            };
            delete nextClass.subject;
            return nextClass;
          }),
          auditLog: [
            makeLog(
              classId,
              nextName,
              'classe',
              'Modifica classe',
              `Aggiornati dati classe "${target.name}" → "${nextName}".`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const reorderClasses = useCallback(
    (fromIndex: number, toIndex: number) => {
      commit((prev) => applyReorderClasses(prev, fromIndex, toIndex));
    },
    [commit]
  );

  const deleteClass = useCallback(
    (classId: string) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const hasOrders = prev.classes.some(
          (c) => typeof c.order === 'number' && Number.isFinite(c.order)
        );
        const remaining = prev.classes
          .filter((c) => c.id !== classId)
          .map((c, idx) => (hasOrders ? { ...c, order: idx } : c));
        const nextActive =
          prev.activeClassId === classId
            ? remaining[0]?.id ?? null
            : prev.activeClassId;
        return {
          ...prev,
          activeClassId: nextActive,
          classes: remaining,
          auditLog: [
            makeLog(
              classId,
              target.name,
              'classe',
              'Eliminazione classe',
              `Eliminata classe "${target.name}" (${target.students.length} studenti, ${target.plates.length} tavole).`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  // --- STUDENT OPERATIONS ---
  const addStudent = useCallback(
    (
      classId: string,
      input: {
        lastName: string;
        firstName: string;
        supportNeeds?: StudentSupportTag[];
        exemptFromPenalties?: boolean;
      }
    ): Student | null => {
      const normalizedTags: StudentSupportTag[] = (['DSA', 'BES', 'H'] as const).filter(
        (tag) => input.supportNeeds?.includes(tag)
      );
      const effectiveExempt =
        normalizedTags.length > 0 && Boolean(input.exemptFromPenalties);
      const cleanLast = normalizeNameValue(input.lastName);
      const cleanFirst = normalizeNameValue(input.firstName);
      if (!cleanLast && !cleanFirst) return null;

      let createdStudent: Student | null = null;
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const usedIds = new Set<string>();
        for (const cls of prev.classes) {
          for (const s of cls.students) {
            usedIds.add(s.id);
          }
        }
        let studentId = createId('stu');
        while (usedIds.has(studentId)) {
          studentId = createId('stu');
        }
        const student: Student = {
          id: studentId,
          lastName: cleanLast,
          firstName: cleanFirst,
          order: target.students.length,
          ...(normalizedTags.length > 0 ? { supportNeeds: normalizedTags } : {}),
          ...(effectiveExempt ? { exemptFromPenalties: true } : {}),
        };
        const nextStudents = insertStudentRespectingOrder(target.students, student);
        createdStudent =
          nextStudents.find((s) => s.id === student.id) ?? student;
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  students: nextStudents,
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'studente',
              'Inserimento studente',
              `Aggiunto studente: ${student.lastName} ${student.firstName}${
                normalizedTags.length > 0
                  ? ` (${normalizedTags.join(', ')}${
                      effectiveExempt ? ', esente penalità' : ''
                    })`
                  : ''
              }.`
            ),
            ...prev.auditLog,
          ],
        };
      });
      return createdStudent;
    },
    [commit]
  );

  const importStudents = useCallback(
    (
      classId: string,
      entries: Array<{ lastName: string; firstName: string }>,
      sourceFileName?: string
    ) => {
      if (entries.length === 0) return;
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;

        const existingKeys = new Set(
          target.students.map((s) =>
            buildStudentDedupeKey(s.lastName, s.firstName)
          )
        );
        const batchKeys = new Set<string>();
        const cleanEntries: Array<{ lastName: string; firstName: string }> = [];

        for (const raw of entries) {
          const lastName = normalizeNameValue(raw.lastName);
          const firstName = normalizeNameValue(raw.firstName);
          if (!lastName && !firstName) continue;
          const key = buildStudentDedupeKey(lastName, firstName);
          if (existingKeys.has(key) || batchKeys.has(key)) continue;
          batchKeys.add(key);
          cleanEntries.push({ lastName, firstName });
        }

        if (cleanEntries.length === 0) return prev;

        const sortedNew = sortStudentsAlphabeticallyIt(cleanEntries);
        const maxOrder = target.students.reduce(
          (max, s) => Math.max(max, s.order),
          -1
        );

        const newStudents: Student[] = sortedNew.map((entry, idx) => ({
          id: createId('stu'),
          lastName: entry.lastName,
          firstName: entry.firstName,
          order: maxOrder + 1 + idx,
        }));

        const now = new Date().toISOString();
        const fileLabel = sourceFileName?.trim()
          ? ` da "${sourceFileName.trim()}"`
          : '';

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  students: [...c.students, ...newStudents],
                  updatedAt: now,
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'studente',
              'Importazione elenco studenti',
              `Importati ${newStudents.length} ${
                newStudents.length === 1 ? 'studente' : 'studenti'
              }${fileLabel} in ordine alfabetico.`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const updateStudent = useCallback(
    (
      classId: string,
      studentId: string,
      input: {
        lastName: string;
        firstName: string;
        supportNeeds?: StudentSupportTag[];
        exemptFromPenalties?: boolean;
      }
    ) => {
      const normalizedTags: StudentSupportTag[] = (['DSA', 'BES', 'H'] as const).filter(
        (tag) => input.supportNeeds?.includes(tag)
      );
      const effectiveExempt =
        normalizedTags.length > 0 && Boolean(input.exemptFromPenalties);
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const stu = target?.students.find((s) => s.id === studentId);
        if (!target || !stu) return prev;
        const nextLast = input.lastName.trim();
        const nextFirst = input.firstName.trim();
        const prevTags = stu.supportNeeds ?? [];
        const sameTags =
          prevTags.length === normalizedTags.length &&
          prevTags.every((t, i) => t === normalizedTags[i]);
        if (
          stu.lastName === nextLast &&
          stu.firstName === nextFirst &&
          sameTags &&
          Boolean(stu.exemptFromPenalties) === effectiveExempt
        ) {
          return prev;
        }
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  students: c.students.map((s) => {
                    if (s.id !== studentId) return s;
                    const updated: Student = {
                      ...s,
                      lastName: nextLast,
                      firstName: nextFirst,
                    };
                    if (normalizedTags.length > 0) {
                      updated.supportNeeds = normalizedTags;
                    } else {
                      delete updated.supportNeeds;
                    }
                    if (effectiveExempt) {
                      updated.exemptFromPenalties = true;
                    } else {
                      delete updated.exemptFromPenalties;
                    }
                    return updated;
                  }),
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'studente',
              'Modifica studente',
              `Aggiornato "${stu.lastName} ${stu.firstName}" → "${nextLast} ${nextFirst}"${
                normalizedTags.length > 0
                  ? ` (${normalizedTags.join(', ')}${
                      effectiveExempt ? ', esente penalità' : ''
                    })`
                  : ''
              }.`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const deleteStudent = useCallback(
    (classId: string, studentId: string) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const stu = target?.students.find((s) => s.id === studentId);
        if (!target || !stu) return prev;
        const nextEvals = { ...target.evaluations };
        delete nextEvals[studentId];
        const nextFolderRecords = { ...target.folderRecords };
        delete nextFolderRecords[studentId];

        const reindexed = target.students
          .filter((s) => s.id !== studentId)
          .sort((a, b) => a.order - b.order)
          .map((s, idx) => ({ ...s, order: idx }));

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  students: reindexed,
                  evaluations: nextEvals,
                  folderRecords: nextFolderRecords,
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'studente',
              'Eliminazione studente',
              `Eliminato studente: ${stu.lastName} ${stu.firstName}.`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const reorderStudent = useCallback(
    (classId: string, fromIndex: number, toIndex: number) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const sorted = [...target.students].sort((a, b) => a.order - b.order);
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= sorted.length ||
          toIndex >= sorted.length ||
          fromIndex === toIndex
        ) {
          return prev;
        }
        const [moved] = sorted.splice(fromIndex, 1);
        sorted.splice(toIndex, 0, moved);
        const reindexed = sorted.map((s, idx) => ({ ...s, order: idx }));
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  students: reindexed,
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'studente',
              'Riordino studenti',
              `Spostato "${moved.lastName} ${moved.firstName}" dalla posizione ${fromIndex + 1} alla ${toIndex + 1}.`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );


  const moveStudentToClass = useCallback(
    (
      sourceClassId: string,
      studentId: string,
      targetClassId: string,
      latestIdentity?: {
        lastName: string;
        firstName: string;
        supportNeeds?: StudentSupportTag[];
        exemptFromPenalties?: boolean;
      }
    ): StudentTransferResult => {
      if (sourceClassId === targetClassId) {
        return {
          ok: false,
          error: 'La classe di origine e quella di destinazione coincidono.',
          transferredPlatesCount: 0,
          unmatchedPlatesCount: 0,
          transferredFoldersCount: 0,
          unmatchedFoldersCount: 0,
        };
      }
      let transferResult: StudentTransferResult = {
        ok: false,
        error: 'Trasferimento non eseguito.',
        transferredPlatesCount: 0,
        unmatchedPlatesCount: 0,
        transferredFoldersCount: 0,
        unmatchedFoldersCount: 0,
      };
      commit((prev) => {
        const { nextState, result } = applyStudentTransfer(prev, {
          sourceClassId,
          studentId,
          targetClassId,
          latestIdentity,
        });
        transferResult = result;
        return result.ok ? nextState : prev;
      });
      return transferResult;
    },
    [commit]
  );

  // --- PLATE OPERATIONS ---
  const addPlate = useCallback(
    (
      classId: string,
      input: Omit<Plate, 'id'>
    ) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const maxOrder = target.plates.reduce(
          (max, p, idx) => Math.max(max, p.order ?? idx),
          -1
        );
        const plate: Plate = {
          id: createId('plt'),
          number: input.number,
          order: maxOrder + 1,
          title: input.title.trim(),
          assignedDate: input.assignedDate,
          dueDate: input.dueDate,
          notes: input.notes.trim(),
        };
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  plates: [...c.plates, plate],
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'tavola',
              'Nuova tavola',
              `Aggiunta Tavola ${plate.number}: "${plate.title}".`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const updatePlate = useCallback(
    (classId: string, plateId: string, input: Omit<Plate, 'id'>) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const existing = target?.plates.find((p) => p.id === plateId);
        if (!target || !existing) return prev;
        const nextTitle = input.title.trim();
        const nextNotes = input.notes.trim();
        if (
          existing.number === input.number &&
          existing.title === nextTitle &&
          existing.assignedDate === input.assignedDate &&
          existing.dueDate === input.dueDate &&
          existing.notes === nextNotes
        ) {
          return prev;
        }
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  plates: c.plates.map((p) =>
                    p.id === plateId
                      ? {
                          ...p,
                          number: input.number,
                          title: nextTitle,
                          assignedDate: input.assignedDate,
                          dueDate: input.dueDate,
                          notes: nextNotes,
                        }
                      : p
                  ),
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'tavola',
              'Modifica tavola',
              `Aggiornata Tavola ${input.number}: "${input.title.trim()}" (dati studenti preservati).`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const deletePlate = useCallback(
    (classId: string, plateId: string) => {
      commit((prev) => applyDeletePlate(prev, classId, plateId));
    },
    [commit]
  );

  const updatePlateTitle = useCallback(
    (classId: string, plateId: string, newTitle: string) => {
      const trimmed = newTitle.trim();
      if (!trimmed) return;
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const existing = target?.plates.find((p) => p.id === plateId);
        if (!target || !existing || existing.title === trimmed) return prev;
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  plates: c.plates.map((p) =>
                    p.id === plateId ? { ...p, title: trimmed } : p
                  ),
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'tavola',
              'Rinomina tavola',
              `Tavola ${existing.number}: "${existing.title}" → "${trimmed}".`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const updatePlateImage = useCallback(
    (
      classId: string,
      plateId: string,
      image: { dataUrl: string; fileName: string } | null
    ): boolean => {
      const current = stateRef.current;
      const target = current.classes.find((c) => c.id === classId);
      const existing = target?.plates.find((p) => p.id === plateId);
      if (!target || !existing) return true;
      if (!image && !existing.imageDataUrl) return true;
      if (
        image &&
        existing.imageDataUrl === image.dataUrl &&
        existing.imageName === image.fileName
      ) {
        return true;
      }

      const isPdf = Boolean(
        image?.dataUrl.startsWith('data:application/pdf')
      );
      const actionLabel = !image
        ? 'Rimozione allegato tavola'
        : existing.imageDataUrl
        ? isPdf
          ? 'Sostituzione PDF tavola'
          : 'Sostituzione immagine tavola'
        : isPdf
        ? 'Caricamento PDF tavola'
        : 'Caricamento immagine tavola';

      const nextState: GradebookStoreState = {
        ...current,
        classes: current.classes.map((c) =>
          c.id === classId
            ? {
                ...c,
                plates: c.plates.map((p) => {
                  if (p.id !== plateId) return p;
                  if (image) {
                    return {
                      ...p,
                      imageDataUrl: image.dataUrl,
                      imageName: image.fileName,
                    };
                  }
                  const rest = { ...p };
                  delete rest.imageDataUrl;
                  delete rest.imageName;
                  return rest;
                }),
                updatedAt: new Date().toISOString(),
              }
            : c
        ),
        auditLog: [
          makeLog(
            classId,
            target.name,
            'tavola',
            actionLabel,
            image
              ? `Tavola ${existing.number}: associato ${isPdf ? 'PDF' : 'allegato'} "${image.fileName}".`
              : `Tavola ${existing.number}: rimosso allegato di anteprima.`
          ),
          ...current.auditLog,
        ].slice(0, 500),
      };

      if (!canPersistRef.current) return false;
      stateRef.current = nextState;
      enqueuePersist(nextState);
      setStoreRecord((prev) => ({
        state: nextState,
        history: pushHistoryEntry(prev.history, prev.state, nextState, {
          label: actionLabel,
        }),
      }));
      return true;
    },
    [enqueuePersist]
  );

  const importPlatesFromClass = useCallback(
    (
      targetClassId: string,
      sourceClassId: string,
      mode: PlateImportMode,
      includeAttachments = false
    ): PlateImportResult => {
      if (!canPersistRef.current) {
        return {
          ok: false,
          importedCount: 0,
          skippedCount: 0,
          error: 'Archivio locale non ancora pronto. Riprova tra un istante.',
        };
      }
      const current = stateRef.current;
      const { nextState, result } = applyImportPlatesFromClass(current, {
        targetClassId,
        sourceClassId,
        mode,
        includeAttachments,
      });
      if (!result.ok) {
        return result;
      }
      stateRef.current = nextState;
      enqueuePersist(nextState);
      setStoreRecord((prev) => ({
        state: nextState,
        history: pushHistoryEntry(prev.history, prev.state, nextState),
      }));
      return result;
    },
    [enqueuePersist]
  );

  const importPlatesFromFile = useCallback(
    (
      targetClassId: string,
      entries: ExternalPlateEntry[],
      mode: PlateImportMode,
      sourceFileName?: string
    ): PlateImportResult => {
      if (!canPersistRef.current) {
        return {
          ok: false,
          importedCount: 0,
          skippedCount: 0,
          error: 'Archivio locale non ancora pronto. Riprova tra un istante.',
        };
      }
      const current = stateRef.current;
      const { nextState, result } = applyImportPlatesFromExternalList(current, {
        targetClassId,
        entries,
        mode,
        sourceFileName,
      });
      if (!result.ok) {
        return result;
      }
      stateRef.current = nextState;
      enqueuePersist(nextState);
      setStoreRecord((prev) => ({
        state: nextState,
        history: pushHistoryEntry(prev.history, prev.state, nextState),
      }));
      return result;
    },
    [enqueuePersist]
  );

  const reorderPlate = useCallback(
    (classId: string, plateId: string, direction: 'left' | 'right') => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const shifted = shiftPlateTitle(target.plates, plateId, direction);
        if (!shifted) return prev;

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  plates: shifted.plates,
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'tavola',
              'Spostamento titolo tavola',
              `Spostato titolo "${shifted.movedTitle}" dalla Tavola ${shifted.fromNumber} alla Tavola ${shifted.toNumber} (scambiato con "${shifted.displacedTitle}"; valutazioni invariate).`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  // --- CELL EVALUATION (INDEPENDENT STATUS & GRADE) ---
  const setCellEvaluation = useCallback(
    (
      classId: string,
      studentId: string,
      plateId: string,
      patch: Partial<PlateEvaluation> & { explicitWasNo?: boolean }
    ) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const stu = target?.students.find((s) => s.id === studentId);
        const plate = target?.plates.find((p) => p.id === plateId);
        if (!target || !stu || !plate) return prev;

        const prevCell = target.evaluations[studentId]?.[plateId] ?? EMPTY_EVALUATION;
        const nextCell = computeNextCellEvaluation(prevCell, patch);
        const { status: nextStatus, grade: nextGrade, wasNo: nextWasNo } = nextCell;

        const formatStatusForLog = (
          st: PlateStatus | null,
          wasNoFlag: boolean
        ): string => {
          if (st === 'SI' && wasNoFlag) return 'SI*';
          return st ?? '—';
        };

        const changes: string[] = [];
        if (nextStatus !== prevCell.status || (nextStatus === 'SI' && prevCell.status === 'SI' && nextWasNo !== prevCell.wasNo)) {
          changes.push(
            `Stato: ${formatStatusForLog(prevCell.status, prevCell.wasNo)} → ${formatStatusForLog(nextStatus, nextWasNo)}`
          );
        }
        if (nextGrade !== prevCell.grade) {
          changes.push(
            `Voto: ${formatGradeLabel(prevCell.grade)} → ${formatGradeLabel(nextGrade)}`
          );
        }
        if (nextWasNo !== prevCell.wasNo && patch.explicitWasNo !== undefined) {
          changes.push(`Storico NO: ${nextWasNo ? 'attivo' : 'rimosso'}`);
        }
        if (changes.length === 0) return prev;

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  evaluations: {
                    ...c.evaluations,
                    [studentId]: {
                      ...(c.evaluations[studentId] ?? {}),
                      [plateId]: nextCell,
                    },
                  },
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'valutazione',
              `Valutazione T${plate.number} (${stu.lastName} ${stu.firstName})`,
              changes.join(' · ')
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  // --- FOLDER DELIVERY (CARTELLINA) OPERATIONS ---
  const addFolder = useCallback(
    (classId: string, input: Omit<FolderDelivery, 'id'>) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const folder: FolderDelivery = {
          id: createId('fld'),
          title: input.title.trim(),
          dueDate: input.dueDate,
          plateIds: Array.from(new Set(input.plateIds)),
          notes: input.notes.trim(),
        };
        const interval = formatPlateInterval(folder.plateIds, target.plates);
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  folders: [...c.folders, folder],
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'cartellina',
              'Nuova consegna cartellina',
              `Creata "${folder.title}" (${interval}, scadenza ${folder.dueDate || 'non impostata'}).`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const updateFolder = useCallback(
    (classId: string, folderId: string, input: Omit<FolderDelivery, 'id'>) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const existing = target?.folders.find((f) => f.id === folderId);
        if (!target || !existing) return prev;
        const uniquePlates = Array.from(new Set(input.plateIds));
        const nextTitle = input.title.trim();
        const nextNotes = input.notes.trim();
        const samePlates =
          existing.plateIds.length === uniquePlates.length &&
          existing.plateIds.every((id, idx) => id === uniquePlates[idx]);
        if (
          existing.title === nextTitle &&
          existing.dueDate === input.dueDate &&
          existing.notes === nextNotes &&
          samePlates
        ) {
          return prev;
        }
        const interval = formatPlateInterval(uniquePlates, target.plates);
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  folders: c.folders.map((f) =>
                    f.id === folderId
                      ? {
                          ...f,
                          title: nextTitle,
                          dueDate: input.dueDate,
                          plateIds: uniquePlates,
                          notes: nextNotes,
                        }
                      : f
                  ),
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'cartellina',
              'Modifica consegna cartellina',
              `Aggiornata "${input.title.trim()}" (${interval}, scadenza ${input.dueDate || 'non impostata'}).`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const deleteFolder = useCallback(
    (classId: string, folderId: string) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const folder = target?.folders.find((f) => f.id === folderId);
        if (!target || !folder) return prev;

        const nextRecords: ClassData['folderRecords'] = {};
        for (const [stuId, recMap] of Object.entries(target.folderRecords)) {
          const copy = { ...recMap };
          delete copy[folderId];
          nextRecords[stuId] = copy;
        }

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  folders: c.folders.filter((f) => f.id !== folderId),
                  folderRecords: nextRecords,
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'cartellina',
              'Eliminazione cartellina',
              `Eliminata consegna "${folder.title}".`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const updateFolderStudentRecord = useCallback(
    (
      classId: string,
      studentId: string,
      folderId: string,
      patch: {
        actualDeliveryDate?: string;
        manualDelayDays?: number;
        manualFinalGrade?: number | null;
        manualGradeOverridden?: boolean;
        status?: FolderDeliveryStatus;
        notes?: string;
        extraMissingPlateIds?: string[];
      }
    ) => {
      const patchKeys = Object.keys(patch).filter(
        (k) => patch[k as keyof typeof patch] !== undefined
      );
      const isNotesOnlyPatch =
        patchKeys.length === 1 && patchKeys[0] === 'notes';
      commit(
        (prev) => {
          const target = prev.classes.find((c) => c.id === classId);
          const stu = target?.students.find((s) => s.id === studentId);
          const folder = target?.folders.find((f) => f.id === folderId);
          if (!target || !stu || !folder) return prev;

          const prevRec =
            target.folderRecords[studentId]?.[folderId] ?? EMPTY_FOLDER_RECORD;
          if (prevRec.confirmedSnapshot) {
            // Confirmed evaluations are locked until explicitly reopened
            return prev;
          }

          const sanitizedPatch = { ...patch };
          if (sanitizedPatch.manualDelayDays !== undefined) {
            sanitizedPatch.manualDelayDays = Math.min(
              10,
              Math.max(0, Math.floor(sanitizedPatch.manualDelayDays || 0))
            );
            if (
              sanitizedPatch.status === undefined &&
              sanitizedPatch.manualDelayDays > 0 &&
              prevRec.status === 'da_consegnare'
            ) {
              sanitizedPatch.status = 'consegnata_ritardo';
            }
          }
          if (
            sanitizedPatch.manualFinalGrade !== undefined &&
            sanitizedPatch.manualGradeOverridden === undefined
          ) {
            sanitizedPatch.manualGradeOverridden =
              sanitizedPatch.manualFinalGrade !== null;
          }

          const nextRec = {
            ...prevRec,
            ...sanitizedPatch,
          };

          const extraChanged =
            nextRec.extraMissingPlateIds.length !==
              prevRec.extraMissingPlateIds.length ||
            nextRec.extraMissingPlateIds.some(
              (id, idx) => id !== prevRec.extraMissingPlateIds[idx]
            );
          const recChanged =
            nextRec.actualDeliveryDate !== prevRec.actualDeliveryDate ||
            (nextRec.manualDelayDays ?? 0) !== (prevRec.manualDelayDays ?? 0) ||
            (nextRec.manualFinalGrade ?? null) !==
              (prevRec.manualFinalGrade ?? null) ||
            Boolean(nextRec.manualGradeOverridden) !==
              Boolean(prevRec.manualGradeOverridden) ||
            nextRec.status !== prevRec.status ||
            nextRec.notes !== prevRec.notes ||
            extraChanged;
          if (!recChanged) return prev;

          const detailsParts = [
            `Stato: ${nextRec.status}`,
            `Data: ${nextRec.actualDeliveryDate || '—'}`,
            `Ritardo: ${nextRec.manualDelayDays ?? 0} gg`,
          ];
          if (
            nextRec.manualGradeOverridden &&
            nextRec.manualFinalGrade !== undefined &&
            nextRec.manualFinalGrade !== null
          ) {
            detailsParts.push(
              `Voto manuale: ${formatGradeLabel(nextRec.manualFinalGrade)}`
            );
          }

          return {
            ...prev,
            classes: prev.classes.map((c) =>
              c.id === classId
                ? {
                    ...c,
                    folderRecords: {
                      ...c.folderRecords,
                      [studentId]: {
                        ...(c.folderRecords[studentId] ?? {}),
                        [folderId]: nextRec,
                      },
                    },
                    updatedAt: new Date().toISOString(),
                  }
                : c
            ),
            auditLog: [
              makeLog(
                classId,
                target.name,
                'cartellina',
                `Aggiornamento ${folder.title} (${stu.lastName} ${stu.firstName})`,
                `${detailsParts.join(' · ')}.`
              ),
              ...prev.auditLog,
            ],
          };
        },
        isNotesOnlyPatch
          ? { coalesceKey: `folder-notes:${classId}:${studentId}:${folderId}` }
          : undefined
      );
    },
    [commit]
  );

  const confirmStudentFolder = useCallback(
    (classId: string, studentId: string, folderId: string) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const stu = target?.students.find((s) => s.id === studentId);
        const folder = target?.folders.find((f) => f.id === folderId);
        if (!target || !stu || !folder) return prev;

        const prevRec =
          target.folderRecords[studentId]?.[folderId] ?? EMPTY_FOLDER_RECORD;
        const live = computeLiveFolderEvaluation(
          target,
          studentId,
          folder,
          target.settings
        );
        const now = new Date().toISOString();
        const snapshot = {
          ...live,
          isConfirmed: true,
          confirmedAt: now,
        };

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  folderRecords: {
                    ...c.folderRecords,
                    [studentId]: {
                      ...(c.folderRecords[studentId] ?? {}),
                      [folderId]: {
                        ...prevRec,
                        confirmedSnapshot: snapshot,
                      },
                    },
                  },
                  updatedAt: now,
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'cartellina',
              `Conferma ${folder.title} (${stu.lastName} ${stu.firstName})`,
              `Valutazione bloccata a ${formatGradeLabel(snapshot.finalGrade)} (non modificabile da future variazioni impostazioni).`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const reopenStudentFolder = useCallback(
    (classId: string, studentId: string, folderId: string) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const stu = target?.students.find((s) => s.id === studentId);
        const folder = target?.folders.find((f) => f.id === folderId);
        if (!target || !stu || !folder) return prev;

        const prevRec =
          target.folderRecords[studentId]?.[folderId] ?? EMPTY_FOLDER_RECORD;

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  folderRecords: {
                    ...c.folderRecords,
                    [studentId]: {
                      ...(c.folderRecords[studentId] ?? {}),
                      [folderId]: {
                        ...prevRec,
                        confirmedSnapshot: null,
                      },
                    },
                  },
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'cartellina',
              `Riapertura ${folder.title} (${stu.lastName} ${stu.firstName})`,
              `Valutazione sbloccata: ricalcolo dinamico con i parametri attuali della classe.`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const confirmAllStudentsInFolder = useCallback(
    (classId: string, folderId: string) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const folder = target?.folders.find((f) => f.id === folderId);
        if (!target || !folder) return prev;

        const now = new Date().toISOString();
        const nextFolderRecords = { ...target.folderRecords };

        for (const stu of target.students) {
          const prevRec = nextFolderRecords[stu.id]?.[folderId] ?? EMPTY_FOLDER_RECORD;
          if (!prevRec.confirmedSnapshot) {
            const live = computeLiveFolderEvaluation(
              target,
              stu.id,
              folder,
              target.settings
            );
            nextFolderRecords[stu.id] = {
              ...(nextFolderRecords[stu.id] ?? {}),
              [folderId]: {
                ...prevRec,
                confirmedSnapshot: {
                  ...live,
                  isConfirmed: true,
                  confirmedAt: now,
                },
              },
            };
          }
        }

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? { ...c, folderRecords: nextFolderRecords, updatedAt: now }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'cartellina',
              `Chiusura e conferma "${folder.title}"`,
              `Confermate e bloccate tutte le valutazioni della classe per "${folder.title}".`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  const reopenAllStudentsInFolder = useCallback(
    (classId: string, folderId: string) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        const folder = target?.folders.find((f) => f.id === folderId);
        if (!target || !folder) return prev;

        const nextFolderRecords = { ...target.folderRecords };
        for (const stu of target.students) {
          const prevRec = nextFolderRecords[stu.id]?.[folderId];
          if (prevRec?.confirmedSnapshot) {
            nextFolderRecords[stu.id] = {
              ...(nextFolderRecords[stu.id] ?? {}),
              [folderId]: {
                ...prevRec,
                confirmedSnapshot: null,
              },
            };
          }
        }

        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  folderRecords: nextFolderRecords,
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'cartellina',
              `Riapertura "${folder.title}"`,
              `Sbloccate tutte le valutazioni della classe per "${folder.title}".`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  // --- SETTINGS ---
  const updateClassSettings = useCallback(
    (classId: string, settings: ClassSettings) => {
      commit((prev) => {
        const target = prev.classes.find((c) => c.id === classId);
        if (!target) return prev;
        const s = target.settings;
        if (
          s.penaltyNo === settings.penaltyNo &&
          s.penaltyMissing === settings.penaltyMissing &&
          s.penaltyLatePerDay === settings.penaltyLatePerDay &&
          s.toleranceDays === settings.toleranceDays &&
          s.defaultPlatesPerFolder === settings.defaultPlatesPerFolder &&
          s.roundingMode === settings.roundingMode
        ) {
          return prev;
        }
        return {
          ...prev,
          classes: prev.classes.map((c) =>
            c.id === classId
              ? {
                  ...c,
                  settings: { ...settings },
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
          auditLog: [
            makeLog(
              classId,
              target.name,
              'impostazioni',
              'Modifica parametri di valutazione',
              `NO: -${settings.penaltyNo.toFixed(2)}, Mancante: -${settings.penaltyMissing.toFixed(2)}, Ritardo: -${settings.penaltyLatePerDay.toFixed(2)}/g (tolleranza ${settings.toleranceDays}g), Arrotondamento: ${settings.roundingMode}.`
            ),
            ...prev.auditLog,
          ],
        };
      });
    },
    [commit]
  );

  // --- IMPORT / EXPORT LOGGING ---
  const importSingleClass = useCallback(
    (archive: SingleClassArchive, mode: 'add_new' | 'replace_existing') => {
      commit((prev) => {
        const incoming = normalizeClassData(archive.classData);
        const existingIndex = prev.classes.findIndex((c) => c.id === incoming.id);
        const exists = existingIndex !== -1;
        let nextClass: ClassData;
        let nextClasses: ClassData[];

        if (mode === 'replace_existing' && exists) {
          const prevOrder = prev.classes[existingIndex].order;
          nextClass = {
            ...incoming,
            ...(typeof prevOrder === 'number' ? { order: prevOrder } : {}),
            updatedAt: new Date().toISOString(),
          };
          nextClasses = prev.classes.map((c) =>
            c.id === incoming.id ? nextClass : c
          );
        } else {
          const newId = exists ? createId('cls') : incoming.id;
          const suffix = exists ? ' (Importata)' : '';
          const maxOrder = prev.classes.reduce(
            (max, c, idx) =>
              Math.max(
                max,
                typeof c.order === 'number' && Number.isFinite(c.order)
                  ? c.order
                  : idx
              ),
            -1
          );
          nextClass = {
            ...incoming,
            id: newId,
            name: `${incoming.name}${suffix}`,
            order: maxOrder + 1,
            updatedAt: new Date().toISOString(),
          };
          nextClasses = [...prev.classes, nextClass];
        }

        const importedLogs = (archive.classAuditLog ?? []).map((l) => ({
          ...l,
          classId: nextClass.id,
        }));

        return {
          ...prev,
          activeClassId: nextClass.id,
          classes: nextClasses,
          auditLog: [
            makeLog(
              nextClass.id,
              nextClass.name,
              'archivio',
              'Importazione classe',
              `Importata classe "${nextClass.name}" (${nextClass.students.length} studenti, ${nextClass.plates.length} tavole).`
            ),
            ...prev.auditLog,
            ...importedLogs.filter(
              (il) => !prev.auditLog.some((pl) => pl.id === il.id)
            ),
          ],
        };
      });
    },
    [commit]
  );

  const importFullBackup = useCallback(
    async (backup: FullBackupArchive): Promise<boolean> => {
      if (!canPersistRef.current) return false;
      const normalizedClasses = sortAndNormalizeClasses(backup.classes);
      const restoredActiveClassId =
        backup.activeClassId &&
        normalizedClasses.some((c) => c.id === backup.activeClassId)
          ? backup.activeClassId
          : normalizedClasses[0]?.id ?? null;

      let restoredUiSession: UiSessionState | null = null;
      if (backup.uiSession && typeof backup.uiSession === 'object') {
        const sanitized = sanitizeUiSession(backup.uiSession);
        const { session: reconciled } = reconcileUiSessionWithClasses(
          sanitized,
          normalizedClasses
        );
        restoredUiSession = replaceUiSession({
          ...reconciled,
          activeClassId:
            reconciled.activeClassId &&
            normalizedClasses.some((c) => c.id === reconciled.activeClassId)
              ? reconciled.activeClassId
              : restoredActiveClassId,
        });
      }

      const restoredHistory: StoreHistoryState =
        backup.undoHistory &&
        (backup.undoHistory.past.length > 0 || backup.undoHistory.future.length > 0)
          ? backup.undoHistory
          : EMPTY_STORE_HISTORY;

      const prevState = stateRef.current;
      const nextState: GradebookStoreState = {
        version: backup.version ?? prevState.version,
        activeClassId:
          restoredUiSession?.activeClassId ?? restoredActiveClassId,
        classes: normalizedClasses,
        auditLog: [
          makeLog(
            null,
            'Archivio completo',
            'archivio',
            'Ripristino backup completo',
            `Ripristinate ${normalizedClasses.length} classi dal backup del ${backup.exportedAt.slice(0, 10)}.`
          ),
          ...(backup.auditLog ?? []),
        ].slice(0, 500),
      };

      stateRef.current = nextState;
      historyRef.current = restoredHistory;
      setStoreRecord({
        state: nextState,
        history: restoredHistory,
      });
      if (restoredUiSession) {
        setUiSessionSyncVersion((v) => v + 1);
      }

      if (persistTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      if (inFlightPersistRef.current) {
        try {
          await inFlightPersistRef.current;
        } catch {
          // Proceed with fresh authoritative persist
        }
      }

      const dirtySnap = updateSaveSnap((prev) => markSaveDirty(prev));
      const targetRev = dirtySnap.dirtyRevision;
      updateSaveSnap((prev) => markSaveStarted(prev));

      try {
        const res = await persistArchiveLocally(nextState, {
          trustedNormalized: true,
          uiSession: restoredUiSession ?? loadUiSession(),
          undoHistory: restoredHistory,
          syncMirrorImmediately: true,
        });
        if (!res.ok) {
          const errMsg =
            res.error ||
            'Errore durante il salvataggio locale del backup ripristinato.';
          setStorageError(errMsg);
          updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
          return false;
        }
        setStorageEngine(res.engine);
        setLastSavedAt(res.savedAt);
        setStorageError(null);
        updateSaveSnap((prev) =>
          markLocalPersistSucceeded(prev, targetRev, {
            alsoMarkCleanCheckpoint:
              saveSnapRef.current.dirtyRevision === targetRev,
          })
        );
        return true;
      } catch {
        const errMsg =
          'Errore durante il salvataggio locale del backup ripristinato.';
        setStorageError(errMsg);
        updateSaveSnap((prev) => markSaveFailed(prev, errMsg));
        return false;
      }
    },
    [updateSaveSnap]
  );

  const recordAuditAction = useCallback(
    (
      classId: string | null,
      className: string,
      category: AuditCategory,
      action: string,
      details: string
    ) => {
      if (!canPersistRef.current) return;
      const current = stateRef.current;
      const nextState: GradebookStoreState = {
        ...current,
        auditLog: [
          makeLog(classId, className, category, action, details),
          ...current.auditLog,
        ].slice(0, 500),
      };
      stateRef.current = nextState;
      setStoreRecord((prev) => ({
        state: nextState,
        history: prev.history,
      }));
      // Read-only export logs persist silently without marking school data dirty
      silentPersistPendingRef.current = true;
      void runPersistCycle();
    },
    [runPersistCycle]
  );

  return {
    state,
    storageReady,
    hydrationError,
    retryHydration,
    storageEngine,
    lastSavedAt,
    storageError,
    clearStorageError,
    saveStatus: saveSnapshot.status,
    hasUnsavedChanges: isSaveIndicatorDirty(saveSnapshot),
    isSavingLocal: saveSnapshot.isSaving,
    uiSessionSyncVersion,
    retryLocalSave,
    saveAllLocallyNow,
    markPreferencesDirty,
    getDirtyRevision,
    completeManualSave,
    activeClass,
    undo,
    redo,
    canUndo,
    canRedo,
    undoLabel,
    redoLabel,
    setActiveClass,
    createClass,
    updateClass,
    reorderClasses,
    deleteClass,
    addStudent,
    importStudents,
    updateStudent,
    deleteStudent,
    reorderStudent,
    moveStudentToClass,
    addPlate,
    updatePlate,
    updatePlateTitle,
    updatePlateImage,
    importPlatesFromClass,
    importPlatesFromFile,
    reorderPlate,
    deletePlate,
    setCellEvaluation,
    addFolder,
    updateFolder,
    deleteFolder,
    updateFolderStudentRecord,
    confirmStudentFolder,
    reopenStudentFolder,
    confirmAllStudentsInFolder,
    reopenAllStudentsInFolder,
    updateClassSettings,
    importSingleClass,
    importFullBackup,
    recordAuditAction,
  };
}
