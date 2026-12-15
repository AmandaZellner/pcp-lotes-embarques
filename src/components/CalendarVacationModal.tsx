import React, { useMemo, useState } from 'react';
import { CalendarDays, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import type {
  CalendarExceptionType,
  CalendarScope,
  FactoryCalendarException,
  TeamVacationKind,
  TeamVacationRecord,
} from '../types/pcp';
import { CALENDAR_SCOPE_LABELS } from '../types/pcp';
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
  calendarExceptions: FactoryCalendarException[];
  teamVacations: TeamVacationRecord[];
  onSaveException: (input: CalendarExceptionInput) => Promise<void>;
  onDeleteException: (id: string) => Promise<void>;
  onSaveTeamVacation: (input: TeamVacationInput) => Promise<void>;
  onDeleteTeamVacation: (id: string) => Promise<void>;
}

const EXCEPTION_TYPE_LABELS: Record<CalendarExceptionType, string> = {
  feriado: 'Feriado (0 dia útil)',
  ponte: 'Ponte / Emenda (0 dia útil)',
  ferias_coletivas: 'Férias Coletivas (0 dia útil)',
  troca_feriado: 'Troca de Feriado',
  meio_turno: 'Meio-Turno / Jornada Reduzida (0,5 dia)',
};

const VACATION_KIND_LABELS: Record<TeamVacationKind, string> = {
  coletiva: 'Férias Coletivas (Parada Fabril)',
  setor: 'Férias Coletivas do Setor',
  individual: 'Férias Individuais (Colaborador)',
};

const SCOPE_OPTIONS = Object.keys(CALENDAR_SCOPE_LABELS) as CalendarScope[];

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
  calendarExceptions,
  teamVacations,
  onSaveException,
  onDeleteException,
  onSaveTeamVacation,
  onDeleteTeamVacation,
}: CalendarVacationModalProps) {
  const [activeSubTab, setActiveSubTab] = useState<'holidays' | 'vacations'>('holidays');
  const [exForm, setExForm] = useState<CalendarExceptionInput>(EMPTY_EXCEPTION);
  const [vacForm, setVacForm] = useState<TeamVacationInput>(EMPTY_VACATION);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const today = useMemo(() => todayISO(), []);
  const monthSummary = useMemo(() => {
    const [yStr, mStr] = today.split('-');
    const y = Number(yStr) || 2026;
    const mIdx = (Number(mStr) || 1) - 1;
    const bounds = getMonthDateBounds(y, mIdx);
    const weightMap = buildCalendarWeightMap(calendarExceptions, { teamVacations });
    const wd = computeWorkdaysInRange(bounds.startISO, bounds.endISO, weightMap, today, 42);
    const vacs = getActiveVacationsInRange(
      bounds.startISO,
      bounds.endISO,
      teamVacations,
      calendarExceptions,
    );
    return {
      monthLabel: `${mStr}/${yStr}`,
      ...wd,
      vacCount: vacs.totalCount,
      individualVacCount: vacs.individualCount,
      collectiveVacCount: vacs.collectiveOrSectorCount,
    };
  }, [today, calendarExceptions, teamVacations]);

  if (!open || !canManage) return null;

  const handleSaveException = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!exForm.date || !exForm.title.trim()) {
      setErrorMsg('Informe a data e a descrição do feriado/ponte.');
      return;
    }
    if (exForm.type === 'ferias_coletivas' && exForm.endDate && exForm.endDate < exForm.date) {
      setErrorMsg('A data final não pode ser anterior à data inicial.');
      return;
    }
    setSaving(true);
    try {
      await onSaveException(exForm);
      setExForm({ ...EMPTY_EXCEPTION, date: today });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar exceção de calendário.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVacation = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!vacForm.employeeName.trim() || !vacForm.startDate || !vacForm.endDate) {
      setErrorMsg('Preencha o nome/equipe e o período de férias.');
      return;
    }
    if (vacForm.endDate < vacForm.startDate) {
      setErrorMsg('A data final das férias deve ser igual ou posterior à data inicial.');
      return;
    }
    setSaving(true);
    try {
      await onSaveTeamVacation(vacForm);
      setVacForm({ ...EMPTY_VACATION, startDate: today, endDate: today });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar férias da equipe.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Calendário Fabril &amp; Férias da Equipe (Exclusivo PCP)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Regra Franco Bachot 5×2 (42h/sem · média 8,4h/dia útil). Feriados, pontes e férias coletivas recalculam automaticamente prazos e médias diárias.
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

        {/* Summary Strip */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
            <span className="text-slate-700">
              <span className="font-sans text-slate-500">Mês atual ({monthSummary.monthLabel}): </span>
              <strong className="text-slate-900">
                {formatDecimal(monthSummary.remainingWorkdays, 1)} dias úteis restantes
              </strong>{' '}
              <span className="text-slate-500">
                ({formatDecimal(monthSummary.remainingHours, 1)}h de{' '}
                {formatDecimal(monthSummary.totalWorkdays, 1)} DU)
              </span>
            </span>
            <span className="text-slate-700 border-l border-slate-300 pl-4">
              <span className="font-sans text-slate-500">Férias no mês: </span>
              <strong className={monthSummary.vacCount > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                {monthSummary.vacCount}{' '}
                {monthSummary.vacCount === 1 ? 'registro ativo' : 'registros ativos'}
              </strong>
            </span>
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
              Feriados &amp; Pontes ({calendarExceptions.length})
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
              Férias da Equipe ({teamVacations.length})
            </button>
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
              <form
                onSubmit={handleSaveException}
                className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    {exForm.id ? 'Editando Feriado / Exceção' : 'Cadastrar Feriado, Ponte ou Exceção'}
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

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Abrangência
                    </label>
                    <select
                      value={exForm.scope || 'fabrica_geral'}
                      onChange={(e) =>
                        setExForm({ ...exForm, scope: e.target.value as CalendarScope })
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    >
                      {SCOPE_OPTIONS.map((sc) => (
                        <option key={sc} value={sc}>
                          {CALENDAR_SCOPE_LABELS[sc]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {exForm.type === 'ferias_coletivas' ? 'Data Início *' : 'Data *'}
                    </label>
                    <input
                      type="date"
                      required
                      value={exForm.date}
                      onChange={(e) => setExForm({ ...exForm, date: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {exForm.type === 'ferias_coletivas' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Data Fim *
                      </label>
                      <input
                        type="date"
                        required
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
                        onChange={(e) => setExForm({ ...exForm, swappedWithDate: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  )}

                  <div className={exForm.type === 'ferias_coletivas' || exForm.type === 'troca_feriado' ? 'sm:col-span-2' : 'sm:col-span-2'}>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Descrição *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={exForm.title}
                      onChange={(e) => setExForm({ ...exForm, title: e.target.value })}
                      placeholder="Ex: Corpus Christi / Ponte emenda feriado"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  {exForm.type !== 'ferias_coletivas' && exForm.type !== 'troca_feriado' && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Observações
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
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {saving ? 'Salvando...' : exForm.id ? 'Atualizar Exceção' : 'Adicionar ao Calendário'}
                  </button>
                </div>
              </form>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3 whitespace-nowrap">Data / Período</th>
                      <th className="py-2 px-3 whitespace-nowrap">Tipo</th>
                      <th className="py-2 px-3 whitespace-nowrap">Abrangência</th>
                      <th className="py-2 px-3">Descrição</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {calendarExceptions.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          Nenhum feriado ou ponte cadastrado ainda.
                        </td>
                      </tr>
                    ) : (
                      calendarExceptions.map((ex) => (
                        <tr key={ex.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-900">
                            {formatBRDate(ex.date)}
                            {ex.endDate ? ` até ${formatBRDate(ex.endDate)}` : ''}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-700">
                            {EXCEPTION_TYPE_LABELS[ex.type] ?? ex.type}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                            {CALENDAR_SCOPE_LABELS[ex.scope || 'fabrica_geral']}
                          </td>
                          <td className="py-2 px-3 text-slate-800">
                            <div className="font-medium">{ex.title}</div>
                            {ex.notes && <div className="text-[11px] text-slate-500">{ex.notes}</div>}
                          </td>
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
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <form
                onSubmit={handleSaveVacation}
                className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    {vacForm.id ? 'Editando Férias' : 'Cadastrar Férias Coletivas ou Individuais da Equipe'}
                  </h3>
                  {vacForm.id && (
                    <button
                      type="button"
                      onClick={() =>
                        setVacForm({ ...EMPTY_VACATION, startDate: today, endDate: today })
                      }
                      className="text-xs text-blue-700 hover:underline cursor-pointer"
                    >
                      Cancelar edição
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Modalidade *
                    </label>
                    <select
                      value={vacForm.kind}
                      onChange={(e) => {
                        const nextKind = e.target.value as TeamVacationKind;
                        setVacForm({
                          ...vacForm,
                          kind: nextKind,
                          sector: nextKind === 'coletiva' ? 'fabrica_geral' : vacForm.sector,
                          employeeName:
                            nextKind === 'coletiva' && !vacForm.employeeName
                              ? 'Férias Coletivas Fábrica'
                              : vacForm.employeeName,
                        });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    >
                      {(Object.keys(VACATION_KIND_LABELS) as TeamVacationKind[]).map((k) => (
                        <option key={k} value={k}>
                          {VACATION_KIND_LABELS[k]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Setor *
                    </label>
                    <select
                      value={vacForm.sector}
                      onChange={(e) =>
                        setVacForm({ ...vacForm, sector: e.target.value as CalendarScope })
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    >
                      {SCOPE_OPTIONS.map((sc) => (
                        <option key={sc} value={sc}>
                          {CALENDAR_SCOPE_LABELS[sc]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {vacForm.kind === 'individual' ? 'Nome do Colaborador *' : 'Identificação da Parada *'}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={vacForm.employeeName}
                      onChange={(e) => setVacForm({ ...vacForm, employeeName: e.target.value })}
                      placeholder={
                        vacForm.kind === 'individual'
                          ? 'Ex: João Silva (Operador CNC)'
                          : 'Ex: Férias Coletivas Dez/Jan'
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Data Início *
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
                      Data Fim *
                    </label>
                    <input
                      type="date"
                      required
                      value={vacForm.endDate}
                      onChange={(e) => setVacForm({ ...vacForm, endDate: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Observações
                    </label>
                    <input
                      type="text"
                      maxLength={250}
                      value={vacForm.notes}
                      onChange={(e) => setVacForm({ ...vacForm, notes: e.target.value })}
                      placeholder="Ex: Retorno 11/01 · Cobertura turno"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-500">
                    Férias coletivas/setoriais descontam dias úteis do setor; férias individuais exibem alerta de equipe no Dashboard.
                  </span>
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

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3 whitespace-nowrap">Período</th>
                      <th className="py-2 px-3 whitespace-nowrap">Modalidade</th>
                      <th className="py-2 px-3 whitespace-nowrap">Setor</th>
                      <th className="py-2 px-3">Colaborador / Equipe</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {teamVacations.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          Nenhuma programação de férias cadastrada ainda.
                        </td>
                      </tr>
                    ) : (
                      teamVacations.map((vac) => (
                        <tr key={vac.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-900">
                            {formatBRDate(vac.startDate)} até {formatBRDate(vac.endDate)}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap font-medium text-slate-700">
                            {vac.kind === 'coletiva'
                              ? 'Coletiva'
                              : vac.kind === 'setor'
                                ? 'Setor inteiro'
                                : 'Individual'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                            {CALENDAR_SCOPE_LABELS[vac.sector]}
                          </td>
                          <td className="py-2 px-3 text-slate-800">
                            <div className="font-medium">{vac.employeeName}</div>
                            {vac.notes && <div className="text-[11px] text-slate-500">{vac.notes}</div>}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setVacForm({
                                  id: vac.id,
                                  kind: vac.kind,
                                  employeeName: vac.employeeName,
                                  sector: vac.sector,
                                  startDate: vac.startDate,
                                  endDate: vac.endDate,
                                  notes: vac.notes,
                                })
                              }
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
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
