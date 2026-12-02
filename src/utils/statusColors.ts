import type { FolderDeliveryStatus, PlateStatus } from '../types/gradebook';
import type { CellColorMode } from './uiSessionState';

export interface StatusColorStyleSet {
  cellClass: string;
  badgeClass: string;
  buttonClass: string;
  legendClass: string;
}

const SOFT_PLATE_STATUS_STYLES: Record<PlateStatus, StatusColorStyleSet> = {
  SI: {
    cellClass: 'bg-emerald-100/85 text-emerald-950 hover:bg-emerald-200/70',
    badgeClass: 'bg-emerald-100/90 text-emerald-900 border-emerald-200',
    buttonClass:
      'bg-emerald-100 text-emerald-900 border-emerald-400 hover:bg-emerald-200/70',
    legendClass: 'border-emerald-200 bg-emerald-100 text-emerald-900',
  },
  NO: {
    cellClass: 'bg-rose-100/85 text-rose-950 hover:bg-rose-200/70',
    badgeClass: 'bg-rose-100/90 text-rose-900 border-rose-200',
    buttonClass:
      'bg-rose-100 text-rose-900 border-rose-400 hover:bg-rose-200/70',
    legendClass: 'border-rose-200 bg-rose-100 text-rose-900',
  },
  WIP: {
    cellClass: 'bg-orange-100/85 text-orange-950 hover:bg-orange-200/70',
    badgeClass: 'bg-orange-100/90 text-orange-900 border-orange-200',
    buttonClass:
      'bg-orange-100 text-orange-900 border-orange-400 hover:bg-orange-200/70',
    legendClass: 'border-orange-200 bg-orange-100 text-orange-900',
  },
  ASS: {
    cellClass: 'bg-yellow-100/90 text-yellow-950 hover:bg-yellow-200/70',
    badgeClass: 'bg-yellow-100/95 text-yellow-900 border-yellow-300',
    buttonClass:
      'bg-yellow-100 text-yellow-900 border-yellow-400 hover:bg-yellow-200/70',
    legendClass: 'border-yellow-300 bg-yellow-100 text-yellow-900',
  },
};

const VIVID_PLATE_STATUS_STYLES: Record<PlateStatus, StatusColorStyleSet> = {
  SI: {
    cellClass: 'bg-emerald-300 text-emerald-950 hover:bg-emerald-400/85',
    badgeClass: 'bg-emerald-300 text-emerald-950 border-emerald-500',
    buttonClass:
      'bg-emerald-300 text-emerald-950 border-emerald-600 hover:bg-emerald-400/85',
    legendClass: 'border-emerald-500 bg-emerald-300 text-emerald-950',
  },
  NO: {
    cellClass: 'bg-rose-300 text-rose-950 hover:bg-rose-400/85',
    badgeClass: 'bg-rose-300 text-rose-950 border-rose-500',
    buttonClass:
      'bg-rose-300 text-rose-950 border-rose-600 hover:bg-rose-400/85',
    legendClass: 'border-rose-500 bg-rose-300 text-rose-950',
  },
  WIP: {
    cellClass: 'bg-orange-300 text-orange-950 hover:bg-orange-400/85',
    badgeClass: 'bg-orange-300 text-orange-950 border-orange-500',
    buttonClass:
      'bg-orange-300 text-orange-950 border-orange-600 hover:bg-orange-400/85',
    legendClass: 'border-orange-500 bg-orange-300 text-orange-950',
  },
  ASS: {
    cellClass: 'bg-yellow-300 text-yellow-950 hover:bg-yellow-400/85',
    badgeClass: 'bg-yellow-300 text-yellow-950 border-yellow-500',
    buttonClass:
      'bg-yellow-300 text-yellow-950 border-yellow-600 hover:bg-yellow-400/85',
    legendClass: 'border-yellow-500 bg-yellow-300 text-yellow-950',
  },
};

const EX_NO_SI_STYLES: Record<CellColorMode, StatusColorStyleSet> = {
  soft: {
    cellClass: 'bg-lime-200/80 text-lime-950 hover:bg-lime-300/75',
    badgeClass: 'border-lime-400 bg-lime-200/80 text-lime-950',
    buttonClass:
      'border-lime-500 bg-lime-200/85 text-lime-950 hover:bg-lime-300/75',
    legendClass: 'border-lime-300 bg-lime-200/85 text-lime-950',
  },
  vivid: {
    cellClass: 'bg-lime-400/90 text-lime-950 hover:bg-lime-400',
    badgeClass: 'border-lime-600 bg-lime-400/90 text-lime-950',
    buttonClass:
      'border-lime-600 bg-lime-400/90 text-lime-950 hover:bg-lime-400',
    legendClass: 'border-lime-600 bg-lime-400/90 text-lime-950',
  },
};

export function getPlateStatusStyles(
  status: PlateStatus,
  wasNo: boolean,
  mode: CellColorMode
): StatusColorStyleSet {
  if (status === 'SI' && wasNo) {
    return EX_NO_SI_STYLES[mode];
  }
  return mode === 'vivid'
    ? VIVID_PLATE_STATUS_STYLES[status]
    : SOFT_PLATE_STATUS_STYLES[status];
}

export function getFolderDeliveredBgClass(
  isRowDimmed: boolean,
  isRowHighlighted: boolean,
  mode: CellColorMode
): string {
  if (mode === 'vivid') {
    if (isRowDimmed) return 'bg-emerald-200/65';
    if (isRowHighlighted) return 'bg-emerald-300/85';
    return 'bg-emerald-200/90';
  }
  if (isRowDimmed) return 'bg-emerald-50/55';
  if (isRowHighlighted) return 'bg-emerald-100/80';
  return 'bg-emerald-50/85';
}

export function getFolderNotDeliveredBgClass(
  isRowDimmed: boolean,
  isRowHighlighted: boolean,
  mode: CellColorMode
): string {
  if (mode === 'vivid') {
    if (isRowDimmed) return 'bg-yellow-200/75';
    if (isRowHighlighted) return 'bg-yellow-300';
    return 'bg-yellow-300/90';
  }
  if (isRowDimmed) return 'bg-yellow-100/60';
  if (isRowHighlighted) return 'bg-yellow-100';
  return 'bg-yellow-100/90';
}

export function getFolderStatusButtonClass(
  status: FolderDeliveryStatus,
  active: boolean,
  mode: CellColorMode
): string {
  if (!active) {
    return 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50';
  }
  if (mode === 'vivid') {
    switch (status) {
      case 'consegnata':
        return 'border-emerald-600 bg-emerald-300 font-semibold text-emerald-950 ring-1 ring-emerald-700/30';
      case 'consegnata_ritardo':
        return 'border-amber-600 bg-amber-300 font-semibold text-amber-950 ring-1 ring-amber-700/30';
      case 'non_consegnata':
        return 'border-rose-600 bg-rose-300 font-semibold text-rose-950 ring-1 ring-rose-700/30';
      case 'da_consegnare':
      default:
        return 'border-slate-500 bg-slate-200 font-semibold text-slate-900 ring-1 ring-slate-600/30';
    }
  }
  return 'border-blue-600 bg-blue-50 font-semibold text-blue-900 ring-1 ring-blue-600/30';
}

export function getMobileFolderCardClass(
  hasDeliveredDate: boolean,
  isFolderNotDelivered: boolean,
  mode: CellColorMode
): string {
  if (mode === 'vivid') {
    if (hasDeliveredDate) return 'border border-emerald-500 bg-emerald-200/90';
    if (isFolderNotDelivered) return 'border border-yellow-500 bg-yellow-300/90';
    return 'border border-blue-300 bg-blue-100/90';
  }
  if (hasDeliveredDate) return 'border border-emerald-200 bg-emerald-50/90';
  if (isFolderNotDelivered) return 'border border-yellow-300 bg-yellow-100/90';
  return 'border border-blue-200 bg-blue-100/75';
}
