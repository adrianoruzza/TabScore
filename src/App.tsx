import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  Loader2,
  Plus,
  Redo2,
  RefreshCw,
  Save,
  Settings,
  Undo2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from 'react';
import { ArchiveModal } from './components/ArchiveModal';
import { AuditLogDrawer } from './components/AuditLogDrawer';
import { BackupFolderModal } from './components/BackupFolderModal';
import { ClassManagerModal } from './components/ClassManagerModal';
import { ClassSettingsModal } from './components/ClassSettingsModal';
import { ClassStatsModal } from './components/ClassStatsModal';
import { ConfirmDialog } from './components/ConfirmDialog';
import { DataDashboardView } from './components/data-dashboard/DataDashboardView';
import { FolderClassStatsModal } from './components/FolderClassStatsModal';
import { FolderConfigModal } from './components/FolderConfigModal';
import { FolderDrawer } from './components/FolderDrawer';
import { GradeTable } from './components/GradeTable';
import { MobilePlateView } from './components/MobilePlateView';
import { PlateModal } from './components/PlateModal';
import { PWABanners, PWAInstallButton } from './components/PWAControls';
import { StudentModal } from './components/StudentModal';
import { StudentStatsModal } from './components/StudentStatsModal';
import { ZoomControls, ZoomToastBadge } from './components/ZoomControls';
import { useAppZoom } from './hooks/useAppZoom';
import { useGradebookStore } from './hooks/useGradebookStore';
import { usePWAStatus } from './hooks/usePWAStatus';
import type {
  ClassData,
  FolderDelivery,
  FullBackupArchive,
  Plate,
  SingleClassArchive,
  Student,
  StudentSupportTag,
} from './types/gradebook';
import { OFFICIAL_TABSCORE_ICON } from './utils/appAssets';
import { getClassColorOption } from './utils/classColors';
import {
  isDirectoryPickerSupported,
  loadLatestBackupFromFileList,
  loadLatestBackupFromSavedOrPickedFolder,
  saveQuickFloppyBackup,
  type FolderLatestBackupLoadResult,
} from './utils/localBackup';
import { analyzeStudentTransfer } from './utils/studentTransfer';
import {
  flushUiSessionNow,
  loadUiSession,
  reconcileUiSessionWithClasses,
  updateUiSession,
  type CellColorMode,
  type GradeInputMode,
  type RestorableUiPanel,
} from './utils/uiSessionState';

type ConfirmTarget =
  | { kind: 'class'; cls: ClassData }
  | { kind: 'student'; student: Student }
  | {
      kind: 'move_student';
      student: Student;
      sourceClass: ClassData;
      targetClass: ClassData;
      draftData: {
        lastName: string;
        firstName: string;
        supportNeeds: StudentSupportTag[];
        exemptFromPenalties: boolean;
      };
    }
  | { kind: 'plate'; plate: Plate }
  | { kind: 'folder'; folder: FolderDelivery };

export default function App() {
  const store = useGradebookStore();
  const { activeClass, state } = store;
  const appZoom = useAppZoom({
    onUserZoomChange: () => {
      store.markPreferencesDirty();
    },
  });

  const [activeSection, setActiveSection] = useState<'gradebook' | 'data'>(
    () => loadUiSession().activeSection
  );
  const [mobileMode, setMobileMode] = useState<'table' | 'cards'>(
    () => loadUiSession().mobileMode
  );
  const [gradeInputMode, setGradeInputMode] = useState<GradeInputMode>(
    () => loadUiSession().gradeInputMode
  );
  const [cellColorMode, setCellColorMode] = useState<CellColorMode>(
    () => loadUiSession().cellColorMode
  );

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.cellColorMode = cellColorMode;
    }
  }, [cellColorMode]);

  // Synchronize React UI preferences whenever IndexedDB hydration or a full backup restore updates uiSession
  useEffect(() => {
    if (store.uiSessionSyncVersion === 0) return;
    const synced = loadUiSession();
    setActiveSection(synced.activeSection);
    setMobileMode(synced.mobileMode);
    setGradeInputMode(synced.gradeInputMode);
    setCellColorMode(synced.cellColorMode);
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.cellColorMode = synced.cellColorMode;
    }
    appZoom.syncZoomFromExternal(synced.zoom);
  }, [store.uiSessionSyncVersion, appZoom.syncZoomFromExternal]);

  const handleChangeGradeInputMode = useCallback(
    (mode: GradeInputMode) => {
      setGradeInputMode(mode);
      updateUiSession((prev) => ({ ...prev, gradeInputMode: mode }));
      flushUiSessionNow();
      store.markPreferencesDirty();
    },
    [store.markPreferencesDirty]
  );

  const handleChangeCellColorMode = useCallback(
    (mode: CellColorMode) => {
      setCellColorMode(mode);
      if (typeof document !== 'undefined') {
        document.documentElement.dataset.cellColorMode = mode;
      }
      updateUiSession((prev) => ({ ...prev, cellColorMode: mode }));
      flushUiSessionNow();
      store.markPreferencesDirty();
    },
    [store.markPreferencesDirty]
  );

  // Quick Floppy Backup state & toast notification
  const [isQuickBackingUp, setIsQuickBackingUp] = useState(false);
  const [backupToast, setBackupToast] = useState<{
    kind: 'success' | 'info' | 'error';
    title: string;
    detail?: string;
    needsFolderReselect?: boolean;
  } | null>(null);
  const backupToastTimerRef = useRef<number | null>(null);

  const dismissBackupToast = useCallback(() => {
    if (backupToastTimerRef.current !== null) {
      window.clearTimeout(backupToastTimerRef.current);
      backupToastTimerRef.current = null;
    }
    setBackupToast(null);
  }, []);

  const showBackupToast = useCallback(
    (
      next: {
        kind: 'success' | 'info' | 'error';
        title: string;
        detail?: string;
        needsFolderReselect?: boolean;
      },
      autoHideMs?: number
    ) => {
      if (backupToastTimerRef.current !== null) {
        window.clearTimeout(backupToastTimerRef.current);
        backupToastTimerRef.current = null;
      }
      setBackupToast(next);
      if (autoHideMs && autoHideMs > 0) {
        backupToastTimerRef.current = window.setTimeout(() => {
          setBackupToast(null);
          backupToastTimerRef.current = null;
        }, autoHideMs);
      }
    },
    []
  );

  useEffect(() => {
    return () => {
      if (backupToastTimerRef.current !== null) {
        window.clearTimeout(backupToastTimerRef.current);
      }
    };
  }, []);

  const handleQuickFloppyBackup = useCallback(
    async (forceReselectFolder = false) => {
      if (isQuickBackingUp) return;
      setIsQuickBackingUp(true);
      try {
        // 1. Authoritatively persist the ENTIRE application archive (all classes,
        // students, evaluations, plates, attachments, folders, settings, audit log,
        // Undo/Redo history, and UI preferences) atomically in local storage first.
        const localRes = await store.saveAllLocallyNow();
        if (!localRes.ok) {
          showBackupToast({
            kind: 'error',
            title: 'Errore salvataggio locale',
            detail:
              localRes.error ||
              'Impossibile salvare l’archivio completo sul dispositivo. Riprova.',
          });
          return;
        }

        const {
          state: latestState,
          history: latestHistory,
          uiSession: latestUiSession,
          targetRevision,
        } = localRes.snapshot;

        // 2. Write complete local backup file (.json) including all data, preferences & history
        const res = await saveQuickFloppyBackup(latestState, {
          forceReselectFolder,
          extras: {
            uiSession: latestUiSession as unknown as Record<string, unknown>,
            undoHistory: latestHistory,
          },
        });
        if (res.ok) {
          const timestampLabel = new Date(res.savedAt).toLocaleString('it-IT', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });
          const folderLabel = res.folderName || 'cartella selezionata';
          const auditDetails =
            res.method === 'directory'
              ? `Salvato backup integrale "${res.fileName}" nella cartella "${folderLabel}".`
              : `Scaricato backup locale integrale "${res.fileName}".`;

          // 3. Persist audit log entry atomically & verify completion BEFORE clearing floppy indicator
          const finalizedOk = await store.completeManualSave(targetRevision, {
            classId: activeClass?.id ?? null,
            className: activeClass?.name ?? 'Archivio completo',
            category: 'archivio',
            action: 'Backup rapido locale (.json)',
            details: auditDetails,
          });

          if (!finalizedOk) {
            showBackupToast({
              kind: 'error',
              title: 'Salvataggio locale incompleto',
              detail:
                'Il file di backup è stato creato, ma la verifica finale dell’archivio locale ha segnalato un errore. Riprova.',
            });
            return;
          }

          if (res.method === 'directory') {
            showBackupToast(
              {
                kind: 'success',
                title: `Archivio completo salvato in ${folderLabel}`,
                detail: `${timestampLabel} · ${res.fileName}`,
              },
              5500
            );
          } else {
            showBackupToast(
              {
                kind: 'info',
                title: `Archivio completo scaricato (${timestampLabel})`,
                detail: res.fallbackNotice
                  ? `${res.fileName} — ${res.fallbackNotice}`
                  : res.fileName,
              },
              8500
            );
          }
        } else if (!res.cancelled && res.error) {
          showBackupToast({
            kind: 'error',
            title: 'Errore salvataggio backup',
            detail: res.error,
            needsFolderReselect: res.needsFolderReselect,
          });
        }
      } finally {
        setIsQuickBackingUp(false);
      }
    },
    [
      isQuickBackingUp,
      showBackupToast,
      store.saveAllLocallyNow,
      store.completeManualSave,
      activeClass?.id,
      activeClass?.name,
    ]
  );

  // Automatic latest-backup folder loading from top-bar icon (remembered folder + fallback)
  const quickFolderLoadInputRef = useRef<HTMLInputElement>(null);
  const [backupFolderOpen, setBackupFolderOpen] = useState(false);
  const [backupFolderLoading, setBackupFolderLoading] = useState(false);
  const [backupFolderRestoring, setBackupFolderRestoring] = useState(false);
  const [backupFolderResult, setBackupFolderResult] =
    useState<FolderLatestBackupLoadResult | null>(null);
  const [quickFolderPickerBlocked, setQuickFolderPickerBlocked] =
    useState(false);

  useEffect(() => {
    if (quickFolderLoadInputRef.current) {
      quickFolderLoadInputRef.current.setAttribute('webkitdirectory', '');
      quickFolderLoadInputRef.current.setAttribute('directory', '');
    }
  }, [store.storageReady]);

  const applyQuickFolderLoadResult = useCallback(
    (result: FolderLatestBackupLoadResult) => {
      if (result.status === 'cancelled') {
        if (!backupFolderResult) {
          setBackupFolderOpen(false);
        }
        return;
      }
      if (result.status === 'security_blocked') {
        setQuickFolderPickerBlocked(true);
        setBackupFolderOpen(false);
        quickFolderLoadInputRef.current?.click();
        return;
      }
      setBackupFolderResult(result);
      setBackupFolderOpen(true);
    },
    [backupFolderResult]
  );

  const handleQuickLoadLatestBackup = useCallback(
    async (forceReselect = false) => {
      if (backupFolderLoading || backupFolderRestoring) return;

      if (!isDirectoryPickerSupported() || quickFolderPickerBlocked) {
        quickFolderLoadInputRef.current?.click();
        return;
      }

      setBackupFolderLoading(true);
      try {
        const result = await loadLatestBackupFromSavedOrPickedFolder({
          forceReselect,
          rememberFolder: true,
        });
        applyQuickFolderLoadResult(result);
      } finally {
        setBackupFolderLoading(false);
      }
    },
    [
      backupFolderLoading,
      backupFolderRestoring,
      quickFolderPickerBlocked,
      applyQuickFolderLoadResult,
    ]
  );

  const handleQuickFolderInputChange = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = '';
      if (files.length === 0) return;

      setBackupFolderLoading(true);
      setBackupFolderOpen(true);
      try {
        const result = await loadLatestBackupFromFileList(files);
        setBackupFolderResult(result);
      } finally {
        setBackupFolderLoading(false);
      }
    },
    []
  );

  const handleConfirmQuickFullRestore = useCallback(
    async (
      archive: FullBackupArchive,
      fileName: string,
      folderName: string
    ) => {
      if (backupFolderRestoring) return;
      setBackupFolderRestoring(true);
      try {
        const persistedOk = await store.importFullBackup(archive);
        if (persistedOk) {
          setBackupFolderOpen(false);
          setBackupFolderResult(null);
          showBackupToast(
            {
              kind: 'success',
              title: 'Ultimo backup ripristinato',
              detail: `${fileName} (cartella "${folderName}")`,
            },
            5500
          );
        } else {
          showBackupToast({
            kind: 'error',
            title: 'Ripristino caricato ma salvataggio locale fallito',
            detail:
              'I dati del backup sono stati caricati in memoria ma non è stato possibile salvarli in locale. Clicca sul floppy per riprovare.',
          });
        }
      } finally {
        setBackupFolderRestoring(false);
      }
    },
    [backupFolderRestoring, store.importFullBackup, showBackupToast]
  );

  const handleConfirmQuickSingleClassImport = useCallback(
    (
      archive: SingleClassArchive,
      mode: 'add_new' | 'replace_existing',
      fileName: string
    ) => {
      store.importSingleClass(archive, mode);
      setBackupFolderOpen(false);
      setBackupFolderResult(null);
      showBackupToast(
        {
          kind: 'success',
          title:
            mode === 'replace_existing'
              ? `Classe "${archive.classData.name}" aggiornata`
              : `Classe "${archive.classData.name}" importata`,
          detail: fileName,
        },
        5500
      );
    },
    [store.importSingleClass, showBackupToast]
  );

  // Modals & Drawers
  const [classManagerOpen, setClassManagerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [studentStatsId, setStudentStatsId] = useState<string | null>(null);
  const [folderStatsId, setFolderStatsId] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);

  const [studentModal, setStudentModal] = useState<{
    open: boolean;
    student: Student | null;
  }>({ open: false, student: null });

  const [plateModal, setPlateModal] = useState<{
    open: boolean;
    plate: Plate | null;
  }>({ open: false, plate: null });

  const [folderConfigModal, setFolderConfigModal] = useState<{
    open: boolean;
    folder: FolderDelivery | null;
  }>({ open: false, folder: null });

  const [activeFolderCell, setActiveFolderCell] = useState<{
    studentId: string;
    folderId: string;
  } | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);

  // Restore last UI session once the local school archive finishes hydrating (never modifies school data)
  const sessionRestoredRef = useRef(false);
  const prevActiveClassIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!store.storageReady || store.hydrationError) return;
    if (sessionRestoredRef.current) return;

    const currentSession = loadUiSession();
    const { session: reconciled, changed } = reconcileUiSessionWithClasses(
      currentSession,
      state.classes
    );
    const resolvedClassId = activeClass?.id ?? reconciled.activeClassId ?? null;
    const syncedSession =
      reconciled.activeClassId !== resolvedClassId
        ? { ...reconciled, activeClassId: resolvedClassId }
        : reconciled;

    if (changed || syncedSession !== reconciled) {
      updateUiSession(() => syncedSession, { immediate: true });
    }

    setActiveSection(syncedSession.activeSection);
    setMobileMode(syncedSession.mobileMode);

    const panel = syncedSession.openPanel;
    if (panel) {
      if (panel.kind === 'audit_log') {
        setAuditOpen(true);
      } else if (resolvedClassId && panel.classId === resolvedClassId) {
        if (panel.kind === 'folder_drawer') {
          setActiveFolderCell({
            studentId: panel.studentId,
            folderId: panel.folderId,
          });
        } else if (panel.kind === 'class_stats') {
          setStatsOpen(true);
        } else if (panel.kind === 'student_stats') {
          setStudentStatsId(panel.studentId);
        } else if (panel.kind === 'folder_stats') {
          setFolderStatsId(panel.folderId);
        }
      }
    }

    prevActiveClassIdRef.current = resolvedClassId;
    sessionRestoredRef.current = true;
  }, [store.storageReady, store.hydrationError, state.classes, activeClass?.id]);

  // Reset class-scoped inspection panels only when switching from one loaded class to another
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    const nextClassId = activeClass?.id ?? null;
    if (
      prevActiveClassIdRef.current !== null &&
      prevActiveClassIdRef.current !== nextClassId
    ) {
      setStudentStatsId(null);
      setFolderStatsId(null);
      setActiveFolderCell(null);
      setStatsOpen(false);
    }
    prevActiveClassIdRef.current = nextClassId;
  }, [activeClass?.id]);

  // Clear stale panel targets if a student or folder is deleted during the session
  useEffect(() => {
    if (!activeClass) {
      if (activeFolderCell) setActiveFolderCell(null);
      if (studentStatsId) setStudentStatsId(null);
      if (folderStatsId) setFolderStatsId(null);
      if (statsOpen) setStatsOpen(false);
      return;
    }
    if (
      activeFolderCell &&
      (!activeClass.students.some((s) => s.id === activeFolderCell.studentId) ||
        !activeClass.folders.some((f) => f.id === activeFolderCell.folderId))
    ) {
      setActiveFolderCell(null);
    }
    if (
      studentStatsId &&
      !activeClass.students.some((s) => s.id === studentStatsId)
    ) {
      setStudentStatsId(null);
    }
    if (
      folderStatsId &&
      !activeClass.folders.some((f) => f.id === folderStatsId)
    ) {
      setFolderStatsId(null);
    }
  }, [activeClass, activeFolderCell, studentStatsId, folderStatsId, statsOpen]);

  // Persist significant UI session state automatically during use (never temporary edit/confirm modals)
  useEffect(() => {
    if (!sessionRestoredRef.current) return;
    const clsId = activeClass?.id ?? null;

    updateUiSession(
      (prev) => {
        let nextOpenPanel: RestorableUiPanel | null = null;
        if (activeFolderCell && clsId) {
          const prevScrollTop =
            prev.openPanel?.kind === 'folder_drawer' &&
            prev.openPanel.classId === clsId &&
            prev.openPanel.studentId === activeFolderCell.studentId &&
            prev.openPanel.folderId === activeFolderCell.folderId
              ? prev.openPanel.scrollTop
              : undefined;
          nextOpenPanel =
            prevScrollTop && prevScrollTop > 0
              ? {
                  kind: 'folder_drawer',
                  classId: clsId,
                  studentId: activeFolderCell.studentId,
                  folderId: activeFolderCell.folderId,
                  scrollTop: prevScrollTop,
                }
              : {
                  kind: 'folder_drawer',
                  classId: clsId,
                  studentId: activeFolderCell.studentId,
                  folderId: activeFolderCell.folderId,
                };
        } else if (studentStatsId && clsId) {
          nextOpenPanel = {
            kind: 'student_stats',
            classId: clsId,
            studentId: studentStatsId,
          };
        } else if (folderStatsId && clsId) {
          nextOpenPanel = {
            kind: 'folder_stats',
            classId: clsId,
            folderId: folderStatsId,
          };
        } else if (statsOpen && clsId) {
          nextOpenPanel = {
            kind: 'class_stats',
            classId: clsId,
          };
        } else if (auditOpen) {
          nextOpenPanel = { kind: 'audit_log' };
        }

        const samePanel =
          JSON.stringify(prev.openPanel) === JSON.stringify(nextOpenPanel);
        if (
          prev.activeClassId === clsId &&
          prev.activeSection === activeSection &&
          prev.mobileMode === mobileMode &&
          samePanel
        ) {
          return prev;
        }
        return {
          ...prev,
          activeClassId: clsId,
          activeSection,
          mobileMode,
          openPanel: nextOpenPanel,
        };
      },
      { immediate: true }
    );
  }, [
    activeClass?.id,
    activeSection,
    mobileMode,
    activeFolderCell,
    studentStatsId,
    folderStatsId,
    statsOpen,
    auditOpen,
  ]);

  // Flush any pending debounced UI session updates (e.g., scroll positions) on backgrounding / close
  useEffect(() => {
    const flushOnHide = () => {
      flushUiSessionNow();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushUiSessionNow();
      }
    };
    window.addEventListener('pagehide', flushOnHide);
    window.addEventListener('beforeunload', flushOnHide);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flushOnHide);
      window.removeEventListener('beforeunload', flushOnHide);
      document.removeEventListener('visibilitychange', handleVisibility);
      flushUiSessionNow();
    };
  }, []);

  const isEditingBusy = Boolean(
    studentModal.open ||
      plateModal.open ||
      folderConfigModal.open ||
      settingsOpen ||
      classManagerOpen ||
      activeFolderCell ||
      confirmTarget
  );

  const pwa = usePWAStatus(isEditingBusy);

  // Global keyboard shortcuts for Undo (Ctrl/Cmd+Z) and Redo (Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z)
  const isUndoShortcutBlocked = Boolean(
    studentModal.open ||
      plateModal.open ||
      folderConfigModal.open ||
      settingsOpen ||
      classManagerOpen ||
      archiveOpen ||
      backupFolderOpen ||
      confirmTarget
  );

  useEffect(() => {
    const isEditableTarget = (el: HTMLElement | null): boolean =>
      Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable ||
            el.closest('[contenteditable="true"]'))
      );

    const handleGlobalUndoRedo = (e: KeyboardEvent) => {
      if (isUndoShortcutBlocked) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (
        isEditableTarget(e.target as HTMLElement | null) ||
        isEditableTarget(document.activeElement as HTMLElement | null)
      ) {
        return;
      }
      if (document.querySelector('[data-independent-zoom="true"]')) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (store.canUndo) {
          e.preventDefault();
          store.undo();
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (store.canRedo) {
          e.preventDefault();
          store.redo();
        }
      }
    };

    window.addEventListener('keydown', handleGlobalUndoRedo);
    return () => window.removeEventListener('keydown', handleGlobalUndoRedo);
  }, [
    isUndoShortcutBlocked,
    store.canUndo,
    store.canRedo,
    store.undo,
    store.redo,
  ]);

  const openSettingsModal = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const activeClassId = activeClass?.id ?? null;
  const activeClassColor = useMemo(
    () => (activeClass ? getClassColorOption(activeClass.color) : null),
    [activeClass]
  );

  const sortedStudents = useMemo(
    () =>
      activeClass
        ? [...activeClass.students].sort((a, b) => a.order - b.order)
        : [],
    [activeClass]
  );

  const nextPlateNumber = activeClass
    ? activeClass.plates.reduce((max, p) => Math.max(max, p.number), 0) + 1
    : 1;

  const activeFolderObj =
    activeClass && activeFolderCell
      ? activeClass.folders.find((f) => f.id === activeFolderCell.folderId) ?? null
      : null;

  const folderStatsObj =
    activeClass && folderStatsId
      ? activeClass.folders.find((f) => f.id === folderStatsId) ?? null
      : null;

  const handleEditStudent = useCallback(
    (student: Student) => setStudentModal({ open: true, student }),
    []
  );
  const handleOpenStudentStats = useCallback(
    (student: Student) => setStudentStatsId(student.id),
    []
  );
  const handleDeleteStudent = useCallback(
    (student: Student) => setConfirmTarget({ kind: 'student', student }),
    []
  );
  const handleReorderStudent = useCallback(
    (fromIdx: number, toIdx: number) => {
      if (activeClassId) store.reorderStudent(activeClassId, fromIdx, toIdx);
    },
    [activeClassId, store.reorderStudent]
  );
  const handleAddStudent = useCallback(
    () => setStudentModal({ open: true, student: null }),
    []
  );
  const handleEditPlate = useCallback(
    (plate: Plate) => setPlateModal({ open: true, plate }),
    []
  );
  const handleUpdatePlateTitle = useCallback(
    (plateId: string, newTitle: string) => {
      if (activeClassId) store.updatePlateTitle(activeClassId, plateId, newTitle);
    },
    [activeClassId, store.updatePlateTitle]
  );
  const handleUpdatePlateImage = useCallback(
    (plateId: string, image: { dataUrl: string; fileName: string } | null) =>
      activeClassId
        ? store.updatePlateImage(activeClassId, plateId, image)
        : false,
    [activeClassId, store.updatePlateImage]
  );
  const handleReorderPlate = useCallback(
    (plateId: string, direction: 'left' | 'right') => {
      if (activeClassId) store.reorderPlate(activeClassId, plateId, direction);
    },
    [activeClassId, store.reorderPlate]
  );
  const handleAddPlate = useCallback(
    () => setPlateModal({ open: true, plate: null }),
    []
  );
  const handleEditFolder = useCallback(
    (folder: FolderDelivery) => setFolderConfigModal({ open: true, folder }),
    []
  );
  const handleAddFolder = useCallback(
    () => setFolderConfigModal({ open: true, folder: null }),
    []
  );
  const handleOpenStats = useCallback(() => setStatsOpen(true), []);
  const handleOpenFolderStats = useCallback(
    (folder: FolderDelivery) => setFolderStatsId(folder.id),
    []
  );
  const handleUpdateCell = useCallback(
    (
      studentId: string,
      plateId: string,
      patch: Parameters<typeof store.setCellEvaluation>[3]
    ) => {
      if (activeClassId) {
        store.setCellEvaluation(activeClassId, studentId, plateId, patch);
      }
    },
    [activeClassId, store.setCellEvaluation]
  );
  const handleUpdateFolderStudentRecord = useCallback(
    (
      studentId: string,
      folderId: string,
      patch: Parameters<typeof store.updateFolderStudentRecord>[3]
    ) => {
      if (activeClassId) {
        store.updateFolderStudentRecord(
          activeClassId,
          studentId,
          folderId,
          patch
        );
      }
    },
    [activeClassId, store.updateFolderStudentRecord]
  );
  const handleOpenFolderStudent = useCallback(
    (studentId: string, folder: FolderDelivery) =>
      setActiveFolderCell({ studentId, folderId: folder.id }),
    []
  );

  const handleConfirmAction = () => {
    if (!confirmTarget) return;
    if (confirmTarget.kind === 'class') {
      store.deleteClass(confirmTarget.cls.id);
    } else if (confirmTarget.kind === 'move_student') {
      const transferRes = store.moveStudentToClass(
        confirmTarget.sourceClass.id,
        confirmTarget.student.id,
        confirmTarget.targetClass.id,
        confirmTarget.draftData
      );
      if (transferRes.ok) {
        setStudentModal({ open: false, student: null });
        const studentName =
          `${confirmTarget.draftData.lastName} ${confirmTarget.draftData.firstName}`.trim();
        const extraUnmatched =
          transferRes.unmatchedPlatesCount > 0 ||
          transferRes.unmatchedFoldersCount > 0
            ? ` · ${transferRes.unmatchedPlatesCount} tavole e ${transferRes.unmatchedFoldersCount} cartelline non compatibili conservate nello storico`
            : '';
        showBackupToast(
          {
            kind: 'success',
            title: `Studente "${studentName}" trasferito in "${confirmTarget.targetClass.name}"`,
            detail: `Trasferiti ${transferRes.transferredPlatesCount} valutazioni tavole e ${transferRes.transferredFoldersCount} cartelline${extraUnmatched}.`,
          },
          6000
        );
      } else {
        showBackupToast({
          kind: 'error',
          title: 'Trasferimento studente non completato',
          detail:
            transferRes.error ??
            'Impossibile completare il trasferimento dello studente. I dati originali non sono stati modificati.',
        });
      }
    } else if (activeClass) {
      if (confirmTarget.kind === 'student') {
        store.deleteStudent(activeClass.id, confirmTarget.student.id);
      } else if (confirmTarget.kind === 'plate') {
        store.deletePlate(activeClass.id, confirmTarget.plate.id);
        setPlateModal({ open: false, plate: null });
      } else if (confirmTarget.kind === 'folder') {
        store.deleteFolder(activeClass.id, confirmTarget.folder.id);
        setFolderConfigModal({ open: false, folder: null });
        if (activeFolderCell?.folderId === confirmTarget.folder.id) {
          setActiveFolderCell(null);
        }
      }
    }
    setConfirmTarget(null);
  };

  const confirmCopy: {
    title: string;
    description: string;
    details?: ReactNode;
    confirmLabel: string;
    destructive: boolean;
    confirmDisabled?: boolean;
  } = (() => {
    if (!confirmTarget) {
      return {
        title: '',
        description: '',
        confirmLabel: 'Elimina',
        destructive: true,
      };
    }
    switch (confirmTarget.kind) {
      case 'class':
        return {
          title: `Eliminare la classe "${confirmTarget.cls.name}"?`,
          description: `Verranno eliminati definitivamente ${confirmTarget.cls.students.length} studenti, ${confirmTarget.cls.plates.length} tavole e tutte le relative valutazioni.`,
          confirmLabel: 'Elimina',
          destructive: true,
        };
      case 'student':
        return {
          title: `Eliminare lo studente "${confirmTarget.student.lastName} ${confirmTarget.student.firstName}"?`,
          description:
            'Tutte le valutazioni delle tavole e delle cartelline associate a questo studente verranno rimosse.',
          confirmLabel: 'Elimina',
          destructive: true,
        };
      case 'move_student': {
        const analysis = analyzeStudentTransfer(
          confirmTarget.sourceClass,
          confirmTarget.student.id,
          confirmTarget.targetClass,
          confirmTarget.draftData
        );
        const studentName =
          `${analysis.resolvedIdentity.lastName} ${analysis.resolvedIdentity.firstName}`.trim();
        const differentTitleMatches = analysis.matchedPlates.filter(
          (m) => m.matchType === 'number_different_title'
        );
        const settingsAffectedFolders = analysis.matchedFolders.filter(
          (f) => f.affectedByTargetSettings
        );
        const hasSupportProfile = analysis.resolvedIdentity.supportNeeds.length > 0;

        const detailsNode = (
          <div className="space-y-3 text-xs">
            {!analysis.canTransfer && analysis.blockingReason && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-rose-900">
                <div className="font-semibold">Trasferimento bloccato</div>
                <p className="mt-0.5 leading-snug">{analysis.blockingReason}</p>
              </div>
            )}

            {analysis.canTransfer && (
              <div className="rounded-md border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-slate-800">
                <div className="font-semibold text-blue-950">
                  Dati che verranno trasferiti in &quot;{analysis.targetClassName}&quot;
                </div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11.5px] leading-snug text-slate-700">
                  <li>
                    Profilo studente
                    {hasSupportProfile
                      ? ` (${analysis.resolvedIdentity.supportNeeds.join(', ')}${
                          analysis.resolvedIdentity.exemptFromPenalties
                            ? ', esente penalità'
                            : ''
                        })`
                      : ''}
                    .
                  </li>
                  <li>
                    <span className="font-semibold text-slate-900">
                      {analysis.matchedPlates.length}
                    </span>{' '}
                    {analysis.matchedPlates.length === 1
                      ? 'valutazione tavola corrispondente'
                      : 'valutazioni tavole corrispondenti'}{' '}
                    (voti, stati di consegna SI/SI*/NO/WIP/ASS e storico ex-NO, abbinati per numero progressivo di tavola).
                  </li>
                  <li>
                    <span className="font-semibold text-slate-900">
                      {analysis.matchedFolders.length}
                    </span>{' '}
                    {analysis.matchedFolders.length === 1
                      ? 'cartellina corrispondente'
                      : 'cartelline corrispondenti'}{' '}
                    (stato consegna, date, ritardi, penalità, annotazioni, medie e voti finali).
                  </li>
                </ul>
                {differentTitleMatches.length > 0 && (
                  <p className="mt-1.5 text-[11px] text-blue-900">
                    Abbinate per numero progressivo anche con titolo diverso:{' '}
                    {differentTitleMatches
                      .map(
                        (m) =>
                          `T${m.sourcePlate.number} ("${m.sourcePlate.title}" → "${m.targetPlate.title}")`
                      )
                      .join('; ')}
                    .
                  </p>
                )}
              </div>
            )}

            {analysis.canTransfer &&
              (analysis.unmatchedPlates.length > 0 ||
                analysis.unmatchedFolders.length > 0) && (
                <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-amber-950">
                  <div className="font-semibold">
                    Incompatibilità rilevate nella struttura della classe di destinazione
                  </div>
                  <p className="mt-1 text-[11.5px] leading-snug text-amber-900">
                    I seguenti dati non verranno associati a tavole o cartelline errate e resteranno comunque conservati integralmente nello storico dello studente e della classe di origine:
                  </p>
                  <ul className="mt-1.5 max-h-32 list-disc space-y-1 overflow-y-auto pl-4 text-[11px] leading-snug text-amber-950">
                    {analysis.unmatchedPlates.map((up) => (
                      <li key={up.sourcePlate.id}>
                        <span className="font-semibold">
                          Tavola {up.sourcePlate.number} (&quot;{up.sourcePlate.title}&quot;):
                        </span>{' '}
                        {up.reason}
                      </li>
                    ))}
                    {analysis.unmatchedFolders.map((uf) => (
                      <li key={uf.sourceFolder.id}>
                        <span className="font-semibold">
                          Cartellina &quot;{uf.sourceFolder.title}&quot;:
                        </span>{' '}
                        {uf.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

            {analysis.canTransfer && settingsAffectedFolders.length > 0 && (
              <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] leading-snug text-amber-900">
                <span className="font-semibold">Nota impostazioni classe:</span>{' '}
                &quot;{analysis.targetClassName}&quot; utilizza regole di penalità o arrotondamento diverse per{' '}
                {settingsAffectedFolders.length === 1
                  ? '1 cartellina non ancora confermata'
                  : `${settingsAffectedFolders.length} cartelline non ancora confermate`}
                . Le impostazioni delle classi non verranno alterate; le cartelline già confermate mantengono il voto finale bloccato.
              </div>
            )}

            {analysis.canTransfer && analysis.hasHomonymInTarget && (
              <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] leading-snug text-amber-900">
                <span className="font-semibold">Omonimia rilevata:</span> in &quot;
                {analysis.targetClassName}&quot; è già presente uno studente con lo stesso cognome e nome. Il trasferimento manterrà comunque profili distinti.
              </div>
            )}
          </div>
        );

        return {
          title: `Trasferire "${studentName}" in "${confirmTarget.targetClass.name}"?`,
          description: `Verranno trasferiti profilo anagrafico, indicazioni didattiche, voti, consegne e dati associati da "${confirmTarget.sourceClass.name}" a "${confirmTarget.targetClass.name}". I dati originali non verranno rimossi fino a verifica completata.`,
          details: detailsNode,
          confirmLabel: analysis.hasIncompatibilities
            ? 'Trasferisci dati compatibili'
            : 'Conferma trasferimento completo',
          destructive: false,
          confirmDisabled: !analysis.canTransfer,
        };
      }
      case 'plate': {
        const currentPlates = activeClass?.plates ?? [];
        const sortedForNotice = [...currentPlates].sort(
          (a, b) => (a.order ?? a.number) - (b.order ?? b.number) || a.number - b.number
        );
        const plateIdx = sortedForNotice.findIndex(
          (p) => p.id === confirmTarget.plate.id
        );
        const hasSubsequent =
          plateIdx >= 0 && plateIdx < sortedForNotice.length - 1;
        const hasFolders = Boolean(activeClass && activeClass.folders.length > 0);
        const extraNotice =
          hasSubsequent && hasFolders
            ? ' Le tavole successive verranno rinumerate automaticamente e le associazioni alle cartelline saranno riallineate per mantenere gli intervalli previsti, senza perdere i dati delle altre tavole.'
            : hasSubsequent
            ? ' Le tavole successive verranno rinumerate automaticamente in modo progressivo, preservando tutti i dati delle altre tavole.'
            : hasFolders
            ? ' Le associazioni alle cartelline verranno aggiornate senza alterare le altre tavole.'
            : '';
        return {
          title: `Eliminare la Tavola ${confirmTarget.plate.number}?`,
          description: `La tavola "${confirmTarget.plate.title}" e tutti i voti/stati registrati dagli studenti per questa tavola saranno rimossi.${extraNotice}`,
          confirmLabel: 'Elimina',
          destructive: true,
        };
      }
      case 'folder':
        return {
          title: `Eliminare "${confirmTarget.folder.title}"?`,
          description:
            'Verranno rimossi i dati di consegna della cartellina per tutta la classe. Le singole tavole resteranno invariate.',
          confirmLabel: 'Elimina',
          destructive: true,
        };
    }
  })();

  if (!store.storageReady) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-slate-50 px-6 text-slate-900">
        <img
          src={OFFICIAL_TABSCORE_ICON}
          alt="TabScore"
          className="h-16 w-16 object-contain"
        />
        <span className="font-display text-base font-bold tracking-tight text-slate-900">
          TabScore
        </span>
        <div className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
          <span>Caricamento dati...</span>
        </div>
      </div>
    );
  }

  if (store.hydrationError) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-slate-50 px-6 text-slate-900">
        <div
          role="alert"
          className="w-full max-w-md rounded-lg border border-rose-200 bg-white p-6 text-center shadow-sm"
        >
          <img
            src={OFFICIAL_TABSCORE_ICON}
            alt="TabScore"
            className="mx-auto mb-3 h-14 w-14 object-contain"
          />
          <div className="mx-auto mb-2 inline-flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 text-rose-700">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h1 className="font-display text-base font-semibold text-slate-900">
            Errore di caricamento dell’archivio locale
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            {store.hydrationError}
          </p>
          <p className="mt-2 text-[11px] font-medium text-emerald-800">
            Per sicurezza, nessun dato salvato è stato cancellato o sovrascritto.
          </p>
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              onClick={store.retryHydration}
              className="inline-flex min-h-9 items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Riprova caricamento
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      {/* Top Bar: Brand + Class Switcher & Management Nav */}
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-2 sm:px-5">
        <button
          type="button"
          onClick={() => setActiveSection('gradebook')}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          title="Torna al registro"
        >
          <img
            src={OFFICIAL_TABSCORE_ICON}
            alt=""
            aria-hidden="true"
            className="h-8 w-8 shrink-0 object-contain"
          />
          <span className="font-display text-base font-bold tracking-tight text-slate-900">
            TabScore
          </span>
        </button>

        <div className="hidden md:flex min-w-0 items-center gap-4 lg:gap-6">
          <div className="flex items-center gap-2 shrink-0">
            {activeClassColor && (
              <span
                aria-hidden="true"
                style={{ backgroundColor: activeClassColor.accent }}
                className="h-3.5 w-3.5 shrink-0 rounded-sm"
                title={`Colore classe: ${activeClassColor.label}`}
              />
            )}
            <label htmlFor="class-selector" className="sr-only">
              Seleziona classe
            </label>
            <select
              id="class-selector"
              value={activeClass?.id ?? ''}
              onChange={(e) => {
                store.setActiveClass(e.target.value);
                if (activeSection === 'data') {
                  setActiveSection('gradebook');
                }
              }}
              disabled={state.classes.length === 0}
              style={
                activeClassColor
                  ? {
                      borderColor: activeClassColor.border,
                      backgroundColor: activeClassColor.softBg,
                      color: activeClassColor.text,
                    }
                  : undefined
              }
              className="h-8 max-w-[210px] rounded-md border border-slate-300 bg-slate-50/70 px-2.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
            >
              {state.classes.length === 0 ? (
                <option value="">Nessuna classe</option>
              ) : (
                state.classes.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <nav
            aria-label="Strumenti principali"
            className="flex items-center gap-4 lg:gap-5 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => setClassManagerOpen(true)}
              className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Gestione classi
            </button>
            <button
              type="button"
              onClick={() => openSettingsModal()}
              className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Impostazioni
            </button>
            <button
              type="button"
              onClick={() => setArchiveOpen(true)}
              className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Archivio e backup
            </button>
            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Cronologia
            </button>
            <button
              type="button"
              onClick={() =>
                setActiveSection((prev) =>
                  prev === 'data' ? 'gradebook' : 'data'
                )
              }
              aria-current={activeSection === 'data' ? 'page' : undefined}
              className={`underline-offset-4 whitespace-nowrap shrink-0 ${
                activeSection === 'data'
                  ? 'font-semibold text-blue-700 underline'
                  : 'hover:text-slate-900 hover:underline'
              }`}
            >
              Dati
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Undo / Redo / Floppy Backup & Save State / Open Backup Folder */}
          <div
            className="inline-flex items-center rounded-md border border-slate-300 bg-white p-0.5"
            role="group"
            aria-label="Annulla, ripristina, salva backup e apri cartella backup"
          >
            <button
              type="button"
              disabled={!store.canUndo}
              onClick={store.undo}
              title={
                store.canUndo && store.undoLabel
                  ? `Annulla: ${store.undoLabel} (Ctrl+Z)`
                  : 'Annulla (Ctrl+Z)'
              }
              aria-label={
                store.canUndo && store.undoLabel
                  ? `Annulla: ${store.undoLabel}`
                  : 'Annulla'
              }
              className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-700 hover:bg-slate-100 hover:text-slate-950 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <span
              aria-hidden="true"
              className="h-4 w-px bg-slate-200"
            />
            <button
              type="button"
              disabled={!store.canRedo}
              onClick={store.redo}
              title={
                store.canRedo && store.redoLabel
                  ? `Ripristina: ${store.redoLabel} (Ctrl+Y)`
                  : 'Ripristina (Ctrl+Y)'
              }
              aria-label={
                store.canRedo && store.redoLabel
                  ? `Ripristina: ${store.redoLabel}`
                  : 'Ripristina'
              }
              className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-700 hover:bg-slate-100 hover:text-slate-950 disabled:cursor-not-allowed disabled:text-slate-300 disabled:hover:bg-transparent"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <span
              aria-hidden="true"
              className="h-4 w-px bg-slate-200"
            />
            <button
              type="button"
              disabled={isQuickBackingUp}
              data-save-status={store.hasUnsavedChanges ? 'dirty' : 'saved'}
              onClick={() => void handleQuickFloppyBackup(false)}
              title={
                store.hasUnsavedChanges
                  ? 'Salva backup — Modifiche da salvare'
                  : 'Salva backup — Tutti i dati sono salvati'
              }
              aria-label={
                store.hasUnsavedChanges
                  ? 'Salva backup — Modifiche da salvare'
                  : 'Salva backup — Tutti i dati sono salvati'
              }
              className={`inline-flex h-7 w-7 items-center justify-center rounded disabled:cursor-wait ${
                store.hasUnsavedChanges
                  ? 'text-slate-800 hover:bg-slate-100 hover:text-slate-950'
                  : 'text-slate-300 hover:bg-slate-100 hover:text-slate-400'
              }`}
            >
              <Save className="h-3.5 w-3.5" />
            </button>
            <span
              aria-hidden="true"
              className="h-4 w-px bg-slate-200"
            />
            <input
              ref={quickFolderLoadInputRef}
              type="file"
              multiple
              onChange={handleQuickFolderInputChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={backupFolderLoading || backupFolderRestoring}
              onClick={() => void handleQuickLoadLatestBackup(false)}
              title="Carica ultimo backup da cartella"
              aria-label="Carica ultimo backup da cartella"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-700 hover:bg-slate-100 hover:text-slate-950 disabled:cursor-wait disabled:text-slate-400"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Interface Zoom Controls */}
          <ZoomControls
            zoom={appZoom.zoom}
            zoomPercent={appZoom.zoomPercent}
            isDefaultZoom={appZoom.isDefaultZoom}
            toolbarPercentRef={appZoom.toolbarPercentRef}
            onSetZoom={(next) => appZoom.setZoom(next)}
            onZoomIn={appZoom.zoomIn}
            onZoomOut={appZoom.zoomOut}
            onResetZoom={appZoom.resetZoom}
          />

          <PWAInstallButton />
          {!activeClass && (
            <button
              type="button"
              onClick={() => setClassManagerOpen(true)}
              className="inline-flex min-h-9 items-center gap-2 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" />
              Nuova classe
            </button>
          )}
        </div>
      </header>

      {/* Compact Mobile Bar (hidden on md+ desktop/tablet) */}
      <section className="shrink-0 space-y-2 border-b border-slate-200 bg-white/70 px-3 py-2 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {activeClassColor && (
              <span
                aria-hidden="true"
                style={{ backgroundColor: activeClassColor.accent }}
                className="h-3.5 w-3.5 shrink-0 rounded-sm"
              />
            )}
            <label htmlFor="class-selector-mobile" className="sr-only">
              Seleziona classe
            </label>
            <select
              id="class-selector-mobile"
              value={activeClass?.id ?? ''}
              onChange={(e) => {
                store.setActiveClass(e.target.value);
                if (activeSection === 'data') {
                  setActiveSection('gradebook');
                }
              }}
              disabled={state.classes.length === 0}
              style={
                activeClassColor
                  ? {
                      borderColor: activeClassColor.border,
                      backgroundColor: activeClassColor.softBg,
                      color: activeClassColor.text,
                    }
                  : undefined
              }
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {state.classes.length === 0 ? (
                <option value="">Nessuna classe</option>
              ) : (
                state.classes.map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <button
            type="button"
            onClick={() => openSettingsModal()}
            title="Impostazioni valutazione"
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <Settings className="h-3.5 w-3.5" />
            Impostazioni
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setClassManagerOpen(true)}
              className="hover:text-slate-900 underline-offset-4 hover:underline"
            >
              Gestione classi
            </button>
            <button
              type="button"
              onClick={() => setArchiveOpen(true)}
              className="hover:text-slate-900 underline-offset-4 hover:underline"
            >
              Archivio e backup
            </button>
            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className="hover:text-slate-900 underline-offset-4 hover:underline"
            >
              Cronologia
            </button>
            <button
              type="button"
              onClick={() =>
                setActiveSection((prev) =>
                  prev === 'data' ? 'gradebook' : 'data'
                )
              }
              aria-current={activeSection === 'data' ? 'page' : undefined}
              className={`underline-offset-4 ${
                activeSection === 'data'
                  ? 'font-semibold text-blue-700 underline'
                  : 'hover:text-slate-900 hover:underline'
              }`}
            >
              Dati
            </button>
          </div>

          {activeSection === 'gradebook' && activeClass && (
            <div className="flex items-center rounded border border-slate-300 bg-white p-0.5 sm:hidden">
              <button
                type="button"
                onClick={() => setMobileMode('table')}
                className={`rounded px-2 py-1 text-[11px] font-medium ${
                  mobileMode === 'table'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600'
                }`}
              >
                Tabella
              </button>
              <button
                type="button"
                onClick={() => setMobileMode('cards')}
                className={`rounded px-2 py-1 text-[11px] font-medium ${
                  mobileMode === 'cards'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600'
                }`}
              >
                Scheda tavola
              </button>
            </div>
          )}
        </div>
      </section>

      {store.storageError && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-900"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" />
            <span className="truncate">{store.storageError}</span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {(store.saveStatus === 'error' || store.hasUnsavedChanges) && (
              <button
                type="button"
                onClick={() => void store.retryLocalSave()}
                className="rounded border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 whitespace-nowrap"
              >
                Riprova salvataggio
              </button>
            )}
            <button
              type="button"
              onClick={store.clearStorageError}
              aria-label="Chiudi avviso archivio locale"
              className="rounded p-1 text-rose-700 hover:bg-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content: Dati Dashboard or Spreadsheet Table */}
      <main
        ref={appZoom.workspaceRef}
        className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
          activeSection === 'data'
            ? ''
            : 'px-3 pt-2.5 pb-3 sm:px-5 sm:pt-3 sm:pb-4'
        }`}
      >
        <div
          ref={appZoom.pinchLayerRef}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div
            ref={appZoom.zoomLayerRef}
            style={appZoom.zoom !== 1 ? { zoom: appZoom.zoom } : undefined}
            className="flex min-h-0 flex-1 flex-col"
          >
          {activeSection === 'data' ? (
            <DataDashboardView
              classes={state.classes}
              onBackToGradebook={() => setActiveSection('gradebook')}
              onOpenClassManager={() => setClassManagerOpen(true)}
            />
          ) : !activeClass ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-slate-200 bg-white px-6 py-16 text-center">
            <img
              src={OFFICIAL_TABSCORE_ICON}
              alt="TabScore"
              className="mb-4 h-16 w-16 object-contain"
            />
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Nessuna classe presente nel registro
            </h2>
            <p className="mt-1.5 max-w-md text-sm text-slate-500">
              Crea una nuova classe o importa un archivio precedentemente salvato per iniziare.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setClassManagerOpen(true)}
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                <Plus className="h-4 w-4" />
                Crea prima classe
              </button>
              <button
                type="button"
                onClick={() => setArchiveOpen(true)}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Importa archivio
              </button>
            </div>
          </div>
        ) : (
          <>
            {mobileMode === 'cards' && (
              <div className="flex min-h-0 flex-1 flex-col sm:hidden">
                <MobilePlateView
                  classData={activeClass}
                  onAddStudent={() =>
                    setStudentModal({ open: true, student: null })
                  }
                  onAddFolder={() =>
                    setFolderConfigModal({ open: true, folder: null })
                  }
                  onOpenStats={() => setStatsOpen(true)}
                  onOpenStudentStats={(student) => setStudentStatsId(student.id)}
                  onOpenFolderStats={(folder) => setFolderStatsId(folder.id)}
                  onUpdateCell={(studentId, plateId, patch) =>
                    store.setCellEvaluation(
                      activeClass.id,
                      studentId,
                      plateId,
                      patch
                    )
                  }
                  onOpenFolderStudent={(studentId, folder) =>
                    setActiveFolderCell({ studentId, folderId: folder.id })
                  }
                  gradeInputMode={gradeInputMode}
                  cellColorMode={cellColorMode}
                />
              </div>
            )}
            <div
              className={
                mobileMode === 'cards'
                  ? 'hidden min-h-0 flex-1 flex-col sm:flex'
                  : 'flex min-h-0 flex-1 flex-col'
              }
            >
              <GradeTable
                classData={activeClass}
                onEditStudent={handleEditStudent}
                onOpenStudentStats={handleOpenStudentStats}
                onDeleteStudent={handleDeleteStudent}
                onReorderStudent={handleReorderStudent}
                onAddStudent={handleAddStudent}
                onEditPlate={handleEditPlate}
                onUpdatePlateTitle={handleUpdatePlateTitle}
                onUpdatePlateImage={handleUpdatePlateImage}
                onReorderPlate={handleReorderPlate}
                onAddPlate={handleAddPlate}
                onEditFolder={handleEditFolder}
                onAddFolder={handleAddFolder}
                onOpenStats={handleOpenStats}
                onOpenFolderStats={handleOpenFolderStats}
                onUpdateCell={handleUpdateCell}
                onUpdateFolderStudentRecord={handleUpdateFolderStudentRecord}
                onOpenFolderStudent={handleOpenFolderStudent}
                gradeInputMode={gradeInputMode}
                cellColorMode={cellColorMode}
                suppressKeyboardShortcuts={
                  isEditingBusy ||
                  Boolean(
                    statsOpen ||
                      studentStatsId ||
                      folderStatsId ||
                      archiveOpen ||
                      backupFolderOpen ||
                      auditOpen
                  )
                }
              />
            </div>
          </>
        )}
          </div>
        </div>
      </main>

      {/* Modals & Drawers */}
      <ClassManagerModal
        open={classManagerOpen}
        classes={state.classes}
        activeClassId={activeClass?.id ?? null}
        onSelectClass={(classId) => {
          store.setActiveClass(classId);
          setActiveSection('gradebook');
        }}
        onCreateClass={store.createClass}
        onUpdateClass={store.updateClass}
        onReorderClasses={store.reorderClasses}
        onDeleteClass={(cls) => setConfirmTarget({ kind: 'class', cls })}
        onAddStudent={(classId, data) => store.addStudent(classId, data)}
        onImportStudents={store.importStudents}
        onImportPlatesFromClass={store.importPlatesFromClass}
        onImportPlatesFromFile={store.importPlatesFromFile}
        onClose={() => setClassManagerOpen(false)}
      />

      {activeClass && (
        <>
          <StudentModal
            open={studentModal.open}
            student={studentModal.student}
            classes={state.classes.map((c) => ({ id: c.id, name: c.name }))}
            currentClassId={activeClass.id}
            suppressEscape={Boolean(confirmTarget)}
            onSave={(data) => {
              if (studentModal.student) {
                store.updateStudent(
                  activeClass.id,
                  studentModal.student.id,
                  data
                );
              } else {
                store.addStudent(activeClass.id, data);
              }
            }}
            onRequestMoveToClass={(targetClassId, draftData) => {
              if (!studentModal.student) return;
              const targetClass = state.classes.find(
                (c) => c.id === targetClassId
              );
              if (!targetClass) return;
              setConfirmTarget({
                kind: 'move_student',
                student: studentModal.student,
                sourceClass: activeClass,
                targetClass,
                draftData,
              });
            }}
            onClose={() => setStudentModal({ open: false, student: null })}
          />

          <PlateModal
            open={plateModal.open}
            plate={plateModal.plate}
            nextNumber={nextPlateNumber}
            onSave={(data) => {
              if (plateModal.plate) {
                store.updatePlate(activeClass.id, plateModal.plate.id, data);
              } else {
                store.addPlate(activeClass.id, data);
              }
            }}
            onDelete={(plate) => setConfirmTarget({ kind: 'plate', plate })}
            onClose={() => setPlateModal({ open: false, plate: null })}
          />

          <FolderConfigModal
            open={folderConfigModal.open}
            classData={activeClass}
            folder={folderConfigModal.folder}
            onSave={(data) => {
              if (folderConfigModal.folder) {
                store.updateFolder(
                  activeClass.id,
                  folderConfigModal.folder.id,
                  data
                );
              } else {
                store.addFolder(activeClass.id, data);
              }
            }}
            onDelete={(folder) => setConfirmTarget({ kind: 'folder', folder })}
            onConfirmAll={(folderId) =>
              store.confirmAllStudentsInFolder(activeClass.id, folderId)
            }
            onReopenAll={(folderId) =>
              store.reopenAllStudentsInFolder(activeClass.id, folderId)
            }
            onClose={() =>
              setFolderConfigModal({ open: false, folder: null })
            }
          />

          <ClassStatsModal
            open={statsOpen}
            classData={activeClass}
            onOpenStudentStats={handleOpenStudentStats}
            onClose={() => setStatsOpen(false)}
          />

          <StudentStatsModal
            open={Boolean(studentStatsId)}
            classData={activeClass}
            studentId={studentStatsId}
            students={sortedStudents}
            onSelectStudent={(id) => setStudentStatsId(id)}
            onClose={() => setStudentStatsId(null)}
          />

          <FolderClassStatsModal
            open={Boolean(folderStatsObj)}
            classData={activeClass}
            folder={folderStatsObj}
            onClose={() => setFolderStatsId(null)}
          />

          {activeFolderCell && activeFolderObj && (
            <FolderDrawer
              open={true}
              classData={activeClass}
              studentId={activeFolderCell.studentId}
              folder={activeFolderObj}
              cellColorMode={cellColorMode}
              onClose={() => setActiveFolderCell(null)}
              onUpdateRecord={(patch) =>
                store.updateFolderStudentRecord(
                  activeClass.id,
                  activeFolderCell.studentId,
                  activeFolderObj.id,
                  patch
                )
              }
              onUpdatePlateCell={(plateId, patch) =>
                store.setCellEvaluation(
                  activeClass.id,
                  activeFolderCell.studentId,
                  plateId,
                  patch
                )
              }
              onConfirm={() =>
                store.confirmStudentFolder(
                  activeClass.id,
                  activeFolderCell.studentId,
                  activeFolderObj.id
                )
              }
              onReopen={() =>
                store.reopenStudentFolder(
                  activeClass.id,
                  activeFolderCell.studentId,
                  activeFolderObj.id
                )
              }
            />
          )}
        </>
      )}

      <ClassSettingsModal
        open={settingsOpen}
        classData={activeClass}
        gradeInputMode={gradeInputMode}
        onChangeGradeInputMode={handleChangeGradeInputMode}
        cellColorMode={cellColorMode}
        onChangeCellColorMode={handleChangeCellColorMode}
        onSave={(settings) => {
          if (activeClass) {
            store.updateClassSettings(activeClass.id, settings);
          }
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <ArchiveModal
        open={archiveOpen}
        storeState={state}
        activeClass={activeClass}
        storageEngine={store.storageEngine}
        lastSavedAt={store.lastSavedAt}
        onImportSingleClass={store.importSingleClass}
        onImportFullBackup={store.importFullBackup}
        onSaveAllLocallyNow={store.saveAllLocallyNow}
        onFullBackupSaved={(savedUpToRevision, action, details) =>
          store.completeManualSave(savedUpToRevision, {
            classId: activeClass?.id ?? null,
            className: activeClass?.name ?? 'Archivio completo',
            category: 'archivio',
            action,
            details,
          })
        }
        onLogExport={(action, details) =>
          store.recordAuditAction(
            activeClass?.id ?? null,
            activeClass?.name ?? 'Archivio completo',
            'archivio',
            action,
            details
          )
        }
        onClose={() => setArchiveOpen(false)}
      />

      <BackupFolderModal
        open={backupFolderOpen}
        loading={backupFolderLoading}
        restoring={backupFolderRestoring}
        result={backupFolderResult}
        existingClassIds={state.classes.map((c) => c.id)}
        onClose={() => setBackupFolderOpen(false)}
        onRetryRememberedFolder={() => void handleQuickLoadLatestBackup(false)}
        onSelectDifferentFolder={() => void handleQuickLoadLatestBackup(true)}
        onConfirmFullRestore={(archive, fileName, folderName) =>
          void handleConfirmQuickFullRestore(archive, fileName, folderName)
        }
        onConfirmSingleClassImport={handleConfirmQuickSingleClassImport}
        onOpenArchiveModal={() => {
          setBackupFolderOpen(false);
          setArchiveOpen(true);
        }}
      />

      <AuditLogDrawer
        open={auditOpen}
        entries={state.auditLog}
        activeClassId={activeClass?.id ?? null}
        onClose={() => setAuditOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(confirmTarget)}
        title={confirmCopy.title}
        description={confirmCopy.description}
        details={confirmCopy.details}
        confirmLabel={confirmCopy.confirmLabel}
        destructive={confirmCopy.destructive}
        confirmDisabled={confirmCopy.confirmDisabled}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmTarget(null)}
      />

      <PWABanners
        isOnline={pwa.isOnline}
        needRefresh={pwa.needRefresh}
        isEditingBusy={isEditingBusy}
        isUpdating={pwa.isUpdating}
        onApplyUpdate={() => void pwa.applyUpdate()}
        onDismissUpdate={pwa.dismissUpdatePrompt}
      />

      <ZoomToastBadge
        zoomPercent={appZoom.zoomPercent}
        visible={appZoom.isToastVisible}
        containerRef={appZoom.toastContainerRef}
        textRef={appZoom.toastTextRef}
      />

      {backupToast && (
        <div
          role={backupToast.kind === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-2.5 rounded-lg border px-3.5 py-3 shadow-lg ${
            backupToast.kind === 'success'
              ? 'border-emerald-200 bg-white text-slate-900'
              : backupToast.kind === 'info'
              ? 'border-blue-200 bg-white text-slate-900'
              : 'border-rose-200 bg-rose-50 text-rose-950'
          }`}
        >
          {backupToast.kind === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          ) : backupToast.kind === 'info' ? (
            <Save className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="text-xs font-semibold leading-snug">
              {backupToast.title}
            </div>
            {backupToast.detail && (
              <div
                className={`text-[11px] leading-snug break-words ${
                  backupToast.kind === 'error'
                    ? 'text-rose-800'
                    : 'text-slate-600'
                }`}
              >
                {backupToast.detail}
              </div>
            )}
            {backupToast.needsFolderReselect && (
              <div className="pt-1">
                <button
                  type="button"
                  disabled={isQuickBackingUp}
                  onClick={() => void handleQuickFloppyBackup(true)}
                  className="inline-flex items-center gap-1.5 rounded bg-rose-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Scegli nuova cartella
                </button>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={dismissBackupToast}
            aria-label="Chiudi notifica backup"
            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
