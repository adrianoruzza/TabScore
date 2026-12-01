import type {
  ArchivedStudentHistory,
  AuditLogEntry,
  ClassData,
  ClassSettings,
  FolderCalculationBreakdown,
  FolderDelivery,
  FolderStudentRecord,
  GradebookStoreState,
  Plate,
  PlateEvaluation,
  Student,
  StudentSupportTag,
  StudentTransferFolderSnapshot,
  StudentTransferPlateSnapshot,
  StudentTransferRecord,
} from '../types/gradebook';
import {
  calculateFolderEvaluation,
  EMPTY_FOLDER_RECORD,
  sortPlates,
} from './calculations';
import { createId } from './storage';
import {
  buildStudentDedupeKey,
  normalizeNameValue,
} from './studentImport';

export interface StudentIdentityDraft {
  lastName: string;
  firstName: string;
  supportNeeds?: StudentSupportTag[];
  exemptFromPenalties?: boolean;
}

export type PlateMatchConfidence =
  | 'exact_id'
  | 'number_and_title'
  | 'title_only';

export interface MatchedPlateTransferItem {
  sourcePlate: Plate;
  targetPlate: Plate;
  matchType: PlateMatchConfidence;
  evaluation: PlateEvaluation;
}

export interface UnmatchedPlateTransferItem {
  sourcePlate: Plate;
  evaluation: PlateEvaluation;
  reason: string;
}

export type FolderMatchConfidence =
  | 'exact_id'
  | 'title_and_plates'
  | 'plates_set';

export interface MatchedFolderTransferItem {
  sourceFolder: FolderDelivery;
  targetFolder: FolderDelivery;
  matchType: FolderMatchConfidence;
  sourceRecord: FolderStudentRecord;
  sourceBreakdown: FolderCalculationBreakdown;
  remappedRecord: FolderStudentRecord;
  /** True if the folder is unconfirmed and target class has different penalty/rounding settings */
  affectedByTargetSettings: boolean;
}

export interface UnmatchedFolderTransferItem {
  sourceFolder: FolderDelivery;
  sourceRecord: FolderStudentRecord | null;
  sourceBreakdown: FolderCalculationBreakdown;
  reason: string;
}

export interface StudentTransferAnalysis {
  canTransfer: boolean;
  blockingReason: string | null;
  sourceClassId: string;
  sourceClassName: string;
  targetClassId: string;
  targetClassName: string;
  studentId: string;
  targetStudentId: string;
  resolvedIdentity: {
    lastName: string;
    firstName: string;
    supportNeeds: StudentSupportTag[];
    exemptFromPenalties: boolean;
  };
  hasHomonymInTarget: boolean;
  settingsDiffer: boolean;
  /** Mapping for ALL structurally compatible plates (even if student had empty cell) */
  allPlateIdMap: Record<string, string>;
  matchedPlates: MatchedPlateTransferItem[];
  unmatchedPlates: UnmatchedPlateTransferItem[];
  matchedFolders: MatchedFolderTransferItem[];
  unmatchedFolders: UnmatchedFolderTransferItem[];
  hasIncompatibilities: boolean;
}

export interface StudentTransferResult {
  ok: boolean;
  error?: string;
  transferredPlatesCount: number;
  unmatchedPlatesCount: number;
  transferredFoldersCount: number;
  unmatchedFoldersCount: number;
  studentId?: string;
}

function normalizeTextKey(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

function hasRecordedPlateEvaluation(cell: PlateEvaluation | undefined): boolean {
  if (!cell) return false;
  return cell.status !== null || cell.grade !== null || Boolean(cell.wasNo);
}

function hasRecordedFolderData(
  rec: FolderStudentRecord | undefined,
  breakdown: FolderCalculationBreakdown
): boolean {
  if (rec) {
    if (
      rec.status !== EMPTY_FOLDER_RECORD.status ||
      Boolean(rec.actualDeliveryDate) ||
      (rec.manualDelayDays ?? 0) > 0 ||
      Boolean(rec.notes.trim()) ||
      Boolean(rec.manualGradeOverridden) ||
      (rec.manualFinalGrade !== null && rec.manualFinalGrade !== undefined) ||
      rec.extraMissingPlateIds.length > 0 ||
      rec.confirmedSnapshot !== null
    ) {
      return true;
    }
  }
  return breakdown.finalGrade !== null || breakdown.gradedCount > 0;
}

function areClassSettingsEqual(a: ClassSettings, b: ClassSettings): boolean {
  return (
    a.penaltyNo === b.penaltyNo &&
    a.penaltyMissing === b.penaltyMissing &&
    a.penaltyLatePerDay === b.penaltyLatePerDay &&
    a.toleranceDays === b.toleranceDays &&
    a.defaultPlatesPerFolder === b.defaultPlatesPerFolder &&
    a.roundingMode === b.roundingMode
  );
}

function clonePlateEvaluation(cell: PlateEvaluation): PlateEvaluation {
  return {
    status: cell.status,
    grade: cell.grade,
    wasNo: Boolean(cell.wasNo),
  };
}

function cloneAndRemapConfirmedSnapshot(
  snapshot: FolderCalculationBreakdown,
  plateIdMap: Record<string, string>,
  targetPlatesById: Map<string, Plate>
): FolderCalculationBreakdown {
  return {
    ...snapshot,
    settingsUsed: { ...snapshot.settingsUsed },
    plateItems: snapshot.plateItems.map((item) => {
      const mappedId = plateIdMap[item.plateId];
      const targetPlate = mappedId ? targetPlatesById.get(mappedId) : undefined;
      return {
        ...item,
        plateId: targetPlate ? targetPlate.id : item.plateId,
        plateNumber: targetPlate ? targetPlate.number : item.plateNumber,
        plateTitle: targetPlate ? targetPlate.title : item.plateTitle,
      };
    }),
  };
}

function cloneAndRemapFolderRecord(
  record: FolderStudentRecord,
  plateIdMap: Record<string, string>,
  targetPlatesById: Map<string, Plate>
): FolderStudentRecord {
  const remappedExtraMissing = Array.from(
    new Set(
      (record.extraMissingPlateIds ?? [])
        .map((pid) => plateIdMap[pid])
        .filter((mapped): mapped is string => Boolean(mapped && targetPlatesById.has(mapped)))
    )
  );

  return {
    actualDeliveryDate: record.actualDeliveryDate,
    ...(record.manualDelayDays !== undefined
      ? { manualDelayDays: record.manualDelayDays }
      : {}),
    ...(record.manualFinalGrade !== undefined
      ? { manualFinalGrade: record.manualFinalGrade }
      : {}),
    ...(record.manualGradeOverridden !== undefined
      ? { manualGradeOverridden: record.manualGradeOverridden }
      : {}),
    status: record.status,
    notes: record.notes,
    extraMissingPlateIds: remappedExtraMissing,
    confirmedSnapshot: record.confirmedSnapshot
      ? cloneAndRemapConfirmedSnapshot(
          record.confirmedSnapshot,
          plateIdMap,
          targetPlatesById
        )
      : null,
  };
}

/**
 * Checks whether a list of students (already ordered by `order`) is in Italian
 * alphabetical order by `(lastName, firstName)`.
 */
function compareStudentsIt(
  a: Pick<Student, 'lastName' | 'firstName'>,
  b: Pick<Student, 'lastName' | 'firstName'>
): number {
  const cmpLast = a.lastName.localeCompare(b.lastName, 'it', {
    sensitivity: 'base',
  });
  if (cmpLast !== 0) return cmpLast;
  return a.firstName.localeCompare(b.firstName, 'it', {
    sensitivity: 'base',
  });
}

export function isStudentListAlphabeticallyOrdered(students: Student[]): boolean {
  if (students.length <= 1) return true;
  const sortedByOrder = [...students].sort((a, b) => a.order - b.order);
  for (let i = 1; i < sortedByOrder.length; i++) {
    if (compareStudentsIt(sortedByOrder[i - 1], sortedByOrder[i]) > 0) {
      return false;
    }
  }
  return true;
}

/**
 * Inserts a new or transferred student while respecting the class's existing
 * ordering convention:
 * - If the class is in standard Italian alphabetical order, inserts in
 *   alphabetical position and reindexes `order` cleanly (0..N-1).
 * - If the teacher manually arranged a custom non-alphabetical order, appends
 *   at the end (`maxOrder + 1`) without disturbing existing positions.
 */
export function insertStudentRespectingOrder(
  existingStudents: Student[],
  newStudent: Student
): Student[] {
  const orderedExisting = [...existingStudents].sort((a, b) => a.order - b.order);
  if (orderedExisting.length === 0) {
    return [{ ...newStudent, order: 0 }];
  }

  if (isStudentListAlphabeticallyOrdered(orderedExisting)) {
    const insertIdx = orderedExisting.findIndex(
      (s) => compareStudentsIt(newStudent, s) < 0
    );
    const next = [...orderedExisting];
    if (insertIdx === -1) {
      next.push(newStudent);
    } else {
      next.splice(insertIdx, 0, newStudent);
    }
    return next.map((s, idx) => (s.order === idx ? s : { ...s, order: idx }));
  }

  const maxOrder = orderedExisting.reduce((max, s) => Math.max(max, s.order), -1);
  return [...orderedExisting, { ...newStudent, order: maxOrder + 1 }];
}

/**
 * Builds a strict, unambiguous mapping from source plates to target plates.
 * NEVER associates a grade to a plate with a different title purely because
 * the plate number happens to match.
 */
function buildStrictPlateMap(
  sourcePlates: Plate[],
  targetPlates: Plate[]
): {
  map: Map<string, { targetPlate: Plate; matchType: PlateMatchConfidence }>;
  unmatchedReasons: Map<string, string>;
} {
  const orderedSource = sortPlates(sourcePlates);
  const orderedTarget = sortPlates(targetPlates);

  const map = new Map<
    string,
    { targetPlate: Plate; matchType: PlateMatchConfidence }
  >();
  const unmatchedReasons = new Map<string, string>();
  const claimedTargetIds = new Set<string>();

  const targetById = new Map(orderedTarget.map((p) => [p.id, p]));
  const sourceTitleCounts = new Map<string, number>();
  const targetByTitle = new Map<string, Plate[]>();

  for (const sp of orderedSource) {
    const key = normalizeTextKey(sp.title);
    if (key) {
      sourceTitleCounts.set(key, (sourceTitleCounts.get(key) ?? 0) + 1);
    }
  }
  for (const tp of orderedTarget) {
    const key = normalizeTextKey(tp.title);
    if (key) {
      const list = targetByTitle.get(key) ?? [];
      list.push(tp);
      targetByTitle.set(key, list);
    }
  }

  // Pass 1: Exact ID match (only if title matches or both titles are empty)
  for (const sp of orderedSource) {
    const tp = targetById.get(sp.id);
    if (!tp || claimedTargetIds.has(tp.id)) continue;
    const spTitle = normalizeTextKey(sp.title);
    const tpTitle = normalizeTextKey(tp.title);
    if (spTitle === tpTitle) {
      map.set(sp.id, { targetPlate: tp, matchType: 'exact_id' });
      claimedTargetIds.add(tp.id);
    }
  }

  // Pass 2: Exact plate number AND exact normalized title match (unique)
  for (const sp of orderedSource) {
    if (map.has(sp.id)) continue;
    const spTitle = normalizeTextKey(sp.title);
    const candidates = orderedTarget.filter(
      (tp) =>
        !claimedTargetIds.has(tp.id) &&
        tp.number === sp.number &&
        normalizeTextKey(tp.title) === spTitle
    );
    if (candidates.length === 1) {
      map.set(sp.id, {
        targetPlate: candidates[0],
        matchType: 'number_and_title',
      });
      claimedTargetIds.add(candidates[0].id);
    }
  }

  // Pass 3: Unique non-empty normalized title match across classes (even if number differs)
  for (const sp of orderedSource) {
    if (map.has(sp.id)) continue;
    const spTitle = normalizeTextKey(sp.title);
    if (!spTitle) {
      unmatchedReasons.set(
        sp.id,
        `Tavola ${sp.number} senza titolo univoco non abbinabile in modo sicuro nella classe di destinazione.`
      );
      continue;
    }

    const srcCount = sourceTitleCounts.get(spTitle) ?? 0;
    const targetCandidates = (targetByTitle.get(spTitle) ?? []).filter(
      (tp) => !claimedTargetIds.has(tp.id)
    );

    if (srcCount === 1 && targetCandidates.length === 1) {
      map.set(sp.id, {
        targetPlate: targetCandidates[0],
        matchType: 'title_only',
      });
      claimedTargetIds.add(targetCandidates[0].id);
      continue;
    }

    if (targetCandidates.length > 1 || (srcCount > 1 && targetCandidates.length >= 1)) {
      unmatchedReasons.set(
        sp.id,
        `Titolo "${sp.title}" ambiguo/duplicato tra più tavole: non abbinato automaticamente per evitare errori.`
      );
      continue;
    }

    const sameNumberTarget = orderedTarget.find((tp) => tp.number === sp.number);
    if (sameNumberTarget) {
      unmatchedReasons.set(
        sp.id,
        `Nella classe di destinazione la Tavola ${sameNumberTarget.number} ha un titolo diverso ("${sameNumberTarget.title}"): voto non trasferito per evitare associazioni errate.`
      );
    } else {
      unmatchedReasons.set(
        sp.id,
        `Tavola "${sp.title}" (T${sp.number}) assente nella classe di destinazione.`
      );
    }
  }

  return { map, unmatchedReasons };
}

function plateSetsMatch(mappedIds: string[], targetIds: string[]): boolean {
  const a = new Set(mappedIds);
  const b = new Set(targetIds);
  if (a.size !== b.size) return false;
  for (const id of a) {
    if (!b.has(id)) return false;
  }
  return true;
}

/**
 * Pure pre-flight analysis of moving a student and all their didactic data
 * from `sourceClass` to `targetClass`. Produces zero side effects.
 */
export function analyzeStudentTransfer(
  sourceClass: ClassData,
  studentId: string,
  targetClass: ClassData,
  latestIdentity?: StudentIdentityDraft
): StudentTransferAnalysis {
  const stu = sourceClass.students.find((s) => s.id === studentId);
  const nextLast = normalizeNameValue(
    latestIdentity ? latestIdentity.lastName : stu?.lastName ?? ''
  );
  const nextFirst = normalizeNameValue(
    latestIdentity ? latestIdentity.firstName : stu?.firstName ?? ''
  );
  const rawTags = latestIdentity ? latestIdentity.supportNeeds : stu?.supportNeeds;
  const normalizedTags: StudentSupportTag[] = (['DSA', 'BES', 'H'] as const).filter(
    (tag) => rawTags?.includes(tag)
  );
  const rawExempt =
    latestIdentity && latestIdentity.exemptFromPenalties !== undefined
      ? latestIdentity.exemptFromPenalties
      : stu?.exemptFromPenalties;
  const effectiveExempt = normalizedTags.length > 0 && Boolean(rawExempt);

  const emptyBase: StudentTransferAnalysis = {
    canTransfer: false,
    blockingReason: null,
    sourceClassId: sourceClass.id,
    sourceClassName: sourceClass.name,
    targetClassId: targetClass.id,
    targetClassName: targetClass.name,
    studentId,
    targetStudentId: studentId,
    resolvedIdentity: {
      lastName: nextLast,
      firstName: nextFirst,
      supportNeeds: normalizedTags,
      exemptFromPenalties: effectiveExempt,
    },
    hasHomonymInTarget: false,
    settingsDiffer: !areClassSettingsEqual(sourceClass.settings, targetClass.settings),
    allPlateIdMap: {},
    matchedPlates: [],
    unmatchedPlates: [],
    matchedFolders: [],
    unmatchedFolders: [],
    hasIncompatibilities: false,
  };

  if (sourceClass.id === targetClass.id) {
    return {
      ...emptyBase,
      blockingReason: 'La classe di origine e quella di destinazione coincidono.',
    };
  }
  if (!stu) {
    return {
      ...emptyBase,
      blockingReason: 'Studente non trovato nella classe di origine.',
    };
  }
  if (!nextLast && !nextFirst) {
    return {
      ...emptyBase,
      blockingReason: 'Inserisci almeno il cognome o il nome dello studente.',
    };
  }

  const dedupeKey = buildStudentDedupeKey(nextLast, nextFirst);
  const collidingTargetStudent = targetClass.students.find((s) => s.id === stu.id);
  if (
    collidingTargetStudent &&
    buildStudentDedupeKey(
      collidingTargetStudent.lastName,
      collidingTargetStudent.firstName
    ) === dedupeKey
  ) {
    return {
      ...emptyBase,
      blockingReason: `Lo studente è già presente nella classe "${targetClass.name}" (duplicato impedito).`,
    };
  }

  const usedTargetIds = new Set(targetClass.students.map((s) => s.id));
  let resolvedTargetStudentId = stu.id;
  if (usedTargetIds.has(resolvedTargetStudentId)) {
    do {
      resolvedTargetStudentId = createId('stu');
    } while (usedTargetIds.has(resolvedTargetStudentId) || resolvedTargetStudentId === stu.id);
  }

  const hasHomonymInTarget = targetClass.students.some(
    (s) => buildStudentDedupeKey(s.lastName, s.firstName) === dedupeKey
  );

  const { map: plateMap, unmatchedReasons } = buildStrictPlateMap(
    sourceClass.plates,
    targetClass.plates
  );
  const allPlateIdMap: Record<string, string> = {};
  for (const [srcId, entry] of plateMap.entries()) {
    allPlateIdMap[srcId] = entry.targetPlate.id;
  }

  const sourceEvaluations = sourceClass.evaluations[studentId] ?? {};
  const matchedPlates: MatchedPlateTransferItem[] = [];
  const unmatchedPlates: UnmatchedPlateTransferItem[] = [];

  for (const sp of sortPlates(sourceClass.plates)) {
    const cell = sourceEvaluations[sp.id];
    if (!hasRecordedPlateEvaluation(cell)) continue;
    const evalClone = clonePlateEvaluation(cell);
    const match = plateMap.get(sp.id);
    if (match) {
      matchedPlates.push({
        sourcePlate: sp,
        targetPlate: match.targetPlate,
        matchType: match.matchType,
        evaluation: evalClone,
      });
    } else {
      unmatchedPlates.push({
        sourcePlate: sp,
        evaluation: evalClone,
        reason:
          unmatchedReasons.get(sp.id) ??
          `Tavola ${sp.number} ("${sp.title}") non compatibile con la classe di destinazione.`,
      });
    }
  }

  // Strict folder matching (by exact ID, unique normalized title, or identical mapped plate set)
  const sourceFolderRecords = sourceClass.folderRecords[studentId] ?? {};
  const targetPlatesById = new Map(targetClass.plates.map((p) => [p.id, p]));
  const claimedTargetFolderIds = new Set<string>();
  const settingsDiffer = !areClassSettingsEqual(
    sourceClass.settings,
    targetClass.settings
  );

  const matchedFolders: MatchedFolderTransferItem[] = [];
  const unmatchedFolders: UnmatchedFolderTransferItem[] = [];

  for (const sf of sourceClass.folders) {
    const rec = sourceFolderRecords[sf.id];
    const breakdown = calculateFolderEvaluation(sourceClass, studentId, sf);
    if (!hasRecordedFolderData(rec, breakdown)) continue;

    // Check if ALL plates of source folder exist in target via our strict plate map
    const uniqueSrcPlateIds = Array.from(new Set(sf.plateIds));
    const missingPlatesInTarget = uniqueSrcPlateIds.filter((pid) => !allPlateIdMap[pid]);
    const mappedTargetPlateIds = uniqueSrcPlateIds
      .map((pid) => allPlateIdMap[pid])
      .filter((id): id is string => Boolean(id));

    let candidateFolder: FolderDelivery | undefined;
    let matchType: FolderMatchConfidence | null = null;

    // 1. Exact ID match
    const byId = targetClass.folders.find(
      (tf) => tf.id === sf.id && !claimedTargetFolderIds.has(tf.id)
    );
    if (byId) {
      candidateFolder = byId;
      matchType = 'exact_id';
    }

    // 2. Unique normalized title match
    if (!candidateFolder) {
      const sfTitle = normalizeTextKey(sf.title);
      if (sfTitle) {
        const byTitle = targetClass.folders.filter(
          (tf) =>
            !claimedTargetFolderIds.has(tf.id) &&
            normalizeTextKey(tf.title) === sfTitle
        );
        if (byTitle.length === 1) {
          candidateFolder = byTitle[0];
          matchType = 'title_and_plates';
        }
      }
    }

    // 3. Identical non-empty mapped plate set match (if title differed)
    if (
      !candidateFolder &&
      missingPlatesInTarget.length === 0 &&
      mappedTargetPlateIds.length > 0
    ) {
      const byPlateSet = targetClass.folders.filter(
        (tf) =>
          !claimedTargetFolderIds.has(tf.id) &&
          plateSetsMatch(mappedTargetPlateIds, tf.plateIds)
      );
      if (byPlateSet.length === 1) {
        candidateFolder = byPlateSet[0];
        matchType = 'plates_set';
      }
    }

    if (!candidateFolder || !matchType) {
      unmatchedFolders.push({
        sourceFolder: sf,
        sourceRecord: rec ?? null,
        sourceBreakdown: breakdown,
        reason: `Cartellina "${sf.title}" non presente nella classe di destinazione.`,
      });
      continue;
    }

    // Verify structural compatibility of folder's plates so folder data is NEVER attached to wrong plates
    const platesStructurallyCompatible =
      missingPlatesInTarget.length === 0 &&
      plateSetsMatch(mappedTargetPlateIds, candidateFolder.plateIds);

    if (!platesStructurallyCompatible) {
      unmatchedFolders.push({
        sourceFolder: sf,
        sourceRecord: rec ?? null,
        sourceBreakdown: breakdown,
        reason: `La cartellina "${candidateFolder.title}" nella classe di destinazione contiene tavole differenti rispetto a "${sf.title}": dati non sovrascritti e conservati nello storico.`,
      });
      continue;
    }

    claimedTargetFolderIds.add(candidateFolder.id);
    const effectiveRec: FolderStudentRecord = rec
      ? rec
      : { ...EMPTY_FOLDER_RECORD };
    const remappedRecord = cloneAndRemapFolderRecord(
      effectiveRec,
      allPlateIdMap,
      targetPlatesById
    );
    const affectedByTargetSettings =
      settingsDiffer &&
      !remappedRecord.confirmedSnapshot &&
      breakdown.finalGrade !== null;

    matchedFolders.push({
      sourceFolder: sf,
      targetFolder: candidateFolder,
      matchType,
      sourceRecord: effectiveRec,
      sourceBreakdown: breakdown,
      remappedRecord,
      affectedByTargetSettings,
    });
  }

  const hasIncompatibilities =
    unmatchedPlates.length > 0 ||
    unmatchedFolders.length > 0 ||
    matchedFolders.some((f) => f.affectedByTargetSettings);

  return {
    canTransfer: true,
    blockingReason: null,
    sourceClassId: sourceClass.id,
    sourceClassName: sourceClass.name,
    targetClassId: targetClass.id,
    targetClassName: targetClass.name,
    studentId: stu.id,
    targetStudentId: resolvedTargetStudentId,
    resolvedIdentity: {
      lastName: nextLast,
      firstName: nextFirst,
      supportNeeds: normalizedTags,
      exemptFromPenalties: effectiveExempt,
    },
    hasHomonymInTarget,
    settingsDiffer,
    allPlateIdMap,
    matchedPlates,
    unmatchedPlates,
    matchedFolders,
    unmatchedFolders,
    hasIncompatibilities,
  };
}

function verifyTargetClassTransferIntegrity(
  originalTarget: ClassData,
  nextTarget: ClassData,
  analysis: StudentTransferAnalysis
): { ok: true } | { ok: false; error: string } {
  const movedMatches = nextTarget.students.filter(
    (s) => s.id === analysis.targetStudentId
  );
  if (movedMatches.length !== 1) {
    return {
      ok: false,
      error:
        'Verifica post-trasferimento fallita: studente non presente in modo univoco nella classe di destinazione.',
    };
  }

  // Verify no existing students in target class were lost or altered
  if (nextTarget.students.length !== originalTarget.students.length + 1) {
    return {
      ok: false,
      error:
        'Verifica post-trasferimento fallita: conteggio studenti nella classe di destinazione incoerente.',
    };
  }
  for (const prevStu of originalTarget.students) {
    const stillPresent = nextTarget.students.find((s) => s.id === prevStu.id);
    if (
      !stillPresent ||
      stillPresent.lastName !== prevStu.lastName ||
      stillPresent.firstName !== prevStu.firstName
    ) {
      return {
        ok: false,
        error:
          'Verifica post-trasferimento fallita: rilevata alterazione involontaria di un altro studente.',
      };
    }
    if (nextTarget.evaluations[prevStu.id] !== originalTarget.evaluations[prevStu.id]) {
      return {
        ok: false,
        error:
          'Verifica post-trasferimento fallita: valutazioni di un altro studente alterate.',
      };
    }
    if (
      nextTarget.folderRecords[prevStu.id] !==
      originalTarget.folderRecords[prevStu.id]
    ) {
      return {
        ok: false,
        error:
          'Verifica post-trasferimento fallita: cartelline di un altro studente alterate.',
      };
    }
  }

  // Verify settings of target class remained completely untouched
  if (!areClassSettingsEqual(originalTarget.settings, nextTarget.settings)) {
    return {
      ok: false,
      error:
        'Verifica post-trasferimento fallita: le impostazioni della classe di destinazione non devono essere alterate.',
    };
  }

  // Verify every matched plate evaluation was transferred identically
  const targetStuEvals = nextTarget.evaluations[analysis.targetStudentId] ?? {};
  for (const mp of analysis.matchedPlates) {
    const written = targetStuEvals[mp.targetPlate.id];
    if (
      !written ||
      written.status !== mp.evaluation.status ||
      written.grade !== mp.evaluation.grade ||
      written.wasNo !== mp.evaluation.wasNo
    ) {
      return {
        ok: false,
        error: `Verifica post-trasferimento fallita per Tavola ${mp.targetPlate.number}.`,
      };
    }
  }

  // Verify every matched folder record was transferred identically
  const targetStuFolders = nextTarget.folderRecords[analysis.targetStudentId] ?? {};
  for (const mf of analysis.matchedFolders) {
    const written = targetStuFolders[mf.targetFolder.id];
    if (
      !written ||
      written.status !== mf.remappedRecord.status ||
      written.actualDeliveryDate !== mf.remappedRecord.actualDeliveryDate ||
      written.manualDelayDays !== mf.remappedRecord.manualDelayDays ||
      written.notes !== mf.remappedRecord.notes ||
      written.manualFinalGrade !== mf.remappedRecord.manualFinalGrade ||
      written.manualGradeOverridden !== mf.remappedRecord.manualGradeOverridden
    ) {
      return {
        ok: false,
        error: `Verifica post-trasferimento fallita per cartellina "${mf.targetFolder.title}".`,
      };
    }
  }

  return { ok: true };
}

/**
 * Atomically executes a complete, verified student transfer between two classes.
 * Source student data is ONLY removed after post-write verification on the
 * destination class succeeds. Original data is also preserved in
 * `archivedStudentHistories` and `movedStudent.transferHistory` so zero
 * information is ever lost (including any incompatible plates/folders).
 */
export function applyStudentTransfer(
  prevState: GradebookStoreState,
  input: {
    sourceClassId: string;
    studentId: string;
    targetClassId: string;
    latestIdentity?: StudentIdentityDraft;
    now?: string;
  }
): { nextState: GradebookStoreState; result: StudentTransferResult } {
  const sourceClass = prevState.classes.find((c) => c.id === input.sourceClassId);
  const targetClass = prevState.classes.find((c) => c.id === input.targetClassId);
  const stu = sourceClass?.students.find((s) => s.id === input.studentId);

  if (!sourceClass || !targetClass || !stu) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        error: 'Classe di origine, classe di destinazione o studente non trovato.',
        transferredPlatesCount: 0,
        unmatchedPlatesCount: 0,
        transferredFoldersCount: 0,
        unmatchedFoldersCount: 0,
      },
    };
  }

  const analysis = analyzeStudentTransfer(
    sourceClass,
    input.studentId,
    targetClass,
    input.latestIdentity
  );

  if (!analysis.canTransfer) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        error: analysis.blockingReason ?? 'Trasferimento non consentito.',
        transferredPlatesCount: 0,
        unmatchedPlatesCount: 0,
        transferredFoldersCount: 0,
        unmatchedFoldersCount: 0,
      },
    };
  }

  const now = input.now ?? new Date().toISOString();
  const { lastName, firstName, supportNeeds, exemptFromPenalties } =
    analysis.resolvedIdentity;

  // Build rich transfer history record (preserving BOTH transferred and unmatched items)
  const plateSnapshots: StudentTransferPlateSnapshot[] = [
    ...analysis.matchedPlates.map((mp) => ({
      plateId: mp.sourcePlate.id,
      plateNumber: mp.sourcePlate.number,
      plateTitle: mp.sourcePlate.title,
      status: mp.evaluation.status,
      grade: mp.evaluation.grade,
      wasNo: mp.evaluation.wasNo,
      transferredToPlateId: mp.targetPlate.id,
    })),
    ...analysis.unmatchedPlates.map((up) => ({
      plateId: up.sourcePlate.id,
      plateNumber: up.sourcePlate.number,
      plateTitle: up.sourcePlate.title,
      status: up.evaluation.status,
      grade: up.evaluation.grade,
      wasNo: up.evaluation.wasNo,
      transferredToPlateId: null,
      incompatibilityReason: up.reason,
    })),
  ].sort((a, b) => a.plateNumber - b.plateNumber);

  const folderSnapshots: StudentTransferFolderSnapshot[] = [
    ...analysis.matchedFolders.map((mf) => ({
      folderId: mf.sourceFolder.id,
      folderTitle: mf.sourceFolder.title,
      status: mf.sourceRecord.status,
      actualDeliveryDate: mf.sourceRecord.actualDeliveryDate,
      manualDelayDays: mf.sourceBreakdown.chargeableDelayDays,
      rawDelayDays: mf.sourceBreakdown.rawDelayDays,
      initialAverage: mf.sourceBreakdown.initialAverage,
      penaltyTotal:
        Math.round(
          (mf.sourceBreakdown.penaltyNoTotal +
            mf.sourceBreakdown.penaltyMissingTotal +
            mf.sourceBreakdown.penaltyDelayTotal) *
            100
        ) / 100,
      finalGrade: mf.sourceBreakdown.finalGrade,
      isConfirmed: mf.sourceBreakdown.isConfirmed,
      ...(mf.sourceRecord.notes ? { notes: mf.sourceRecord.notes } : {}),
      transferredToFolderId: mf.targetFolder.id,
    })),
    ...analysis.unmatchedFolders.map((uf) => ({
      folderId: uf.sourceFolder.id,
      folderTitle: uf.sourceFolder.title,
      status: uf.sourceRecord?.status ?? EMPTY_FOLDER_RECORD.status,
      actualDeliveryDate: uf.sourceRecord?.actualDeliveryDate ?? '',
      manualDelayDays: uf.sourceBreakdown.chargeableDelayDays,
      rawDelayDays: uf.sourceBreakdown.rawDelayDays,
      initialAverage: uf.sourceBreakdown.initialAverage,
      penaltyTotal:
        Math.round(
          (uf.sourceBreakdown.penaltyNoTotal +
            uf.sourceBreakdown.penaltyMissingTotal +
            uf.sourceBreakdown.penaltyDelayTotal) *
            100
        ) / 100,
      finalGrade: uf.sourceBreakdown.finalGrade,
      isConfirmed: uf.sourceBreakdown.isConfirmed,
      ...(uf.sourceRecord?.notes ? { notes: uf.sourceRecord.notes } : {}),
      transferredToFolderId: null,
      incompatibilityReason: uf.reason,
    })),
  ];

  const transferRecord: StudentTransferRecord = {
    id: createId('trf'),
    fromClassId: sourceClass.id,
    fromClassName: sourceClass.name,
    toClassId: targetClass.id,
    toClassName: targetClass.name,
    movedAt: now,
    plates: plateSnapshots,
    folders: folderSnapshots,
  };

  // Preserve student's unique ID (or non-colliding ID on legacy seed collision) and all profile fields
  const targetStudentId = analysis.targetStudentId;
  const movedStudent: Student = {
    id: targetStudentId,
    lastName,
    firstName,
    order: targetClass.students.length,
    ...(supportNeeds.length > 0 ? { supportNeeds } : {}),
    ...(exemptFromPenalties ? { exemptFromPenalties: true } : {}),
    transferHistory: [...(stu.transferHistory ?? []), transferRecord],
  };

  // Step 1: Build destination class state first (before touching source class)
  const nextTargetStudents = insertStudentRespectingOrder(
    targetClass.students,
    movedStudent
  );

  const transferredEvalMap: Record<string, PlateEvaluation> = {};
  for (const mp of analysis.matchedPlates) {
    transferredEvalMap[mp.targetPlate.id] = clonePlateEvaluation(mp.evaluation);
  }
  const nextTargetEvaluations: ClassData['evaluations'] =
    Object.keys(transferredEvalMap).length > 0
      ? {
          ...targetClass.evaluations,
          [targetStudentId]: transferredEvalMap,
        }
      : targetClass.evaluations;

  const transferredFolderMap: Record<string, FolderStudentRecord> = {};
  for (const mf of analysis.matchedFolders) {
    transferredFolderMap[mf.targetFolder.id] = mf.remappedRecord;
  }
  const nextTargetFolderRecords: ClassData['folderRecords'] =
    Object.keys(transferredFolderMap).length > 0
      ? {
          ...targetClass.folderRecords,
          [targetStudentId]: transferredFolderMap,
        }
      : targetClass.folderRecords;

  const nextTargetClass: ClassData = {
    ...targetClass,
    students: nextTargetStudents,
    evaluations: nextTargetEvaluations,
    folderRecords: nextTargetFolderRecords,
    updatedAt: now,
  };

  // Step 2: Verify destination integrity BEFORE removing anything from source class
  const verification = verifyTargetClassTransferIntegrity(
    targetClass,
    nextTargetClass,
    analysis
  );
  if (!verification.ok) {
    return {
      nextState: prevState,
      result: {
        ok: false,
        error: verification.error,
        transferredPlatesCount: 0,
        unmatchedPlatesCount: 0,
        transferredFoldersCount: 0,
        unmatchedFoldersCount: 0,
      },
    };
  }

  // Step 3: Archive complete original records on source class and remove active entries safely
  const sourceEvaluations = sourceClass.evaluations[stu.id] ?? {};
  const sourceFolderRecords = sourceClass.folderRecords[stu.id] ?? {};
  const clonedSourceEvals: Record<string, PlateEvaluation> = {};
  for (const [pid, ev] of Object.entries(sourceEvaluations)) {
    clonedSourceEvals[pid] = clonePlateEvaluation(ev);
  }
  const clonedSourceFolders: Record<string, FolderStudentRecord> = {};
  for (const [fid, rec] of Object.entries(sourceFolderRecords)) {
    clonedSourceFolders[fid] = {
      ...rec,
      extraMissingPlateIds: [...(rec.extraMissingPlateIds ?? [])],
      confirmedSnapshot: rec.confirmedSnapshot
        ? {
            ...rec.confirmedSnapshot,
            settingsUsed: { ...rec.confirmedSnapshot.settingsUsed },
            plateItems: rec.confirmedSnapshot.plateItems.map((i) => ({ ...i })),
          }
        : null,
    };
  }

  const archivedEntry: ArchivedStudentHistory = {
    studentId: stu.id,
    lastName,
    firstName,
    ...(supportNeeds.length > 0 ? { supportNeeds } : {}),
    ...(exemptFromPenalties ? { exemptFromPenalties: true } : {}),
    movedAt: now,
    toClassId: targetClass.id,
    toClassName: targetClass.name,
    evaluations: clonedSourceEvals,
    folderRecords: clonedSourceFolders,
  };

  const reindexedSourceStudents = sourceClass.students
    .filter((s) => s.id !== stu.id)
    .sort((a, b) => a.order - b.order)
    .map((s, idx) => (s.order === idx ? s : { ...s, order: idx }));

  const nextSourceEvaluations = { ...sourceClass.evaluations };
  delete nextSourceEvaluations[stu.id];
  const nextSourceFolderRecords = { ...sourceClass.folderRecords };
  delete nextSourceFolderRecords[stu.id];

  const nextSourceClass: ClassData = {
    ...sourceClass,
    students: reindexedSourceStudents,
    evaluations: nextSourceEvaluations,
    folderRecords: nextSourceFolderRecords,
    archivedStudentHistories: [
      ...(sourceClass.archivedStudentHistories ?? []),
      archivedEntry,
    ],
    updatedAt: now,
  };

  const fullName = `${lastName} ${firstName}`.trim();
  const incompatibleNote =
    analysis.unmatchedPlates.length > 0 || analysis.unmatchedFolders.length > 0
      ? ` (${analysis.unmatchedPlates.length} tavole e ${analysis.unmatchedFolders.length} cartelline non compatibili conservate nello storico)`
      : '';

  const auditEntry: AuditLogEntry = {
    id: createId('log'),
    timestamp: now,
    classId: targetClass.id,
    className: targetClass.name,
    category: 'studente',
    action: 'Trasferimento completo studente',
    details: `Trasferito "${fullName}" da "${sourceClass.name}" a "${targetClass.name}": ${analysis.matchedPlates.length} valutazioni tavole e ${analysis.matchedFolders.length} cartelline trasferite${incompatibleNote}.`,
  };

  const nextState: GradebookStoreState = {
    ...prevState,
    classes: prevState.classes.map((c) => {
      if (c.id === sourceClass.id) return nextSourceClass;
      if (c.id === targetClass.id) return nextTargetClass;
      return c;
    }),
    auditLog: [auditEntry, ...prevState.auditLog].slice(0, 500),
  };

  return {
    nextState,
    result: {
      ok: true,
      transferredPlatesCount: analysis.matchedPlates.length,
      unmatchedPlatesCount: analysis.unmatchedPlates.length,
      transferredFoldersCount: analysis.matchedFolders.length,
      unmatchedFoldersCount: analysis.unmatchedFolders.length,
      studentId: targetStudentId,
    },
  };
}
