import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileJson,
  FolderCog,
  FolderOpen,
  Info,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import type { BackupFolderInspectionResult } from '../utils/localBackup';

interface BackupFolderModalProps {
  open: boolean;
  loading: boolean;
  busyAction: string | null;
  inspection: BackupFolderInspectionResult | null;
  actionFeedback: {
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null;
  onClose: () => void;
  onRefresh: () => void;
  onAuthorizeRead: () => void;
  onSelectFolder: () => void;
  onOpenSystemDialog: (target: 'latest' | 'dedicated' | 'downloads') => void;
  onDownloadExistingFile: (fileName: string) => void;
  onManualDownloadBackup: () => void;
  onOpenArchiveModal: () => void;
}

function formatBytesIt(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace('.', ',')} KB`;
  return `${(kb / 1024).toFixed(2).replace('.', ',')} MB`;
}

function formatDateTimeIt(input: string | number): string {
  const date = typeof input === 'number' ? new Date(input) : new Date(input);
  if (Number.isNaN(date.getTime())) return 'Data non disponibile';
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
  busyAction,
  inspection,
  actionFeedback,
  onClose,
  onRefresh,
  onAuthorizeRead,
  onSelectFolder,
  onOpenSystemDialog,
  onDownloadExistingFile,
  onManualDownloadBackup,
  onOpenArchiveModal,
}: BackupFolderModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isBusy = loading || Boolean(busyAction);
  const lastMeta = inspection?.lastBackupMeta ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-folder-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-700">
              <FolderOpen className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="backup-folder-modal-title"
                className="font-display text-base font-bold text-slate-900"
              >
                Cartella backup locale
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 truncate">
                {inspection?.folderName
                  ? `Cartella dedicata: ${inspection.folderName}`
                  : 'Accesso locale ai file di backup di TabScore (sola lettura)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi finestra cartella backup"
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {actionFeedback && (
            <div
              role={actionFeedback.kind === 'error' ? 'alert' : 'status'}
              className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                actionFeedback.kind === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : actionFeedback.kind === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-blue-200 bg-blue-50 text-blue-900'
              }`}
            >
              {actionFeedback.kind === 'error' ? (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
              ) : actionFeedback.kind === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              ) : (
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
              )}
              <span className="leading-relaxed">{actionFeedback.text}</span>
            </div>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-xs text-slate-600">
              <Loader2 className="h-5 w-5 animate-spin text-blue-700" />
              <span>Lettura della cartella backup locale...</span>
            </div>
          ) : !inspection ? null : (
            <>
              {/* If the most recent backup was saved outside the dedicated folder (e.g., custom file picker or browser download), highlight it first so the user always sees the exact latest backup location */}
              {inspection.lastBackupInDifferentLocation && lastMeta && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center rounded bg-blue-700 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                          Ultimo salvataggio
                        </span>
                        <span className="text-[11px] font-medium text-blue-900">
                          {lastMeta.method === 'file_picker'
                            ? 'Posizione scelta manualmente'
                            : lastMeta.method === 'download'
                            ? 'Cartella Download del browser'
                            : lastMeta.folderName
                            ? `Cartella: ${lastMeta.folderName}`
                            : 'Cartella precedente'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 break-all">
                        <FileJson className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                        <span>{lastMeta.fileName}</span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {formatDateTimeIt(lastMeta.savedAt)} ·{' '}
                        {formatBytesIt(lastMeta.sizeBytes)}
                      </div>
                    </div>

                    {inspection.canOpenSystemPicker &&
                      ((lastMeta.method === 'file_picker' &&
                        inspection.hasLastFileHandle) ||
                        lastMeta.method === 'download') && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            onOpenSystemDialog(
                              lastMeta.method === 'download'
                                ? 'downloads'
                                : 'latest'
                            )
                          }
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Apri posizione ultimo backup
                        </button>
                      )}
                  </div>
                </div>
              )}

              {/* STATUS: READY */}
              {inspection.status === 'ready' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        Cartella: {inspection.folderName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {inspection.files.length === 0
                          ? 'Nessun file di backup (.json) trovato'
                          : inspection.files.length === 1
                          ? '1 file di backup (.json) presente'
                          : `${inspection.files.length} file di backup (.json) presenti`}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={onRefresh}
                        title="Aggiorna elenco file"
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Aggiorna
                      </button>
                      {inspection.canOpenSystemPicker && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            onOpenSystemDialog(
                              inspection.lastBackupInDifferentLocation
                                ? 'dedicated'
                                : 'latest'
                            )
                          }
                          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Apri cartella nel sistema
                        </button>
                      )}
                    </div>
                  </div>

                  {inspection.files.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-6 text-center">
                      <Info className="mx-auto mb-2 h-5 w-5 text-slate-400" />
                      <div className="text-xs font-semibold text-slate-800">
                        Non è stato ancora creato alcun backup in questa cartella
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                        La cartella locale è pronta e collegata. Per creare un
                        backup completo in qualsiasi momento, utilizza il pulsante
                        con il floppy disk nella barra superiore.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {inspection.files.map((file) => (
                        <div
                          key={file.name}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 ${
                            file.isLatest
                              ? 'border-blue-300 bg-blue-50/60'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <FileJson
                                className={`h-4 w-4 shrink-0 ${
                                  file.isLatest
                                    ? 'text-blue-700'
                                    : 'text-slate-400'
                                }`}
                              />
                              <span className="truncate text-xs font-semibold text-slate-900">
                                {file.name}
                              </span>
                              {file.isLatest && (
                                <span className="inline-flex shrink-0 items-center rounded bg-blue-700 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                                  Ultimo backup
                                </span>
                              )}
                            </div>
                            <div className="mt-1 pl-6 text-[11px] text-slate-600">
                              {formatDateTimeIt(file.lastModified)} ·{' '}
                              {formatBytesIt(file.sizeBytes)}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onDownloadExistingFile(file.name)}
                            title="Scarica una copia locale di questo file senza modificarlo"
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                          >
                            <Download className="h-3 w-3" />
                            Scarica copia
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <p className="text-[11px] leading-relaxed text-slate-500">
                    Per sicurezza, le web app e le PWA non possono avviare
                    direttamente Esplora File o Finder senza interazione: il
                    pulsante «Apri cartella nel sistema» apre il selettore file
                    nativo direttamente dentro questa cartella in modalità sicura
                    senza modificare né cancellare alcun file.
                  </p>
                </div>
              )}

              {/* STATUS: NOT CONFIGURED */}
              {inspection.status === 'not_configured' && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-start gap-2.5">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                    <div className="space-y-1 text-xs text-slate-700">
                      <p className="font-semibold text-slate-900">
                        {lastMeta
                          ? 'Nessuna cartella dedicata configurata'
                          : 'Nessun backup locale ancora creato'}
                      </p>
                      <p className="leading-relaxed text-slate-600">
                        {lastMeta
                          ? 'Seleziona una cartella locale dedicata (ad esempio in Documenti) per conservarvi automaticamente i prossimi backup con un solo clic sul floppy.'
                          : 'Non hai ancora selezionato una cartella locale per i backup né effettuato alcun salvataggio. Puoi configurare ora la cartella di destinazione (proposta predefinita: Documenti) senza avviare alcun backup.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onSelectFolder}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      <FolderCog className="h-3.5 w-3.5" />
                      Scegli cartella backup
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

              {/* STATUS: PERMISSION DENIED */}
              {inspection.status === 'permission_denied' && (
                <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div className="space-y-1 text-xs text-amber-950">
                      <p className="font-semibold">
                        Autorizzazione richiesta per la cartella «
                        {inspection.folderName}»
                      </p>
                      <p className="leading-relaxed text-amber-900">
                        {inspection.message ||
                          'Il browser richiede una conferma esplicita per leggere il contenuto della cartella locale configurata.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onAuthorizeRead}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-amber-700 px-3 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Concedi accesso alla cartella
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onSelectFolder}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-amber-300 bg-white px-3 text-xs font-medium text-amber-950 hover:bg-amber-100 disabled:opacity-60"
                    >
                      <FolderCog className="h-3.5 w-3.5" />
                      Scegli un’altra cartella
                    </button>
                  </div>
                </div>
              )}

              {/* STATUS: FOLDER UNAVAILABLE */}
              {inspection.status === 'folder_unavailable' && (
                <div className="space-y-3 rounded-lg border border-rose-200 bg-rose-50 p-4">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" />
                    <div className="space-y-1 text-xs text-rose-950">
                      <p className="font-semibold">
                        Cartella «{inspection.folderName}» non più accessibile
                      </p>
                      <p className="leading-relaxed text-rose-900">
                        {inspection.message ||
                          'La cartella configurata è stata spostata, rinominata o rimossa dal dispositivo. I dati del registro in TabScore restano al sicuro.'}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onSelectFolder}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-rose-700 px-3 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                    >
                      <FolderCog className="h-3.5 w-3.5" />
                      Scegli nuova cartella
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onManualDownloadBackup}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-300 bg-white px-3 text-xs font-medium text-rose-950 hover:bg-rose-100 disabled:opacity-60"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Scarica backup (.json)
                    </button>
                  </div>
                </div>
              )}

              {/* STATUS: UNSUPPORTED OR SECURITY BLOCKED */}
              {(inspection.status === 'unsupported' ||
                inspection.status === 'security_blocked') && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <div className="space-y-1 text-xs text-amber-950">
                        <p className="font-semibold">
                          Apertura diretta della cartella non supportata in questo
                          ambiente
                        </p>
                        <p className="leading-relaxed text-amber-900">
                          {inspection.message}
                        </p>
                      </div>
                    </div>
                  </div>

                  {lastMeta && !inspection.lastBackupInDifferentLocation ? (
                    <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        Ultimo backup registrato
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-slate-900 break-all">
                        <FileJson className="h-4 w-4 shrink-0 text-blue-700" />
                        <span>{lastMeta.fileName}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-600">
                        {formatDateTimeIt(lastMeta.savedAt)} ·{' '}
                        {formatBytesIt(lastMeta.sizeBytes)} · Salvato nella
                        cartella Download del browser
                      </div>
                    </div>
                  ) : !lastMeta ? (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-600">
                      Non è stato ancora effettuato alcun backup locale su questo
                      dispositivo.
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={onManualDownloadBackup}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-700 px-3 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Scarica nuovo backup (.json)
                    </button>
                    {inspection.status === 'security_blocked' &&
                      inspection.canSelectFolder && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={onSelectFolder}
                          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                        >
                          <FolderCog className="h-3.5 w-3.5" />
                          Scegli cartella backup
                        </button>
                      )}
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
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <div>
            {inspection?.status === 'ready' && inspection.canSelectFolder && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onSelectFolder}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
              >
                <FolderCog className="h-3.5 w-3.5" />
                Cambia cartella backup
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-md border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Chiudi
          </button>
        </div>
      </div>
    </div>
  );
}
