import type { PlateEvaluation, PlateStatus } from '../types/gradebook';
import {
  clampGrade,
  formatDecimalIt,
  formatGradeLabel,
} from './calculations';

export const GRADE_MIN = 2;
export const GRADE_MAX = 10;
export const GRADE_STEP = 0.25;

export interface GradeScaleStep {
  index: number;
  value: number;
  label: string;
  decimalLabel: string;
  isInteger: boolean;
  isHalf: boolean;
}

/**
 * Single source of truth for TabScore's discrete Italian school grade scale:
 * 2 to 10 in 0.25 increments (33 exact steps: 2, 2+, 2½, 3-, 3, ..., 10-, 10).
 * Matches RapidGradePicker and formatGradeLabel 1:1.
 */
export const GRADE_SCALE_STEPS: readonly GradeScaleStep[] = Object.freeze(
  Array.from(
    { length: Math.round((GRADE_MAX - GRADE_MIN) / GRADE_STEP) + 1 },
    (_, index) => {
      const value = Number((GRADE_MIN + index * GRADE_STEP).toFixed(2));
      const frac = Number((value - Math.floor(value)).toFixed(2));
      return Object.freeze({
        index,
        value,
        label: formatGradeLabel(value),
        decimalLabel: formatDecimalIt(value, 2),
        isInteger: frac === 0,
        isHalf: frac === 0.5,
      });
    }
  )
);

export const GRADE_SCALE_MAX_INDEX = GRADE_SCALE_STEPS.length - 1;

export function clampScaleIndex(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(GRADE_SCALE_MAX_INDEX, Math.round(index)));
}

/**
 * Maps any numeric grade to the nearest discrete scale index (0..32).
 * When grade is null/undefined, defaults to fallbackGrade (6 -> index 16).
 */
export function gradeToScaleIndex(
  grade: number | null | undefined,
  fallbackGrade = 6
): number {
  const numeric =
    grade !== null && grade !== undefined && Number.isFinite(grade)
      ? grade
      : fallbackGrade;
  const clamped = clampGrade(numeric);
  const rawIndex = Math.round((clamped - GRADE_MIN) / GRADE_STEP);
  return clampScaleIndex(rawIndex);
}

/**
 * Maps a normalized horizontal position ratio in [0, 1] proportionally onto
 * the exact discrete grade scale (33 evenly spaced steps, zero ambiguity).
 */
export function ratioToScaleIndex(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0;
  const clampedRatio = Math.max(0, Math.min(1, ratio));
  return clampScaleIndex(Math.round(clampedRatio * GRADE_SCALE_MAX_INDEX));
}

export function scaleIndexToRatio(index: number): number {
  return clampScaleIndex(index) / GRADE_SCALE_MAX_INDEX;
}

export function getScaleStep(index: number): GradeScaleStep {
  return GRADE_SCALE_STEPS[clampScaleIndex(index)];
}

/**
 * Pure state-transition rule for updating a single (student, plate) evaluation cell.
 *
 * Delivery status automation rules (independent of grade input mode):
 * 1. Explicit status changes (`patch.status !== undefined`) preserve TabScore's
 *    existing `wasNo` history semantics (`NO` sets `wasNo = true`; `SI` preserves
 *    prior `wasNo` so `NO -> SI` becomes `SI*`; `ASS`/`WIP`/`null` clear `wasNo`).
 * 2. Entering a numeric grade (`patch.grade !== null`) without an explicit status:
 *    - If the plate is currently marked `NO`, automatically transition to `SI*`
 *      (`status: 'SI'`, `wasNo: true`).
 *    - If the plate currently has no grade (`prevCell.grade === null`) and is not `NO`,
 *      automatically set `status: 'SI'` while preserving `prevCell.wasNo`
 *      (`SI` when no prior `NO`; `SI*` if `wasNo` was already true).
 *    - If a grade is already present (`prevCell.grade !== null`) and status is not `NO`,
 *      modifying the grade does NOT alter the existing delivery status or `wasNo`.
 * 3. Deleting a grade (`patch.grade === null`) without an explicit status does NOT
 *    alter the existing delivery status or `wasNo`.
 */
export function computeNextCellEvaluation(
  prevCell: PlateEvaluation,
  patch: Partial<PlateEvaluation> & { explicitWasNo?: boolean }
): PlateEvaluation {
  const nextGrade: number | null =
    patch.grade !== undefined
      ? patch.grade === null
        ? null
        : clampGrade(patch.grade)
      : prevCell.grade;

  let nextStatus: PlateStatus | null = prevCell.status;
  let nextWasNo: boolean = prevCell.wasNo;

  if (patch.status !== undefined) {
    nextStatus = patch.status;
    if (patch.explicitWasNo !== undefined) {
      nextWasNo = patch.explicitWasNo;
    } else if (patch.status === 'NO') {
      nextWasNo = true;
    } else if (patch.status === 'SI') {
      nextWasNo = prevCell.wasNo;
    } else {
      nextWasNo = false;
    }
  } else {
    if (patch.grade !== undefined && patch.grade !== null) {
      if (prevCell.status === 'NO') {
        nextStatus = 'SI';
        nextWasNo = true;
      } else if (prevCell.grade === null) {
        nextStatus = 'SI';
        nextWasNo = prevCell.wasNo;
      }
      // When prevCell.grade !== null and prevCell.status !== 'NO',
      // keep existing status and wasNo untouched.
    }
    if (patch.explicitWasNo !== undefined) {
      nextWasNo = patch.explicitWasNo;
    }
  }

  return {
    status: nextStatus,
    grade: nextGrade,
    wasNo: nextWasNo,
  };
}

export interface GradeCellHatchInfo {
  status: 'NO' | 'WIP' | 'ASS';
  className: string;
  mobileBorderClass: string;
  srLabel: string;
  tooltipHint: string;
}

/**
 * Returns the diagonal hatch visual descriptor for an ungraded plate cell
 * marked NO, WIP, or ASS; returns null when graded or for SI / empty status.
 */
export function getGradeCellHatchInfo(
  status: PlateStatus | null,
  grade: number | null
): GradeCellHatchInfo | null {
  if (grade !== null) return null;
  if (status === 'NO') {
    return {
      status: 'NO',
      className: 'grade-cell-no-hatch',
      mobileBorderClass: 'border-violet-200/90',
      srLabel: 'Non consegnata',
      tooltipHint:
        'Non consegnata (NO) — clicca per assegnare un voto (passa a SI*)',
    };
  }
  if (status === 'WIP') {
    return {
      status: 'WIP',
      className: 'grade-cell-wip-hatch',
      mobileBorderClass: 'border-orange-200',
      srLabel: 'In lavorazione',
      tooltipHint:
        'In lavorazione (WIP) — clicca per assegnare un voto (passa a SI)',
    };
  }
  if (status === 'ASS') {
    return {
      status: 'ASS',
      className: 'grade-cell-ass-hatch',
      mobileBorderClass: 'border-yellow-300',
      srLabel: 'Assente',
      tooltipHint:
        'Assente (ASS) — clicca per assegnare un voto (passa a SI)',
    };
  }
  return null;
}
