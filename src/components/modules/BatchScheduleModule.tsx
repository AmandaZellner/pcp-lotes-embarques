import React, { useMemo, useState } from 'react';
import {
  CalendarPlus,
  Database,
  Eye,
  FileSpreadsheet,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  BatchStatus,
  FactoryCalendarException,
  ProductionBatch,
} from '../../types/pcp';
import { BATCH_STATUS_LABELS } from '../../types/pcp';
import type { BatchFormInput } from '../../hooks/usePcpData';
import {
  buildCalendarWeightMap,
  calculateSalesDuration,
  computeBatchMetrics,
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  formatInt,
  suggestLineWindows,
  type ComputedBatchMetrics,
} from '../../utils/pcpEngine';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  calendarExceptions: FactoryCalendarException[];
  canManage: boolean;
  loading: boolean;
  onSaveBatch: (input: BatchFormInput) => Promise<void>;
  onDeleteBatch: (id: string) => Promise<void>;
  onSeedBatches: () => Promise<void>;
  onGoToImport: () => void;
}

const DEFAULT_PCP_DATE = '2027-01-19';
const DEFAULT_WINDOWS = suggestLineWindows(DEFAULT_PCP_DATE, 62, 7);

const EMPTY_FORM: BatchFormInput = {
  batchCode: '',
  exercise: 2027,
  salesStartDate: '2027-01-11',
  salesEndDate: '2027-01-15',
  pcpScheduleDate: DEFAULT_PCP_DATE,
  collectiveVacationDays: 0,
  weeklyPieceGoal: 3000,
  weeklyUpGoal: 4200,
  baseWeeklyHours: 42,
  line1LeadDays: 62,
  line2ExtraDays: 7,
  line1ExpStart: DEFAULT_WINDOWS.line1ExpStart,
  line1ExpEnd: DEFAULT_WINDOWS.line1ExpEnd,
  line1PieceGoal: 2250,
  line1UpGoal: 3150,
  line2ExpStart: DEFAULT_WINDOWS.line2ExpStart,
  line2ExpEnd: DEFAULT_WINDOWS.line2ExpEnd,
  line2PieceGoal: 750,
  line2UpGoal: 1050,
  notes: '',
  status: 'planejado',
};

const STATUS_TEXT: Record<BatchStatus, string> = {
  planejado: 'text-slate-500',
  programado: 'text-blue-700',
  em_producao: 'text-amber-700',
  expedido: 'text-emerald-700',
  encerrado: 'text-slate-400',
};

function MetricProgressCell({
  programmed,
  goal,
  isDecimal = false,
}: {
  programmed: number;
  goal: number;
  isDecimal?: boolean;
}) {
  const fmt = (n: number) => (isDecimal ? formatDecimal(n, 1) : formatInt(n));
  const pct = goal > 0 ? (programmed / goal) * 100 : 0;
  const diff = Math.round((programmed - goal) * 10) / 10;

  let barColor = 'bg-emerald-600';
  let tagClass = 'text-emerald-700 bg-emerald-50 border-emerald-200';
  let tagText = 'Na meta';

  if (goal <= 0) {
    barColor = 'bg-slate-300';
    tagClass = 'text-slate-500 bg-slate-50 border-slate-200';
    tagText = 'Sem meta';
  } else if (programmed > goal) {
    barColor = 'bg-red-600';
    tagClass = 'text-red-700 bg-red-50 border-red-200';
    tagText = `+${fmt(programmed - goal)} exc.`;
  } else if (programmed < goal * 0.85) {
    barColor = 'bg-red-500';
    tagClass = 'text-red-700 bg-red-50 border-red-200';
    tagText = `-${fmt(goal - programmed)}`;
  } else if (diff === 0) {
    barColor = 'bg-emerald-600';
    tagClass = 'text-emerald-700 bg-emerald-50 border-emerald-200';
    tagText = '0 · Exato';
  } else {
    barColor = 'bg-emerald-600';
    tagClass = 'text-emerald-700 bg-emerald-50 border-emerald-200';
    tagText = `Saldo ${fmt(goal - programmed)}`;
  }

  return (
    <div className="min-w-[168px] space-y-1.5">
      <div className="flex items-center justify-between gap-2 font-mono tabular-nums text-xs">
        <span className="text-slate-900 font-medium">
          {fmt(programmed)}{' '}
          <span className="text-slate-400 font-normal">/ {fmt(goal)}</span>
        </span>
        <span
          className={`inline-block px-1.5 py-0.5 text-[10px] font-medium border rounded-sm whitespace-nowrap ${tagClass}`}
        >
          {tagText}
        </span>
      </div>
      <div className="h-1.5 w-full bg-slate-100 rounded-sm overflow-hidden">
        <div
          className={`h-full transition-all ${barColor}`}
          style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
        />
      </div>
    </div>
  );
}

export function BatchScheduleModule({
  batches,
  batchItems,
  calendarExceptions,
  canManage,
  loading,
  onSaveBatch,
  onDeleteBatch,
  onSeedBatches,
  onGoToImport,
}: Props) {
  const [search, setSearch] = useState('');
  const [exerciseFilter, setExerciseFilter] = useState<string>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<BatchFormInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [drawerBatchId, setDrawerBatchId] = useState<string | null>(null);

  const weightMap = useMemo(
    () => buildCalendarWeightMap(calendarExceptions),
    [calendarExceptions],
  );

  const programmedByBatch = useMemo(() => {
    const map = new Map<
      string,
      {
        line1Pieces: number;
        line1Ups: number;
        line2Pieces: number;
        line2Ups: number;
        itemsCount: number;
      }
    >();
    for (const item of batchItems) {
      const key = item.lote.trim().toUpperCase();
      const curr = map.get(key) ?? {
        line1Pieces: 0,
        line1Ups: 0,
        line2Pieces: 0,
        line2Ups: 0,
        itemsCount: 0,
      };
      curr.itemsCount += 1;
      if (item.productLine === 'LINHA_2') {
        curr.line2Pieces += item.quantidade;
        curr.line2Ups += item.upTotal;
      } else {
        curr.line1Pieces += item.quantidade;
        curr.line1Ups += item.upTotal;
      }
      map.set(key, curr);
    }
    return map;
  }, [batchItems]);

  const exercises = useMemo(() => {
    const set = new Set(batches.map((b) => String(b.exercise)));
    return Array.from(set).sort();
  }, [batches]);

  const enrichedBatches = useMemo(() => {
    return batches.map((batch) => {
      const metrics = computeBatchMetrics(batch, weightMap);
      const prog = programmedByBatch.get(batch.batchCode.trim().toUpperCase()) ?? {
        line1Pieces: 0,
        line1Ups: 0,
        line2Pieces: 0,
        line2Ups: 0,
        itemsCount: 0,
      };
      return { batch, metrics, prog };
    });
  }, [batches, weightMap, programmedByBatch]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedBatches.filter(({ batch }) => {
      if (exerciseFilter !== 'ALL' && String(batch.exercise) !== exerciseFilter) return false;
      if (
        q &&
        !batch.batchCode.toLowerCase().includes(q) &&
        !batch.notes.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [enrichedBatches, search, exerciseFilter]);

  const drawerEntry = useMemo(
    () => enrichedBatches.find((e) => e.batch.id === drawerBatchId) ?? null,
    [enrichedBatches, drawerBatchId],
  );

  // Live modal calculations
  const modalSalesDuration = useMemo(() => {
    if (!modalOpen) return { calendarDays: 0, workdays: 0 };
    return calculateSalesDuration(form.salesStartDate, form.salesEndDate, weightMap);
  }, [modalOpen, form.salesStartDate, form.salesEndDate, weightMap]);

  const modalLiveMetrics = useMemo<ComputedBatchMetrics | null>(() => {
    if (!modalOpen) return null;
    const synthetic: ProductionBatch = {
      id: form.id || 'preview',
      ...form,
      weeklyPieceGoal: (Number(form.line1PieceGoal) || 0) + (Number(form.line2PieceGoal) || 0),
      weeklyUpGoal: (Number(form.line1UpGoal) || 0) + (Number(form.line2UpGoal) || 0),
      tenantId: 'pcp_francobachot',
      createdBy: '',
      updatedBy: '',
    };
    return computeBatchMetrics(synthetic, weightMap);
  }, [modalOpen, form, weightMap]);

  const openCreateModal = () => {
    const suggested = suggestLineWindows(EMPTY_FORM.pcpScheduleDate, 62, 7);
    setForm({
      ...EMPTY_FORM,
      ...suggested,
    });
    setModalOpen(true);
  };

  const openEditModal = (b: ProductionBatch, metrics: ComputedBatchMetrics) => {
    setForm({
      id: b.id,
      batchCode: b.batchCode,
      exercise: b.exercise,
      salesStartDate: b.salesStartDate,
      salesEndDate: b.salesEndDate,
      pcpScheduleDate: b.pcpScheduleDate,
      collectiveVacationDays: b.collectiveVacationDays,
      weeklyPieceGoal: metrics.line1PieceGoal + metrics.line2PieceGoal,
      weeklyUpGoal: metrics.line1UpGoal + metrics.line2UpGoal,
      baseWeeklyHours: b.baseWeeklyHours,
      line1LeadDays: b.line1LeadDays,
      line2ExtraDays: b.line2ExtraDays,
      line1ExpStart: metrics.expeditionWeekLine1Start,
      line1ExpEnd: metrics.expeditionWeekLine1End,
      line1PieceGoal: metrics.line1PieceGoal,
      line1UpGoal: metrics.line1UpGoal,
      line2ExpStart: metrics.expeditionWeekLine2Start,
      line2ExpEnd: metrics.expeditionWeekLine2End,
      line2PieceGoal: metrics.line2PieceGoal,
      line2UpGoal: metrics.line2UpGoal,
      notes: b.notes,
      status: b.status,
    });
    setModalOpen(true);
  };

  const handlePcpDateChange = (nextDate: string) => {
    const suggested = suggestLineWindows(nextDate, form.line1LeadDays || 62, form.line2ExtraDays ?? 7);
    setForm((prev) => ({
      ...prev,
      pcpScheduleDate: nextDate,
      line1ExpStart: suggested.line1ExpStart,
      line1ExpEnd: suggested.line1ExpEnd,
      line2ExpStart: suggested.line2ExpStart,
      line2ExpEnd: suggested.line2ExpEnd,
    }));
  };

  const handleResetSuggestedDates = () => {
    const suggested = suggestLineWindows(
      form.pcpScheduleDate,
      form.line1LeadDays || 62,
      form.line2ExtraDays ?? 7,
    );
    setForm((prev) => ({
      ...prev,
      ...suggested,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.batchCode.trim()) return;
    setSaving(true);
    try {
      await onSaveBatch(form);
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await onSeedBatches();
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Minimal Header & Filter Bar — no KPI cards */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="mr-2">
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
              Programação de Lotes
            </h1>
          </div>

          <div className="relative w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar lote (ex: 27/0031)"
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <select
            value={exerciseFilter}
            onChange={(e) => setExerciseFilter(e.target.value)}
            aria-label="Filtrar por exercício"
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
          >
            <option value="ALL">Todos os exercícios</option>
            {exercises.map((ex) => (
              <option key={ex} value={ex}>
                Exercício {ex}
              </option>
            ))}
          </select>
        </div>

        {canManage && (
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onGoToImport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Importar Planilha
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Lote
            </button>
          </div>
        )}
      </div>

      {/* Clean 6-Column Grouped Batch Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-14 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-14 text-center space-y-3">
            <CalendarPlus className="w-8 h-8 text-slate-400 mx-auto" />
            <h3 className="text-base font-semibold text-slate-900">
              {batches.length === 0
                ? 'Nenhum lote cadastrado'
                : 'Nenhum lote corresponde aos filtros'}
            </h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              {batches.length === 0
                ? 'Cadastre seus lotes para acompanhar prazos de expedição da Linha 1 (CLASSIC/TRENDS/L\'AVENIR/URBAN) e Linha 2 (ZEALL/ENJOY).'
                : 'Altere o filtro de lote ou exercício para visualizar os registros.'}
            </p>
            {canManage && batches.length === 0 && (
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleSeed}
                  disabled={seeding}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5" />
                  {seeding ? 'Carregando...' : 'Carregar Lotes Exemplo (27/0001–27/0041)'}
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Novo Lote
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 tracking-wide">
                  <th className="py-3.5 px-5 whitespace-nowrap">Lote / Linha</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">Janela de Datas</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">Tempo Útil</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">Peças (Meta × Prog.)</th>
                  <th className="py-3.5 px-4 whitespace-nowrap">UPs 42h (Meta × Prog.)</th>
                  <th className="py-3.5 px-5 text-right whitespace-nowrap">Ações</th>
                </tr>
              </thead>

              {filtered.map(({ batch, metrics, prog }, batchIdx) => (
                <tbody
                  key={batch.id}
                  className={`group ${
                    batchIdx > 0 ? 'border-t-2 border-slate-200' : ''
                  } hover:bg-slate-50/70 transition-colors`}
                >
                  {/* ROW 1 — LINHA 1 */}
                  <tr
                    onClick={() => setDrawerBatchId(batch.id)}
                    className="cursor-pointer border-b border-slate-100"
                  >
                    <td className="py-4 px-5 align-middle whitespace-nowrap">
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {batch.batchCode}
                        </span>
                        <span className={`text-[11px] font-medium ${STATUS_TEXT[batch.status]}`}>
                          · {BATCH_STATUS_LABELS[batch.status]}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-medium text-slate-700">
                        Linha 1 · CLASSIC - TRENDS - L&apos;AVENIR - URBAN
                      </div>
                    </td>

                    <td className="py-4 px-4 align-middle whitespace-nowrap">
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        Venda {formatBRShortDate(batch.salesStartDate)} a{' '}
                        {formatBRShortDate(batch.salesEndDate)} · PCP{' '}
                        {formatBRDate(batch.pcpScheduleDate)}
                      </div>
                      <div className="mt-1 text-xs font-mono tabular-nums font-medium text-slate-900">
                        Embarque S{String(metrics.expeditionWeekLine1Num).padStart(2, '0')} ·{' '}
                        {formatBRShortDate(metrics.expeditionWeekLine1Start)} a{' '}
                        {formatBRShortDate(metrics.expeditionWeekLine1End)}
                      </div>
                    </td>

                    <td className="py-4 px-4 align-middle whitespace-nowrap font-mono tabular-nums text-xs text-slate-800">
                      <span className="font-semibold text-slate-900">
                        {formatDecimal(metrics.realWorkdaysL1, 1)} dias úteis
                      </span>{' '}
                      <span className="text-slate-400">·</span>{' '}
                      <span className="text-slate-600">{formatDecimal(metrics.realHoursL1, 1)}h</span>
                    </td>

                    <td className="py-4 px-4 align-middle">
                      <MetricProgressCell
                        programmed={prog.line1Pieces}
                        goal={metrics.line1PieceGoal}
                      />
                    </td>

                    <td className="py-4 px-4 align-middle">
                      <MetricProgressCell
                        programmed={prog.line1Ups}
                        goal={metrics.line1UpGoal}
                        isDecimal
                      />
                    </td>

                    <td
                      rowSpan={2}
                      onClick={(e) => e.stopPropagation()}
                      className="py-4 px-5 align-middle text-right whitespace-nowrap border-l border-slate-100 bg-white group-hover:bg-slate-50/70"
                    >
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setDrawerBatchId(batch.id)}
                          title="Detalhes do lote"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Detalhes</span>
                        </button>

                        {canManage && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(batch, metrics)}
                              title="Editar lote"
                              className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            {confirmDeleteId === batch.id ? (
                              <div className="inline-flex items-center gap-1 ml-1">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await onDeleteBatch(batch.id);
                                    setConfirmDeleteId(null);
                                    if (drawerBatchId === batch.id) setDrawerBatchId(null);
                                  }}
                                  className="px-2 py-1 text-[11px] font-medium text-white bg-red-700 hover:bg-red-800 rounded cursor-pointer"
                                >
                                  Excluir
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-1.5 py-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                                >
                                  Não
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(batch.id)}
                                title="Excluir lote"
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>

                  {/* ROW 2 — LINHA 2 (ZEALL - ENJOY) */}
                  <tr
                    onClick={() => setDrawerBatchId(batch.id)}
                    className="cursor-pointer bg-slate-50/40 group-hover:bg-slate-50/90"
                  >
                    <td className="py-3.5 px-5 align-middle whitespace-nowrap">
                      <div className="pl-3 flex items-center gap-2 text-xs font-medium text-blue-800">
                        <span className="text-slate-300 select-none">└</span>
                        <span>Linha 2 · ZEALL - ENJOY</span>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                      <div className="text-xs font-mono tabular-nums font-medium text-blue-800">
                        Embarque S{String(metrics.expeditionWeekLine2Num).padStart(2, '0')} ·{' '}
                        {formatBRShortDate(metrics.expeditionWeekLine2Start)} a{' '}
                        {formatBRShortDate(metrics.expeditionWeekLine2End)}
                      </div>
                    </td>

                    <td className="py-3.5 px-4 align-middle whitespace-nowrap font-mono tabular-nums text-xs text-slate-800">
                      <span className="font-semibold text-slate-900">
                        {formatDecimal(metrics.realWorkdaysL2, 1)} dias úteis
                      </span>{' '}
                      <span className="text-slate-400">·</span>{' '}
                      <span className="text-slate-600">{formatDecimal(metrics.realHoursL2, 1)}h</span>
                    </td>

                    <td className="py-3.5 px-4 align-middle">
                      <MetricProgressCell
                        programmed={prog.line2Pieces}
                        goal={metrics.line2PieceGoal}
                      />
                    </td>

                    <td className="py-3.5 px-4 align-middle">
                      <MetricProgressCell
                        programmed={prog.line2Ups}
                        goal={metrics.line2UpGoal}
                        isDecimal
                      />
                    </td>
                  </tr>
                </tbody>
              ))}
            </table>
          </div>
        )}
      </div>

      {/* Slide-Over Details Drawer */}
      {drawerEntry && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/40 transition-opacity"
            onClick={() => setDrawerBatchId(null)}
          />
          <aside className="relative z-10 w-full max-w-lg bg-white h-full border-l border-slate-200 shadow-xl flex flex-col">
            <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold font-mono text-slate-900">
                    Lote {drawerEntry.batch.batchCode}
                  </h2>
                  <span
                    className={`text-xs font-medium ${STATUS_TEXT[drawerEntry.batch.status]}`}
                  >
                    · {BATCH_STATUS_LABELS[drawerEntry.batch.status]}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Exercício {drawerEntry.batch.exercise} · Jornada {drawerEntry.batch.baseWeeklyHours}h/semana (
                  {formatDecimal((drawerEntry.batch.baseWeeklyHours || 42) / 5, 1)}h/dia)
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {canManage && (
                  <button
                    type="button"
                    onClick={() => {
                      openEditModal(drawerEntry.batch, drawerEntry.metrics);
                      setDrawerBatchId(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Editar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerBatchId(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                  aria-label="Fechar detalhes"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 text-xs">
              {/* Comercial & Férias */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-slate-900">
                  Janela Comercial, Programação &amp; Férias
                </h3>
                <div className="grid grid-cols-2 gap-y-3 gap-x-4 border-t border-slate-100 pt-3">
                  <div>
                    <div className="text-slate-500">Período de Venda</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatBRDate(drawerEntry.batch.salesStartDate)} a{' '}
                      {formatBRDate(drawerEntry.batch.salesEndDate)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Duração da Venda</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {drawerEntry.metrics.salesCalendarDays} dias corridos ·{' '}
                      {formatDecimal(drawerEntry.metrics.salesWorkdays, 1)} dias úteis
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Programação PCP (Terça)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatBRDate(drawerEntry.batch.pcpScheduleDate)} (Sem.{' '}
                      {String(drawerEntry.metrics.pcpWeekNum).padStart(2, '0')})
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Férias Coletivas Descontadas</div>
                    <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900">
                      {drawerEntry.batch.collectiveVacationDays > 0 ? (
                        <span className="text-amber-700">
                          {drawerEntry.batch.collectiveVacationDays} dias corridos
                        </span>
                      ) : (
                        '0 dias'
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Linha 1 Details */}
              <div className="pt-5 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Linha 1 · CLASSIC - TRENDS - L&apos;AVENIR - URBAN
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500">
                    Sem. {String(drawerEntry.metrics.expeditionWeekLine1Num).padStart(2, '0')}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-y-3 gap-x-4">
                  <div>
                    <div className="text-slate-500">Semana de Expedição</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatBRDate(drawerEntry.metrics.expeditionWeekLine1Start)} a{' '}
                      {formatBRDate(drawerEntry.metrics.expeditionWeekLine1End)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Tempo Útil Líquido</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatDecimal(drawerEntry.metrics.realWorkdaysL1, 1)} dias úteis ·{' '}
                      {formatDecimal(drawerEntry.metrics.realHoursL1, 1)}h
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Conta Com (Venda → Exp.)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {drawerEntry.metrics.contaComL1} dias corridos{' '}
                      <span className="text-slate-400">
                        ({drawerEntry.metrics.contaComStartL1}d do início)
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Conta Fab (PCP → Exp.)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {drawerEntry.metrics.contaFabL1} dias corridos
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Peças (Prog. / Meta)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatInt(drawerEntry.prog.line1Pieces)} /{' '}
                      {formatInt(drawerEntry.metrics.line1PieceGoal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">UPs 42h (Prog. / Meta)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatDecimal(drawerEntry.prog.line1Ups, 1)} /{' '}
                      {formatDecimal(drawerEntry.metrics.line1UpGoal, 1)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Linha 2 Details */}
              <div className="pt-5 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-blue-800">
                    Linha 2 · ZEALL - ENJOY
                  </h3>
                  <span className="font-mono text-[11px] text-blue-700">
                    Sem. {String(drawerEntry.metrics.expeditionWeekLine2Num).padStart(2, '0')}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-y-3 gap-x-4">
                  <div>
                    <div className="text-slate-500">Semana de Expedição</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatBRDate(drawerEntry.metrics.expeditionWeekLine2Start)} a{' '}
                      {formatBRDate(drawerEntry.metrics.expeditionWeekLine2End)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Tempo Útil Líquido</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {formatDecimal(drawerEntry.metrics.realWorkdaysL2, 1)} dias úteis ·{' '}
                      {formatDecimal(drawerEntry.metrics.realHoursL2, 1)}h
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Conta Com (Venda → Exp.)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {drawerEntry.metrics.contaComL2} dias corridos{' '}
                      <span className="text-slate-400">
                        ({drawerEntry.metrics.contaComStartL2}d do início)
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Conta Fab (PCP → Exp.)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {drawerEntry.metrics.contaFabL2} dias corridos
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Peças (Prog. / Meta)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatInt(drawerEntry.prog.line2Pieces)} /{' '}
                      {formatInt(drawerEntry.metrics.line2PieceGoal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">UPs 42h (Prog. / Meta)</div>
                    <div className="mt-0.5 font-mono font-medium text-slate-900 tabular-nums">
                      {formatDecimal(drawerEntry.prog.line2Ups, 1)} /{' '}
                      {formatDecimal(drawerEntry.metrics.line2UpGoal, 1)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Consolidated & Notes */}
              <div className="pt-5 border-t border-slate-200 space-y-3">
                <h3 className="text-xs font-semibold text-slate-900">Consolidado &amp; Observações</h3>
                <div className="flex items-center justify-between text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
                  <span className="font-sans text-slate-600">Total Lote (L1 + L2)</span>
                  <span className="text-slate-900 font-semibold">
                    {formatInt(drawerEntry.prog.line1Pieces + drawerEntry.prog.line2Pieces)} /{' '}
                    {formatInt(
                      drawerEntry.metrics.line1PieceGoal + drawerEntry.metrics.line2PieceGoal,
                    )}{' '}
                    pçs ·{' '}
                    {formatDecimal(drawerEntry.prog.line1Ups + drawerEntry.prog.line2Ups, 1)} /{' '}
                    {formatDecimal(
                      drawerEntry.metrics.line1UpGoal + drawerEntry.metrics.line2UpGoal,
                      1,
                    )}{' '}
                    UPs
                  </span>
                </div>
                <div>
                  <div className="text-slate-500 mb-1">Observações do Lote</div>
                  <div className="text-slate-800 leading-relaxed bg-slate-50 border border-slate-200 rounded-md p-3">
                    {drawerEntry.batch.notes || 'Nenhuma observação cadastrada para este lote.'}
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Create/Edit Batch Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full shadow-lg overflow-hidden my-8">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {form.id ? `Editar Lote ${form.batchCode}` : 'Cadastrar Novo Lote'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure venda, programação PCP, férias coletivas e metas/datas individuais por linha.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
              {/* Row 1: Identification & Vacation */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Código do Lote *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    placeholder="27/0031"
                    value={form.batchCode}
                    onChange={(e) => setForm({ ...form, batchCode: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Exercício *
                  </label>
                  <input
                    type="number"
                    required
                    min={2020}
                    max={2100}
                    value={form.exercise}
                    onChange={(e) => setForm({ ...form, exercise: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as BatchStatus })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  >
                    {(Object.keys(BATCH_STATUS_LABELS) as BatchStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {BATCH_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Férias Coletivas (dias)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={form.collectiveVacationDays}
                    onChange={(e) =>
                      setForm({ ...form, collectiveVacationDays: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Row 2: Sales Period + Live Sales Duration + PCP Tuesday */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Início da Venda *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.salesStartDate}
                      onChange={(e) => setForm({ ...form, salesStartDate: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Fim da Venda *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.salesEndDate}
                      onChange={(e) => setForm({ ...form, salesEndDate: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Programação PCP (Terça) *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.pcpScheduleDate}
                      onChange={(e) => handlePcpDateChange(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>

                {/* Live Sales Duration Feedback */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md text-xs">
                  <span className="text-slate-700">
                    Duração da venda:{' '}
                    <strong className="font-mono text-slate-900">
                      {modalSalesDuration.calendarDays} dias corridos
                    </strong>{' '}
                    (
                    <strong className="font-mono text-slate-900">
                      {formatDecimal(modalSalesDuration.workdays, 1)} dias úteis
                    </strong>
                    )
                  </span>
                  <button
                    type="button"
                    onClick={handleResetSuggestedDates}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Recalcular sugestões (+62d / +69d)
                  </button>
                </div>
              </div>

              {/* Line 1 Individual Configuration */}
              <div className="p-4 border border-slate-200 rounded-md space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900">
                    Linha 1 — CLASSIC - TRENDS - L&apos;AVENIR - URBAN
                  </div>
                  {modalLiveMetrics && (
                    <span className="text-[11px] font-mono text-slate-500">
                      {formatDecimal(modalLiveMetrics.realWorkdaysL1, 1)} dias úteis ·{' '}
                      {formatDecimal(modalLiveMetrics.realHoursL1, 1)}h · Conta Fab{' '}
                      {modalLiveMetrics.contaFabL1}d
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Expedição Início
                    </label>
                    <input
                      type="date"
                      value={form.line1ExpStart}
                      onChange={(e) => setForm({ ...form, line1ExpStart: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Expedição Fim
                    </label>
                    <input
                      type="date"
                      value={form.line1ExpEnd}
                      onChange={(e) => setForm({ ...form, line1ExpEnd: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Meta de Peças
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500000}
                      value={form.line1PieceGoal}
                      onChange={(e) =>
                        setForm({ ...form, line1PieceGoal: Number(e.target.value) })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Meta de UPs (42h)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500000}
                      step="0.5"
                      value={form.line1UpGoal}
                      onChange={(e) => setForm({ ...form, line1UpGoal: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>
              </div>

              {/* Line 2 Individual Configuration */}
              <div className="p-4 border border-blue-200 bg-blue-50/20 rounded-md space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-blue-900">
                    Linha 2 — ZEALL - ENJOY (padrão +7 dias após Linha 1)
                  </div>
                  {modalLiveMetrics && (
                    <span className="text-[11px] font-mono text-blue-700">
                      {formatDecimal(modalLiveMetrics.realWorkdaysL2, 1)} dias úteis ·{' '}
                      {formatDecimal(modalLiveMetrics.realHoursL2, 1)}h · Conta Fab{' '}
                      {modalLiveMetrics.contaFabL2}d
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Expedição Início
                    </label>
                    <input
                      type="date"
                      value={form.line2ExpStart}
                      onChange={(e) => setForm({ ...form, line2ExpStart: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Expedição Fim
                    </label>
                    <input
                      type="date"
                      value={form.line2ExpEnd}
                      onChange={(e) => setForm({ ...form, line2ExpEnd: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Meta de Peças
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500000}
                      value={form.line2PieceGoal}
                      onChange={(e) =>
                        setForm({ ...form, line2PieceGoal: Number(e.target.value) })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Meta de UPs (42h)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={500000}
                      step="0.5"
                      value={form.line2UpGoal}
                      onChange={(e) => setForm({ ...form, line2UpGoal: Number(e.target.value) })}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>
              </div>

              {/* Notes & Consolidated Totals */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Observações do Lote
                  </label>
                  <input
                    type="text"
                    maxLength={500}
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder="Ex: Semana de retorno de férias coletivas, ajustes de capacidade..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2 font-mono tabular-nums">
                  <span className="font-sans">Total consolidado do lote (L1 + L2)</span>
                  <span className="font-semibold text-slate-900">
                    {formatInt((Number(form.line1PieceGoal) || 0) + (Number(form.line2PieceGoal) || 0))}{' '}
                    peças ·{' '}
                    {formatDecimal((Number(form.line1UpGoal) || 0) + (Number(form.line2UpGoal) || 0), 1)}{' '}
                    UPs (42h/sem)
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Salvando...' : form.id ? 'Atualizar Lote' : 'Criar Lote'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
