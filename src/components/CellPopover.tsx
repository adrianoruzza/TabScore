import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PlateEvaluation, PlateStatus } from '../types/gradebook';
import { STATUS_META } from '../utils/calculations';
import { getPlateStatusStyles } from '../utils/statusColors';
import type { CellColorMode, GradeInputMode } from '../utils/uiSessionState';
import { GradeSliderPicker } from './GradeSliderPicker';
import { RapidGradePicker } from './RapidGradePicker';

export type CellPopoverCloseReason = 'select' | 'cancel' | 'outside' | 'escape';

interface CellPopoverProps {
  mode: 'status' | 'grade';
  gradeInputMode?: GradeInputMode;
  cellColorMode?: CellColorMode;
  anchorRect: DOMRect;
  studentName: string;
  plateNumber: number;
  plateTitle: string;
  evaluation: PlateEvaluation;
  onChange: (patch: Partial<PlateEvaluation> & { explicitWasNo?: boolean }) => void;
  onClose: (reason?: CellPopoverCloseReason) => void;
}

const STATUS_ORDER: PlateStatus[] = ['SI', 'NO', 'ASS', 'WIP'];

export function CellPopover({
  mode,
  gradeInputMode = 'buttons',
  cellColorMode = 'soft',
  anchorRect,
  studentName,
  plateNumber,
  plateTitle,
  evaluation,
  onChange,
  onClose,
}: CellPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [activeMode, setActiveMode] = useState<'status' | 'grade'>(mode);
  const [pos, setPos] = useState<{ top: number; left: number }>({
    top: anchorRect.bottom + 4,
    left: anchorRect.left,
  });

  useEffect(() => {
    setActiveMode(mode);
  }, [mode, anchorRect]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = anchorRect.left;
    if (left + rect.width > vw - 12) {
      left = Math.max(12, vw - rect.width - 12);
    }

    let top = anchorRect.bottom + 4;
    if (top + rect.height > vh - 12) {
      top = Math.max(12, anchorRect.top - rect.height - 4);
    }

    setPos({ top, left });
  }, [anchorRect, activeMode, gradeInputMode]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose('escape');
        return;
      }
      if (activeMode === 'status') {
        const key = e.key.toLowerCase();
        if (key === 's') {
          onChange({ status: 'SI' });
          onClose('select');
        } else if (key === 'n') {
          onChange({ status: 'NO' });
          onClose('select');
        } else if (key === 'a') {
          onChange({ status: 'ASS' });
          onClose('select');
        } else if (key === 'w') {
          onChange({ status: 'WIP' });
          onClose('select');
        } else if (e.key === 'Backspace' || e.key === 'Delete') {
          onChange({ status: null });
          onClose('select');
        }
      }
    };
    const handlePointerDownOutside = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        popoverRef.current &&
        !popoverRef.current.contains(target) &&
        !target?.closest('[data-grid-popover-trigger="true"]')
      ) {
        onClose('outside');
      }
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('pointerdown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, [activeMode, onChange, onClose]);

  const popoverNode = (
    <div
      ref={popoverRef}
      style={{ top: pos.top, left: pos.left }}
      onClick={(e) => e.stopPropagation()}
      className={`fixed z-50 rounded-lg border border-slate-300 bg-white p-3 shadow-2xl ${
        activeMode === 'status'
          ? 'w-[276px]'
          : gradeInputMode === 'slider'
          ? 'w-[336px]'
          : 'w-[304px]'
      }`}
      role="dialog"
      aria-label={`${activeMode === 'status' ? 'Stato' : 'Voto'} Tavola ${plateNumber} per ${studentName}`}
    >
      {/* Compact Header with direct mode switch */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-slate-900">
            {studentName}
          </div>
          <div className="truncate text-[11px] text-slate-500">
            Tav. {plateNumber} · {plateTitle}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {activeMode === 'status' && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveMode('grade');
              }}
              className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-sky-900 hover:bg-sky-100 whitespace-nowrap"
              title="Passa subito all'inserimento voto senza chiudere"
            >
              Voto →
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose('cancel');
            }}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Chiudi"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {activeMode === 'status' ? (
        <div className="mt-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-700">
              Seleziona stato
            </span>
            {evaluation.status !== null && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onChange({ status: null });
                  onClose('select');
                }}
                className="text-[11px] text-slate-500 hover:text-rose-600"
              >
                Svuota
              </button>
            )}
          </div>

          <div className="mt-1.5 grid grid-cols-4 gap-1.5">
            {STATUS_ORDER.map((code) => {
              const meta = STATUS_META[code];
              const active = evaluation.status === code;
              const isExNo = code === 'SI' && active && evaluation.wasNo;
              const styles = getPlateStatusStyles(code, isExNo, cellColorMode);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange({ status: active ? null : code });
                    onClose('select');
                  }}
                  title={
                    isExNo
                      ? 'Consegnata dopo controllo (SI* · penalità ex-NO attiva)'
                      : meta.label
                  }
                  className={`relative flex h-10 items-center justify-center rounded border font-mono text-xs font-semibold ${
                    active
                      ? `${styles.buttonClass} ring-2 ring-slate-900/25`
                      : `${styles.badgeClass} hover:brightness-95`
                  }`}
                >
                  <span>{code}</span>
                  {isExNo && (
                    <span className="pointer-events-none absolute top-0.5 right-1 font-mono text-sm font-black leading-none text-rose-600">
                      *
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-2 text-[10px] text-slate-400">
            Tasti rapidi: S (SI) · N (NO) · A (ASS) · W (WIP)
          </div>

          {evaluation.wasNo && evaluation.status === 'SI' && (
            <label className="mt-2 flex cursor-pointer items-center gap-2 rounded border border-amber-200 bg-amber-50/70 px-2 py-1.5 text-[11px] text-amber-900">
              <input
                type="checkbox"
                checked={evaluation.wasNo}
                onChange={(e) => onChange({ explicitWasNo: e.target.checked })}
                className="h-3.5 w-3.5 rounded border-amber-400 text-blue-700"
              />
              <span>Penalità ex-NO attiva</span>
            </label>
          )}
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          {/* Quick inline status toggle directly inside grade popover (saves reopening ST cell) */}
          <div className="flex items-center gap-1 rounded border border-slate-200 bg-slate-50/80 p-1">
            <span className="px-1 text-[10px] font-semibold text-slate-500">
              Stato
            </span>
            <div className="grid flex-1 grid-cols-4 gap-1">
              {STATUS_ORDER.map((code) => {
                const meta = STATUS_META[code];
                const active = evaluation.status === code;
                const isExNo = code === 'SI' && active && evaluation.wasNo;
                const styles = getPlateStatusStyles(code, isExNo, cellColorMode);
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange({ status: active ? null : code });
                    }}
                    title={
                      isExNo
                        ? 'SI* (penalità ex-NO attiva) — aggiorna senza chiudere'
                        : `${meta.label} (aggiorna senza chiudere)`
                    }
                    className={`relative h-6 rounded border font-mono text-[10px] font-semibold ${
                      active
                        ? `${styles.buttonClass} ring-1 ring-slate-900/25`
                        : `${styles.badgeClass} hover:brightness-95`
                    }`}
                  >
                    <span>{code}</span>
                    {isExNo && (
                      <span className="pointer-events-none absolute -top-0.5 right-0.5 font-mono text-xs font-black leading-none text-rose-600">
                        *
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {gradeInputMode === 'slider' ? (
            <GradeSliderPicker
              currentGrade={evaluation.grade}
              onSelect={(grade) => {
                onChange({ grade });
                onClose('select');
              }}
              onCancel={() => onClose('cancel')}
            />
          ) : (
            <RapidGradePicker
              currentGrade={evaluation.grade}
              onSelect={(grade) => {
                onChange({ grade });
                onClose('select');
              }}
              onCancel={() => onClose('cancel')}
            />
          )}
        </div>
      )}
    </div>
  );

  if (typeof document === 'undefined') return popoverNode;
  return createPortal(popoverNode, document.body);
}
