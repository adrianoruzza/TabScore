import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BarChart3,
  ChevronDown,
  ChevronRight,
  FolderCheck,
  FolderPlus,
  GripVertical,
  Lock,
  Pencil,
  Plus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  ClassData,
  ClassSettings,
  FolderDelivery,
  FolderDeliveryStatus,
  FolderStudentRecord,
  Plate,
  PlateEvaluation,
  Student,
} from '../types/gradebook';
import {
  calculateFolderEvaluation,
  calculateStudentFolderEvaluation,
  computeFolderDeliveryCounts,
  EMPTY_EVALUATION,
  EMPTY_FOLDER_RECORD,
  formatDecimalIt,
  formatGradeLabel,
  formatPlateInterval,
  formatShortMonthDateIt,
  hasValidDeliveryDate,
  sortPlates,
  STATUS_META,
  type FolderDeliveryCounts,
} from '../utils/calculations';
import { getClassColorOption } from '../utils/classColors';
import {
  buildFolderDeliveryDateColorMap,
  getDeliveryDateColor,
  normalizeDeliveryDateKey,
  type DeliveryDateColor,
} from '../utils/deliveryDateColors';
import { getGradeColorStyle } from '../utils/gradeColors';
import { getGradeCellHatchInfo } from '../utils/gradeScale';
import {
  getFolderDeliveredBgClass,
  getFolderNotDeliveredBgClass,
  getPlateStatusStyles,
} from '../utils/statusColors';
import { isAppWorkspacePinching } from '../hooks/useAppZoom';
import { isPdfDataUrl } from '../utils/pdfViewer';
import {
  flushUiSessionNow,
  getClassUiSession,
  loadUiSession,
  updateClassUiSession,
  type CellColorMode,
  type GradeInputMode,
} from '../utils/uiSessionState';
import { CellPopover, type CellPopoverCloseReason } from './CellPopover';
import { FolderDatePopover } from './FolderDatePopover';
import { FolderGradePopover } from './FolderGradePopover';
import { PlateImageViewerModal } from './PlateImageViewerModal';
import { PlatePreviewPopover } from './PlatePreviewPopover';

interface GradeTableProps {
  classData: ClassData;
  onEditStudent: (student: Student) => void;
  onDeleteStudent: (student: Student) => void;
  onOpenStudentStats: (student: Student) => void;
  onReorderStudent: (fromIndex: number, toIndex: number) => void;
  onAddStudent: () => void;
  onEditPlate: (plate: Plate) => void;
  onUpdatePlateTitle: (plateId: string, newTitle: string) => void;
  onUpdatePlateImage: (
    plateId: string,
    image: { dataUrl: string; fileName: string } | null
  ) => boolean;
  onReorderPlate: (plateId: string, direction: 'left' | 'right') => void;
  onAddPlate: () => void;
  onEditFolder: (folder: FolderDelivery) => void;
  onAddFolder: () => void;
  onOpenStats: () => void;
  onOpenFolderStats: (folder: FolderDelivery) => void;
  onUpdateCell: (
    studentId: string,
    plateId: string,
    patch: Partial<PlateEvaluation> & { explicitWasNo?: boolean }
  ) => void;
  onUpdateFolderStudentRecord: (
    studentId: string,
    folderId: string,
    patch: {
      actualDeliveryDate?: string;
      status?: FolderDeliveryStatus;
      manualDelayDays?: number;
      manualFinalGrade?: number | null;
      manualGradeOverridden?: boolean;
    }
  ) => void;
  onOpenFolderStudent: (studentId: string, folder: FolderDelivery) => void;
  gradeInputMode?: GradeInputMode;
  cellColorMode?: CellColorMode;
  suppressKeyboardShortcuts?: boolean;
}

type ColumnItem =
  | {
      kind: 'plate';
      plate: Plate;
      groupIdx: number;
      plateIndex: number;
      visiblePlateIndex: number;
    }
  | { kind: 'folder'; folder: FolderDelivery };

interface ActiveCellPopover {
  mode: 'status' | 'grade';
  studentId: string;
  plateId: string;
  rect: DOMRect;
}

interface ActiveFolderDatePopover {
  studentId: string;
  folderId: string;
  rect: DOMRect;
}

interface ActiveFolderGradePopover {
  studentId: string;
  folderId: string;
  rect: DOMRect;
}

interface FixedTableDims {
  stColW: number;
  gradeColW: number;
  dateColW: number;
  delayColW: number;
  avgColW: number;
  finalColW: number;
}

const FIXED_COL_DIMS: FixedTableDims = {
  stColW: 28,
  gradeColW: 38,
  dateColW: 54,
  delayColW: 40,
  avgColW: 52,
  finalColW: 54,
};

const STUDENT_COL_MIN_W = 192;
const STUDENT_COL_MAX_W = 360;
const HOLD_HIGHLIGHT_DELAY_MS = 180;
const HOLD_MOVE_CANCEL_PX = 8;

function loadCollapsedFoldersMapFromSession(): Record<string, string[]> {
  const session = loadUiSession();
  const map: Record<string, string[]> = {};
  for (const [cid, clsUi] of Object.entries(session.byClass)) {
    if (clsUi.collapsedFolderIds.length > 0) {
      map[cid] = clsUi.collapsedFolderIds;
    }
  }
  return map;
}

let textMeasureCtx: CanvasRenderingContext2D | null = null;

function measureTextPx(
  text: string,
  font: string,
  fallbackCharW: number
): number {
  if (!text) return 0;
  if (typeof document !== 'undefined') {
    if (!textMeasureCtx) {
      const canvas = document.createElement('canvas');
      textMeasureCtx = canvas.getContext('2d');
    }
    if (textMeasureCtx) {
      textMeasureCtx.font = font;
      return textMeasureCtx.measureText(text).width;
    }
  }
  return text.length * fallbackCharW;
}

export function GradeTable({
  classData,
  onEditStudent,
  onDeleteStudent,
  onOpenStudentStats,
  onReorderStudent,
  onAddStudent,
  onEditPlate,
  onUpdatePlateTitle,
  onUpdatePlateImage,
  onReorderPlate,
  onAddPlate,
  onEditFolder,
  onAddFolder,
  onOpenStats,
  onOpenFolderStats,
  onUpdateCell,
  onUpdateFolderStudentRecord,
  onOpenFolderStudent,
  gradeInputMode = 'buttons',
  cellColorMode = 'soft',
  suppressKeyboardShortcuts = false,
}: GradeTableProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const headerRow1Ref = useRef<HTMLTableRowElement>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdStateRef = useRef<{
    studentId: string;
    pointerId: number;
    startX: number;
    startY: number;
    activated: boolean;
  } | null>(null);

  const [activePopover, setActivePopover] = useState<ActiveCellPopover | null>(
    null
  );
  const activePopoverRef = useRef<ActiveCellPopover | null>(null);
  activePopoverRef.current = activePopover;
  const [activeDatePopover, setActiveDatePopover] =
    useState<ActiveFolderDatePopover | null>(null);
  const [activeFolderGradePopover, setActiveFolderGradePopover] =
    useState<ActiveFolderGradePopover | null>(null);
  const [activePlatePreview, setActivePlatePreview] = useState<{
    plateId: string;
    rect: DOMRect;
  } | null>(null);
  const [viewerPlateId, setViewerPlateId] = useState<string | null>(null);
  const dragIndexRef = useRef<number | null>(null);
  const [editingTitlePlateId, setEditingTitlePlateId] = useState<string | null>(
    null
  );
  const [titleDraft, setTitleDraft] = useState('');
  const [highlightedStudentId, setHighlightedStudentId] = useState<
    string | null
  >(() => {
    const saved = getClassUiSession(classData.id).highlightedStudentId;
    return saved && classData.students.some((s) => s.id === saved)
      ? saved
      : null;
  });
  const [collapsedFoldersByClass, setCollapsedFoldersByClass] = useState<
    Record<string, string[]>
  >(() => loadCollapsedFoldersMapFromSession());
  const [focusedGradeCell, setFocusedGradeCell] = useState<{
    studentId: string;
    plateId: string;
  } | null>(() => {
    const saved = getClassUiSession(classData.id).focusedGradeCell;
    if (
      saved &&
      classData.students.some((s) => s.id === saved.studentId) &&
      classData.plates.some((p) => p.id === saved.plateId)
    ) {
      return saved;
    }
    return null;
  });
  const [fontsReadyTick, setFontsReadyTick] = useState(0);
  const isRestoringScrollRef = useRef(false);
  const restoredClassIdRef = useRef<string | null>(null);
  const classDataRef = useRef(classData);
  classDataRef.current = classData;

  const collapsedFolderSet = useMemo(() => {
    const list = collapsedFoldersByClass[classData.id] ?? [];
    return new Set(list);
  }, [collapsedFoldersByClass, classData.id]);

  const toggleFolderCollapse = (folderId: string) => {
    setCollapsedFoldersByClass((prev) => {
      const current = prev[classData.id] ?? [];
      const exists = current.includes(folderId);
      const nextList = exists
        ? current.filter((id) => id !== folderId)
        : [...current, folderId];
      const nextMap = { ...prev, [classData.id]: nextList };
      updateClassUiSession(
        classData.id,
        (cur) => ({ ...cur, collapsedFolderIds: nextList }),
        { immediate: true }
      );
      return nextMap;
    });
  };

  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (active) setFontsReadyTick((t) => t + 1);
      });
    }
    return () => {
      active = false;
    };
  }, []);

  // When switching classes (or mounting), close temporary popovers and restore per-class UI state
  useEffect(() => {
    setActivePopover(null);
    setActiveDatePopover(null);
    setActiveFolderGradePopover(null);
    setActivePlatePreview(null);
    setViewerPlateId(null);

    const cls = classDataRef.current;
    const saved = getClassUiSession(classData.id);
    const validHighlight =
      saved.highlightedStudentId &&
      cls.students.some((s) => s.id === saved.highlightedStudentId)
        ? saved.highlightedStudentId
        : null;
    const validFocus =
      saved.focusedGradeCell &&
      cls.students.some((s) => s.id === saved.focusedGradeCell!.studentId) &&
      cls.plates.some((p) => p.id === saved.focusedGradeCell!.plateId)
        ? saved.focusedGradeCell
        : null;

    setHighlightedStudentId(validHighlight);
    setFocusedGradeCell(validFocus);
    restoredClassIdRef.current = classData.id;

    // Restore grid scroll position after layout & zoom settle
    const targetLeft = saved.gridScroll.left;
    const targetTop = saved.gridScroll.top;
    isRestoringScrollRef.current = true;
    let raf1 = 0;
    let raf2 = 0;
    let releaseTimer: number | null = null;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const el = scrollContainerRef.current;
        if (el) {
          const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
          const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
          el.scrollLeft = Math.min(targetLeft, maxLeft);
          el.scrollTop = Math.min(targetTop, maxTop);
        }
        releaseTimer = window.setTimeout(() => {
          isRestoringScrollRef.current = false;
        }, 60);
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (releaseTimer !== null) window.clearTimeout(releaseTimer);
      isRestoringScrollRef.current = false;
      flushUiSessionNow();
    };
  }, [classData.id]);

  // Persist highlighted student & focused grid cell per class immediately on change
  useEffect(() => {
    if (restoredClassIdRef.current !== classData.id) return;
    updateClassUiSession(
      classData.id,
      (cur) => {
        const sameFocus =
          cur.focusedGradeCell?.studentId === focusedGradeCell?.studentId &&
          cur.focusedGradeCell?.plateId === focusedGradeCell?.plateId;
        if (cur.highlightedStudentId === highlightedStudentId && sameFocus) {
          return cur;
        }
        return {
          ...cur,
          highlightedStudentId,
          focusedGradeCell,
        };
      },
      { immediate: true }
    );
  }, [classData.id, highlightedStudentId, focusedGradeCell]);

  // Save grid scroll position smoothly with debouncing during scroll
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const classId = classData.id;

    const handleScroll = () => {
      if (isRestoringScrollRef.current) return;
      const left = Math.max(0, Math.round(el.scrollLeft));
      const top = Math.max(0, Math.round(el.scrollTop));
      updateClassUiSession(
        classId,
        (cur) =>
          cur.gridScroll.left === left && cur.gridScroll.top === top
            ? cur
            : { ...cur, gridScroll: { left, top } },
        { immediate: false, debounceMs: 160 }
      );
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', handleScroll);
      flushUiSessionNow();
    };
  }, [classData.id]);

  // Press-and-hold activates persistent highlight; releasing does NOT turn it off
  useEffect(() => {
    const cancelPendingTimer = (pointerId?: number) => {
      const current = holdStateRef.current;
      if (!current) return;
      if (pointerId !== undefined && current.pointerId !== pointerId) return;
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      holdStateRef.current = null;
    };

    const handlePointerMove = (e: PointerEvent) => {
      const current = holdStateRef.current;
      if (!current || current.pointerId !== e.pointerId) return;
      if (!current.activated) {
        const dist = Math.hypot(
          e.clientX - current.startX,
          e.clientY - current.startY
        );
        if (dist > HOLD_MOVE_CANCEL_PX) {
          cancelPendingTimer(e.pointerId);
        }
      }
    };

    const handlePointerUp = (e: PointerEvent) => cancelPendingTimer(e.pointerId);
    const handlePointerCancel = (e: PointerEvent) =>
      cancelPendingTimer(e.pointerId);
    const handleWindowBlur = () => cancelPendingTimer();
    const handleMultiTouch = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        cancelPendingTimer();
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('touchstart', handleMultiTouch, { passive: true });
    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('touchstart', handleMultiTouch);
    };
  }, []);

  // Allow Escape to exit persistent student highlight when no modal/popover is open
  useEffect(() => {
    if (!highlightedStudentId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !activePopover &&
        !activeDatePopover &&
        !activeFolderGradePopover &&
        !activePlatePreview &&
        !viewerPlateId &&
        !editingTitlePlateId
      ) {
        setHighlightedStudentId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    highlightedStudentId,
    activePopover,
    activeDatePopover,
    activeFolderGradePopover,
    activePlatePreview,
    viewerPlateId,
    editingTitlePlateId,
  ]);

  const handleStudentHoldStart = useCallback(
    (e: ReactPointerEvent<HTMLTableCellElement>, studentId: string) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (isAppWorkspacePinching(scrollContainerRef.current)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, [data-no-row-highlight="true"]')) {
        return;
      }

      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }

      const pointerId = e.pointerId;
      holdStateRef.current = {
        studentId,
        pointerId,
        startX: e.clientX,
        startY: e.clientY,
        activated: false,
      };

      holdTimerRef.current = window.setTimeout(() => {
        if (
          holdStateRef.current &&
          holdStateRef.current.pointerId === pointerId
        ) {
          holdStateRef.current.activated = true;
          setHighlightedStudentId(studentId);
        }
      }, HOLD_HIGHLIGHT_DELAY_MS);
    },
    []
  );

  const handleRowDragStart = useCallback(
    (e: ReactDragEvent<HTMLSpanElement>, realIdx: number) => {
      dragIndexRef.current = realIdx;
      const row = e.currentTarget.closest('tr');
      if (row && e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(realIdx));
        e.dataTransfer.setDragImage(row, 16, 16);
      }
    },
    []
  );

  const handleRowDragOver = useCallback(
    (e: ReactDragEvent<HTMLTableRowElement>) => {
      if (dragIndexRef.current !== null) e.preventDefault();
    },
    []
  );

  const handleRowDrop = useCallback(
    (targetRealIdx: number) => {
      const from = dragIndexRef.current;
      if (from !== null && from !== targetRealIdx) {
        onReorderStudent(from, targetRealIdx);
      }
      dragIndexRef.current = null;
    },
    [onReorderStudent]
  );

  const handleRowDragEnd = useCallback(() => {
    dragIndexRef.current = null;
  }, []);

  const studentW = useMemo(() => {
    const _fontTick = fontsReadyTick;
    void _fontTick;
    let maxNamePx = 0;
    for (const stu of classData.students) {
      const fullName = `${stu.lastName} ${stu.firstName}`.trim();
      const w = measureTextPx(
        fullName,
        '500 12.5px "DM Sans", system-ui, sans-serif',
        7.2
      );
      if (w > maxNamePx) maxNamePx = w;
    }
    return Math.min(
      STUDENT_COL_MAX_W,
      Math.max(STUDENT_COL_MIN_W, Math.ceil(maxNamePx) + 64)
    );
  }, [classData.students, fontsReadyTick]);

  const dims = useMemo(
    () => ({
      studentW,
      ...FIXED_COL_DIMS,
    }),
    [studentW]
  );

  const defaultRow1Height = 156;
  const row1HeightClass = 'h-px min-h-[156px]';
  const row1InnerMinHClass = 'min-h-[150px]';
  const [row1Height, setRow1Height] = useState<number>(defaultRow1Height);

  useLayoutEffect(() => {
    const rowEl = headerRow1Ref.current;
    if (!rowEl) {
      setRow1Height(defaultRow1Height);
      return;
    }
    const measure = () => {
      const h = Math.round(
        rowEl.offsetHeight || rowEl.getBoundingClientRect().height
      );
      if (h > 0) {
        setRow1Height((prev) => (prev === h ? prev : h));
      }
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(rowEl);
      return () => ro.disconnect();
    }
  }, [
    classData.id,
    classData.folders,
    classData.plates.length,
    collapsedFolderSet,
  ]);

  const sortedStudents = useMemo(
    () => [...classData.students].sort((a, b) => a.order - b.order),
    [classData.students]
  );

  const studentIndexMap = useMemo(
    () => new Map(sortedStudents.map((s, idx) => [s.id, idx])),
    [sortedStudents]
  );

  const orderedPlates = useMemo(
    () => sortPlates(classData.plates),
    [classData.plates]
  );

  const plateMap = useMemo(
    () => new Map(classData.plates.map((p) => [p.id, p])),
    [classData.plates]
  );

  const folderDateColorMaps = useMemo(() => {
    const byFolder = new Map<string, Map<string, DeliveryDateColor>>();
    for (const folder of classData.folders) {
      const dates: Array<string | undefined> = [];
      for (const stu of classData.students) {
        dates.push(
          classData.folderRecords[stu.id]?.[folder.id]?.actualDeliveryDate
        );
      }
      byFolder.set(folder.id, buildFolderDeliveryDateColorMap(dates));
    }
    return byFolder;
  }, [classData.folders, classData.students, classData.folderRecords]);

  const folderDeliveryCountsMap = useMemo(() => {
    const byFolder = new Map<string, FolderDeliveryCounts>();
    for (const folder of classData.folders) {
      byFolder.set(
        folder.id,
        computeFolderDeliveryCounts(classData, folder.id)
      );
    }
    return byFolder;
  }, [classData.folders, classData.students, classData.folderRecords]);

  // Assign each plate to a folder group index for subtle visual grouping
  const plateGroupMap = useMemo(() => {
    const map = new Map<string, number>();
    classData.folders.forEach((f, fIdx) => {
      f.plateIds.forEach((pid) => {
        if (!map.has(pid)) map.set(pid, fIdx);
      });
    });
    return map;
  }, [classData.folders]);

  // Interleave each Cartellina block right after its last included plate, hiding plates of collapsed folders
  const columns: ColumnItem[] = useMemo(() => {
    const plateIndexMap = new Map(orderedPlates.map((p, idx) => [p.id, idx]));
    const foldersAfterPlateIdx = new Map<number, FolderDelivery[]>();
    const unattachedFolders: FolderDelivery[] = [];
    const platesInCollapsed = new Set<string>();
    const platesInExpanded = new Set<string>();

    classData.folders.forEach((folder) => {
      const isCollapsed = collapsedFolderSet.has(folder.id);
      let maxIdx = -1;
      folder.plateIds.forEach((pid) => {
        if (isCollapsed) {
          platesInCollapsed.add(pid);
        } else {
          platesInExpanded.add(pid);
        }
        const idx = plateIndexMap.get(pid);
        if (idx !== undefined && idx > maxIdx) {
          maxIdx = idx;
        }
      });
      if (maxIdx >= 0) {
        const list = foldersAfterPlateIdx.get(maxIdx) ?? [];
        list.push(folder);
        foldersAfterPlateIdx.set(maxIdx, list);
      } else {
        unattachedFolders.push(folder);
      }
    });

    const result: ColumnItem[] = [];
    let visiblePlateIdx = 0;
    orderedPlates.forEach((plate, idx) => {
      const isHidden =
        platesInCollapsed.has(plate.id) && !platesInExpanded.has(plate.id);
      if (!isHidden) {
        result.push({
          kind: 'plate',
          plate,
          plateIndex: idx,
          visiblePlateIndex: visiblePlateIdx++,
          groupIdx: plateGroupMap.get(plate.id) ?? -1,
        });
      }
      const attached = foldersAfterPlateIdx.get(idx);
      if (attached) {
        attached.forEach((folder) => result.push({ kind: 'folder', folder }));
      }
    });
    unattachedFolders.forEach((folder) =>
      result.push({ kind: 'folder', folder })
    );

    return result;
  }, [orderedPlates, classData.folders, plateGroupMap, collapsedFolderSet]);


  const activePopoverData = useMemo(() => {
    if (!activePopover) return null;
    const student = classData.students.find(
      (s) => s.id === activePopover.studentId
    );
    const plate = classData.plates.find((p) => p.id === activePopover.plateId);
    if (!student || !plate) return null;
    const evaluation =
      classData.evaluations[student.id]?.[plate.id] ?? EMPTY_EVALUATION;
    return {
      mode: activePopover.mode,
      student,
      plate,
      evaluation,
      rect: activePopover.rect,
    };
  }, [activePopover, classData]);

  const activeDatePopoverData = useMemo(() => {
    if (!activeDatePopover) return null;
    const student = classData.students.find(
      (s) => s.id === activeDatePopover.studentId
    );
    const folder = classData.folders.find(
      (f) => f.id === activeDatePopover.folderId
    );
    if (!student || !folder) return null;
    const rec =
      classData.folderRecords[student.id]?.[folder.id] ?? EMPTY_FOLDER_RECORD;
    const calc = calculateFolderEvaluation(classData, student.id, folder);
    return {
      student,
      folder,
      record: rec,
      isLocked: calc.isConfirmed,
      rect: activeDatePopover.rect,
    };
  }, [activeDatePopover, classData]);

  const activeFolderGradePopoverData = useMemo(() => {
    if (!activeFolderGradePopover) return null;
    const student = classData.students.find(
      (s) => s.id === activeFolderGradePopover.studentId
    );
    const folder = classData.folders.find(
      (f) => f.id === activeFolderGradePopover.folderId
    );
    if (!student || !folder) return null;
    const rec =
      classData.folderRecords[student.id]?.[folder.id] ?? EMPTY_FOLDER_RECORD;
    const calc = calculateFolderEvaluation(classData, student.id, folder);
    return {
      student,
      folder,
      record: rec,
      calc,
      rect: activeFolderGradePopover.rect,
    };
  }, [activeFolderGradePopover, classData]);

  const activePlatePreviewPlate = useMemo(() => {
    if (!activePlatePreview) return null;
    return (
      classData.plates.find((p) => p.id === activePlatePreview.plateId) ?? null
    );
  }, [activePlatePreview, classData.plates]);

  const viewerPlate = useMemo(() => {
    if (!viewerPlateId) return null;
    return classData.plates.find((p) => p.id === viewerPlateId) ?? null;
  }, [viewerPlateId, classData.plates]);

  const highlightedStudent = useMemo(() => {
    if (!highlightedStudentId) return null;
    return (
      classData.students.find((s) => s.id === highlightedStudentId) ?? null
    );
  }, [highlightedStudentId, classData.students]);

  const commitInlineTitle = (plate: Plate) => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== plate.title) {
      onUpdatePlateTitle(plate.id, trimmed);
    }
    setEditingTitlePlateId(null);
  };

  const handleFocusGradeCell = useCallback(
    (studentId: string, plateId: string) => {
      setFocusedGradeCell((prev) =>
        prev?.studentId === studentId && prev.plateId === plateId
          ? prev
          : { studentId, plateId }
      );
    },
    []
  );

  const handleClearFocusGradeCell = useCallback(() => {
    setFocusedGradeCell((prev) => (prev === null ? prev : null));
  }, []);

  const handleBlurGradeCell = useCallback(
    (relatedTarget: EventTarget | null) => {
      if (activePopoverRef.current) return;
      const el = relatedTarget as HTMLElement | null;
      if (el && el.closest?.('[data-grade-cell]')) return;
      setFocusedGradeCell((prev) => (prev === null ? prev : null));
    },
    []
  );

  const handleOpenCellStatus = useCallback(
    (studentId: string, plateId: string, rect: DOMRect) => {
      if (isAppWorkspacePinching(scrollContainerRef.current)) return;
      setActiveDatePopover(null);
      setActiveFolderGradePopover(null);
      setActivePlatePreview(null);
      setFocusedGradeCell((prev) => (prev === null ? prev : null));
      setActivePopover((prev) =>
        prev?.mode === 'status' &&
        prev.studentId === studentId &&
        prev.plateId === plateId
          ? null
          : { mode: 'status', studentId, plateId, rect }
      );
    },
    []
  );

  const handleOpenCellGrade = useCallback(
    (studentId: string, plateId: string, rect: DOMRect) => {
      if (isAppWorkspacePinching(scrollContainerRef.current)) return;
      setActiveDatePopover(null);
      setActiveFolderGradePopover(null);
      setActivePlatePreview(null);
      setFocusedGradeCell((prev) =>
        prev?.studentId === studentId && prev.plateId === plateId
          ? prev
          : { studentId, plateId }
      );
      setActivePopover((prev) =>
        prev?.mode === 'grade' &&
        prev.studentId === studentId &&
        prev.plateId === plateId
          ? null
          : { mode: 'grade', studentId, plateId, rect }
      );
    },
    []
  );

  const handleOpenFolderDate = useCallback(
    (studentId: string, folderId: string, rect: DOMRect) => {
      if (isAppWorkspacePinching(scrollContainerRef.current)) return;
      setActivePopover(null);
      setActiveFolderGradePopover(null);
      setActivePlatePreview(null);
      setFocusedGradeCell((prev) => (prev === null ? prev : null));
      setActiveDatePopover((prev) =>
        prev?.studentId === studentId && prev.folderId === folderId
          ? null
          : { studentId, folderId, rect }
      );
    },
    []
  );

  const handleChangeFolderDelayDays = useCallback(
    (studentId: string, folderId: string, days: number) => {
      onUpdateFolderStudentRecord(studentId, folderId, {
        manualDelayDays: days,
      });
    },
    [onUpdateFolderStudentRecord]
  );

  const handleOpenFolderGrade = useCallback(
    (studentId: string, folderId: string, rect: DOMRect) => {
      if (isAppWorkspacePinching(scrollContainerRef.current)) return;
      setActivePopover(null);
      setActiveDatePopover(null);
      setActivePlatePreview(null);
      setFocusedGradeCell((prev) => (prev === null ? prev : null));
      setActiveFolderGradePopover((prev) =>
        prev?.studentId === studentId && prev.folderId === folderId
          ? null
          : { studentId, folderId, rect }
      );
    },
    []
  );

  const handleOpenFolderDetail = useCallback(
    (studentId: string, folder: FolderDelivery) => {
      if (isAppWorkspacePinching(scrollContainerRef.current)) return;
      setActivePopover(null);
      setActiveDatePopover(null);
      setActiveFolderGradePopover(null);
      setFocusedGradeCell(null);
      onOpenFolderStudent(studentId, folder);
    },
    [onOpenFolderStudent]
  );

  const visiblePlatesInOrder = useMemo(
    () =>
      columns
        .filter((c): c is Extract<ColumnItem, { kind: 'plate' }> => c.kind === 'plate')
        .map((c) => c.plate),
    [columns]
  );

  // Keyboard grade deletion via Canc (Delete) and arrow-key navigation across grade cells
  useEffect(() => {
    const isEditableElement = (el: HTMLElement | null) =>
      Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable ||
            el.closest('[contenteditable="true"]'))
      );

    const handleKeyDown = (e: KeyboardEvent) => {
      if (suppressKeyboardShortcuts) return;
      if (
        activeDatePopover ||
        activeFolderGradePopover ||
        activePlatePreview ||
        viewerPlateId ||
        editingTitlePlateId
      ) {
        return;
      }

      const targetEl = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      if (isEditableElement(targetEl) || isEditableElement(activeEl)) return;

      // 1. Delete (Canc) removes ONLY the grade of the single selected/focused grade cell
      if (e.key === 'Delete') {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        // Let CellPopover status mode handle status clearing without interference
        if (activePopover?.mode === 'status') return;

        let targetCell: { studentId: string; plateId: string } | null = null;
        if (activePopover?.mode === 'grade') {
          targetCell = {
            studentId: activePopover.studentId,
            plateId: activePopover.plateId,
          };
        } else {
          const gradeBtn =
            (activeEl?.closest('[data-grade-cell]') as HTMLElement | null) ??
            (targetEl?.closest('[data-grade-cell]') as HTMLElement | null);
          const attr = gradeBtn?.getAttribute('data-grade-cell');
          if (attr) {
            const sepIdx = attr.indexOf('::');
            if (sepIdx > 0) {
              targetCell = {
                studentId: attr.slice(0, sepIdx),
                plateId: attr.slice(sepIdx + 2),
              };
            }
          }
        }

        if (!targetCell) return;

        const cellKey = `${targetCell.studentId}::${targetCell.plateId}`;
        const existingCell =
          classData.evaluations[targetCell.studentId]?.[targetCell.plateId];

        if (existingCell && existingCell.grade !== null) {
          e.preventDefault();
          e.stopPropagation();
          onUpdateCell(targetCell.studentId, targetCell.plateId, { grade: null });
          if (activePopover?.mode === 'grade') {
            setActivePopover(null);
          }
          setFocusedGradeCell(targetCell);
          window.requestAnimationFrame(() => {
            const btn = scrollContainerRef.current?.querySelector(
              `[data-grade-cell="${cellKey}"]`
            ) as HTMLElement | null;
            btn?.focus();
          });
        } else if (activePopover?.mode === 'grade') {
          e.preventDefault();
          setActivePopover(null);
          window.requestAnimationFrame(() => {
            const btn = scrollContainerRef.current?.querySelector(
              `[data-grade-cell="${cellKey}"]`
            ) as HTMLElement | null;
            btn?.focus();
          });
        }
        return;
      }

      // 2. Arrow keys move focus across visible VOTO cells when no popover is open
      if (
        !activePopover &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        const gradeBtn = activeEl?.closest('[data-grade-cell]') as HTMLElement | null;
        const attr = gradeBtn?.getAttribute('data-grade-cell');
        if (!attr) return;
        const sepIdx = attr.indexOf('::');
        if (sepIdx <= 0) return;
        const stuId = attr.slice(0, sepIdx);
        const pltId = attr.slice(sepIdx + 2);

        const sIdx = sortedStudents.findIndex((s) => s.id === stuId);
        const pIdx = visiblePlatesInOrder.findIndex((p) => p.id === pltId);
        if (sIdx === -1 || pIdx === -1) return;

        let nextS = sIdx;
        let nextP = pIdx;
        if (e.key === 'ArrowUp') nextS = Math.max(0, sIdx - 1);
        else if (e.key === 'ArrowDown')
          nextS = Math.min(sortedStudents.length - 1, sIdx + 1);
        else if (e.key === 'ArrowLeft') nextP = Math.max(0, pIdx - 1);
        else if (e.key === 'ArrowRight')
          nextP = Math.min(visiblePlatesInOrder.length - 1, pIdx + 1);

        if (nextS === sIdx && nextP === pIdx) return;
        e.preventDefault();
        const nextKey = `${sortedStudents[nextS].id}::${visiblePlatesInOrder[nextP].id}`;
        const nextBtn = scrollContainerRef.current?.querySelector(
          `[data-grade-cell="${nextKey}"]`
        ) as HTMLElement | null;
        nextBtn?.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    suppressKeyboardShortcuts,
    activePopover,
    activeDatePopover,
    activeFolderGradePopover,
    activePlatePreview,
    viewerPlateId,
    editingTitlePlateId,
    classData.evaluations,
    sortedStudents,
    visiblePlatesInOrder,
    onUpdateCell,
  ]);

  const classColor = useMemo(
    () => getClassColorOption(classData.color),
    [classData.color]
  );

  if (classData.students.length === 0 && classData.plates.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-slate-200 bg-white px-6 py-16 text-center">
        <div
          style={{
            backgroundColor: classColor.softBg,
            borderColor: classColor.border,
            color: classColor.text,
          }}
          className="inline-flex items-center gap-2 rounded-md border px-3.5 py-1.5"
        >
          <span
            aria-hidden="true"
            style={{ backgroundColor: classColor.accent }}
            className="h-3 w-3 shrink-0 rounded-sm"
          />
          <h3 className="font-display text-lg font-bold">{classData.name}</h3>
        </div>
        <p className="mt-1.5 max-w-md text-sm text-slate-500">
          Il registro di questa classe è vuoto. Inserisci gli studenti, le tavole o una nuova cartellina per iniziare.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onAddStudent}
            className="inline-flex min-h-10 items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Aggiungi studente
          </button>
          <button
            type="button"
            onClick={onAddPlate}
            className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Aggiungi tavola
          </button>
          <button
            type="button"
            onClick={onAddFolder}
            className="inline-flex min-h-10 items-center gap-2 rounded-md border border-blue-300 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap"
          >
            <FolderPlus className="h-4 w-4" />
            Crea cartellina
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-slate-300 bg-white">
      {/* Persistent Student Highlight Banner */}
      {highlightedStudent && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-blue-200 bg-blue-50 px-3 py-1.5 text-xs">
          <div className="min-w-0 text-blue-950">
            <span className="font-medium">Evidenziazione attiva: </span>
            <strong className="font-semibold">
              {`${highlightedStudent.lastName} ${highlightedStudent.firstName}`.trim()}
            </strong>
          </div>
          <button
            type="button"
            onClick={() => setHighlightedStudentId(null)}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-blue-300 bg-white px-3 py-1 text-xs font-semibold text-blue-900 shadow-xs hover:bg-blue-100 whitespace-nowrap shrink-0"
          >
            <X className="h-3.5 w-3.5" />
            Esci dall’evidenziazione
          </button>
        </div>
      )}

      <div
        ref={scrollContainerRef}
        data-zoom-scroll-container="true"
        className="grade-grid-scroll min-h-0 flex-1 overflow-auto touch-pan-x touch-pan-y"
      >
        <table className="w-max table-fixed border-separate border-spacing-0 text-left text-sm">
          <thead>
            {/* HEADER ROW 1: Student corner (rowSpan 2) + Plate titles (colSpan 2) + Cartelline (colSpan 4) */}
            <tr ref={headerRow1Ref}>
              <th
                scope="col"
                rowSpan={2}
                style={{
                  width: dims.studentW,
                  minWidth: dims.studentW,
                  maxWidth: dims.studentW,
                  borderTop: `3px solid ${classColor.accent}`,
                }}
                className="sticky top-0 left-0 z-40 h-px border-r-2 border-b border-slate-300 bg-slate-100 px-2.5 pt-2 pb-2 align-top shadow-[2px_0_5px_-2px_rgba(15,23,42,0.12)]"
              >
                <div className="flex h-full min-h-[164px] flex-col justify-between gap-2">
                  {/* Top-anchored Class Name with custom color identification */}
                  <div className="min-w-0 space-y-2">
                    <div
                      style={{
                        backgroundColor: classColor.softBg,
                        borderColor: classColor.border,
                      }}
                      className="rounded-md border px-2 py-1.5"
                    >
                      <div className="flex items-start gap-1.5">
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: classColor.accent }}
                          className="mt-1 h-3 w-3 shrink-0 rounded-sm"
                        />
                        <div
                          style={{ color: classColor.text }}
                          className="font-display line-clamp-2 break-words text-[20px] font-extrabold leading-[1.1] tracking-tight sm:text-[22px]"
                          title={classData.name}
                        >
                          {classData.name}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={onOpenStats}
                      className="inline-flex h-7 w-fit items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 whitespace-nowrap"
                    >
                      <BarChart3 className="h-3.5 w-3.5 text-blue-700" />
                      Statistiche classe
                    </button>
                  </div>

                  {/* Student column label + quick add */}
                  <div className="flex items-end justify-between gap-1.5 border-t border-slate-200/90 pt-1.5">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-800 whitespace-nowrap">
                        N° · Studente
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={onAddStudent}
                      title="Aggiungi studente"
                      className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-white px-1.5 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-2.5 w-2.5" />
                      Studente
                    </button>
                  </div>
                </div>
              </th>

              {columns.map((col, colIdx) => {
                if (col.kind === 'plate') {
                  const p = col.plate;
                  const plateW = dims.stColW + dims.gradeColW;
                  const isEditingTitle = editingTitlePlateId === p.id;
                  const nextCol = columns[colIdx + 1];
                  const endsGroup =
                    nextCol &&
                    (nextCol.kind === 'folder' ||
                      (nextCol.kind === 'plate' &&
                        nextCol.groupIdx !== col.groupIdx));

                  const plateHeaderBgColor =
                    col.visiblePlateIndex % 2 === 0
                      ? classColor.plateHeaderEvenBg
                      : classColor.plateHeaderOddBg;

                  return (
                    <th
                      key={`h1-${p.id}`}
                      scope="colgroup"
                      colSpan={2}
                      data-plate-header-shade={
                        col.visiblePlateIndex % 2 === 0 ? 'even' : 'odd'
                      }
                      style={{
                        width: plateW,
                        minWidth: plateW,
                        maxWidth: plateW,
                        backgroundColor: plateHeaderBgColor,
                      }}
                      className={`group/ph sticky top-0 ${
                        isEditingTitle ? 'z-30' : 'z-20'
                      } ${row1HeightClass} border-b border-slate-300 px-0.5 py-0.5 align-top ${
                        endsGroup
                          ? 'border-r-2 border-r-slate-500'
                          : 'border-r-2 border-r-slate-400'
                      }`}
                    >
                      <div className={`relative flex h-full ${row1InnerMinHClass} flex-col justify-between`}>
                        {/* Hover/Focus Reorder Controls (top-right so upper title & bottom info bar stay clear) */}
                        <div className="absolute top-0.5 right-0.5 z-10 hidden items-center gap-0.5 rounded border border-slate-200 bg-white/95 px-0.5 py-0.5 shadow-sm group-hover/ph:flex group-focus-within/ph:flex">
                          <button
                            type="button"
                            disabled={col.plateIndex === 0}
                            onClick={() => onReorderPlate(p.id, 'left')}
                            title="Sposta titolo tavola a sinistra (le valutazioni restano fisse)"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30"
                          >
                            <ArrowLeft className="h-2.5 w-2.5" />
                          </button>
                          <button
                            type="button"
                            disabled={
                              col.plateIndex === orderedPlates.length - 1
                            }
                            onClick={() => onReorderPlate(p.id, 'right')}
                            title="Sposta titolo tavola a destra (le valutazioni restano fisse)"
                            className="rounded p-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30"
                          >
                            <ArrowRight className="h-2.5 w-2.5" />
                          </button>
                        </div>

                        {/* Upper Area: Vertical Plate Title (90° Vertical) */}
                        {isEditingTitle ? (
                          <div className="absolute top-1 left-0 z-40 w-[186px] rounded bg-white p-1 shadow-lg ring-1 ring-slate-300">
                            <input
                              type="text"
                              autoFocus
                              value={titleDraft}
                              onChange={(e) => setTitleDraft(e.target.value)}
                              onBlur={() => commitInlineTitle(p)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitInlineTitle(p);
                                if (e.key === 'Escape')
                                  setEditingTitlePlateId(null);
                              }}
                              className="h-7 w-full rounded border border-blue-600 bg-white px-1.5 text-[11px] font-medium text-slate-900 focus:outline-none"
                            />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (p.imageDataUrl) {
                                setActivePlatePreview(null);
                                setViewerPlateId(p.id);
                              } else {
                                setEditingTitlePlateId(p.id);
                                setTitleDraft(p.title);
                              }
                            }}
                            title={
                              p.imageDataUrl
                                ? isPdfDataUrl(p.imageDataUrl)
                                  ? `${p.title} — Clicca per aprire il PDF`
                                  : `${p.title} — Clicca per aprire l’immagine ingrandita`
                                : `${p.title} — Clicca per modificare il titolo`
                            }
                            className="flex min-h-0 flex-1 w-full items-end justify-start overflow-hidden rounded px-1 pt-1 pb-0.5 hover:bg-white/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-600"
                          >
                            <span
                              style={{
                                writingMode: 'vertical-rl',
                                transform: 'rotate(180deg)',
                                maxHeight: '116px',
                                maxWidth: `${plateW - 8}px`,
                              }}
                              className="overflow-hidden text-ellipsis text-left text-[12px] font-medium leading-[1.18] text-slate-800 hover:text-blue-800"
                            >
                              {p.title}
                            </span>
                          </button>
                        )}

                        {/* Bottom Info Row: TXX + sheet preview icon + edit pencil */}
                        <div className="flex shrink-0 items-center justify-between gap-0.5 pt-0.5">
                          <span
                            style={{ color: classColor.text }}
                            className="font-mono text-[14px] font-extrabold leading-none tracking-tight"
                          >
                            T{p.number}
                          </span>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              data-plate-preview-trigger={p.id}
                              onClick={(e) => {
                                const rect =
                                  e.currentTarget.getBoundingClientRect();
                                setActivePlatePreview((prev) =>
                                  prev?.plateId === p.id
                                    ? null
                                    : { plateId: p.id, rect }
                                );
                              }}
                              aria-expanded={
                                activePlatePreview?.plateId === p.id
                              }
                              title={
                                p.imageDataUrl
                                  ? isPdfDataUrl(p.imageDataUrl)
                                    ? `Anteprima PDF Tav. ${p.number} (clicca per aprire o chiudere)`
                                    : `Anteprima immagine Tav. ${p.number} (clicca per aprire o chiudere)`
                                  : `Apri area anteprima / carica PNG, JPG o PDF per Tav. ${p.number}`
                              }
                              className={`rounded p-0.5 ${
                                activePlatePreview?.plateId === p.id
                                  ? 'bg-blue-700 text-white'
                                  : p.imageDataUrl
                                  ? 'bg-blue-100 text-blue-800 hover:bg-blue-200'
                                  : p.notes
                                  ? 'text-amber-600 hover:bg-white hover:text-amber-700'
                                  : 'text-slate-400 hover:bg-white hover:text-blue-700'
                              }`}
                            >
                              <StickyNote className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onEditPlate(p)}
                              title="Modifica dettagli e date tavola"
                              className="rounded p-0.5 text-slate-500 hover:bg-white hover:text-blue-700"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </th>
                  );
                }

                // Compact Cartellina Group Header (colSpan 4)
                const f = col.folder;
                const folderW =
                  dims.dateColW +
                  dims.delayColW +
                  dims.avgColW +
                  dims.finalColW;
                const interval = formatPlateInterval(
                  f.plateIds,
                  classData.plates
                );
                const isCollapsed = collapsedFolderSet.has(f.id);
                const deliveryCounts = folderDeliveryCountsMap.get(f.id) ?? {
                  delivered: 0,
                  missing: classData.students.length,
                  total: classData.students.length,
                };

                return (
                  <th
                    key={`h1-${f.id}`}
                    scope="colgroup"
                    colSpan={4}
                    style={{
                      width: folderW,
                      minWidth: folderW,
                      maxWidth: folderW,
                    }}
                    className={`sticky top-0 z-20 ${row1HeightClass} border-r-2 border-b border-l-2 border-blue-300 px-1.5 py-1.5 align-top ${
                      isCollapsed ? 'bg-blue-100/85' : 'bg-blue-50'
                    }`}
                  >
                    <div className={`flex h-full ${row1InnerMinHClass} flex-col justify-between gap-2`}>
                      <div className="flex items-start justify-between gap-1">
                        <div className="flex min-w-0 flex-1 items-start gap-1 text-[11.5px] font-bold leading-[1.25] text-blue-950">
                          <FolderCheck className="mt-[2px] h-3.5 w-3.5 shrink-0 text-blue-700" />
                          <span className="min-w-0 flex-1 break-words whitespace-normal">
                            {f.title}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => toggleFolderCollapse(f.id)}
                            aria-expanded={!isCollapsed}
                            aria-label={
                              isCollapsed
                                ? `Espandi tavole di ${f.title}`
                                : `Compatta tavole di ${f.title}`
                            }
                            title={
                              isCollapsed
                                ? `Espandi le tavole di ${f.title}`
                                : `Compatta/nascondi le tavole di ${f.title}`
                            }
                            className={`inline-flex items-center rounded border p-1 ${
                              isCollapsed
                                ? 'border-blue-400 bg-blue-700 text-white hover:bg-blue-800'
                                : 'border-blue-200 bg-white text-blue-800 hover:bg-blue-100'
                            }`}
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditFolder(f)}
                            title={`Configura ${f.title}`}
                            className="inline-flex items-center rounded border border-blue-200 bg-white p-1 text-blue-800 hover:bg-blue-100"
                          >
                            <Pencil className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1 text-[10px]">
                        <div className="break-words font-medium leading-tight text-blue-800">
                          {interval}
                        </div>
                        {isCollapsed && (
                          <div className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white/90 px-1.5 py-0.5 text-[9.5px] font-semibold text-blue-900">
                            Compattata · {f.plateIds.length} tav. nascoste
                          </div>
                        )}
                        <div className="font-mono tabular-nums text-blue-900">
                          Prev.{' '}
                          <strong>
                            {f.dueDate
                              ? formatShortMonthDateIt(f.dueDate)
                              : '—'}
                          </strong>
                        </div>
                        <div
                          data-folder-delivery-summary={f.id}
                          title={`Consegnata: ${deliveryCounts.delivered} · Mancanti: ${deliveryCounts.missing} (su ${deliveryCounts.total} studenti)`}
                          className="flex flex-wrap items-center gap-x-1 rounded border border-blue-200/80 bg-white/80 px-1.5 py-0.5 text-[10px] leading-tight text-blue-950"
                        >
                          <span className="whitespace-nowrap">
                            Consegnata:{' '}
                            <strong
                              className={`font-mono tabular-nums ${
                                deliveryCounts.delivered > 0
                                  ? 'text-emerald-700'
                                  : 'text-slate-600'
                              }`}
                            >
                              {deliveryCounts.delivered}
                            </strong>
                          </span>
                          <span className="text-blue-300" aria-hidden="true">
                            |
                          </span>
                          <span className="whitespace-nowrap">
                            Mancanti:{' '}
                            <strong
                              className={`font-mono tabular-nums ${
                                deliveryCounts.missing > 0
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                              }`}
                            >
                              {deliveryCounts.missing}
                            </strong>
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenFolderStats(f)}
                          title={`Statistiche classe per ${f.title}`}
                          className="inline-flex w-full items-center justify-center gap-1 rounded border border-blue-200 bg-white px-2 py-1 text-[10.5px] font-semibold text-blue-900 shadow-2xs hover:border-blue-300 hover:bg-blue-100/70 whitespace-nowrap"
                        >
                          <BarChart3 className="h-3 w-3 shrink-0 text-blue-700" />
                          Statistiche classe
                        </button>
                      </div>
                    </div>
                  </th>
                );
              })}

              {/* End quick-add column */}
              <th
                scope="col"
                rowSpan={2}
                className="sticky top-0 z-20 w-[86px] min-w-[86px] border-r border-b border-slate-300 bg-slate-100 px-1 py-1.5 align-middle"
              >
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={onAddPlate}
                    className="inline-flex items-center justify-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    Tavola
                  </button>
                  <button
                    type="button"
                    onClick={onAddFolder}
                    className="inline-flex items-center justify-center gap-1 rounded border border-blue-300 bg-blue-50 px-1.5 py-1 text-[10.5px] font-medium text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    Cartellina
                  </button>
                </div>
              </th>
            </tr>

            {/* HEADER ROW 2: Subcolumns (STATO | VOTO) and (Data | Rit. | Media | Voto) */}
            <tr>
              {columns.map((col, colIdx) => {
                if (col.kind === 'plate') {
                  const p = col.plate;
                  const nextCol = columns[colIdx + 1];
                  const endsGroup =
                    nextCol &&
                    (nextCol.kind === 'folder' ||
                      (nextCol.kind === 'plate' &&
                        nextCol.groupIdx !== col.groupIdx));
                  const plateHeaderBgColor =
                    col.visiblePlateIndex % 2 === 0
                      ? classColor.plateHeaderEvenBg
                      : classColor.plateHeaderOddBg;
                  return (
                    <FragmentSubHeaders
                      key={`h2-${p.id}`}
                      stColW={dims.stColW}
                      gradeColW={dims.gradeColW}
                      topPx={row1Height}
                      endsGroup={Boolean(endsGroup)}
                      headerBgColor={plateHeaderBgColor}
                      accentTextColor={classColor.text}
                    />
                  );
                }

                const f = col.folder;
                return (
                  <FragmentFolderSubHeaders
                    key={`h2-${f.id}`}
                    dims={dims}
                    topPx={row1Height}
                  />
                );
              })}
            </tr>
          </thead>

          <tbody>
            {sortedStudents.length === 0 ? (
              <tr>
                <td
                  colSpan={
                    columns.reduce(
                      (acc, c) => acc + (c.kind === 'plate' ? 2 : 4),
                      0
                    ) + 2
                  }
                  className="px-6 py-12 text-center text-sm text-slate-500"
                >
                  Nessuno studente inserito in questa classe.
                </td>
              </tr>
            ) : (
              sortedStudents.map((stu, visibleIdx) => {
                const realIdx = studentIndexMap.get(stu.id) ?? visibleIdx;
                const hasRowHighlight = highlightedStudentId !== null;
                const isRowHighlighted = highlightedStudentId === stu.id;
                const isRowDimmed = hasRowHighlight && !isRowHighlighted;

                const activeStatusPlateId =
                  activePopover?.mode === 'status' &&
                  activePopover.studentId === stu.id
                    ? activePopover.plateId
                    : null;
                const activeGradePlateId =
                  activePopover?.mode === 'grade' &&
                  activePopover.studentId === stu.id
                    ? activePopover.plateId
                    : !activePopover && focusedGradeCell?.studentId === stu.id
                    ? focusedGradeCell.plateId
                    : null;
                const activeDateFolderId =
                  activeDatePopover?.studentId === stu.id
                    ? activeDatePopover.folderId
                    : null;
                const activeFolderGradeFolderId =
                  activeFolderGradePopover?.studentId === stu.id
                    ? activeFolderGradePopover.folderId
                    : null;

                return (
                  <StudentGridRow
                    key={stu.id}
                    student={stu}
                    visibleIdx={visibleIdx}
                    realIdx={realIdx}
                    totalStudents={sortedStudents.length}
                    columns={columns}
                    dims={dims}
                    plates={classData.plates}
                    plateMap={plateMap}
                    settings={classData.settings}
                    studentEvaluations={classData.evaluations[stu.id]}
                    studentFolderRecords={classData.folderRecords[stu.id]}
                    folderDateColorMaps={folderDateColorMaps}
                    activeStatusPlateId={activeStatusPlateId}
                    activeGradePlateId={activeGradePlateId}
                    activeDateFolderId={activeDateFolderId}
                    activeFolderGradeFolderId={activeFolderGradeFolderId}
                    isRowHighlighted={isRowHighlighted}
                    isRowDimmed={isRowDimmed}
                    cellColorMode={cellColorMode}
                    onHoldStart={handleStudentHoldStart}
                    onDragStartRow={handleRowDragStart}
                    onDragOverRow={handleRowDragOver}
                    onDropRow={handleRowDrop}
                    onDragEndRow={handleRowDragEnd}
                    onReorderStudent={onReorderStudent}
                    onOpenStudentStats={onOpenStudentStats}
                    onEditStudent={onEditStudent}
                    onDeleteStudent={onDeleteStudent}
                    onClickStatus={handleOpenCellStatus}
                    onClickGrade={handleOpenCellGrade}
                    onFocusGrade={handleFocusGradeCell}
                    onBlurGrade={handleBlurGradeCell}
                    onFocusStatus={handleClearFocusGradeCell}
                    onClickDate={handleOpenFolderDate}
                    onChangeDelayDays={handleChangeFolderDelayDays}
                    onClickFinalGrade={handleOpenFolderGrade}
                    onOpenDetail={handleOpenFolderDetail}
                  />
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Compact bottom legend + always-accessible Add Student / Folder actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-600">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-slate-700">Legenda:</span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`inline-block h-3.5 w-5 rounded-sm border text-center font-mono text-[9px] font-bold leading-[13px] ${
                getPlateStatusStyles('SI', false, cellColorMode).legendClass
              }`}
            >
              SI
            </span>
            Consegnata
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`inline-block h-3.5 w-5 rounded-sm border text-center font-mono text-[9px] font-bold leading-[13px] ${
                getPlateStatusStyles('NO', false, cellColorMode).legendClass
              }`}
            >
              NO
            </span>
            Non cons. (penalità)
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`inline-block h-3.5 w-6 rounded-sm border text-center font-mono text-[9px] font-bold leading-[13px] ${
                getPlateStatusStyles('ASS', false, cellColorMode).legendClass
              }`}
            >
              ASS
            </span>
            Assente (no pen.)
          </span>
          <span className="inline-flex items-center gap-1">
            <span
              className={`inline-block h-3.5 w-6 rounded-sm border text-center font-mono text-[9px] font-bold leading-[13px] ${
                getPlateStatusStyles('WIP', false, cellColorMode).legendClass
              }`}
            >
              WIP
            </span>
            In corso (no pen.)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-3.5 w-6 rounded-sm border border-sky-200 bg-sky-100 text-center font-mono text-[9px] font-bold leading-[13px] text-sky-950">
              7+
            </span>
            Voto
          </span>
          <span className="inline-flex items-center gap-1 text-slate-500">
            <span
              className={`relative inline-flex h-3.5 w-6 items-center justify-center rounded-sm border font-mono text-[9px] font-bold ${
                getPlateStatusStyles('SI', true, cellColorMode).legendClass
              }`}
            >
              SI
              <span className="absolute -top-0.5 right-0.5 font-mono text-[11px] font-black leading-none text-rose-600">
                *
              </span>
            </span>
            <span>= ex-NO</span>
          </span>
          <span className="inline-flex items-center gap-1 text-slate-500">
            <span className="font-mono text-[10px] font-semibold text-slate-600">
              N°<span className="font-sans font-bold text-amber-600">*</span>
            </span>
            <span>= DSA / BES / H</span>
          </span>
        </div>
      </div>

      {/* Plate Image Preview & Upload Popover */}
      {activePlatePreview && activePlatePreviewPlate && (
        <PlatePreviewPopover
          plate={activePlatePreviewPlate}
          anchorRect={activePlatePreview.rect}
          onUpdateTitle={(newTitle) =>
            onUpdatePlateTitle(activePlatePreviewPlate.id, newTitle)
          }
          onUpdateImage={(img) =>
            onUpdatePlateImage(activePlatePreviewPlate.id, img)
          }
          onOpenFullViewer={() => setViewerPlateId(activePlatePreviewPlate.id)}
          onClose={() => setActivePlatePreview(null)}
        />
      )}

      {/* Fullscreen Zoomable Plate Image Viewer */}
      <PlateImageViewerModal
        plate={viewerPlate}
        onClose={() => setViewerPlateId(null)}
      />

      {/* Inline Status / Grade Popover */}
      {activePopoverData && (
        <CellPopover
          mode={activePopoverData.mode}
          gradeInputMode={gradeInputMode}
          cellColorMode={cellColorMode}
          anchorRect={activePopoverData.rect}
          studentName={`${activePopoverData.student.lastName} ${activePopoverData.student.firstName}`}
          plateNumber={activePopoverData.plate.number}
          plateTitle={activePopoverData.plate.title}
          evaluation={activePopoverData.evaluation}
          onChange={(patch) =>
            onUpdateCell(
              activePopoverData.student.id,
              activePopoverData.plate.id,
              patch
            )
          }
          onClose={(reason?: CellPopoverCloseReason) => {
            const closing = activePopoverData;
            setActivePopover(null);
            if (reason === 'outside' || reason === 'cancel') {
              setFocusedGradeCell(null);
              return;
            }
            if (closing?.mode === 'grade') {
              const cellKey = `${closing.student.id}::${closing.plate.id}`;
              window.requestAnimationFrame(() => {
                if (activePopoverRef.current) return;
                const btn = scrollContainerRef.current?.querySelector(
                  `[data-grade-cell="${cellKey}"]`
                ) as HTMLElement | null;
                btn?.focus({ preventScroll: true });
              });
            }
          }}
        />
      )}

      {/* Inline Cartellina Date & Status Popover */}
      {activeDatePopoverData && (
        <FolderDatePopover
          anchorRect={activeDatePopoverData.rect}
          studentName={`${activeDatePopoverData.student.lastName} ${activeDatePopoverData.student.firstName}`}
          folderTitle={activeDatePopoverData.folder.title}
          dueDate={activeDatePopoverData.folder.dueDate}
          actualDeliveryDate={activeDatePopoverData.record.actualDeliveryDate}
          manualDelayDays={activeDatePopoverData.record.manualDelayDays ?? 0}
          status={activeDatePopoverData.record.status}
          isLocked={activeDatePopoverData.isLocked}
          cellColorMode={cellColorMode}
          onUpdate={(patch) =>
            onUpdateFolderStudentRecord(
              activeDatePopoverData.student.id,
              activeDatePopoverData.folder.id,
              patch
            )
          }
          onOpenDetail={() =>
            onOpenFolderStudent(
              activeDatePopoverData.student.id,
              activeDatePopoverData.folder
            )
          }
          onClose={() => setActiveDatePopover(null)}
        />
      )}

      {/* Inline Cartellina Final Grade Popover */}
      {activeFolderGradePopoverData && (
        <FolderGradePopover
          anchorRect={activeFolderGradePopoverData.rect}
          studentName={`${activeFolderGradePopoverData.student.lastName} ${activeFolderGradePopoverData.student.firstName}`}
          folderTitle={activeFolderGradePopoverData.folder.title}
          currentGrade={activeFolderGradePopoverData.calc.finalGrade}
          suggestedGrade={activeFolderGradePopoverData.calc.suggestedFinalGrade}
          isManualOverride={Boolean(
            activeFolderGradePopoverData.calc.isManualOverride
          )}
          isLocked={activeFolderGradePopoverData.calc.isConfirmed}
          gradeInputMode={gradeInputMode}
          onSelectGrade={(grade) =>
            onUpdateFolderStudentRecord(
              activeFolderGradePopoverData.student.id,
              activeFolderGradePopoverData.folder.id,
              {
                manualFinalGrade: grade,
                manualGradeOverridden: grade !== null,
              }
            )
          }
          onOpenDetail={() =>
            onOpenFolderStudent(
              activeFolderGradePopoverData.student.id,
              activeFolderGradePopoverData.folder
            )
          }
          onClose={() => setActiveFolderGradePopover(null)}
        />
      )}
    </div>
  );
}

const FragmentSubHeaders = memo(function FragmentSubHeaders({
  stColW,
  gradeColW,
  topPx,
  endsGroup,
  headerBgColor,
  accentTextColor,
}: {
  stColW: number;
  gradeColW: number;
  topPx: number;
  endsGroup: boolean;
  headerBgColor: string;
  accentTextColor: string;
}) {
  return (
    <>
      <th
        scope="col"
        style={{
          width: stColW,
          minWidth: stColW,
          maxWidth: stColW,
          top: topPx,
          backgroundColor: headerBgColor,
        }}
        className="sticky z-20 h-[26px] border-r border-b border-slate-300 p-0 text-center text-[9px] font-semibold tracking-tight text-slate-700"
      >
        ST
      </th>
      <th
        scope="col"
        style={{
          width: gradeColW,
          minWidth: gradeColW,
          maxWidth: gradeColW,
          top: topPx,
          backgroundColor: headerBgColor,
          color: accentTextColor,
        }}
        className={`sticky z-20 h-[26px] border-b border-slate-300 p-0 text-center text-[9px] font-semibold tracking-tight ${
          endsGroup
            ? 'border-r-2 border-r-slate-500'
            : 'border-r-2 border-r-slate-400'
        }`}
      >
        VOTO
      </th>
    </>
  );
});

const FragmentFolderSubHeaders = memo(function FragmentFolderSubHeaders({
  dims,
  topPx,
}: {
  dims: FixedTableDims;
  topPx: number;
}) {
  return (
    <>
      <th
        scope="col"
        style={{
          width: dims.dateColW,
          minWidth: dims.dateColW,
          maxWidth: dims.dateColW,
          top: topPx,
        }}
        className="sticky z-20 h-[26px] border-r border-b border-l-2 border-blue-300 border-r-blue-200 bg-blue-50/70 p-0 text-center text-[9px] font-semibold text-blue-900"
      >
        Data
      </th>
      <th
        scope="col"
        style={{
          width: dims.delayColW,
          minWidth: dims.delayColW,
          maxWidth: dims.delayColW,
          top: topPx,
        }}
        title="Giorni di ritardo (0–10)"
        className="sticky z-20 h-[26px] border-r border-b border-blue-200 border-b-blue-300 bg-blue-50/70 p-0 text-center text-[9px] font-semibold text-blue-900"
      >
        Rit.
      </th>
      <th
        scope="col"
        style={{
          width: dims.avgColW,
          minWidth: dims.avgColW,
          maxWidth: dims.avgColW,
          top: topPx,
        }}
        title="Media aritmetica dei voti delle tavole (prima delle penalità)"
        className="sticky z-20 h-[26px] border-r border-b border-blue-200 border-b-blue-300 bg-blue-50/70 px-0.5 py-0 text-center text-[8.5px] font-semibold leading-[1.05] text-blue-900"
      >
        Media voti
      </th>
      <th
        scope="col"
        style={{
          width: dims.finalColW,
          minWidth: dims.finalColW,
          maxWidth: dims.finalColW,
          top: topPx,
        }}
        title="Voto finale effettivo dopo l'applicazione delle penalità"
        className="sticky z-20 h-[26px] border-r-2 border-b border-blue-300 bg-blue-100/90 px-0.5 py-0 text-center text-[8.5px] font-bold leading-[1.05] text-blue-950"
      >
        Voto finale
      </th>
    </>
  );
});

const StudentGridRow = memo(function StudentGridRow({
  student,
  visibleIdx,
  realIdx,
  totalStudents,
  columns,
  dims,
  plates,
  plateMap,
  settings,
  studentEvaluations,
  studentFolderRecords,
  folderDateColorMaps,
  activeStatusPlateId,
  activeGradePlateId,
  activeDateFolderId,
  activeFolderGradeFolderId,
  isRowHighlighted,
  isRowDimmed,
  onHoldStart,
  onDragStartRow,
  onDragOverRow,
  onDropRow,
  onDragEndRow,
  onReorderStudent,
  onOpenStudentStats,
  onEditStudent,
  onDeleteStudent,
  onClickStatus,
  onClickGrade,
  onFocusGrade,
  onBlurGrade,
  onFocusStatus,
  onClickDate,
  onChangeDelayDays,
  onClickFinalGrade,
  onOpenDetail,
  cellColorMode,
}: {
  student: Student;
  visibleIdx: number;
  realIdx: number;
  totalStudents: number;
  columns: ColumnItem[];
  dims: FixedTableDims & { studentW: number };
  plates: Plate[];
  plateMap: Map<string, Plate>;
  settings: ClassSettings;
  studentEvaluations: Record<string, PlateEvaluation> | undefined;
  studentFolderRecords: Record<string, FolderStudentRecord> | undefined;
  folderDateColorMaps: Map<string, Map<string, DeliveryDateColor>>;
  activeStatusPlateId: string | null;
  activeGradePlateId: string | null;
  activeDateFolderId: string | null;
  activeFolderGradeFolderId: string | null;
  isRowHighlighted: boolean;
  isRowDimmed: boolean;
  cellColorMode: CellColorMode;
  onHoldStart: (e: ReactPointerEvent<HTMLTableCellElement>, studentId: string) => void;
  onDragStartRow: (e: ReactDragEvent<HTMLSpanElement>, realIdx: number) => void;
  onDragOverRow: (e: ReactDragEvent<HTMLTableRowElement>) => void;
  onDropRow: (targetRealIdx: number) => void;
  onDragEndRow: () => void;
  onReorderStudent: (fromIdx: number, toIdx: number) => void;
  onOpenStudentStats: (student: Student) => void;
  onEditStudent: (student: Student) => void;
  onDeleteStudent: (student: Student) => void;
  onClickStatus: (studentId: string, plateId: string, rect: DOMRect) => void;
  onClickGrade: (studentId: string, plateId: string, rect: DOMRect) => void;
  onFocusGrade: (studentId: string, plateId: string) => void;
  onBlurGrade: (relatedTarget: EventTarget | null) => void;
  onFocusStatus: () => void;
  onClickDate: (studentId: string, folderId: string, rect: DOMRect) => void;
  onChangeDelayDays: (studentId: string, folderId: string, days: number) => void;
  onClickFinalGrade: (studentId: string, folderId: string, rect: DOMRect) => void;
  onOpenDetail: (studentId: string, folder: FolderDelivery) => void;
}) {
  const fullName = `${student.lastName} ${student.firstName}`.trim();

  // Per-student folder calculations: editing 1 student only recalculates THAT student's folders
  const folderEvalMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateStudentFolderEvaluation>>();
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      if (col.kind !== 'folder') continue;
      const f = col.folder;
      map.set(
        f.id,
        calculateStudentFolderEvaluation(
          student,
          plates,
          settings,
          studentEvaluations,
          studentFolderRecords?.[f.id],
          f,
          plateMap
        )
      );
    }
    return map;
  }, [
    columns,
    student,
    plates,
    plateMap,
    settings,
    studentEvaluations,
    studentFolderRecords,
  ]);

  return (
    <tr
      onDragOver={onDragOverRow}
      onDrop={() => onDropRow(realIdx)}
      onDragEnd={onDragEndRow}
      className={`group/row ${
        isRowHighlighted
          ? 'bg-blue-50/50'
          : isRowDimmed
          ? '[&_button]:opacity-40 [&_button]:grayscale-[40%] [&_input]:opacity-40'
          : 'hover:bg-slate-50/80'
      }`}
    >
      {/* Sticky Student Name Column */}
      <td
        onPointerDown={(e) => onHoldStart(e, student.id)}
        onContextMenu={(e) => e.preventDefault()}
        style={{
          width: dims.studentW,
          minWidth: dims.studentW,
          maxWidth: dims.studentW,
          WebkitUserSelect: 'none',
          WebkitTouchCallout: 'none',
          userSelect: 'none',
        }}
        className={`sticky left-0 z-10 h-[34px] select-none border-r-2 border-b border-slate-200 border-r-slate-300 px-1.5 py-0 ${
          isRowHighlighted
            ? 'bg-blue-100 text-blue-950 shadow-[inset_0_2px_0_0_#2563eb,inset_0_-2px_0_0_#2563eb,inset_2px_0_0_0_#2563eb,2px_0_6px_-2px_rgba(37,99,235,0.28)]'
            : isRowDimmed
            ? 'bg-slate-200/95 shadow-[2px_0_5px_-2px_rgba(15,23,42,0.06)]'
            : 'bg-white group-hover/row:bg-slate-50 shadow-[2px_0_5px_-2px_rgba(15,23,42,0.08)]'
        }`}
      >
        <div
          className={`relative flex h-full items-center gap-1 ${
            isRowDimmed ? 'opacity-45' : ''
          }`}
        >
          <span
            data-no-row-highlight="true"
            draggable
            onDragStart={(e) => onDragStartRow(e, realIdx)}
            onDragEnd={onDragEndRow}
            className="shrink-0 cursor-grab text-slate-300 hover:text-slate-500 active:cursor-grabbing"
            title="Trascina per riordinare"
          >
            <GripVertical className="h-3 w-3" />
          </span>
          <span
            className={`w-6 shrink-0 font-mono text-[10px] tabular-nums ${
              isRowHighlighted
                ? 'font-semibold text-blue-800'
                : 'text-slate-400'
            }`}
            title={
              student.supportNeeds && student.supportNeeds.length > 0
                ? `Indicazioni: ${student.supportNeeds.join(', ')}`
                : undefined
            }
          >
            {visibleIdx + 1}.
            {student.supportNeeds && student.supportNeeds.length > 0 && (
              <span
                aria-label={`Indicazioni: ${student.supportNeeds.join(', ')}`}
                className="ml-0.5 font-sans text-[11px] font-bold text-amber-600"
              >
                *
              </span>
            )}
          </span>
          <span
            className={`min-w-0 flex-1 truncate text-[12.5px] ${
              isRowHighlighted
                ? 'font-semibold text-blue-950'
                : 'font-medium text-slate-900'
            }`}
            title={fullName}
          >
            {fullName}
          </span>

          <div
            data-no-row-highlight="true"
            className={`absolute top-1/2 right-0 z-20 -translate-y-1/2 items-center gap-0.5 rounded border border-slate-200 bg-slate-50 px-0.5 py-0.5 shadow-sm ${
              isRowHighlighted
                ? 'flex'
                : 'hidden group-hover/row:flex group-focus-within/row:flex'
            }`}
          >
            <button
              type="button"
              disabled={realIdx === 0}
              onClick={() => onReorderStudent(realIdx, realIdx - 1)}
              title="Sposta su"
              className="rounded p-1 text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 disabled:opacity-30"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={realIdx === totalStudents - 1}
              onClick={() => onReorderStudent(realIdx, realIdx + 1)}
              title="Sposta giù"
              className="rounded p-1 text-slate-500 hover:bg-slate-200/80 hover:text-slate-800 disabled:opacity-30"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onOpenStudentStats(student)}
              title="Statistiche"
              aria-label={`Statistiche di ${fullName}`}
              className="rounded p-1 text-slate-500 hover:bg-slate-200/80 hover:text-blue-700"
            >
              <BarChart3 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onEditStudent(student)}
              title="Modifica studente"
              className="rounded p-1 text-slate-500 hover:bg-slate-200/80 hover:text-blue-700"
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => onDeleteStudent(student)}
              title="Elimina studente"
              className="rounded p-1 text-slate-500 hover:bg-rose-100 hover:text-rose-700"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      </td>

      {/* Plate & Cartellina Cells */}
      {columns.map((col, colIdx) => {
        if (col.kind === 'plate') {
          const p = col.plate;
          const cell = studentEvaluations?.[p.id] ?? EMPTY_EVALUATION;
          const statusMeta = cell.status ? STATUS_META[cell.status] : null;

          const nextCol = columns[colIdx + 1];
          const endsGroup =
            nextCol &&
            (nextCol.kind === 'folder' ||
              (nextCol.kind === 'plate' && nextCol.groupIdx !== col.groupIdx));

          const isStatusSelected = activeStatusPlateId === p.id;
          const isGradeSelected = activeGradePlateId === p.id;

          const statusCellBg = cell.status
            ? getPlateStatusStyles(cell.status, Boolean(cell.wasNo), cellColorMode)
                .cellClass
            : isRowHighlighted
            ? 'bg-blue-50/50 text-slate-300 hover:bg-blue-100/70'
            : 'bg-white text-slate-300 hover:bg-slate-100';

          return (
            <FragmentPlateCells
              key={`cell-${student.id}-${p.id}`}
              studentId={student.id}
              plateId={p.id}
              stColW={dims.stColW}
              gradeColW={dims.gradeColW}
              endsGroup={Boolean(endsGroup)}
              statusCellBg={statusCellBg}
              isStatusSelected={isStatusSelected}
              isGradeSelected={isGradeSelected}
              isRowHighlighted={isRowHighlighted}
              isRowDimmed={isRowDimmed}
              cell={cell}
              statusLabel={statusMeta ? statusMeta.label : 'Nessuno stato'}
              studentName={fullName}
              plateNumber={p.number}
              onClickStatus={onClickStatus}
              onClickGrade={onClickGrade}
              onFocusGrade={onFocusGrade}
              onBlurGrade={onBlurGrade}
              onFocusStatus={onFocusStatus}
            />
          );
        }

        // Compact Cartellina 4 subcolumns
        const f = col.folder;
        const rec = studentFolderRecords?.[f.id] ?? EMPTY_FOLDER_RECORD;
        const calc =
          folderEvalMap.get(f.id) ??
          calculateStudentFolderEvaluation(
            student,
            plates,
            settings,
            studentEvaluations,
            rec,
            f,
            plateMap
          );
        const isDateSelected = activeDateFolderId === f.id;
        const isFolderGradeSelected = activeFolderGradeFolderId === f.id;
        const totalPenalty =
          calc.penaltyNoTotal +
          calc.penaltyMissingTotal +
          calc.penaltyDelayTotal;
        const folderDateMap = folderDateColorMaps.get(f.id);
        const deliveryDateColor = folderDateMap
          ? getDeliveryDateColor(rec.actualDeliveryDate, folderDateMap)
          : null;

        return (
          <FragmentFolderCells
            key={`fcell-${student.id}-${f.id}`}
            studentId={student.id}
            folder={f}
            dims={dims}
            actualDeliveryDate={rec.actualDeliveryDate}
            deliveryDateColor={deliveryDateColor}
            status={rec.status}
            manualDelayDays={rec.manualDelayDays ?? 0}
            initialAverage={calc.initialAverage}
            totalPenalty={totalPenalty}
            isPenaltyExempt={Boolean(calc.isPenaltyExempt)}
            finalGrade={calc.finalGrade}
            isManualOverride={Boolean(calc.isManualOverride)}
            isConfirmed={calc.isConfirmed}
            isDateSelected={isDateSelected}
            isFolderGradeSelected={isFolderGradeSelected}
            isRowHighlighted={isRowHighlighted}
            isRowDimmed={isRowDimmed}
            cellColorMode={cellColorMode}
            studentName={fullName}
            folderTitle={f.title}
            onClickDate={onClickDate}
            onChangeDelayDays={onChangeDelayDays}
            onClickFinalGrade={onClickFinalGrade}
            onOpenDetail={onOpenDetail}
          />
        );
      })}

      <td
        className={`h-[34px] w-[86px] min-w-[86px] border-r border-b border-slate-200 p-0 ${
          isRowHighlighted
            ? 'bg-blue-50/55 shadow-[inset_0_2px_0_0_#2563eb,inset_0_-2px_0_0_#2563eb,inset_-2px_0_0_0_#2563eb]'
            : isRowDimmed
            ? 'bg-slate-200/75'
            : 'bg-slate-50/30'
        }`}
      />
    </tr>
  );
});

const FragmentPlateCells = memo(function FragmentPlateCells({
  studentId,
  plateId,
  stColW,
  gradeColW,
  endsGroup,
  statusCellBg,
  isStatusSelected,
  isGradeSelected,
  isRowHighlighted,
  isRowDimmed,
  cell,
  statusLabel,
  studentName,
  plateNumber,
  onClickStatus,
  onClickGrade,
  onFocusGrade,
  onBlurGrade,
  onFocusStatus,
}: {
  studentId: string;
  plateId: string;
  stColW: number;
  gradeColW: number;
  endsGroup: boolean;
  statusCellBg: string;
  isStatusSelected: boolean;
  isGradeSelected: boolean;
  isRowHighlighted: boolean;
  isRowDimmed: boolean;
  cell: PlateEvaluation;
  statusLabel: string;
  studentName: string;
  plateNumber: number;
  onClickStatus: (studentId: string, plateId: string, rect: DOMRect) => void;
  onClickGrade: (studentId: string, plateId: string, rect: DOMRect) => void;
  onFocusGrade: (studentId: string, plateId: string) => void;
  onBlurGrade: (relatedTarget: EventTarget | null) => void;
  onFocusStatus: () => void;
}) {
  const hasExNoPenalty = cell.wasNo && cell.status === 'SI';
  const rowHighlightShadow = isRowHighlighted
    ? 'shadow-[inset_0_2px_0_0_#2563eb,inset_0_-2px_0_0_#2563eb]'
    : '';
  const dimmedCellBg = isRowDimmed ? 'bg-slate-200/75' : '';

  return (
    <>
      {/* STATO subcell */}
      <td
        style={{ width: stColW, minWidth: stColW, maxWidth: stColW }}
        className={`h-[34px] border-r border-b border-slate-200 p-0 align-middle ${dimmedCellBg} ${rowHighlightShadow}`}
      >
        <button
          type="button"
          data-grid-popover-trigger="true"
          data-status-cell={`${studentId}::${plateId}`}
          onFocus={onFocusStatus}
          onClick={(e) =>
            onClickStatus(
              studentId,
              plateId,
              e.currentTarget.getBoundingClientRect()
            )
          }
          title={`${studentName} · Tav. ${plateNumber} Stato: ${statusLabel}${
            hasExNoPenalty
              ? ' * (consegnata dopo controllo: penalità ex-NO attiva)'
              : ''
          }`}
          className={`relative flex h-full w-full items-center justify-center p-0 font-mono text-[10px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${statusCellBg} ${
            isStatusSelected ? 'ring-2 ring-inset ring-blue-700' : ''
          }`}
        >
          <span>{cell.status ?? '—'}</span>
          {hasExNoPenalty && (
            <span
              aria-label="Penalità ex-NO attiva"
              className="pointer-events-none absolute top-0 right-0.5 font-mono text-[15px] font-black leading-none text-rose-600"
            >
              *
            </span>
          )}
        </button>
      </td>

      {/* VOTO subcell */}
      {(() => {
        const hatchInfo = getGradeCellHatchInfo(cell.status, cell.grade);
        return (
          <td
            style={{ width: gradeColW, minWidth: gradeColW, maxWidth: gradeColW }}
            className={`h-[34px] border-b border-slate-200 p-0 align-middle ${
              endsGroup
                ? 'border-r-2 border-r-slate-500'
                : 'border-r-2 border-r-slate-400'
            } ${dimmedCellBg} ${rowHighlightShadow}`}
          >
            <button
              type="button"
              data-grid-popover-trigger="true"
              data-grade-cell={`${studentId}::${plateId}`}
              data-status-hatch={hatchInfo ? hatchInfo.status : undefined}
              onFocus={() => onFocusGrade(studentId, plateId)}
              onBlur={(e) => onBlurGrade(e.relatedTarget)}
              onClick={(e) =>
                onClickGrade(
                  studentId,
                  plateId,
                  e.currentTarget.getBoundingClientRect()
                )
              }
              style={
                cell.grade !== null ? getGradeColorStyle(cell.grade) : undefined
              }
              title={
                hatchInfo
                  ? `${studentName} · Tav. ${plateNumber} ${hatchInfo.tooltipHint}`
                  : `${studentName} · Tav. ${plateNumber} Voto: ${formatGradeLabel(
                      cell.grade
                    )}${cell.grade !== null ? ' (Canc per rimuovere)' : ''}`
              }
              className={`flex h-full w-full items-center justify-center p-0 font-mono text-[13.5px] tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                cell.grade !== null
                  ? `font-bold hover:brightness-95 ${isRowDimmed ? 'opacity-70' : ''}`
                  : hatchInfo
                  ? `${hatchInfo.className} hover:brightness-[0.98] ${
                      isRowDimmed ? 'opacity-80' : ''
                    }`
                  : isRowHighlighted
                  ? 'bg-blue-50/60 font-normal text-slate-400 hover:bg-sky-100/60'
                  : 'bg-sky-50/45 font-normal text-slate-300 hover:bg-sky-100/50'
              } ${isGradeSelected ? 'ring-2 ring-inset ring-blue-700' : ''}`}
            >
              {hatchInfo ? (
                <span className="sr-only">{hatchInfo.srLabel}</span>
              ) : (
                <span>{formatGradeLabel(cell.grade)}</span>
              )}
            </button>
          </td>
        );
      })()}
    </>
  );
});

const DelayDaysCellSelect = memo(function DelayDaysCellSelect({
  studentId,
  folderId,
  value,
  disabled,
  studentName,
  folderTitle,
  onChangeDelayDays,
}: {
  studentId: string;
  folderId: string;
  value: number;
  disabled: boolean;
  studentName: string;
  folderTitle: string;
  onChangeDelayDays: (studentId: string, folderId: string, days: number) => void;
}) {
  const safeVal = Math.min(10, Math.max(0, Math.floor(value || 0)));

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden">
      <span
        aria-hidden="true"
        className={`pointer-events-none font-mono text-[11px] tabular-nums ${
          safeVal > 0
            ? 'font-bold text-amber-800'
            : 'font-normal text-slate-400'
        }`}
      >
        {safeVal === 0 ? '0' : `${safeVal}g`}
      </span>
      <select
        disabled={disabled}
        value={safeVal}
        aria-label={`Giorni di ritardo per ${studentName} in ${folderTitle}`}
        title={
          safeVal === 0
            ? `${studentName} · ${folderTitle}: 0 giorni (consegna puntuale) — clicca per selezionare ritardo (0–10 giorni)`
            : `${studentName} · ${folderTitle}: ${safeVal} ${
                safeVal === 1 ? 'giorno' : 'giorni'
              } di ritardo — clicca per modificare (0–10)`
        }
        onChange={(e) =>
          onChangeDelayDays(studentId, folderId, Number(e.target.value))
        }
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0 focus:outline-none disabled:cursor-not-allowed"
      >
        <option value={0}>0 giorni (consegna puntuale)</option>
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => (
          <option key={d} value={d}>
            {d === 1 ? '1 giorno di ritardo' : `${d} giorni di ritardo`}
          </option>
        ))}
      </select>
    </div>
  );
});

const FragmentFolderCells = memo(function FragmentFolderCells({
  studentId,
  folder,
  dims,
  actualDeliveryDate,
  deliveryDateColor,
  status,
  manualDelayDays,
  initialAverage,
  totalPenalty,
  isPenaltyExempt,
  finalGrade,
  isManualOverride,
  isConfirmed,
  isDateSelected,
  isFolderGradeSelected,
  isRowHighlighted,
  isRowDimmed,
  cellColorMode,
  studentName,
  folderTitle,
  onClickDate,
  onChangeDelayDays,
  onClickFinalGrade,
  onOpenDetail,
}: {
  studentId: string;
  folder: FolderDelivery;
  dims: FixedTableDims;
  actualDeliveryDate: string;
  deliveryDateColor: DeliveryDateColor | null;
  status: FolderDeliveryStatus;
  manualDelayDays: number;
  initialAverage: number | null;
  totalPenalty: number;
  isPenaltyExempt: boolean;
  finalGrade: number | null;
  isManualOverride: boolean;
  isConfirmed: boolean;
  isDateSelected: boolean;
  isFolderGradeSelected: boolean;
  isRowHighlighted: boolean;
  isRowDimmed: boolean;
  cellColorMode: CellColorMode;
  studentName: string;
  folderTitle: string;
  onClickDate: (studentId: string, folderId: string, rect: DOMRect) => void;
  onChangeDelayDays: (studentId: string, folderId: string, days: number) => void;
  onClickFinalGrade: (studentId: string, folderId: string, rect: DOMRect) => void;
  onOpenDetail: (studentId: string, folder: FolderDelivery) => void;
}) {
  const hasDeliveredDate = hasValidDeliveryDate(actualDeliveryDate);
  const normalizedDateKey = normalizeDeliveryDateKey(actualDeliveryDate);
  const effectiveDateColor = hasDeliveredDate ? deliveryDateColor : null;
  const emptyDateColorClass =
    status === 'non_consegnata' ? 'text-rose-700' : 'text-slate-500';
  const rowHighlightShadow = isRowHighlighted
    ? 'shadow-[inset_0_2px_0_0_#2563eb,inset_0_-2px_0_0_#2563eb]'
    : '';
  const normalCellBg = isRowDimmed
    ? 'bg-slate-200/75'
    : isRowHighlighted
    ? 'bg-blue-50/55'
    : 'bg-white';
  const deliveredGreenCellBg = getFolderDeliveredBgClass(
    isRowDimmed,
    isRowHighlighted,
    cellColorMode
  );
  const folderFieldsCellBg = hasDeliveredDate
    ? deliveredGreenCellBg
    : normalCellBg;

  const isFolderNotDelivered =
    !hasDeliveredDate &&
    (status === 'da_consegnare' || status === 'non_consegnata');
  const finalGradeTdClass = hasDeliveredDate
    ? deliveredGreenCellBg
    : isFolderNotDelivered
    ? getFolderNotDeliveredBgClass(
        isRowDimmed,
        isRowHighlighted,
        cellColorMode
      )
    : isRowDimmed
    ? 'bg-slate-200/80'
    : isRowHighlighted
    ? 'bg-blue-100'
    : 'bg-blue-100/75';

  return (
    <>
      {/* 1. Data effettiva (GG-mmm) — colore pastello univoco per ciascuna data distinta */}
      <td
        style={{
          width: dims.dateColW,
          minWidth: dims.dateColW,
          maxWidth: dims.dateColW,
          ...(effectiveDateColor
            ? {
                backgroundColor: isRowDimmed
                  ? effectiveDateColor.dimmedBg
                  : effectiveDateColor.bg,
              }
            : {}),
        }}
        data-folder-delivered-date={hasDeliveredDate ? 'true' : 'false'}
        data-delivery-date-key={normalizedDateKey ?? ''}
        data-delivery-date-color={effectiveDateColor?.id ?? ''}
        className={`h-[34px] border-r border-b border-l-2 border-slate-200 border-l-blue-300 border-r-blue-100 p-0 align-middle ${
          effectiveDateColor ? '' : normalCellBg
        } ${rowHighlightShadow}`}
      >
        <button
          type="button"
          data-grid-popover-trigger="true"
          onClick={(e) =>
            onClickDate(
              studentId,
              folder.id,
              e.currentTarget.getBoundingClientRect()
            )
          }
          style={
            effectiveDateColor ? { color: effectiveDateColor.text } : undefined
          }
          title={`${studentName} · ${folderTitle}: clicca per modificare data effettiva, ritardo (0–10) e stato consegna`}
          className={`flex h-full w-full items-center justify-center p-0 font-mono text-[10.5px] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
            effectiveDateColor
              ? 'font-semibold hover:brightness-95'
              : `hover:bg-blue-50/60 ${emptyDateColorClass}`
          } ${
            isDateSelected
              ? effectiveDateColor
                ? 'ring-2 ring-inset ring-blue-700'
                : 'bg-blue-50 ring-2 ring-inset ring-blue-700'
              : ''
          }`}
        >
          {actualDeliveryDate
            ? formatShortMonthDateIt(actualDeliveryDate)
            : status === 'non_consegnata'
            ? 'N.C.'
            : '—'}
        </button>
      </td>

      {/* 2. Giorni di ritardo (selettore 0-10) */}
      <td
        style={{
          width: dims.delayColW,
          minWidth: dims.delayColW,
          maxWidth: dims.delayColW,
        }}
        data-folder-delivered-date={hasDeliveredDate ? 'true' : 'false'}
        className={`h-[34px] border-r border-b border-slate-200 border-r-blue-100 p-0 align-middle focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-600 ${
          hasDeliveredDate ? 'hover:bg-emerald-100/60' : 'hover:bg-blue-50/60'
        } ${folderFieldsCellBg} ${rowHighlightShadow}`}
      >
        <DelayDaysCellSelect
          studentId={studentId}
          folderId={folder.id}
          value={manualDelayDays}
          disabled={isConfirmed}
          studentName={studentName}
          folderTitle={folderTitle}
          onChangeDelayDays={onChangeDelayDays}
        />
      </td>

      {/* 3. Media voti (prima delle penalità, con indicazione compatta penalità totali) */}
      <td
        style={{
          width: dims.avgColW,
          minWidth: dims.avgColW,
          maxWidth: dims.avgColW,
        }}
        data-folder-delivered-date={hasDeliveredDate ? 'true' : 'false'}
        className={`h-[34px] border-r border-b border-slate-200 border-r-blue-100 p-0 align-middle ${folderFieldsCellBg} ${rowHighlightShadow}`}
      >
        <button
          type="button"
          onClick={() => onOpenDetail(studentId, folder)}
          title={
            isPenaltyExempt
              ? `Media voti: ${
                  initialAverage !== null
                    ? formatDecimalIt(initialAverage, 2)
                    : '—'
                } · Studente esente dalle penalità della classe (clicca per dettaglio)`
              : totalPenalty > 0
              ? `Media voti (prima delle penalità): ${
                  initialAverage !== null
                    ? formatDecimalIt(initialAverage, 2)
                    : '—'
                } · Penalità totali: -${formatDecimalIt(totalPenalty, 2)} pt (clicca per dettaglio)`
              : `Media voti: ${
                  initialAverage !== null
                    ? formatDecimalIt(initialAverage, 2)
                    : '—'
                } · Nessuna penalità (clicca per dettaglio)`
          }
          className={`flex h-full w-full flex-col items-center justify-center p-0 font-mono leading-tight tabular-nums ${
            hasDeliveredDate ? 'hover:bg-emerald-100/60' : 'hover:bg-blue-50/60'
          }`}
        >
          <span className="text-[11px] font-semibold text-slate-700">
            {initialAverage !== null ? formatDecimalIt(initialAverage, 2) : '—'}
          </span>
          {totalPenalty > 0 ? (
            <span className="font-sans text-[9.5px] font-semibold leading-none tracking-tight tabular-nums text-rose-600">
              -{formatDecimalIt(totalPenalty, 2)}
            </span>
          ) : isPenaltyExempt ? (
            <span className="font-sans text-[8.5px] font-semibold leading-none tracking-tight text-emerald-700">
              esente
            </span>
          ) : null}
        </button>
      </td>

      {/* 4. Voto finale */}
      <td
        style={{
          width: dims.finalColW,
          minWidth: dims.finalColW,
          maxWidth: dims.finalColW,
        }}
        data-folder-not-delivered={isFolderNotDelivered ? 'true' : 'false'}
        data-folder-delivered-date={hasDeliveredDate ? 'true' : 'false'}
        className={`h-[34px] border-r-2 border-b border-slate-200 border-r-blue-300 p-0 align-middle ${finalGradeTdClass} ${rowHighlightShadow}`}
      >
        <button
          type="button"
          data-grid-popover-trigger="true"
          onClick={(e) =>
            onClickFinalGrade(
              studentId,
              folder.id,
              e.currentTarget.getBoundingClientRect()
            )
          }
          title={
            isManualOverride
              ? `${studentName} · ${folderTitle}: Voto finale (modifica manuale) — clicca per modificare o ripristinare calcolo automatico`
              : isFolderNotDelivered
              ? `${studentName} · ${folderTitle}: Cartellina non ancora consegnata — voto finale provvisorio dopo le penalità (clicca per modificare)`
              : `${studentName} · ${folderTitle}: Voto finale calcolato automaticamente dopo le penalità — clicca per modificare`
          }
          className={`relative flex h-full w-full items-center justify-center gap-[1px] px-0.5 py-0 font-mono text-[17px] font-extrabold leading-none tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-700 ${
            hasDeliveredDate
              ? 'text-emerald-950 hover:bg-emerald-100/80'
              : isFolderNotDelivered
              ? 'text-slate-900 hover:bg-yellow-200/70'
              : 'text-blue-950 hover:bg-blue-200/70'
          } ${isFolderGradeSelected ? 'ring-2 ring-inset ring-blue-700' : ''}`}
        >
          <span>{formatGradeLabel(finalGrade)}</span>
          {isConfirmed && (
            <Lock
              className="h-2.5 w-2.5 shrink-0 opacity-85"
              aria-label="Valutazione confermata"
            />
          )}
        </button>
      </td>
    </>
  );
});
