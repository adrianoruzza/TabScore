import { Eraser, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { formatGradeLabel } from '../utils/calculations';
import { getGradeColorStyle } from '../utils/gradeColors';
import {
  clampScaleIndex,
  getScaleStep,
  GRADE_MAX,
  GRADE_MIN,
  GRADE_SCALE_MAX_INDEX,
  GRADE_SCALE_STEPS,
  gradeToScaleIndex,
  ratioToScaleIndex,
  scaleIndexToRatio,
} from '../utils/gradeScale';

export interface GradeSliderPickerProps {
  currentGrade: number | null;
  onSelect: (grade: number | null) => void;
  onCancel: () => void;
  suggestedGrade?: number | null;
  onOpenDetail?: () => void;
}

export function GradeSliderPicker({
  currentGrade,
  onSelect,
  onCancel,
  suggestedGrade,
  onOpenDetail,
}: GradeSliderPickerProps) {
  const trackContainerRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);

  const initialIndex = gradeToScaleIndex(
    currentGrade ?? suggestedGrade ?? null,
    6
  );
  const [activeIndex, setActiveIndex] = useState<number>(initialIndex);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isKeyboardFocused, setIsKeyboardFocused] = useState<boolean>(false);

  const activeIndexRef = useRef<number>(initialIndex);
  const draggingPointerIdRef = useRef<number | null>(null);
  const suppressTouchClickRef = useRef<boolean>(false);

  useEffect(() => {
    const nextIdx = gradeToScaleIndex(
      currentGrade ?? suggestedGrade ?? null,
      6
    );
    activeIndexRef.current = nextIdx;
    setActiveIndex(nextIdx);
  }, [currentGrade, suggestedGrade]);

  // Prevent synthetic click fallthrough onto underlying grid cells after touch release
  useEffect(() => {
    const el = trackContainerRef.current;
    if (!el) return;

    const handleTouchEnd = (e: TouchEvent) => {
      if (suppressTouchClickRef.current) {
        suppressTouchClickRef.current = false;
        e.preventDefault();
      }
    };

    const handleTouchCancel = () => {
      suppressTouchClickRef.current = false;
    };

    el.addEventListener('touchend', handleTouchEnd, { passive: false });
    el.addEventListener('touchcancel', handleTouchCancel, { passive: true });
    return () => {
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, []);

  const computeIndexFromClientX = useCallback((clientX: number): number => {
    const rail = railRef.current;
    if (!rail) return activeIndexRef.current;
    const rect = rail.getBoundingClientRect();
    if (rect.width <= 0) return activeIndexRef.current;
    const ratio = (clientX - rect.left) / rect.width;
    return ratioToScaleIndex(ratio);
  }, []);

  const updateIndex = useCallback((nextIndex: number) => {
    const clamped = clampScaleIndex(nextIndex);
    if (clamped !== activeIndexRef.current) {
      activeIndexRef.current = clamped;
      setActiveIndex(clamped);
    }
  }, []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();

    draggingPointerIdRef.current = e.pointerId;
    suppressTouchClickRef.current = e.pointerType === 'touch';
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic events
    }

    const idx = computeIndexFromClientX(e.clientX);
    updateIndex(idx);
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingPointerIdRef.current !== e.pointerId) return;
    const idx = computeIndexFromClientX(e.clientX);
    updateIndex(idx);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();

    draggingPointerIdRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore capture release errors
    }

    const finalIndex = computeIndexFromClientX(e.clientX);
    updateIndex(finalIndex);
    setIsDragging(false);

    // Commit exactly once automatically upon release
    const finalStep = getScaleStep(finalIndex);
    onSelect(finalStep.value);
  };

  const handlePointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingPointerIdRef.current !== e.pointerId) return;
    draggingPointerIdRef.current = null;
    suppressTouchClickRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    setIsDragging(false);
  };

  const handleTrackKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const stepDelta = e.shiftKey ? 4 : 1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      updateIndex(activeIndexRef.current + stepDelta);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      updateIndex(activeIndexRef.current - stepDelta);
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      updateIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      updateIndex(GRADE_SCALE_MAX_INDEX);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      onSelect(getScaleStep(activeIndexRef.current).value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };

  const activeStep = getScaleStep(activeIndex);
  const ratio = scaleIndexToRatio(activeIndex);
  const percent = ratio * 100;
  const activeColor = getGradeColorStyle(activeStep.value, {
    includeBorder: true,
  });

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
        userSelect: 'none',
      }}
      className="select-none"
    >
      {/* Optional Cartellina helper row */}
      {(suggestedGrade !== undefined || onOpenDetail) && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-[11px]">
          {suggestedGrade !== undefined && suggestedGrade !== null ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(suggestedGrade);
              }}
              className="font-medium text-blue-800 hover:underline"
            >
              Applica calcolato ({formatGradeLabel(suggestedGrade)})
            </button>
          ) : (
            <span className="text-slate-500">Voto manuale</span>
          )}
          {onOpenDetail && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenDetail();
              }}
              className="font-semibold text-blue-800 hover:underline"
            >
              Dettaglio →
            </button>
          )}
        </div>
      )}

      {/* Compact live preview header */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0 text-[11px]">
          <div className="font-semibold text-slate-700">Cursore voto</div>
          <div className="font-mono text-[10.5px] text-slate-500">
            Attuale: {formatGradeLabel(currentGrade)}
          </div>
        </div>
        <div
          data-slider-preview-grade={activeStep.value}
          style={activeColor}
          className="inline-flex min-w-[74px] items-baseline justify-center gap-1.5 rounded-md border px-2.5 py-1 font-mono tabular-nums shadow-xs"
        >
          <span className="text-base font-extrabold leading-none">
            {activeStep.label}
          </span>
          <span className="text-[10px] font-medium leading-none opacity-80">
            ({activeStep.decimalLabel})
          </span>
        </div>
      </div>

      {/* Graduated horizontal bar with draggable cursor */}
      <div
        ref={trackContainerRef}
        role="slider"
        tabIndex={0}
        aria-label="Seleziona voto con cursore graduato"
        aria-valuemin={GRADE_MIN}
        aria-valuemax={GRADE_MAX}
        aria-valuenow={activeStep.value}
        aria-valuetext={`${activeStep.label} (${activeStep.decimalLabel})`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handleTrackKeyDown}
        onFocus={() => setIsKeyboardFocused(true)}
        onBlur={() => setIsKeyboardFocused(false)}
        className="relative cursor-ew-resize touch-none rounded-md border border-slate-200 bg-slate-50/75 px-3 pt-6 pb-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        <div ref={railRef} className="relative h-9 w-full">
          {/* Floating live callout directly above the thumb */}
          {(isDragging || isKeyboardFocused) && (
            <div
              style={{
                left: `${percent}%`,
                ...activeColor,
              }}
              className="pointer-events-none absolute -top-5.5 z-20 -translate-x-1/2 rounded border px-1.5 py-0.5 font-mono text-[11px] font-extrabold leading-none tabular-nums shadow-sm"
            >
              {activeStep.label}
            </div>
          )}

          {/* Base horizontal track */}
          <div className="pointer-events-none absolute top-[11px] right-0 left-0 h-2 rounded-full bg-slate-200/95 ring-1 ring-inset ring-slate-300/80" />

          {/* Filled progress segment */}
          <div
            style={{
              width: `${percent}%`,
              backgroundColor: activeColor?.borderColor ?? '#3b82f6',
            }}
            className="pointer-events-none absolute top-[11px] left-0 h-2 rounded-full opacity-85"
          />

          {/* Graduated discrete tick marks (exact 33-step 2..10 quarter scale) */}
          <div className="pointer-events-none absolute top-[21px] right-0 left-0 h-5">
            {GRADE_SCALE_STEPS.map((step) => {
              const leftPct = scaleIndexToRatio(step.index) * 100;
              const isSelectedStep = step.index === activeIndex;
              return (
                <div
                  key={step.value}
                  style={{ left: `${leftPct}%` }}
                  className="absolute top-0 -translate-x-1/2 flex flex-col items-center"
                >
                  <span
                    className={
                      step.isInteger
                        ? isSelectedStep
                          ? 'h-2.5 w-[2px] rounded-full bg-slate-900'
                          : 'h-2 w-[1.5px] bg-slate-500'
                        : step.isHalf
                        ? isSelectedStep
                          ? 'h-2 w-[1.5px] bg-slate-800'
                          : 'h-1.5 w-[1px] bg-slate-400'
                        : isSelectedStep
                        ? 'h-1.5 w-[1.5px] bg-slate-700'
                        : 'h-1 w-[1px] bg-slate-300'
                    }
                  />
                  {step.isInteger && (
                    <span
                      className={`mt-0.5 font-mono text-[10px] leading-none tabular-nums ${
                        Math.round(activeStep.value) === step.value &&
                        activeStep.isInteger
                          ? 'font-extrabold text-slate-950'
                          : 'font-medium text-slate-500'
                      }`}
                    >
                      {step.value}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Draggable cursor thumb */}
          <div
            style={{
              left: `${percent}%`,
              borderColor: isDragging ? '#0f172a' : '#1e293b',
            }}
            className={`pointer-events-none absolute top-[15px] z-10 flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 bg-white shadow-md ${
              isDragging ? 'scale-110 ring-2 ring-blue-600/35' : ''
            }`}
          >
            <span
              style={{
                backgroundColor: activeColor?.borderColor ?? '#1e293b',
              }}
              className="h-2.5 w-2.5 rounded-full"
            />
          </div>
        </div>
      </div>

      <p className="mt-2 text-[11px] text-slate-500">
        Scorri o tocca la barra e <strong>rilascia</strong> per assegnare il
        voto.
      </p>

      {/* Footer: Clear grade / Cancel */}
      <div className="mt-2 flex items-center justify-between border-t border-slate-200 pt-2">
        {currentGrade !== null ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(null);
            }}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
          >
            <Eraser className="h-3.5 w-3.5" />
            Rimuovi voto
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onCancel();
          }}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <X className="h-3.5 w-3.5" />
          Annulla
        </button>
      </div>
    </div>
  );
}
