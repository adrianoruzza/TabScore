import {
  AlertTriangle,
  CheckCircle2,
  FileJson,
  FolderCog,
  FolderOpen,
  Info,
  Loader2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  FullBackupArchive,
  SingleClassArchive,
} from '../types/gradebook';
import type {
  FolderLatestBackupLoadResult,
  ResolvedFolderBackupCandidate,
} from '../utils/localBackup';

interface BackupFolderModalProps {
  open: boolean;
  loading: boolean;
  restoring: boolean;
  result: FolderLatestBackupLoadResult | null;
  existingClassIds: string[];
  onClose: () => void;
  onRetryRememberedFolder: () => void;
  onSelectDifferentFolder: () => void;
  onConfirmFullRestore: (
    archive: FullBackupArchive,
    fileName: string,
    folderName: string
  ) => void;
  onConfirmSingleClassImport: (
    archive: SingleClassArchive,
    mode: 'add_new' | 'replace_existing',
    fileName: string
  ) => void;
  onOpenArchiveModal: () => void;
}

function formatBytesIt(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace('.', ',')} KB`;
  return `${(kb / 1024).toFixed(2).replace('.', ',')} MB`;
}

function formatDateTimeIt(input: string | number | null): string {
  if (input === null || input === '') return '—';
  const date = typeof input === 'number' ? new Date(input) : new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function BackupFolderModal({
  open,
  loading,
  restoring,
  result,
  existingClassIds,
  onClose,
  onRetryRememberedFolder,
  onSelectDifferentFolder,
  onConfirmFullRestore,
  onConfirmSingleClassImport,
  onOpenArchiveModal,
}: BackupFolderModalProps) {
  const [promotedFallback, setPromotedFallback] = useState<{
    folderName: string;
    candidate: ResolvedFolderBackupCandidate;
  } | null>(null);

  useEffect(() => {
    setPromotedFallback(null);
  }, [result, open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !restoring) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, restoring, onClose]);

  if (!open) return null;

  const isBusy = loading || restoring;

  const activeCandidate: {
    folderName: string;
    candidate: ResolvedFolderBackupCandidate;
    ignoredFilesCount: number;
  } | null = promotedFallback
    ? {
        folderName: promotedFallback.folderName,
        candidate: promotedFallback.candidate,
        ignoredFilesCount:
          result &&
          'ignoredFilesCount' in result &&
          typeof result.ignoredFilesCount === 'number'
            ? result.ignoredFilesCount
            : 0,
      }
    : result?.status === 'ok'
    ? {
        folderName: result.folderName,
        candidate: result.selected,
        ignoredFilesCount: result.ignoredFilesCount,
      }
    : null;

  const singleClassAlreadyExists =
    activeCandidate?.candidate.kind === 'single_class' &&
    existingClassIds.includes(
      (activeCandidate.candidate.archive as SingleClassArchive).classData.id
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-folder-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !restoring) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700">
              <FolderOpen className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="backup-folder-modal-title"
                className="font-display text-base font-bold text-slate-900"
              >
                Carica ultimo backup locale
              </h2>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {result && 'folderName' in result && result.folderName
                  ? `Cartella locale: ${result.folderName}`
                  : 'Individuazione automatica del backup più recente dalla cartella locale'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={restoring}
            onClick={onClose}
            aria-label="Chiudi finestra caricamento backup"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-xs text-slate-600">
              <Loader2 className="h-5 w-5 animate-spin text-blue-700" />
              <span>
                Analisi della cartella e verifica del backup più recente...
              </span>
            </div>
          ) : !result ? null : activeCandidate ? (
            <div className="space-y-3.5">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  <div className="min-w-0 space-y-1">
                    <div className="text-xs font-semibold text-emerald-950">
                      {promotedFallback
                        ? 'Backup valido precedente verificato e pronto per il ripristino'
                        : 'Backup più recente individuato e verificato automaticamente'}
                    </div>
                    <div className="flex items-center gap-1.5 break-all font-mono text-xs font-semibold text-slate-900">
                      <FileJson className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                      <span>{activeCandidate.candidate.fileName}</span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Cartella: <strong>{activeCandidate.folderName}</strong> ·{' '}
                      {formatBytesIt(activeCandidate.candidate.sizeBytes)}
                      {activeCandidate.candidate.summary.exportedAt
                        ? ` · Creato il ${formatDateTimeIt(activeCandidate.candidate.summary.exportedAt)}`
                        : activeCandidate.candidate.detectedTimestampIso
                        ? ` · Data rilevata: ${formatDateTimeIt(activeCandidate.candidate.detectedTimestampIso)}`
                        : ''}
                    </div>
                  </div>
                </div>
              </div>

              {activeCandidate.candidate.kind === 'full_backup' ? (
                <div className="space-y-2.5 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
                  <div className="font-semibold text-slate-900">
                    Ripristino backup completo (
                    {activeCandidate.candidate.summary.classCount}{' '}
                    {activeCandidate.candidate.summary.classCount === 1
                      ? 'classe'
                      : 'classi'}
                    )
                  </div>
                  <div className="text-xs text-slate-700">
                    {activeCandidate.candidate.summary.studentCount} studenti ·{' '}
                    {activeCandidate.candidate.summary.plateCount} tavole ·{' '}
                    {activeCandidate.candidate.summary.folderCount} cartelline
                    {activeCandidate.candidate.summary.attachmentCount > 0
                      ? ` · ${activeCandidate.candidate.summary.attachmentCount} allegati`
                      : ''}
                  </div>
                  <div className="text-xs text-amber-900">
                    Attenzione: confermando, l’archivio attuale su questo
                    dispositivo verrà sostituito con il contenuto del backup
                    individuato.
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        onConfirmFullRestore(
                          activeCandidate.candidate
                            .archive as FullBackupArchive,
                          activeCandidate.candidate.fileName,
                          activeCandidate.folderName
                        )
                      }
                      className="inline-flex h-9 items-center gap-1.5 rounded-md bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:cursor-wait disabled:opacity-70"
                    >
                      {restoring && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      Conferma ripristino completo
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onClose}
                      className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      Annulla
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 rounded-lg border border-blue-200 bg-blue-50/70 p-4 text-sm">
                  <div className="font-semibold text-slate-900">
                    Archivio singola classe:{' '}
                    {
                      (activeCandidate.candidate.archive as SingleClassArchive)
                        .classData.name
                    }
                  </div>
                  <div className="text-xs text-slate-600">
                    {activeCandidate.candidate.summary.studentCount} studenti ·{' '}
                    {activeCandidate.candidate.summary.plateCount} tavole ·{' '}
                    {activeCandidate.candidate.summary.folderCount} cartelline
                    {activeCandidate.candidate.summary.attachmentCount > 0
                      ? ` · ${activeCandidate.candidate.summary.attachmentCount} allegati`
                      : ''}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        onConfirmSingleClassImport(
                          activeCandidate.candidate
                            .archive as SingleClassArchive,
                          'add_new',
                          activeCandidate.candidate.fileName
                        )
                      }
                      className="inline-flex h-9 items-center rounded-md bg-blue-700 px-3.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      Importa come nuova classe
                    </button>
                    {singleClassAlreadyExists && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          onConfirmSingleClassImport(
                            activeCandidate.candidate
                              .archive as SingleClassArchive,
                            'replace_existing',
                            activeCandidate.candidate.fileName
                          )
                        }
                        className="inline-flex h-9 items-center rounded-md border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                      >
                        Sovrascrivi classe esistente
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onClose}
                      className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      Annulla
                    </button>
                  </div>
                </div>
              )}

              {activeCandidate.ignoredFilesCount > 0 && (
                <p className="text-[11px] text-slate-500">
                  {activeCandidate.ignoredFilesCount === 1
                    ? '1 altro file non pertinente presente nella cartella è stato ignorato.'
                    : `${activeCandidate.ignoredFilesCount} altri file non pertinenti presenti nella cartella sono stati ignorati.`}
                </p>
              )}
            </div>
          ) : result.status === 'latest_corrupted_with_fallback' ? (
            <div className="space-y-3.5 rounded-lg border border-rose-300 bg-rose-50/80 p-4 text-sm">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                <div className="min-w-0 space-y-2">
                  <div className="font-semibold text-rose-950">
                    Il backup più recente nella cartella “{result.folderName}”
                    risulta danneggiato o incompatibile
                  </div>
                  <ul className="space-y-1 text-xs text-rose-900">
                    {result.corruptedFiles.map((item) => (
                      <li key={item.fileName} className="break-all">
                        <span className="font-mono font-semibold">
                          {item.fileName}
                        </span>
                        : {item.error}
                      </li>
                    ))}
                  </ul>
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                    <div className="font-semibold">
                      Backup valido immediatamente precedente individuato:
                    </div>
                    <div className="mt-1 break-all font-mono text-[11px] font-semibold text-slate-900">
                      {result.fallback.fileName}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-700">
                      {result.fallback.summary.classCount} classi ·{' '}
                      {result.fallback.summary.studentCount} studenti ·{' '}
                      {result.fallback.summary.plateCount} tavole ·{' '}
                      {result.fallback.summary.folderCount} cartelline
                      {result.fallback.summary.exportedAt
                        ? ` · Creato il ${formatDateTimeIt(result.fallback.summary.exportedAt)}`
                        : ''}
                    </div>
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    setPromotedFallback({
                      folderName: result.folderName,
                      candidate: result.fallback,
                    })
                  }
                  className="inline-flex h-9 items-center rounded-md bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                >
                  Carica backup valido precedente
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onClose}
                  className="inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  Annulla
                </button>
              </div>
            </div>
          ) : result.status === 'permission_denied' ? (
            <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div className="space-y-1 text-xs text-amber-950">
                  <p className="font-semibold">
                    Autorizzazione richiesta per la cartella “
                    {result.folderName}”
                  </p>
                  <p className="leading-relaxed text-amber-900">
                    {result.error}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onRetryRememberedFolder}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-700 px-3 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Concedi accesso e carica
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onSelectDifferentFolder}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 text-xs font-medium text-amber-950 hover:bg-amber-100 disabled:opacity-60"
                >
                  <FolderCog className="h-3.5 w-3.5" />
                  Scegli un’altra cartella
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="flex items-start gap-2.5">
                {result.status === 'empty_folder' ||
                result.status === 'no_valid_backups' ? (
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                )}
                <div className="min-w-0 space-y-1.5 text-xs text-slate-800">
                  <p className="font-semibold text-slate-900">
                    {result.status === 'empty_folder'
                      ? 'Cartella vuota: nessun backup disponibile'
                      : result.status === 'no_valid_backups'
                      ? 'Nessun backup TabScore valido trovato'
                      : result.status === 'all_corrupted'
                      ? 'Backup danneggiati o non compatibili'
                      : 'Impossibile completare la lettura della cartella'}
                  </p>
                  <p className="leading-relaxed text-slate-600">
                    {'error' in result ? result.error : ''}
                  </p>
                  {result.status === 'all_corrupted' &&
                    result.corruptedFiles.length > 0 && (
                      <ul className="space-y-1 pt-1 text-[11px] text-rose-900">
                        {result.corruptedFiles.map((item) => (
                          <li key={item.fileName} className="break-all">
                            <span className="font-mono font-semibold">
                              {item.fileName}
                            </span>
                            : {item.error}
                          </li>
                        ))}
                      </ul>
                    )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onSelectDifferentFolder}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                >
                  <FolderCog className="h-3.5 w-3.5" />
                  Seleziona un’altra cartella
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onOpenArchiveModal}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                >
                  Apri Archivio e backup
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div>
            {!loading &&
              result &&
              result.status !== 'permission_denied' &&
              result.status !== 'empty_folder' &&
              result.status !== 'no_valid_backups' &&
              result.status !== 'all_corrupted' &&
              result.status !== 'error' && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={onSelectDifferentFolder}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                >
                  <FolderCog className="h-3.5 w-3.5" />
                  Cambia cartella backup
                </button>
              )}
          </div>
          <button
            type="button"
            disabled={restoring}
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}
