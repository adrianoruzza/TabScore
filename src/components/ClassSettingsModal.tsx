import { Grid3X3, Info, Palette, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type {
  ClassData,
  ClassSettings,
  RoundingMode,
} from '../types/gradebook';
import { ROUNDING_MODE_LABELS } from '../utils/calculations';
import type { CellColorMode, GradeInputMode } from '../utils/uiSessionState';

interface ClassSettingsModalProps {
  open: boolean;
  classData: ClassData | null;
  gradeInputMode: GradeInputMode;
  onChangeGradeInputMode: (mode: GradeInputMode) => void;
  cellColorMode: CellColorMode;
  onChangeCellColorMode: (mode: CellColorMode) => void;
  onSave: (settings: ClassSettings) => void;
  onClose: () => void;
}

export function ClassSettingsModal({
  open,
  classData,
  gradeInputMode,
  onChangeGradeInputMode,
  cellColorMode,
  onChangeCellColorMode,
  onSave,
  onClose,
}: ClassSettingsModalProps) {
  const [penaltyNo, setPenaltyNo] = useState('0.20');
  const [penaltyMissing, setPenaltyMissing] = useState('0.50');
  const [penaltyLatePerDay, setPenaltyLatePerDay] = useState('0.10');
  const [toleranceDays, setToleranceDays] = useState('0');
  const [defaultPlatesPerFolder, setDefaultPlatesPerFolder] = useState('10');
  const [roundingMode, setRoundingMode] = useState<RoundingMode>('quarter');
  const [draftGradeInputMode, setDraftGradeInputMode] =
    useState<GradeInputMode>(gradeInputMode);
  const [draftCellColorMode, setDraftCellColorMode] =
    useState<CellColorMode>(cellColorMode);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setDraftGradeInputMode(gradeInputMode);
    setDraftCellColorMode(cellColorMode);
    if (classData) {
      const s = classData.settings;
      setPenaltyNo(String(s.penaltyNo));
      setPenaltyMissing(String(s.penaltyMissing));
      setPenaltyLatePerDay(String(s.penaltyLatePerDay));
      setToleranceDays(String(s.toleranceDays));
      setDefaultPlatesPerFolder(String(s.defaultPlatesPerFolder));
      setRoundingMode(s.roundingMode);
    }
    setError('');
  }, [open, classData, gradeInputMode, cellColorMode]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const parseNum = (val: string) => Number(val.replace(',', '.'));

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();

    if (!classData) {
      if (draftGradeInputMode !== gradeInputMode) {
        onChangeGradeInputMode(draftGradeInputMode);
      }
      if (draftCellColorMode !== cellColorMode) {
        onChangeCellColorMode(draftCellColorMode);
      }
      onClose();
      return;
    }

    const pNo = parseNum(penaltyNo);
    const pMissing = parseNum(penaltyMissing);
    const pLate = parseNum(penaltyLatePerDay);
    const tol = Math.floor(parseNum(toleranceDays));
    const defPlates = Math.floor(parseNum(defaultPlatesPerFolder));

    if (
      [pNo, pMissing, pLate, tol, defPlates].some(
        (n) => Number.isNaN(n) || n < 0
      ) ||
      defPlates < 1
    ) {
      setError(
        'Controlla i valori inseriti: le penalità e la tolleranza devono essere ≥ 0; il numero di tavole per cartellina ≥ 1.'
      );
      return;
    }

    const nextSettings: ClassSettings = {
      penaltyNo: Math.round(pNo * 100) / 100,
      penaltyMissing: Math.round(pMissing * 100) / 100,
      penaltyLatePerDay: Math.round(pLate * 100) / 100,
      toleranceDays: tol,
      defaultPlatesPerFolder: defPlates,
      roundingMode,
    };

    if (draftGradeInputMode !== gradeInputMode) {
      onChangeGradeInputMode(draftGradeInputMode);
    }
    if (draftCellColorMode !== cellColorMode) {
      onChangeCellColorMode(draftCellColorMode);
    }

    const prev = classData.settings;
    const classSettingsChanged =
      prev.penaltyNo !== nextSettings.penaltyNo ||
      prev.penaltyMissing !== nextSettings.penaltyMissing ||
      prev.penaltyLatePerDay !== nextSettings.penaltyLatePerDay ||
      prev.toleranceDays !== nextSettings.toleranceDays ||
      prev.defaultPlatesPerFolder !== nextSettings.defaultPlatesPerFolder ||
      prev.roundingMode !== nextSettings.roundingMode;

    if (classSettingsChanged) {
      onSave(nextSettings);
    }

    onClose();
  };

  const renderGradeInputModeSection = () => (
    <fieldset className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
      <legend className="px-1 text-xs font-semibold text-slate-800">
        Modalità di inserimento dei voti
      </legend>
      <div className="mt-1.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label
          className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 transition-colors ${
            draftGradeInputMode === 'buttons'
              ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <input
            type="radio"
            name="gradeInputMode"
            value="buttons"
            checked={draftGradeInputMode === 'buttons'}
            onChange={() => setDraftGradeInputMode('buttons')}
            className="mt-0.5 h-4 w-4 accent-blue-700"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Grid3X3 className="h-3.5 w-3.5 text-blue-700" />
              <span>Modalità pulsanti</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
              Tastierino numerico rapido con selezione varianti (+, ½, -).
            </p>
          </div>
        </label>

        <label
          className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 transition-colors ${
            draftGradeInputMode === 'slider'
              ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <input
            type="radio"
            name="gradeInputMode"
            value="slider"
            checked={draftGradeInputMode === 'slider'}
            onChange={() => setDraftGradeInputMode('slider')}
            className="mt-0.5 h-4 w-4 accent-blue-700"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <SlidersHorizontal className="h-3.5 w-3.5 text-blue-700" />
              <span>Modalità cursore</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
              Barra graduata (2–10) con trascinamento e assegnazione al rilascio.
            </p>
          </div>
        </label>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        Impostazione valida per tutte le classi e salvata automaticamente. Non modifica i voti già registrati.
      </p>
    </fieldset>
  );

  const renderCellColorModeSection = () => (
    <fieldset className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
      <legend className="px-1 text-xs font-semibold text-slate-800">
        Modalità colori caselle
      </legend>
      <div className="mt-1.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <label
          className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 transition-colors ${
            draftCellColorMode === 'soft'
              ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <input
            type="radio"
            name="cellColorMode"
            value="soft"
            checked={draftCellColorMode === 'soft'}
            onChange={() => setDraftCellColorMode('soft')}
            className="mt-0.5 h-4 w-4 accent-blue-700"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Palette className="h-3.5 w-3.5 text-slate-500" />
              <span>Modalità tenue</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
              Colori pastello delicati (predefinita).
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1 font-mono text-[9.5px] font-bold">
              <span className="rounded border border-emerald-200 bg-emerald-100 px-1 py-0.5 text-emerald-900">
                SI
              </span>
              <span className="rounded border border-lime-300 bg-lime-200/85 px-1 py-0.5 text-lime-950">
                SI*
              </span>
              <span className="rounded border border-rose-200 bg-rose-100 px-1 py-0.5 text-rose-900">
                NO
              </span>
              <span className="rounded border border-orange-200 bg-orange-100 px-1 py-0.5 text-orange-900">
                WIP
              </span>
              <span className="rounded border border-yellow-300 bg-yellow-100 px-1 py-0.5 text-yellow-900">
                ASS
              </span>
            </div>
          </div>
        </label>

        <label
          className={`flex cursor-pointer items-start gap-2.5 rounded-md border p-2.5 transition-colors ${
            draftCellColorMode === 'vivid'
              ? 'border-blue-600 bg-blue-50/80 ring-1 ring-blue-600/20'
              : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <input
            type="radio"
            name="cellColorMode"
            value="vivid"
            checked={draftCellColorMode === 'vivid'}
            onChange={() => setDraftCellColorMode('vivid')}
            className="mt-0.5 h-4 w-4 accent-blue-700"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Palette className="h-3.5 w-3.5 text-blue-700" />
              <span>Modalità accesa</span>
            </div>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-600">
              Stessi colori con maggiore saturazione e intensità.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1 font-mono text-[9.5px] font-bold">
              <span className="rounded border border-emerald-500 bg-emerald-300 px-1 py-0.5 text-emerald-950">
                SI
              </span>
              <span className="rounded border border-lime-600 bg-lime-400/90 px-1 py-0.5 text-lime-950">
                SI*
              </span>
              <span className="rounded border border-rose-500 bg-rose-300 px-1 py-0.5 text-rose-950">
                NO
              </span>
              <span className="rounded border border-orange-500 bg-orange-300 px-1 py-0.5 text-orange-950">
                WIP
              </span>
              <span className="rounded border border-yellow-500 bg-yellow-300 px-1 py-0.5 text-yellow-950">
                ASS
              </span>
            </div>
          </div>
        </label>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        Si applica immediatamente a tutti gli stati delle consegne e ai retini diagonali (NO, WIP, ASS), senza alterare la scala cromatica dei voti numerici né i dati scolastici.
      </p>
    </fieldset>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2
            id="settings-modal-title"
            className="font-display text-base font-semibold text-slate-900"
          >
            {classData
              ? `Impostazioni · ${classData.name}`
              : 'Impostazioni'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-5 overflow-y-auto px-6 py-5"
        >
          {renderGradeInputModeSection()}
          {renderCellColorModeSection()}

          {classData ? (
            <>
              <div className="flex items-start gap-2.5 rounded-md border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                <span>
                  I parametri di classe si applicano a tutti gli studenti di{' '}
                  <strong>{classData.name}</strong>. Le valutazioni delle cartelline già{' '}
                  <strong>concluse e confermate</strong> rimarranno invariate.
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Penalità per ogni NO (punti)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={penaltyNo}
                    onChange={(e) => setPenaltyNo(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Applicata per ogni tavola contrassegnata NO (anche se consegnata successivamente).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Penalità per tavola mancante finale (punti)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={penaltyMissing}
                    onChange={(e) => setPenaltyMissing(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Aggiuntiva per ogni tavola ancora non consegnata nella cartellina.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Penalità per giorno di ritardo cartellina
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    min="0"
                    value={penaltyLatePerDay}
                    onChange={(e) => setPenaltyLatePerDay(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Giorni di tolleranza sul ritardo
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    value={toleranceDays}
                    onChange={(e) => setToleranceDays(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Tavole indicative per cartellina
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    value={defaultPlatesPerFolder}
                    onChange={(e) => setDefaultPlatesPerFolder(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Arrotondamento voto indicativo
                  </label>
                  <select
                    value={roundingMode}
                    onChange={(e) =>
                      setRoundingMode(e.target.value as RoundingMode)
                    }
                    className="mt-1.5 h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {(Object.keys(ROUNDING_MODE_LABELS) as RoundingMode[]).map(
                      (mode) => (
                        <option key={mode} value={mode}>
                          {ROUNDING_MODE_LABELS[mode]}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              Crea o seleziona una classe per configurare anche le penalità e le regole di arrotondamento della classe.
            </p>
          )}

          {error && (
            <p className="text-xs font-medium text-rose-600">{error}</p>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="min-h-10 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              Salva impostazioni
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
