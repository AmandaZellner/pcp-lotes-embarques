import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  CheckCircle2,
  Pencil,
  Plus,
  Save,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import type {
  CalendarExceptionType,
  CalendarScope,
  FactoryCalendarException,
  ProductionSector,
  SectorHeadcountMap,
  TeamVacationRecord,
} from '../types/pcp';
import {
  getCalendarScopeLabel,
  isStandardCalendarScope,
  PRODUCTION_SECTOR_LABELS,
  PRODUCTION_SECTORS,
} from '../types/pcp';
import { CalendarSectorSelect } from './CalendarSectorSelect';
import type { CalendarExceptionInput, TeamVacationInput } from '../hooks/usePcpData';
import {
  buildCalendarWeightMap,
  computeWorkdaysInRange,
  formatBRDate,
  formatDecimal,
  getActiveVacationsInRange,
  getMonthDateBounds,
  todayISO,
} from '../utils/pcpEngine';

interface CalendarVacationModalProps {
  open: boolean;
  onClose: () => void;
  canManage: boolean;
  scopedSector?: ProductionSector | null;
  calendarExceptions: FactoryCalendarException[];
  teamVacations: TeamVacationRecord[];
  sectorHeadcounts?: SectorHeadcountMap;
  onSaveException: (input: CalendarExceptionInput) => Promise<void>;
  onDeleteException: (id: string) => Promise<void>;
  onSaveTeamVacation: (input: TeamVacationInput) => Promise<void>;
  onDeleteTeamVacation: (id: string) => Promise<void>;
  onSaveSectorHeadcounts?: (next: SectorHeadcountMap) => Promise<void>;
  initialTab?: 'holidays' | 'vacations' | 'headcount';
}

type VacationLaunchMode = 'collective_or_sector' | 'employee';

const EXCEPTION_TYPE_LABELS: Record<CalendarExceptionType, string> = {
  feriado: 'Feriado (0 dia útil)',
  ponte: 'Ponte / Emenda (0 dia útil)',
  ferias_coletivas: 'Férias Coletivas (0 dia útil)',
  troca_feriado: 'Troca de Feriado',
  meio_turno: 'Meio-Turno / Jornada Reduzida (0,5 dia)',
};

const EMPTY_EXCEPTION: CalendarExceptionInput = {
  date: todayISO(),
  endDate: '',
  type: 'feriado',
  workdayWeight: 0,
  title: '',
  scope: 'fabrica_geral',
  swappedWithDate: '',
  notes: '',
};

const EMPTY_VACATION: TeamVacationInput = {
  kind: 'individual',
  employeeName: '',
  sector: 'tampos',
  startDate: todayISO(),
  endDate: todayISO(),
  notes: '',
};

export function CalendarVacationModal({
  open,
  onClose,
  canManage,
  scopedSector = null,
  calendarExceptions,
  teamVacations,
  sectorHeadcounts = {},
  onSaveException,
  onDeleteException,
  onSaveTeamVacation,
  onDeleteTeamVacation,
  onSaveSectorHeadcounts,
  initialTab = 'holidays',
}: CalendarVacationModalProps) {
  const [activeSubTab, setActiveSubTab] = useState<'holidays' | 'vacations' | 'headcount'>(
    initialTab === 'headcount' && !canManage ? 'holidays' : initialTab,
  );
  const [exForm, setExForm] = useState<CalendarExceptionInput>(EMPTY_EXCEPTION);
  const [vacLaunchMode, setVacLaunchMode] = useState<VacationLaunchMode>('employee');
  const [vacForm, setVacForm] = useState<TeamVacationInput>(EMPTY_VACATION);
  const [headcountDraft, setHeadcountDraft] = useState<SectorHeadcountMap>(sectorHeadcounts);
  const [headcountSavedMsg, setHeadcountSavedMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setHeadcountDraft(sectorHeadcounts);
  }, [sectorHeadcounts, open]);

  useEffect(() => {
    if (open) {
      setActiveSubTab(initialTab === 'headcount' && !canManage ? 'holidays' : initialTab);
      setErrorMsg(null);
      setHeadcountSavedMsg(null);
    }
  }, [open, initialTab, canManage]);

  const today = useMemo(() => todayISO(), []);

  // When a Sector Leader opens the calendar, show ONLY factory-wide + their own sector records
  const visibleCalendarExceptions = useMemo(() => {
    if (!scopedSector) return calendarExceptions;
    return calendarExceptions.filter(
      (ex) => !ex.scope || ex.scope === 'fabrica_geral' || ex.scope === scopedSector,
    );
  }, [calendarExceptions, scopedSector]);

  const visibleTeamVacations = useMemo(() => {
    if (!scopedSector) return teamVacations;
    return teamVacations.filter(
      (v) =>
        (v.kind === 'coletiva' && v.sector === 'fabrica_geral') || v.sector === scopedSector,
    );
  }, [teamVacations, scopedSector]);

  // Previously registered employee names for quick autocomplete in "Férias por Funcionário"
  const knownEmployeeNames = useMemo(() => {
    const set = new Set<string>();
    for (const v of teamVacations) {
      if (v.kind === 'individual' && v.employeeName.trim()) {
        set.add(v.employeeName.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [teamVacations]);

  // Previously saved custom sectors across holidays & vacations for 1-click reuse
  const savedCustomSectors = useMemo(() => {
    const set = new Set<string>();
    for (const ex of calendarExceptions) {
      const sc = String(ex.scope || '').trim();
      if (sc && !isStandardCalendarScope(sc)) set.add(sc);
    }
    for (const v of teamVacations) {
      const sc = String(v.sector || '').trim();
      if (sc && !isStandardCalendarScope(sc)) set.add(sc);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [calendarExceptions, teamVacations]);

  const monthSummary = useMemo(() => {
    const [yStr, mStr] = today.split('-');
    const y = Number(yStr) || 2026;
    const mIdx = (Number(mStr) || 1) - 1;
    const bounds = getMonthDateBounds(y, mIdx);
    const weightMap = buildCalendarWeightMap(visibleCalendarExceptions, {
      teamVacations: visibleTeamVacations,
      sector: scopedSector ?? undefined,
    });
    const wd = computeWorkdaysInRange(bounds.startISO, bounds.endISO, weightMap, today, 42);
    const vacs = getActiveVacationsInRange(
      bounds.startISO,
      bounds.endISO,
      visibleTeamVacations,
      visibleCalendarExceptions,
      scopedSector ?? undefined,
    );
    return {
      monthLabel: `${mStr}/${yStr}`,
      ...wd,
      vacSummary: vacs,
    };
  }, [today, visibleCalendarExceptions, visibleTeamVacations, scopedSector]);

  const todayOnVacationBySector = useMemo(() => {
    const map: Record<string, { individualCount: number; collectiveStop: boolean }> = {};
    for (const sec of PRODUCTION_SECTORS) {
      const collectiveStop =
        calendarExceptions.some(
          (ex) =>
            ex.type === 'ferias_coletivas' &&
            (!ex.scope || ex.scope === 'fabrica_geral' || ex.scope === sec) &&
            ex.date <= today &&
            (ex.endDate || ex.date) >= today,
        ) ||
        teamVacations.some(
          (v) =>
            v.kind !== 'individual' &&
            (v.sector === 'fabrica_geral' || v.sector === sec) &&
            v.startDate <= today &&
            v.endDate >= today,
        );
      const uniqueNames = new Set<string>();
      for (const v of teamVacations) {
        if (
          v.kind === 'individual' &&
          v.sector === sec &&
          v.startDate <= today &&
          v.endDate >= today
        ) {
          uniqueNames.add(v.employeeName.trim().toUpperCase() || v.id);
        }
      }
      map[sec] = { individualCount: uniqueNames.size, collectiveStop };
    }
    return map;
  }, [calendarExceptions, teamVacations, today]);

  if (!open) return null;

  const handleSaveHeadcounts = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !onSaveSectorHeadcounts) return;
    setErrorMsg(null);
    setHeadcountSavedMsg(null);
    setSaving(true);
    try {
      await onSaveSectorHeadcounts(headcountDraft);
      setHeadcountSavedMsg('Quadro de funcionários salvo e sincronizado com os dashboards dos setores.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar quadro de funcionários.');
    } finally {
      setSaving(false);
    }
  };

  const resetVacationForm = (mode: VacationLaunchMode) => {
    setVacLaunchMode(mode);
    if (mode === 'employee') {
      setVacForm({
        kind: 'individual',
        employeeName: '',
        sector: 'tampos',
        startDate: today,
        endDate: today,
        notes: '',
      });
    } else {
      setVacForm({
        kind: 'coletiva',
        employeeName: '',
        sector: 'fabrica_geral',
        startDate: today,
        endDate: today,
        notes: '',
      });
    }
  };

  const handleSaveException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setErrorMsg(null);
    if (!exForm.date || !exForm.title.trim()) {
      setErrorMsg('Informe a data e a descrição do feriado ou ponte.');
      return;
    }
    const cleanScope = String(exForm.scope || '').trim();
    if (!cleanScope) {
      setErrorMsg('Informe o nome do setor personalizado para a abrangência.');
      return;
    }
    if (
      (exForm.type === 'ferias_coletivas' || exForm.type === 'feriado' || exForm.type === 'ponte') &&
      exForm.endDate &&
      exForm.endDate < exForm.date
    ) {
      setErrorMsg('A data final não pode ser anterior à data inicial.');
      return;
    }
    setSaving(true);
    try {
      await onSaveException({ ...exForm, scope: cleanScope as CalendarScope });
      setExForm({ ...EMPTY_EXCEPTION, date: today });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar exceção de calendário.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVacation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setErrorMsg(null);

    if (!vacForm.startDate || !vacForm.endDate) {
      setErrorMsg('Informe a data de início e a data de fim das férias.');
      return;
    }
    if (vacForm.endDate < vacForm.startDate) {
      setErrorMsg('A data final das férias deve ser igual ou posterior à data inicial.');
      return;
    }

    const cleanSector = String(vacForm.sector || '').trim();
    if (!cleanSector) {
      setErrorMsg('Informe o nome do setor personalizado.');
      return;
    }

    const effectiveKind =
      vacLaunchMode === 'employee'
        ? 'individual'
        : cleanSector === 'fabrica_geral'
          ? 'coletiva'
          : 'setor';

    const effectiveSector: CalendarScope =
      vacLaunchMode === 'employee' && cleanSector === 'fabrica_geral'
        ? 'tampos'
        : (cleanSector as CalendarScope);

    const effectiveName =
      vacForm.employeeName.trim() ||
      (effectiveKind === 'coletiva'
        ? 'Férias Coletivas — Fábrica Geral'
        : effectiveKind === 'setor'
          ? `Férias do Setor — ${getCalendarScopeLabel(effectiveSector)}`
          : '');

    if (!effectiveName) {
      setErrorMsg('Informe o nome do funcionário para o lançamento individual.');
      return;
    }

    setSaving(true);
    try {
      await onSaveTeamVacation({
        ...vacForm,
        kind: effectiveKind,
        sector: effectiveSector,
        employeeName: effectiveName,
      });
      resetVacationForm(vacLaunchMode);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar férias da equipe.');
    } finally {
      setSaving(false);
    }
  };

  const supportsRange =
    exForm.type === 'feriado' || exForm.type === 'ponte' || exForm.type === 'ferias_coletivas';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Calendário Fabril &amp; Férias
              </h2>
              <span className="text-[11px] font-medium text-slate-500 border-l border-slate-200 pl-2">
                {canManage
                  ? 'Gestão PCP'
                  : scopedSector
                    ? `Somente leitura · Setor ${PRODUCTION_SECTOR_LABELS[scopedSector]} e Fábrica Geral`
                    : 'Somente leitura'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {scopedSector
                ? `Exibindo apenas feriados gerais da fábrica e férias vinculadas ao setor ${PRODUCTION_SECTOR_LABELS[scopedSector]}. Alterações somente via PCP.`
                : 'Regra Franco Bachot 5×2 (42h/sem · média 8,4h/dia útil). Feriados e férias coletivas/setoriais descontam dias úteis; férias individuais alertam capacidade reduzida.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            aria-label="Fechar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Strip & Tab Switcher */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-mono tabular-nums text-slate-700">
              <span className="font-sans text-slate-500">Mês atual ({monthSummary.monthLabel}): </span>
              <strong className="text-slate-900">
                {formatDecimal(monthSummary.remainingWorkdays, 1)} DU restantes
              </strong>{' '}
              <span className="text-slate-500">
                ({formatDecimal(monthSummary.remainingHours, 1)}h)
              </span>
            </span>

            {monthSummary.vacSummary.individualCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-amber-800 font-medium border-l border-slate-300 pl-4">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                {monthSummary.vacSummary.reducedCapacityHeadline}
              </span>
            ) : (
              <span className="text-slate-600 border-l border-slate-300 pl-4">
                Férias ativas no mês:{' '}
                <strong className="text-emerald-700 font-mono">
                  {monthSummary.vacSummary.totalCount}
                </strong>
              </span>
            )}
          </div>

          <div className="inline-flex items-center bg-white p-0.5 rounded-md border border-slate-200">
            <button
              type="button"
              onClick={() => {
                setActiveSubTab('holidays');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                activeSubTab === 'holidays'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              Feriados &amp; Pontes ({visibleCalendarExceptions.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveSubTab('vacations');
                setErrorMsg(null);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                activeSubTab === 'vacations'
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Férias ({visibleTeamVacations.length})
            </button>
            {canManage && onSaveSectorHeadcounts && (
              <button
                type="button"
                onClick={() => {
                  setActiveSubTab('headcount');
                  setErrorMsg(null);
                  setHeadcountSavedMsg(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                  activeSubTab === 'headcount'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserRound className="w-3.5 h-3.5" />
                Quadro por Setor
              </button>
            )}
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
              {errorMsg}
            </div>
          )}

          {activeSubTab === 'holidays' ? (
            <>
              {canManage && (
                <form
                  onSubmit={handleSaveException}
                  className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      {exForm.id
                        ? 'Editando Feriado / Ponte Fabril'
                        : 'Cadastrar Feriado ou Ponte Fabril'}
                    </h3>
                    {exForm.id && (
                      <button
                        type="button"
                        onClick={() => setExForm({ ...EMPTY_EXCEPTION, date: today })}
                        className="text-xs text-blue-700 hover:underline cursor-pointer"
                      >
                        Cancelar edição
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Tipo *
                      </label>
                      <select
                        value={exForm.type}
                        onChange={(e) => {
                          const nextType = e.target.value as CalendarExceptionType;
                          const weight =
                            nextType === 'meio_turno' ? 0.5 : nextType === 'troca_feriado' ? 1 : 0;
                          setExForm({ ...exForm, type: nextType, workdayWeight: weight });
                        }}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      >
                        {(Object.keys(EXCEPTION_TYPE_LABELS) as CalendarExceptionType[]).map((t) => (
                          <option key={t} value={t}>
                            {EXCEPTION_TYPE_LABELS[t]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Abrangência *
                      </label>
                      <CalendarSectorSelect
                        value={exForm.scope ?? 'fabrica_geral'}
                        onChange={(nextScope) => setExForm({ ...exForm, scope: nextScope })}
                        includeFactoryWide
                        savedCustomSectors={savedCustomSectors}
                        ariaLabel="Abrangência do feriado ou ponte"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Descrição do Feriado / Ponte *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={exForm.title}
                      onChange={(e) => setExForm({ ...exForm, title: e.target.value })}
                      placeholder="Ex: Corpus Christi / Ponte emenda"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        {supportsRange ? 'Data Início *' : 'Data *'}
                      </label>
                      <input
                        type="date"
                        required
                        value={exForm.date}
                        onChange={(e) => setExForm({ ...exForm, date: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>

                    {supportsRange && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {exForm.type === 'ferias_coletivas'
                            ? 'Data Fim *'
                            : 'Data Fim (opcional · período)'}
                        </label>
                        <input
                          type="date"
                          required={exForm.type === 'ferias_coletivas'}
                          min={exForm.date}
                          value={exForm.endDate}
                          onChange={(e) => setExForm({ ...exForm, endDate: e.target.value })}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    )}

                    {exForm.type === 'troca_feriado' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Data Compensada *
                        </label>
                        <input
                          type="date"
                          required
                          value={exForm.swappedWithDate}
                          onChange={(e) =>
                            setExForm({ ...exForm, swappedWithDate: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Observação
                      </label>
                      <input
                        type="text"
                        maxLength={250}
                        value={exForm.notes}
                        onChange={(e) => setExForm({ ...exForm, notes: e.target.value })}
                        placeholder="Opcional"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500">
                      Feriados e pontes gerais ou do setor são descontados automaticamente dos dias úteis no motor PCP e no Dashboard.
                    </span>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {saving
                        ? 'Salvando...'
                        : exForm.id
                          ? 'Atualizar Feriado/Ponte'
                          : 'Adicionar ao Calendário'}
                    </button>
                  </div>
                </form>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3 whitespace-nowrap">Data / Período</th>
                      <th className="py-2 px-3 whitespace-nowrap">Tipo</th>
                      <th className="py-2 px-3 whitespace-nowrap">Abrangência</th>
                      <th className="py-2 px-3">Descrição</th>
                      {canManage && <th className="py-2 px-3 text-right whitespace-nowrap">Ações</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {visibleCalendarExceptions.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 5 : 4} className="py-6 text-center text-slate-500">
                          {scopedSector
                            ? `Nenhum feriado geral ou do setor ${PRODUCTION_SECTOR_LABELS[scopedSector]} cadastrado.`
                            : 'Nenhum feriado ou ponte cadastrado ainda.'}
                        </td>
                      </tr>
                    ) : (
                      visibleCalendarExceptions.map((ex) => (
                        <tr key={ex.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-900">
                            {formatBRDate(ex.date)}
                            {ex.endDate ? ` até ${formatBRDate(ex.endDate)}` : ''}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-700">
                            {EXCEPTION_TYPE_LABELS[ex.type] ?? ex.type}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                            {getCalendarScopeLabel(ex.scope)}
                          </td>
                          <td className="py-2 px-3 text-slate-800">
                            <div className="font-medium">{ex.title}</div>
                            {ex.notes && <div className="text-[11px] text-slate-500">{ex.notes}</div>}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setExForm({
                                    id: ex.id,
                                    date: ex.date,
                                    endDate: ex.endDate,
                                    type: ex.type,
                                    workdayWeight: ex.workdayWeight,
                                    title: ex.title,
                                    scope: ex.scope || 'fabrica_geral',
                                    swappedWithDate: ex.swappedWithDate,
                                    notes: ex.notes,
                                  })
                                }
                                className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                                title="Editar"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteException(ex.id)}
                                className="p-1 text-slate-500 hover:text-red-700 rounded cursor-pointer ml-1"
                                title="Excluir"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : activeSubTab === 'vacations' ? (
            <>
              {canManage && (
                <form
                  onSubmit={handleSaveVacation}
                  className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      {vacForm.id
                        ? 'Editando Lançamento de Férias'
                        : 'Cadastrar Férias por Setor ou por Funcionário'}
                    </h3>
                    {vacForm.id && (
                      <button
                        type="button"
                        onClick={() => resetVacationForm(vacLaunchMode)}
                        className="text-xs text-blue-700 hover:underline cursor-pointer"
                      >
                        Cancelar edição
                      </button>
                    )}
                  </div>

                  {/* 2-Mode Launch Type Selector */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setVacLaunchMode('collective_or_sector');
                        setVacForm((prev) => ({
                          ...prev,
                          kind: prev.sector === 'fabrica_geral' ? 'coletiva' : 'setor',
                        }));
                      }}
                      className={`flex items-start gap-2.5 p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                        vacLaunchMode === 'collective_or_sector'
                          ? 'bg-blue-50 border-blue-600 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <Building2
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          vacLaunchMode === 'collective_or_sector'
                            ? 'text-blue-700'
                            : 'text-slate-400'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Férias Coletivas / Por Setor
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Fábrica Geral ou Setor inteiro · Desconta dias úteis do período
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setVacLaunchMode('employee');
                        setVacForm((prev) => ({
                          ...prev,
                          kind: 'individual',
                          sector: prev.sector === 'fabrica_geral' ? 'tampos' : prev.sector,
                        }));
                      }}
                      className={`flex items-start gap-2.5 p-2.5 rounded-md border text-left transition-colors cursor-pointer ${
                        vacLaunchMode === 'employee'
                          ? 'bg-blue-50 border-blue-600 text-slate-900'
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <UserRound
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          vacLaunchMode === 'employee' ? 'text-blue-700' : 'text-slate-400'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Férias por Funcionário (Individual)
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Mantém dias úteis ativos e gera alerta de capacidade reduzida
                        </div>
                      </div>
                    </button>
                  </div>

                  {/* Form Fields according to Mode */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {vacLaunchMode === 'employee' ? (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Nome do Funcionário *
                          </label>
                          <input
                            type="text"
                            required
                            list="pcp-known-employees-modal"
                            maxLength={120}
                            value={vacForm.employeeName}
                            onChange={(e) =>
                              setVacForm({ ...vacForm, employeeName: e.target.value })
                            }
                            placeholder="Digite ou selecione o nome do funcionário"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                          />
                          <datalist id="pcp-known-employees-modal">
                            {knownEmployeeNames.map((name) => (
                              <option key={name} value={name} />
                            ))}
                          </datalist>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Setor do Funcionário *
                          </label>
                          <CalendarSectorSelect
                            value={
                              vacForm.sector === 'fabrica_geral' ? 'tampos' : vacForm.sector
                            }
                            onChange={(nextSector) =>
                              setVacForm({
                                ...vacForm,
                                kind: 'individual',
                                sector: nextSector,
                              })
                            }
                            includeFactoryWide={false}
                            savedCustomSectors={savedCustomSectors}
                            ariaLabel="Setor do funcionário"
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Abrangência (Fábrica Geral ou Setor) *
                          </label>
                          <CalendarSectorSelect
                            value={vacForm.sector}
                            onChange={(nextSector) =>
                              setVacForm({
                                ...vacForm,
                                sector: nextSector,
                                kind: nextSector === 'fabrica_geral' ? 'coletiva' : 'setor',
                              })
                            }
                            includeFactoryWide
                            savedCustomSectors={savedCustomSectors}
                            ariaLabel="Abrangência das férias coletivas ou por setor"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Descrição / Identificação
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={vacForm.employeeName}
                            onChange={(e) =>
                              setVacForm({ ...vacForm, employeeName: e.target.value })
                            }
                            placeholder={
                              vacForm.sector === 'fabrica_geral'
                                ? 'Ex: Férias Coletivas Dez/Jan'
                                : vacForm.sector.trim()
                                  ? `Ex: Férias Setor ${getCalendarScopeLabel(vacForm.sector)}`
                                  : 'Ex: Férias do Setor'
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Data de Início *
                      </label>
                      <input
                        type="date"
                        required
                        value={vacForm.startDate}
                        onChange={(e) => setVacForm({ ...vacForm, startDate: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Data de Fim *
                      </label>
                      <input
                        type="date"
                        required
                        min={vacForm.startDate}
                        value={vacForm.endDate}
                        onChange={(e) => setVacForm({ ...vacForm, endDate: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Observação
                      </label>
                      <input
                        type="text"
                        maxLength={250}
                        value={vacForm.notes}
                        onChange={(e) => setVacForm({ ...vacForm, notes: e.target.value })}
                        placeholder="Ex: Cobertura turno / Retorno dia 11"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {saving ? 'Salvando...' : vacForm.id ? 'Atualizar Férias' : 'Salvar Férias'}
                    </button>
                  </div>
                </form>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3 whitespace-nowrap">Período</th>
                      <th className="py-2 px-3 whitespace-nowrap">Tipo</th>
                      <th className="py-2 px-3 whitespace-nowrap">Setor</th>
                      <th className="py-2 px-3">Funcionário / Equipe</th>
                      {canManage && <th className="py-2 px-3 text-right whitespace-nowrap">Ações</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {visibleTeamVacations.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 5 : 4} className="py-6 text-center text-slate-500">
                          {scopedSector
                            ? `Nenhuma férias coletiva ou do setor ${PRODUCTION_SECTOR_LABELS[scopedSector]} cadastrada.`
                            : 'Nenhuma programação de férias cadastrada ainda.'}
                        </td>
                      </tr>
                    ) : (
                      visibleTeamVacations.map((vac) => (
                        <tr key={vac.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-900">
                            {formatBRDate(vac.startDate)} até {formatBRDate(vac.endDate)}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-medium text-slate-700">
                            {vac.kind === 'individual'
                              ? 'Funcionário'
                              : vac.sector === 'fabrica_geral'
                                ? 'Coletiva (Fábrica)'
                                : 'Coletiva (Setor)'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                            {getCalendarScopeLabel(vac.sector)}
                          </td>
                          <td className="py-2 px-3 text-slate-800">
                            <div className="font-medium">{vac.employeeName}</div>
                            {vac.notes && <div className="text-[11px] text-slate-500">{vac.notes}</div>}
                          </td>
                          {canManage && (
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setVacLaunchMode(
                                    vac.kind === 'individual' ? 'employee' : 'collective_or_sector',
                                  );
                                  setVacForm({
                                    id: vac.id,
                                    kind: vac.kind,
                                    employeeName: vac.employeeName,
                                    sector: vac.sector,
                                    startDate: vac.startDate,
                                    endDate: vac.endDate,
                                    notes: vac.notes,
                                  });
                                }}
                                className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                                title="Editar"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteTeamVacation(vac.id)}
                                className="p-1 text-slate-500 hover:text-red-700 rounded cursor-pointer ml-1"
                                title="Excluir"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <form onSubmit={handleSaveHeadcounts} className="space-y-4">
              <div className="bg-slate-50/70 border border-slate-200 rounded-lg p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                  Quadro Total de Funcionários por Setor (Mão de Obra Base)
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Defina o total de colaboradores ativos de cada setor. O Dashboard do Setor desconta automaticamente os colaboradores em férias hoje e alerta sobre saídas previstas nos próximos 15 dias.
                </p>
              </div>

              {headcountSavedMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{headcountSavedMsg}</span>
                </div>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Setor Produtivo</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">
                        Quadro Total (Funcionários)
                      </th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Em Férias Hoje</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Ativos Hoje</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {PRODUCTION_SECTORS.map((sec) => {
                      const total = Math.max(0, Number(headcountDraft[sec]) || 0);
                      const info = todayOnVacationBySector[sec] ?? {
                        individualCount: 0,
                        collectiveStop: false,
                      };
                      const onVac = info.collectiveStop ? total : info.individualCount;
                      const activeNow = total > 0 ? Math.max(0, total - onVac) : 0;

                      return (
                        <tr key={sec} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-medium text-slate-900">
                            {PRODUCTION_SECTOR_LABELS[sec]}
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              max={500}
                              step={1}
                              value={headcountDraft[sec] ?? ''}
                              placeholder="0"
                              onChange={(e) => {
                                const val = e.target.value;
                                setHeadcountDraft((prev) => ({
                                  ...prev,
                                  [sec]: val === '' ? 0 : Math.max(0, Math.round(Number(val) || 0)),
                                }));
                                setHeadcountSavedMsg(null);
                              }}
                              aria-label={`Quadro total de funcionários do setor ${PRODUCTION_SECTOR_LABELS[sec]}`}
                              className="w-24 px-2.5 py-1 text-right font-mono text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {info.collectiveStop ? (
                              <span className="text-amber-800 font-semibold">Parada / Coletiva</span>
                            ) : onVac > 0 ? (
                              <span className="text-amber-800 font-semibold">{onVac} em férias</span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold">
                            {total > 0 ? (
                              <span className={onVac > 0 ? 'text-amber-900' : 'text-emerald-700'}>
                                {activeNow} / {total} ativos
                              </span>
                            ) : (
                              <span className="text-slate-400 font-normal">Não informado</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Salvando...' : 'Salvar Quadro de Funcionários'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
