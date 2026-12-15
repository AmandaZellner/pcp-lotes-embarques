import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CalendarPlus,
  Check,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  Link2,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BatchCategory,
  BatchItem,
  BatchSpecialDeadline,
  BatchStatus,
  FactoryCalendarException,
  PcpGoalSettings,
  ProductionBatch,
  TeamVacationRecord,
} from '../../types/pcp';
import {
  BATCH_STATUS_LABELS,
  CALENDAR_SCOPE_LABELS,
  DEFAULT_PCP_GOAL_SETTINGS,
  SPECIAL_DEADLINE_CATEGORIES,
} from '../../types/pcp';
import type { BatchFormInput, SpecialDeadlineInput } from '../../hooks/usePcpData';
import {
  buildCalendarWeightMap,
  calculateSalesDuration,
  classifyBatchByCode,
  computeBatchMetrics,
  detectSpecialDeadlineCandidate,
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  formatInt,
  formatSpecialWeekLabel,
  getActiveVacationsInRange,
  getItemMovementStatus,
  getMonthDateBounds,
  getPrimaryOrderNumber,
  getSecondaryInternalOrder,
  suggestLineWindows,
  todayISO,
  type ComputedBatchMetrics,
} from '../../utils/pcpEngine';
import {
  downloadBatchSheetPdf,
  openBatchSheetPrintWindow,
  type BatchSheetReportData,
} from '../../utils/pdfReports';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  specialDeadlines: BatchSpecialDeadline[];
  calendarExceptions: FactoryCalendarException[];
  teamVacations?: TeamVacationRecord[];
  goalSettings?: PcpGoalSettings;
  canManage: boolean;
  canEditRealized: boolean;
  loading: boolean;
  onSaveGoalSettings?: (
    partial: Partial<PcpGoalSettings>,
    options?: { applyToExistingAssistance?: boolean },
  ) => Promise<{ updatedAssistanceBatches: number }>;
  onSaveBatch: (input: BatchFormInput) => Promise<void>;
  onUpdateBatchRealized: (
    batchId: string,
    realizedPieces: number,
    realizedUps: number,
  ) => Promise<void>;
  onDeleteBatch: (id: string, batchCode?: string) => Promise<void>;
  onSeedBatches: () => Promise<void>;
  onSaveSpecialDeadline: (input: SpecialDeadlineInput) => Promise<void>;
  onBulkSaveSpecialDeadlines: (inputs: SpecialDeadlineInput[]) => Promise<void>;
  onDeleteSpecialDeadline: (id: string) => Promise<void>;
  onGoToImport: () => void;
  onOpenCalendarModal?: () => void;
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
  line2ExpStart: DEFAULT_WINDOWS.line2ExpStart,
  line2ExpEnd: DEFAULT_WINDOWS.line2ExpEnd,
  linkedMainBatchCode: '',
  notes: '',
  status: 'planejado',
};

const EMPTY_DEADLINE_FORM = {
  id: '' as string,
  pedido: '',
  specialLoadDate: '',
  specialLoadWeekLabel: '',
  category: SPECIAL_DEADLINE_CATEGORIES[0],
  productionBookPage: '',
  notes: '',
};

const STATUS_TEXT: Record<BatchStatus, string> = {
  planejado: 'text-slate-500',
  programado: 'text-blue-700',
  em_producao: 'text-amber-700',
  expedido: 'text-emerald-700',
  encerrado: 'text-slate-400',
};

const STATUS_BADGE: Record<BatchStatus, string> = {
  planejado: 'bg-slate-100 text-slate-600 border-slate-200',
  programado: 'bg-blue-50 text-blue-700 border-blue-200',
  em_producao: 'bg-amber-50 text-amber-800 border-amber-200',
  expedido: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  encerrado: 'bg-slate-100 text-slate-500 border-slate-200',
};

const CATEGORY_BADGE: Record<BatchCategory, string> = {
  regular: 'bg-slate-100 text-slate-700 border-slate-200',
  estoque: 'bg-slate-100 text-slate-700 border-slate-300',
  especial: 'bg-violet-50 text-violet-800 border-violet-200',
  terceirizados_zeall: 'bg-sky-50 text-sky-800 border-sky-200',
  assistencia: 'bg-teal-50 text-teal-800 border-teal-200',
};

interface CompactMetricBarProps {
  programmed: number;
  goal: number;
  unitLabel: string;
  barVariant: 'pieces' | 'ups';
  tooltipBelow?: boolean;
  tooltipLines: Array<{ label: string; value: string; highlight?: boolean }>;
}

function CompactMetricBar({
  programmed,
  goal,
  unitLabel,
  barVariant,
  tooltipBelow = false,
  tooltipLines,
}: CompactMetricBarProps) {
  const pct = goal > 0 ? Math.round((programmed / goal) * 100) : 0;
  const clampedWidth = Math.min(100, Math.max(0, goal > 0 ? (programmed / goal) * 100 : 0));

  let barColor = 'bg-blue-600';
  let pctColor = 'text-slate-500';

  if (barVariant === 'ups') {
    if (goal <= 0) {
      barColor = 'bg-slate-300';
      pctColor = 'text-slate-400';
    } else if (pct > 115) {
      barColor = 'bg-red-600';
      pctColor = 'text-red-700 font-semibold';
    } else if (pct > 100) {
      barColor = 'bg-amber-500';
      pctColor = 'text-amber-700 font-semibold';
    } else {
      barColor = 'bg-emerald-600';
      pctColor = 'text-emerald-700 font-medium';
    }
  } else {
    if (goal <= 0) {
      barColor = 'bg-slate-300';
      pctColor = 'text-slate-400';
    } else if (pct > 100) {
      barColor = 'bg-amber-500';
      pctColor = 'text-amber-700 font-semibold';
    } else if (pct >= 85) {
      barColor = 'bg-emerald-600';
      pctColor = 'text-emerald-700 font-medium';
    } else {
      barColor = 'bg-blue-600';
      pctColor = 'text-slate-500';
    }
  }

  return (
    <div className="group/tip relative py-0.5">
      <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums text-xs leading-tight">
        <span className="text-slate-900 font-semibold whitespace-nowrap">
          {formatInt(Math.round(programmed))}{' '}
          <span className="text-slate-400 font-normal">
            / {formatInt(Math.round(goal))} {unitLabel}
          </span>
        </span>
        <span className={`text-[11px] whitespace-nowrap ${pctColor}`}>({pct}%)</span>
      </div>

      <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-sm overflow-hidden">
        <div
          className={`h-full rounded-sm transition-all ${barColor}`}
          style={{ width: `${clampedWidth}%` }}
        />
      </div>

      {/* Hover Tooltip with secondary details */}
      <div
        role="tooltip"
        className={`pointer-events-none opacity-0 group-hover/tip:opacity-100 transition-opacity duration-150 absolute left-0 z-30 w-60 rounded-md bg-slate-900 text-slate-100 shadow-lg border border-slate-700/80 px-3 py-2 text-[11px] ${
          tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2'
        }`}
      >
        <div className="space-y-1">
          {tooltipLines.map((line) => (
            <div
              key={line.label}
              className="flex items-center justify-between gap-3 font-mono tabular-nums"
            >
              <span className="text-slate-400 font-sans">{line.label}</span>
              <span className={line.highlight ? 'text-white font-semibold' : 'text-slate-200'}>
                {line.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function BatchScheduleModule({
  batches,
  batchItems,
  specialDeadlines,
  calendarExceptions,
  teamVacations,
  goalSettings = DEFAULT_PCP_GOAL_SETTINGS,
  canManage,
  canEditRealized,
  loading,
  onSaveGoalSettings,
  onSaveBatch,
  onUpdateBatchRealized,
  onDeleteBatch,
  onSeedBatches,
  onSaveSpecialDeadline,
  onBulkSaveSpecialDeadlines,
  onDeleteSpecialDeadline,
  onGoToImport,
  onOpenCalendarModal,
}: Props) {
  const [search, setSearch] = useState('');
  const [exerciseFilter, setExerciseFilter] = useState<string>('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<BatchFormInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [deleteModalBatchId, setDeleteModalBatchId] = useState<string | null>(null);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [drawerBatchId, setDrawerBatchId] = useState<string | null>(null);

  // Realizado editing state inside Drawer
  const [editingRealized, setEditingRealized] = useState(false);
  const [realizedPiecesInput, setRealizedPiecesInput] = useState<number>(0);
  const [realizedUpsInput, setRealizedUpsInput] = useState<number>(0);
  const [savingRealized, setSavingRealized] = useState(false);

  // Special deadlines form inside Drawer
  const [deadlineFormOpen, setDeadlineFormOpen] = useState(false);
  const [deadlineForm, setDeadlineForm] = useState(EMPTY_DEADLINE_FORM);
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [importingDetected, setImportingDetected] = useState(false);

  // Print sheet modal
  const [printBatchId, setPrintBatchId] = useState<string | null>(null);
  const [printFeedback, setPrintFeedback] = useState<string | null>(null);

  useEffect(() => {
    setPrintFeedback(null);
  }, [printBatchId]);

  // Close Print Preview (or Drawer) with ESC key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (printBatchId) {
        e.preventDefault();
        setPrintBatchId(null);
      } else if (deleteModalBatchId) {
        e.preventDefault();
        setDeleteModalBatchId(null);
      } else if (modalOpen) {
        e.preventDefault();
        setModalOpen(false);
      } else if (drawerBatchId) {
        e.preventDefault();
        setDrawerBatchId(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [printBatchId, deleteModalBatchId, modalOpen, drawerBatchId]);

  const weightMap = useMemo(
    () => buildCalendarWeightMap(calendarExceptions, { teamVacations }),
    [calendarExceptions, teamVacations],
  );

  const currentMonthVacationAlert = useMemo(() => {
    const today = todayISO();
    const [yStr, mStr] = today.split('-');
    const y = Number(yStr) || 2026;
    const mIdx = (Number(mStr) || 1) - 1;
    const bounds = getMonthDateBounds(y, mIdx);
    const summary = getActiveVacationsInRange(
      bounds.startISO,
      bounds.endISO,
      teamVacations || [],
      calendarExceptions,
    );
    return {
      monthLabel: `${mStr}/${yStr}`,
      summary,
    };
  }, [teamVacations, calendarExceptions]);

  const batchByCode = useMemo(() => {
    const map = new Map<string, { batch: ProductionBatch; metrics: ComputedBatchMetrics }>();
    for (const b of batches) {
      map.set(b.batchCode.trim().toUpperCase(), {
        batch: b,
        metrics: computeBatchMetrics(b, weightMap),
      });
    }
    return map;
  }, [batches, weightMap]);

  // Index batchItems by batch+orderKey and global orderKey so special deadlines display technical product specs
  const itemLookup = useMemo(() => {
    const byBatchAndKey = new Map<string, BatchItem[]>();
    const byKey = new Map<string, BatchItem[]>();
    const orderTokensByBatch = new Map<string, string>();

    const pushUnique = (map: Map<string, BatchItem[]>, key: string, item: BatchItem) => {
      const list = map.get(key) ?? [];
      if (!list.some((existing) => existing.id === item.id)) {
        list.push(item);
        map.set(key, list);
      }
    };

    for (const item of batchItems) {
      const batchKey = item.lote.trim().toUpperCase();
      const repKey = item.pedidoClienteRep.trim().toUpperCase();
      const intKey = item.pedido.trim().toUpperCase();

      if (repKey) {
        pushUnique(byBatchAndKey, `${batchKey}__${repKey}`, item);
        pushUnique(byKey, repKey, item);
      }
      if (intKey) {
        pushUnique(byBatchAndKey, `${batchKey}__${intKey}`, item);
        pushUnique(byKey, intKey, item);
      }

      if (repKey || intKey) {
        const prev = orderTokensByBatch.get(batchKey) ?? '';
        orderTokensByBatch.set(batchKey, `${prev} ${repKey} ${intKey}`.trim());
      }
    }

    const resolveForDeadline = (sd: BatchSpecialDeadline): BatchItem[] => {
      const batchKey = sd.batchCode.trim().toUpperCase();
      const orderKey = sd.pedido.trim().toUpperCase();
      if (!orderKey) return [];
      const exact = byBatchAndKey.get(`${batchKey}__${orderKey}`);
      if (exact && exact.length > 0) return exact;
      return byKey.get(orderKey) ?? [];
    };

    return { resolveForDeadline, orderTokensByBatch };
  }, [batchItems]);

  const programmedByBatch = useMemo(() => {
    const map = new Map<
      string,
      {
        line1Pieces: number;
        line1Ups: number;
        line2Pieces: number;
        line2Ups: number;
        totalPieces: number;
        totalUps: number;
        itemsCount: number;
        cancelledCount: number;
      }
    >();
    for (const item of batchItems) {
      const key = item.lote.trim().toUpperCase();
      const curr = map.get(key) ?? {
        line1Pieces: 0,
        line1Ups: 0,
        line2Pieces: 0,
        line2Ups: 0,
        totalPieces: 0,
        totalUps: 0,
        itemsCount: 0,
        cancelledCount: 0,
      };
      if (getItemMovementStatus(item).isCancelled) {
        curr.cancelledCount += 1;
        map.set(key, curr);
        continue;
      }
      curr.itemsCount += 1;
      curr.totalPieces += item.quantidade;
      curr.totalUps += item.upTotal;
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

  const savedDeadlinesByBatch = useMemo(() => {
    const map = new Map<string, BatchSpecialDeadline[]>();
    for (const sd of specialDeadlines) {
      const key = sd.batchCode.trim().toUpperCase();
      const list = map.get(key) ?? [];
      list.push(sd);
      map.set(key, list);
    }
    return map;
  }, [specialDeadlines]);

  // Auto-detect special deadline candidates from imported batch_items (using PEDIDO CLIENTE/REP as primary number)
  const detectedCandidatesByBatch = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        pedido: string;
        suggestedDate: string;
        suggestedCategory: string;
        observacoes: string;
        productLine: BatchItem['productLine'];
      }>
    >();

    const seenByBatch = new Map<string, Set<string>>();

    for (const item of batchItems) {
      const primaryOrder = getPrimaryOrderNumber(item);
      if (!primaryOrder) continue;
      const batchKey = item.lote.trim().toUpperCase();
      const saved = savedDeadlinesByBatch.get(batchKey) ?? [];
      const savedPedidos = new Set(saved.map((d) => d.pedido.trim().toUpperCase()));
      const primaryKey = primaryOrder.toUpperCase();
      const internalKey = item.pedido.trim().toUpperCase();
      if (savedPedidos.has(primaryKey) || (internalKey && savedPedidos.has(internalKey))) continue;

      const detection = detectSpecialDeadlineCandidate(item, batchByCode);
      if (!detection.isCandidate) continue;

      let seen = seenByBatch.get(batchKey);
      if (!seen) {
        seen = new Set<string>();
        seenByBatch.set(batchKey, seen);
      }
      if (seen.has(primaryKey)) continue;
      seen.add(primaryKey);

      const list = map.get(batchKey) ?? [];
      list.push({
        pedido: primaryOrder,
        suggestedDate: detection.suggestedDate,
        suggestedCategory: detection.suggestedCategory,
        observacoes: item.observacoes,
        productLine: item.productLine,
      });
      map.set(batchKey, list);
    }

    return map;
  }, [batchItems, batchByCode, savedDeadlinesByBatch]);

  const exercises = useMemo(() => {
    const set = new Set(batches.map((b) => String(b.exercise)));
    return Array.from(set).sort();
  }, [batches]);

  const mainFinal1Batches = useMemo(() => {
    return batches
      .filter((b) => classifyBatchByCode(b.batchCode).isMainBatch)
      .sort((a, b) => a.batchCode.localeCompare(b.batchCode));
  }, [batches]);

  const enrichedBatches = useMemo(() => {
    const emptyProg = () => ({
      line1Pieces: 0,
      line1Ups: 0,
      line2Pieces: 0,
      line2Ups: 0,
      totalPieces: 0,
      totalUps: 0,
      itemsCount: 0,
      cancelledCount: 0,
    });

    const baseList = batches.map((batch) => {
      const key = batch.batchCode.trim().toUpperCase();
      const metrics = batchByCode.get(key)?.metrics ?? computeBatchMetrics(batch, weightMap);
      const prog = programmedByBatch.get(key) ?? emptyProg();
      const savedSpecials = savedDeadlinesByBatch.get(key) ?? [];
      const detectedSpecials = detectedCandidatesByBatch.get(key) ?? [];
      return { batch, metrics, prog, savedSpecials, detectedSpecials };
    });

    // Map Final 4 (Especial) and Final 6 (Terc. Zeall) batches grouped into a Final 1 parent batch
    const childrenByParentKey = new Map<
      string,
      Array<{
        batch: ProductionBatch;
        metrics: ComputedBatchMetrics;
        prog: ReturnType<typeof emptyProg>;
      }>
    >();

    for (const entry of baseList) {
      const targetMain = (entry.batch.linkedMainBatchCode || '').trim().toUpperCase();
      if (!targetMain || !entry.metrics.canLinkToMainBatch) continue;
      if (targetMain === entry.batch.batchCode.trim().toUpperCase()) continue;
      const list = childrenByParentKey.get(targetMain) ?? [];
      list.push({ batch: entry.batch, metrics: entry.metrics, prog: entry.prog });
      childrenByParentKey.set(targetMain, list);
    }

    return baseList.map((entry) => {
      const key = entry.batch.batchCode.trim().toUpperCase();
      const linkedChildren = entry.metrics.isMainBatch
        ? childrenByParentKey.get(key) ?? []
        : [];
      const consolidatedProg = linkedChildren.reduce(
        (acc, child) => ({
          line1Pieces: acc.line1Pieces + child.prog.line1Pieces,
          line1Ups: acc.line1Ups + child.prog.line1Ups,
          line2Pieces: acc.line2Pieces + child.prog.line2Pieces,
          line2Ups: acc.line2Ups + child.prog.line2Ups,
          totalPieces: acc.totalPieces + child.prog.totalPieces,
          totalUps: acc.totalUps + child.prog.totalUps,
          itemsCount: acc.itemsCount + child.prog.itemsCount,
          cancelledCount: acc.cancelledCount + child.prog.cancelledCount,
        }),
        { ...entry.prog },
      );

      return {
        ...entry,
        linkedChildren,
        consolidatedProg,
      };
    });
  }, [batches, batchByCode, weightMap, programmedByBatch, savedDeadlinesByBatch, detectedCandidatesByBatch]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedBatches.filter(({ batch, metrics, savedSpecials }) => {
      if (exerciseFilter !== 'ALL' && String(batch.exercise) !== exerciseFilter) return false;
      if (q) {
        const batchKey = batch.batchCode.trim().toUpperCase();
        const itemOrderTokens = (itemLookup.orderTokensByBatch.get(batchKey) ?? '').toLowerCase();
        const specialOrders = savedSpecials.map((s) => s.pedido).join(' ').toLowerCase();
        const matches =
          batch.batchCode.toLowerCase().includes(q) ||
          batch.notes.toLowerCase().includes(q) ||
          (batch.linkedMainBatchCode || '').toLowerCase().includes(q) ||
          metrics.batchCategoryLabel.toLowerCase().includes(q) ||
          itemOrderTokens.includes(q) ||
          specialOrders.includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [enrichedBatches, search, exerciseFilter, itemLookup]);

  const drawerEntry = useMemo(
    () => enrichedBatches.find((e) => e.batch.id === drawerBatchId) ?? null,
    [enrichedBatches, drawerBatchId],
  );

  const printEntry = useMemo(
    () => enrichedBatches.find((e) => e.batch.id === printBatchId) ?? null,
    [enrichedBatches, printBatchId],
  );

  const deleteEntry = useMemo(
    () => enrichedBatches.find((e) => e.batch.id === deleteModalBatchId) ?? null,
    [enrichedBatches, deleteModalBatchId],
  );

  const handleConfirmDeleteBatch = async () => {
    if (!deleteEntry) return;
    setDeletingBatch(true);
    try {
      const targetId = deleteEntry.batch.id;
      const targetCode = deleteEntry.batch.batchCode;
      await onDeleteBatch(targetId, targetCode);
      setDeleteModalBatchId(null);
      if (drawerBatchId === targetId) setDrawerBatchId(null);
      if (printBatchId === targetId) setPrintBatchId(null);
    } finally {
      setDeletingBatch(false);
    }
  };

  const openDrawer = (batch: ProductionBatch) => {
    setDrawerBatchId(batch.id);
    setEditingRealized(false);
    setRealizedPiecesInput(batch.realizedPieces ?? 0);
    setRealizedUpsInput(batch.realizedUps ?? 0);
    setDeadlineFormOpen(false);
    setDeadlineForm(EMPTY_DEADLINE_FORM);
  };

  const modalSalesDuration = useMemo(() => {
    if (!modalOpen) return { calendarDays: 0, workdays: 0 };
    return calculateSalesDuration(form.salesStartDate, form.salesEndDate, weightMap);
  }, [modalOpen, form.salesStartDate, form.salesEndDate, weightMap]);

  const modalLiveMetrics = useMemo<ComputedBatchMetrics | null>(() => {
    if (!modalOpen) return null;
    const synthetic: ProductionBatch = {
      id: form.id || 'preview',
      ...form,
      tenantId: 'pcp_francobachot',
      createdBy: '',
      updatedBy: '',
    };
    return computeBatchMetrics(synthetic, weightMap);
  }, [modalOpen, form, weightMap]);

  const modalClass = classifyBatchByCode(form.batchCode);
  const isModalUnified = !modalClass.splitsByLine;

  const openCreateModal = () => {
    const suggested = suggestLineWindows(EMPTY_FORM.pcpScheduleDate, 62, 7);
    setForm({
      ...EMPTY_FORM,
      weeklyPieceGoal: goalSettings.regularPieceGoal,
      weeklyUpGoal: goalSettings.regularUpGoal,
      linkedMainBatchCode: '',
      ...suggested,
    });
    setModalOpen(true);
  };

  const openEditModal = (b: ProductionBatch, metrics: ComputedBatchMetrics) => {
    const cls = classifyBatchByCode(b.batchCode);
    const unified = !cls.splitsByLine;
    setForm({
      id: b.id,
      batchCode: b.batchCode,
      exercise: b.exercise,
      salesStartDate: b.salesStartDate,
      salesEndDate: b.salesEndDate,
      pcpScheduleDate: b.pcpScheduleDate,
      collectiveVacationDays: b.collectiveVacationDays,
      weeklyPieceGoal: cls.appliesGoal ? b.weeklyPieceGoal : 0,
      weeklyUpGoal: cls.appliesGoal ? b.weeklyUpGoal : 0,
      baseWeeklyHours: b.baseWeeklyHours,
      line1LeadDays: b.line1LeadDays,
      line2ExtraDays: unified ? 0 : b.line2ExtraDays,
      line1ExpStart: metrics.expeditionWeekLine1Start,
      line1ExpEnd: metrics.expeditionWeekLine1End,
      line2ExpStart: unified ? metrics.expeditionWeekLine1Start : metrics.expeditionWeekLine2Start,
      line2ExpEnd: unified ? metrics.expeditionWeekLine1End : metrics.expeditionWeekLine2End,
      linkedMainBatchCode: cls.canLinkToMainBatch ? b.linkedMainBatchCode || '' : '',
      notes: b.notes,
      status: b.status,
    });
    setModalOpen(true);
  };

  const handleBatchCodeChange = (nextCode: string) => {
    setForm((prev) => {
      const prevCls = classifyBatchByCode(prev.batchCode);
      const nextCls = classifyBatchByCode(nextCode);

      if (
        prevCls.appliesGoal === nextCls.appliesGoal &&
        prevCls.splitsByLine === nextCls.splitsByLine &&
        prevCls.canLinkToMainBatch === nextCls.canLinkToMainBatch
      ) {
        return { ...prev, batchCode: nextCode };
      }

      const nextLinked = nextCls.canLinkToMainBatch ? prev.linkedMainBatchCode || '' : '';

      if (!nextCls.splitsByLine) {
        // Final 3 (Estoque) or Final 9 (Assistência): sem meta + janela única
        return {
          ...prev,
          batchCode: nextCode,
          weeklyPieceGoal: 0,
          weeklyUpGoal: 0,
          line2ExtraDays: 0,
          line2ExpStart: prev.line1ExpStart,
          line2ExpEnd: prev.line1ExpEnd,
          linkedMainBatchCode: '',
        };
      }

      const suggested = suggestLineWindows(prev.pcpScheduleDate, prev.line1LeadDays || 62, 7);
      const restorePieceGoal =
        !prevCls.appliesGoal && prev.weeklyPieceGoal === 0
          ? goalSettings.regularPieceGoal
          : prev.weeklyPieceGoal;
      const restoreUpGoal =
        !prevCls.appliesGoal && prev.weeklyUpGoal === 0
          ? goalSettings.regularUpGoal
          : prev.weeklyUpGoal;

      return {
        ...prev,
        batchCode: nextCode,
        weeklyPieceGoal: restorePieceGoal,
        weeklyUpGoal: restoreUpGoal,
        line2ExtraDays: 7,
        line2ExpStart: suggested.line2ExpStart,
        line2ExpEnd: suggested.line2ExpEnd,
        linkedMainBatchCode: nextLinked,
      };
    });
  };

  const handlePcpDateChange = (nextDate: string) => {
    const unified = !classifyBatchByCode(form.batchCode).splitsByLine;
    const suggested = suggestLineWindows(
      nextDate,
      form.line1LeadDays || 62,
      unified ? 0 : (form.line2ExtraDays ?? 7),
    );
    setForm((prev) => ({
      ...prev,
      pcpScheduleDate: nextDate,
      line1ExpStart: suggested.line1ExpStart,
      line1ExpEnd: suggested.line1ExpEnd,
      line2ExpStart: unified ? suggested.line1ExpStart : suggested.line2ExpStart,
      line2ExpEnd: unified ? suggested.line1ExpEnd : suggested.line2ExpEnd,
    }));
  };

  const handleResetSuggestedDates = () => {
    const unified = !classifyBatchByCode(form.batchCode).splitsByLine;
    const suggested = suggestLineWindows(
      form.pcpScheduleDate,
      form.line1LeadDays || 62,
      unified ? 0 : (form.line2ExtraDays ?? 7),
    );
    setForm((prev) => ({
      ...prev,
      line1ExpStart: suggested.line1ExpStart,
      line1ExpEnd: suggested.line1ExpEnd,
      line2ExpStart: unified ? suggested.line1ExpStart : suggested.line2ExpStart,
      line2ExpEnd: unified ? suggested.line1ExpEnd : suggested.line2ExpEnd,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.batchCode.trim()) return;
    setSaving(true);
    try {
      const cls = classifyBatchByCode(form.batchCode);
      const unified = !cls.splitsByLine;
      await onSaveBatch({
        ...form,
        weeklyPieceGoal: cls.appliesGoal ? form.weeklyPieceGoal : 0,
        weeklyUpGoal: cls.appliesGoal ? form.weeklyUpGoal : 0,
        line2ExtraDays: unified ? 0 : form.line2ExtraDays,
        line2ExpStart: unified ? form.line1ExpStart : form.line2ExpStart,
        line2ExpEnd: unified ? form.line1ExpEnd : form.line2ExpEnd,
        linkedMainBatchCode: cls.canLinkToMainBatch ? form.linkedMainBatchCode || '' : '',
      });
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

  const handleSaveRealized = async () => {
    if (!drawerEntry) return;
    setSavingRealized(true);
    try {
      await onUpdateBatchRealized(
        drawerEntry.batch.id,
        realizedPiecesInput,
        realizedUpsInput,
      );
      setEditingRealized(false);
    } finally {
      setSavingRealized(false);
    }
  };

  const openNewDeadlineForm = (defaultDate: string) => {
    setDeadlineForm({
      id: '',
      pedido: '',
      specialLoadDate: defaultDate,
      specialLoadWeekLabel: formatSpecialWeekLabel(defaultDate),
      category: SPECIAL_DEADLINE_CATEGORIES[0],
      productionBookPage: '',
      notes: '',
    });
    setDeadlineFormOpen(true);
  };

  const openEditDeadlineForm = (sd: BatchSpecialDeadline) => {
    setDeadlineForm({
      id: sd.id,
      pedido: sd.pedido,
      specialLoadDate: sd.specialLoadDate,
      specialLoadWeekLabel: sd.specialLoadWeekLabel,
      category: sd.category,
      productionBookPage: sd.productionBookPage,
      notes: sd.notes,
    });
    setDeadlineFormOpen(true);
  };

  const handleSaveDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawerEntry || !deadlineForm.pedido.trim() || !deadlineForm.specialLoadDate) return;
    setSavingDeadline(true);
    try {
      await onSaveSpecialDeadline({
        id: deadlineForm.id || undefined,
        batchCode: drawerEntry.batch.batchCode,
        pedido: deadlineForm.pedido,
        specialLoadDate: deadlineForm.specialLoadDate,
        specialLoadWeekLabel:
          deadlineForm.specialLoadWeekLabel.trim() ||
          formatSpecialWeekLabel(deadlineForm.specialLoadDate),
        category: deadlineForm.category.trim() || 'EMBARQUE ANTECIPADO',
        productionBookPage: deadlineForm.productionBookPage.trim(),
        source: 'manual',
        notes: deadlineForm.notes.trim(),
      });
      setDeadlineFormOpen(false);
      setDeadlineForm(EMPTY_DEADLINE_FORM);
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleImportDetectedDeadlines = async () => {
    if (!drawerEntry || drawerEntry.detectedSpecials.length === 0) return;
    setImportingDetected(true);
    try {
      await onBulkSaveSpecialDeadlines(
        drawerEntry.detectedSpecials.map((c) => ({
          batchCode: drawerEntry.batch.batchCode,
          pedido: c.pedido,
          specialLoadDate: c.suggestedDate,
          specialLoadWeekLabel: formatSpecialWeekLabel(c.suggestedDate),
          category: c.suggestedCategory,
          productionBookPage: '',
          source: 'planilha',
          notes: c.observacoes.slice(0, 280),
        })),
      );
    } finally {
      setImportingDetected(false);
    }
  };

  const buildBatchSheetReportData = (): BatchSheetReportData | null => {
    if (!printEntry) return null;
    const isUnified = !printEntry.metrics.splitsByLine;
    const appliesGoal = printEntry.metrics.appliesGoal;
    const displayProg = printEntry.consolidatedProg;
    const linkedSummary =
      printEntry.linkedChildren.length > 0
        ? `Consolidado com lotes agrupados: ${printEntry.linkedChildren
            .map((c) => `${c.batch.batchCode} (${c.metrics.batchCategoryShortLabel})`)
            .join(', ')}`
        : printEntry.batch.linkedMainBatchCode
          ? `Agrupado ao Lote Principal ${printEntry.batch.linkedMainBatchCode}`
          : '';
    return {
      batchCode: printEntry.batch.batchCode,
      exercise: printEntry.batch.exercise,
      isAssistance: printEntry.metrics.isAssistance,
      unifiedWindow: isUnified,
      appliesGoal,
      categoryLabel: printEntry.metrics.batchCategoryLabel,
      noGoalLabel: printEntry.metrics.noGoalLabel,
      linkedSummary,
      pcpScheduleDate: formatBRDate(printEntry.batch.pcpScheduleDate),
      issuedDate: formatBRDate(todayISO()),
      line1Week: `Semana ${String(printEntry.metrics.expeditionWeekLine1Num).padStart(2, '0')} · ${formatBRDate(
        printEntry.metrics.expeditionWeekLine1Start,
      )} a ${formatBRDate(printEntry.metrics.expeditionWeekLine1End)}`,
      line2Week: `Semana ${String(printEntry.metrics.expeditionWeekLine2Num).padStart(2, '0')} · ${formatBRDate(
        printEntry.metrics.expeditionWeekLine2Start,
      )} a ${formatBRDate(printEntry.metrics.expeditionWeekLine2End)}`,
      goalLabel: appliesGoal
        ? `${formatInt(printEntry.batch.weeklyPieceGoal)} pçs · ${formatDecimal(
            printEntry.batch.weeklyUpGoal,
            1,
          )} UPs`
        : printEntry.metrics.noGoalLabel || 'Sem meta',
      progLabel: `${formatInt(displayProg.totalPieces)} pçs · ${formatDecimal(
        displayProg.totalUps,
        1,
      )} UPs`,
      workTimeLabel: `${isUnified ? '' : 'L1 '}${formatDecimal(
        printEntry.metrics.realWorkdaysL1,
        1,
      )} DU (${formatDecimal(printEntry.metrics.realHoursL1, 1)}h)`,
      notes: printEntry.batch.notes || '',
      specials: printEntry.savedSpecials.map((sd) => {
        const linkedItems = itemLookup.resolveForDeadline(sd);
        const displayOrder =
          linkedItems.length > 0 ? getPrimaryOrderNumber(linkedItems[0]) : sd.pedido;
        const internalOrder =
          linkedItems.length > 0 ? getSecondaryInternalOrder(linkedItems[0]) : '';
        return {
          pedido: displayOrder,
          internalPedido: internalOrder,
          loadWeekLabel: sd.specialLoadWeekLabel || formatSpecialWeekLabel(sd.specialLoadDate),
          loadDate: formatBRDate(sd.specialLoadDate),
          specs: linkedItems.map((it) => ({
            title: it.descricao || it.produto,
            qtyLabel: `${formatInt(it.quantidade)} pçs`,
            pintura: it.descricaoPintura || '',
            opcionais: it.opcionais || '',
          })),
          fallbackNote: sd.notes || '',
          category: sd.category || '',
          page: sd.productionBookPage || '—',
        };
      }),
    };
  };

  const handleOpenBatchPrintWindow = () => {
    const report = buildBatchSheetReportData();
    if (!report) return;
    const { opened } = openBatchSheetPrintWindow(report);
    if (opened) {
      setPrintFeedback(null);
    } else {
      downloadBatchSheetPdf(report);
      setPrintFeedback(
        'A janela de impressão foi bloqueada pelo navegador — iniciamos o download direto do PDF automaticamente.',
      );
    }
  };

  const handleDownloadBatchPdf = () => {
    const report = buildBatchSheetReportData();
    if (!report) return;
    downloadBatchSheetPdf(report);
    setPrintFeedback('Arquivo PDF gerado e enviado para download.');
  };

  return (
    <div className="space-y-3">
      {/* Compact Single-Row Header, Search & Actions */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="flex items-baseline gap-2 mr-1">
            <h1 className="text-lg font-semibold text-slate-900 tracking-tight whitespace-nowrap">
              Programação de Lotes
            </h1>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {filtered.length} {filtered.length === 1 ? 'lote' : 'lotes'}
            </span>
          </div>

          <div className="relative w-60 sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar lote ou pedido..."
              className="w-full h-8 pl-8 pr-3 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600 focus:ring-1 focus:ring-blue-600"
            />
          </div>

          {exercises.length > 1 && (
            <select
              value={exerciseFilter}
              onChange={(e) => setExerciseFilter(e.target.value)}
              aria-label="Filtrar por exercício"
              className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">Todos exerc.</option>
              {exercises.map((ex) => (
                <option key={ex} value={ex}>
                  Exerc. {ex}
                </option>
              ))}
            </select>
          )}
        </div>

        {canManage && (
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={onGoToImport}
              className="inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-slate-500" />
              Importar Planilha
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Lote
            </button>
          </div>
        )}
      </div>

      {/* Reduced Capacity / Team Vacations Alert Strip (visible whenever vacations are active in the current month) */}
      {(currentMonthVacationAlert.summary.individualCount > 0 ||
        currentMonthVacationAlert.summary.collectiveOrSectorCount > 0) && (
        <div className="no-print bg-amber-50/70 border border-amber-200 rounded-md px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            {currentMonthVacationAlert.summary.individualCount > 0 ? (
              <span
                className="font-medium text-amber-950"
                title={currentMonthVacationAlert.summary.overlapping
                  .map(
                    (v) =>
                      `${v.employeeName} (${CALENDAR_SCOPE_LABELS[v.sector]} · ${formatBRShortDate(v.startDate)}–${formatBRShortDate(v.endDate)})`,
                  )
                  .join(' | ')}
              >
                Capacidade reduzida ({currentMonthVacationAlert.monthLabel}):{' '}
                <strong>{currentMonthVacationAlert.summary.reducedCapacityHeadline}</strong>
              </span>
            ) : (
              <span
                className="font-medium text-amber-950"
                title={currentMonthVacationAlert.summary.overlapping
                  .map(
                    (v) =>
                      `${v.employeeName} (${CALENDAR_SCOPE_LABELS[v.sector]} · ${formatBRShortDate(v.startDate)}–${formatBRShortDate(v.endDate)})`,
                  )
                  .join(' | ')}
              >
                Férias coletivas / setor em {currentMonthVacationAlert.monthLabel}:{' '}
                <strong>
                  {currentMonthVacationAlert.summary.overlapping
                    .slice(0, 2)
                    .map(
                      (v) =>
                        `${v.employeeName} (${formatBRShortDate(v.startDate)}–${formatBRShortDate(v.endDate)})`,
                    )
                    .join(' · ')}
                </strong>
              </span>
            )}
          </div>

          {onOpenCalendarModal && (
            <button
              type="button"
              onClick={onOpenCalendarModal}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-900 hover:text-amber-950 underline underline-offset-2 cursor-pointer whitespace-nowrap"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              {canManage ? 'Gerenciar Calendário & Férias' : 'Ver Calendário & Férias'}
            </button>
          )}
        </div>
      )}

      {/* Clean Single-Row 5-Column Compact Batch List */}
      <div className="no-print">
        {loading ? (
          <div className="space-y-1.5">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="h-[58px] bg-white border border-slate-200 rounded-md animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-14 text-center space-y-3">
            <CalendarPlus className="w-8 h-8 text-slate-400 mx-auto" />
            <h3 className="text-base font-semibold text-slate-900">
              {batches.length === 0
                ? 'Nenhum lote cadastrado'
                : 'Nenhum lote corresponde aos filtros'}
            </h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              {batches.length === 0
                ? 'Cadastre seus lotes para acompanhar prazos de expedição na escala 5x2 de 42h.'
                : 'Altere o termo de busca ou o exercício para visualizar os lotes.'}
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
          <div className="space-y-1.5">
            {/* Desktop Column Header Strip */}
            <div className="hidden lg:grid lg:grid-cols-[minmax(220px,1.3fr)_minmax(210px,1.2fr)_minmax(190px,1fr)_minmax(195px,1fr)_124px] items-center gap-4 px-4 py-1.5 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              <span>Lote &amp; Status</span>
              <span>Janela de Embarque</span>
              <span>Peças (Meta)</span>
              <span>Carga UPs (42h)</span>
              <span className="text-right">Ações</span>
            </div>

            {filtered.map(
              (
                {
                  batch,
                  metrics,
                  prog,
                  consolidatedProg,
                  linkedChildren,
                  savedSpecials,
                  detectedSpecials,
                },
                batchIdx,
              ) => {
                const appliesGoal = metrics.appliesGoal;
                const splitsByLine = metrics.splitsByLine;
                const totalSpecialAlerts = savedSpecials.length + detectedSpecials.length;
                const realizedPieces = batch.realizedPieces ?? 0;
                const realizedUps = batch.realizedUps ?? 0;
                const remainingPieces = Math.max(0, batch.weeklyPieceGoal - realizedPieces);
                const tooltipBelow = batchIdx < 2;
                const showCategoryBadge = metrics.batchCategory !== 'regular';
                const linkedMain = (batch.linkedMainBatchCode || '').trim();
                const hasLinkedChildren = linkedChildren.length > 0;
                const activeProg = hasLinkedChildren ? consolidatedProg : prog;

                const piecesTooltipLines = [
                  ...(hasLinkedChildren
                    ? [
                        {
                          label: `Próprio (${batch.batchCode})`,
                          value: `${formatInt(prog.totalPieces)} pçs`,
                          highlight: true,
                        },
                        ...linkedChildren.map((c) => ({
                          label: `+ ${c.batch.batchCode} (${c.metrics.batchCategoryShortLabel})`,
                          value: `${formatInt(c.prog.totalPieces)} pçs`,
                        })),
                      ]
                    : []),
                  {
                    label: 'Realizado',
                    value: `${formatInt(realizedPieces)} pçs`,
                    highlight: !hasLinkedChildren,
                  },
                  {
                    label:
                      remainingPieces === 0 && batch.weeklyPieceGoal > 0
                        ? 'Status Meta'
                        : 'Falta p/ meta',
                    value:
                      remainingPieces === 0 && batch.weeklyPieceGoal > 0
                        ? 'Meta atingida'
                        : `${formatInt(remainingPieces)} pçs`,
                  },
                  {
                    label: 'Linha 1 (Classic/Trends)',
                    value: `${formatInt(activeProg.line1Pieces)} pçs`,
                  },
                  {
                    label: 'Linha 2 (Zeall/Enjoy)',
                    value: `${formatInt(activeProg.line2Pieces)} pçs`,
                  },
                ];

                const upsTooltipLines = [
                  ...(hasLinkedChildren
                    ? [
                        {
                          label: `Próprio (${batch.batchCode})`,
                          value: `${formatDecimal(prog.totalUps, 1)} UPs`,
                          highlight: true,
                        },
                        ...linkedChildren.map((c) => ({
                          label: `+ ${c.batch.batchCode} (${c.metrics.batchCategoryShortLabel})`,
                          value: `${formatDecimal(c.prog.totalUps, 1)} UPs`,
                        })),
                      ]
                    : []),
                  {
                    label: 'Tempo Útil L1 (5x2)',
                    value: `${formatDecimal(metrics.realWorkdaysL1, 1)} DU · ${formatDecimal(metrics.realHoursL1, 1)}h`,
                    highlight: !hasLinkedChildren,
                  },
                  {
                    label: 'Tempo Útil L2 (5x2)',
                    value: `${formatDecimal(metrics.realWorkdaysL2, 1)} DU · ${formatDecimal(metrics.realHoursL2, 1)}h`,
                  },
                  {
                    label: 'Realizado',
                    value: `${formatDecimal(realizedUps, 1)} UPs`,
                  },
                  {
                    label: 'Divisão L1 / L2',
                    value: `${formatInt(Math.round(activeProg.line1Ups))} / ${formatInt(Math.round(activeProg.line2Ups))} UPs`,
                  },
                ];

                return (
                  <div
                    key={batch.id}
                    onClick={() => openDrawer(batch)}
                    className="group bg-white border border-slate-200 hover:border-slate-300 hover:bg-slate-50/70 rounded-md px-4 py-2.5 transition-colors cursor-pointer grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(220px,1.3fr)_minmax(210px,1.2fr)_minmax(190px,1fr)_minmax(195px,1fr)_124px] items-center gap-3 lg:gap-4"
                  >
                    {/* COL 1: Lote & Status + Discreet Category / Grouping / Conditional Badges */}
                    <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-sm font-bold text-slate-900 tabular-nums tracking-tight">
                        {batch.batchCode}
                      </span>
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium border rounded whitespace-nowrap ${STATUS_BADGE[batch.status]}`}
                      >
                        {BATCH_STATUS_LABELS[batch.status]}
                      </span>

                      {showCategoryBadge && (
                        <span
                          title={metrics.batchCategoryLabel}
                          className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium border rounded whitespace-nowrap ${CATEGORY_BADGE[metrics.batchCategory]}`}
                        >
                          {metrics.batchCategoryShortLabel}
                        </span>
                      )}

                      {linkedMain && metrics.canLinkToMainBatch && (
                        <span
                          title={`Carga consolidada no Lote Principal ${linkedMain}`}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-medium bg-blue-50/80 text-blue-800 border border-blue-200/80 rounded whitespace-nowrap"
                        >
                          <Link2 className="w-2.5 h-2.5 shrink-0" />
                          Agrupado ao {linkedMain}
                        </span>
                      )}

                      {hasLinkedChildren && (
                        <div className="group/grp relative inline-flex">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded whitespace-nowrap">
                            <Link2 className="w-2.5 h-2.5 shrink-0" />
                            +{linkedChildren.length}{' '}
                            {linkedChildren.length === 1 ? 'agrupado' : 'agrupados'}
                          </span>
                          <div
                            role="tooltip"
                            className={`pointer-events-none opacity-0 group-hover/grp:opacity-100 transition-opacity duration-150 absolute left-0 z-30 w-64 rounded-md bg-slate-900 text-slate-100 shadow-lg border border-slate-700/80 px-2.5 py-2 text-[11px] ${
                              tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2'
                            }`}
                          >
                            <div className="font-medium text-blue-300 mb-1">
                              Carga Consolidada no Lote {batch.batchCode}
                            </div>
                            <div className="space-y-0.5 font-mono tabular-nums text-slate-200">
                              <div className="flex justify-between gap-2">
                                <span className="text-slate-400 font-sans">
                                  Próprio ({batch.batchCode})
                                </span>
                                <span>
                                  {formatInt(prog.totalPieces)} pçs ·{' '}
                                  {formatDecimal(prog.totalUps, 1)} UPs
                                </span>
                              </div>
                              {linkedChildren.map((c) => (
                                <div key={c.batch.id} className="flex justify-between gap-2">
                                  <span className="text-slate-300 font-sans truncate">
                                    + {c.batch.batchCode} ({c.metrics.batchCategoryShortLabel})
                                  </span>
                                  <span className="whitespace-nowrap">
                                    {formatInt(c.prog.totalPieces)} pçs ·{' '}
                                    {formatDecimal(c.prog.totalUps, 1)} UPs
                                  </span>
                                </div>
                              ))}
                              <div className="pt-1 mt-1 border-t border-slate-700 flex justify-between gap-2 font-semibold text-white">
                                <span className="font-sans">Total Consolidado</span>
                                <span>
                                  {formatInt(consolidatedProg.totalPieces)} pçs ·{' '}
                                  {formatDecimal(consolidatedProg.totalUps, 1)} UPs
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {totalSpecialAlerts > 0 && (
                        <div className="group/esp relative inline-flex">
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200/90 rounded whitespace-nowrap">
                            {totalSpecialAlerts}{' '}
                            {totalSpecialAlerts === 1 ? 'especial' : 'especiais'}
                          </span>
                          <div
                            role="tooltip"
                            className={`pointer-events-none opacity-0 group-hover/esp:opacity-100 transition-opacity duration-150 absolute left-0 z-30 w-56 rounded-md bg-slate-900 text-slate-100 shadow-lg border border-slate-700/80 px-2.5 py-2 text-[11px] ${
                              tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2'
                            }`}
                          >
                            <div className="font-medium text-amber-300 mb-0.5">
                              Pedidos Prioritários / Especiais
                            </div>
                            <div className="text-slate-300">
                              {savedSpecials.length} cadastrado(s)
                              {detectedSpecials.length > 0
                                ? ` · ${detectedSpecials.length} detectado(s) na planilha`
                                : ''}
                            </div>
                          </div>
                        </div>
                      )}

                      {splitsByLine && activeProg.line2Pieces > 0 && (
                        <div className="group/l2 relative inline-flex">
                          <span className="inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/80 rounded whitespace-nowrap font-mono tabular-nums">
                            +{formatInt(activeProg.line2Pieces)} Zeall
                          </span>
                          <div
                            role="tooltip"
                            className={`pointer-events-none opacity-0 group-hover/l2:opacity-100 transition-opacity duration-150 absolute left-0 z-30 w-60 rounded-md bg-slate-900 text-slate-100 shadow-lg border border-slate-700/80 px-2.5 py-2 text-[11px] ${
                              tooltipBelow ? 'top-full mt-2' : 'bottom-full mb-2'
                            }`}
                          >
                            <div className="font-medium text-indigo-300 mb-1">
                              Linha 2 · ZEALL / ENJOY
                            </div>
                            <div className="space-y-0.5 font-mono tabular-nums text-slate-200">
                              <div className="flex justify-between gap-2">
                                <span className="text-slate-400 font-sans">Embarque L2</span>
                                <span>
                                  S{String(metrics.expeditionWeekLine2Num).padStart(2, '0')} ·{' '}
                                  {formatBRShortDate(metrics.expeditionWeekLine2Start)}–
                                  {formatBRShortDate(metrics.expeditionWeekLine2End)}
                                </span>
                              </div>
                              <div className="flex justify-between gap-2">
                                <span className="text-slate-400 font-sans">Volume L2</span>
                                <span>
                                  {formatInt(activeProg.line2Pieces)} pçs ·{' '}
                                  {formatDecimal(activeProg.line2Ups, 1)} UPs
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* COL 2: Janela de Embarque */}
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold text-slate-900 tabular-nums truncate">
                        Embarque S{String(metrics.expeditionWeekLine1Num).padStart(2, '0')} ·{' '}
                        {formatBRShortDate(metrics.expeditionWeekLine1Start)} a{' '}
                        {formatBRShortDate(metrics.expeditionWeekLine1End)}
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-slate-500 tabular-nums truncate">
                        Venda: {formatBRShortDate(batch.salesStartDate)}–
                        {formatBRShortDate(batch.salesEndDate)} · PCP:{' '}
                        {formatBRShortDate(batch.pcpScheduleDate)}
                      </div>
                    </div>

                    {/* COL 3: Peças (Goal Bar OR Goal-Free Programmed Total for Estoque / Assistência) */}
                    <div className="min-w-0">
                      {appliesGoal ? (
                        <CompactMetricBar
                          programmed={activeProg.totalPieces}
                          goal={batch.weeklyPieceGoal}
                          unitLabel="pçs"
                          barVariant="pieces"
                          tooltipBelow={tooltipBelow}
                          tooltipLines={piecesTooltipLines}
                        />
                      ) : (
                        <div className="space-y-0.5">
                          <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                            {formatInt(prog.totalPieces)} pçs
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {metrics.noGoalLabel}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* COL 4: Carga UPs (Goal Bar OR Goal-Free Programmed Total for Estoque / Assistência) */}
                    <div className="min-w-0">
                      {appliesGoal ? (
                        <CompactMetricBar
                          programmed={activeProg.totalUps}
                          goal={batch.weeklyUpGoal}
                          unitLabel="UPs"
                          barVariant="ups"
                          tooltipBelow={tooltipBelow}
                          tooltipLines={upsTooltipLines}
                        />
                      ) : (
                        <div className="space-y-0.5">
                          <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                            {formatDecimal(prog.totalUps, 1)} UPs
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 tabular-nums truncate">
                            Janela única · {formatDecimal(metrics.realWorkdaysL1, 1)} DU
                          </div>
                        </div>
                      )}
                    </div>

                    {/* COL 5: Compact Icon Actions */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center justify-end gap-1 shrink-0"
                    >
                      <button
                        type="button"
                        onClick={() => openDrawer(batch)}
                        title="Detalhes do lote, apontamento e prazos especiais"
                        aria-label={`Detalhes do lote ${batch.batchCode}`}
                        className="h-7 w-7 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setPrintBatchId(batch.id)}
                        title="Imprimir Capa do Lote (PDF)"
                        aria-label={`Imprimir capa do lote ${batch.batchCode}`}
                        className="h-7 w-7 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>

                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditModal(batch, metrics)}
                            title="Editar lote"
                            aria-label={`Editar lote ${batch.batchCode}`}
                            className="h-7 w-7 inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-md transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => setDeleteModalBatchId(batch.id)}
                            title="Excluir lote"
                            aria-label={`Excluir lote ${batch.batchCode}`}
                            className="h-7 w-7 inline-flex items-center justify-center text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              },
            )}
          </div>
        )}
      </div>

      {/* Slide-Over Details Drawer (with Realizado Apontamento + Pedidos com Prazo Especial + Folha de Programação) */}
      {drawerEntry && (
        <div className="no-print fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/40 transition-opacity"
            onClick={() => setDrawerBatchId(null)}
          />
          <aside className="relative z-10 w-full max-w-2xl bg-white h-full border-l border-slate-200 shadow-xl flex flex-col">
            <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-semibold font-mono text-slate-900">
                    Lote {drawerEntry.batch.batchCode}
                  </h2>
                  <span
                    className={`text-xs font-medium ${STATUS_TEXT[drawerEntry.batch.status]}`}
                  >
                    · {BATCH_STATUS_LABELS[drawerEntry.batch.status]}
                  </span>
                  {drawerEntry.metrics.batchCategory !== 'regular' && (
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium border rounded ${CATEGORY_BADGE[drawerEntry.metrics.batchCategory]}`}
                    >
                      {drawerEntry.metrics.batchCategoryLabel}
                    </span>
                  )}
                  {drawerEntry.batch.linkedMainBatchCode && drawerEntry.metrics.canLinkToMainBatch && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded">
                      <Link2 className="w-2.5 h-2.5" />
                      Agrupado ao {drawerEntry.batch.linkedMainBatchCode}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Exercício {drawerEntry.batch.exercise} · Escala 5x2 (42h/sem · Seg–Qui 9,5h · Sex
                  4,0h)
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPrintBatchId(drawerEntry.batch.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Folha de Programação
                </button>
                {canManage && (
                  <>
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
                    <button
                      type="button"
                      onClick={() => setDeleteModalBatchId(drawerEntry.batch.id)}
                      title="Excluir lote"
                      aria-label={`Excluir lote ${drawerEntry.batch.batchCode}`}
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 border border-slate-200 hover:border-red-200 rounded-md transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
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
              {/* Linked Child Batches Summary (when Final 4 / Final 6 are grouped into this Final 1 batch) */}
              {drawerEntry.linkedChildren.length > 0 && (
                <div className="p-3.5 bg-blue-50/50 border border-blue-200 rounded-md space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                    <Link2 className="w-3.5 h-3.5" />
                    Lotes Complementares Agrupados ({drawerEntry.linkedChildren.length})
                  </div>
                  <div className="space-y-1 font-mono tabular-nums text-[11px]">
                    <div className="flex items-center justify-between text-slate-700">
                      <span className="font-sans">
                        Lote Principal <strong>{drawerEntry.batch.batchCode}</strong>
                      </span>
                      <span>
                        {formatInt(drawerEntry.prog.totalPieces)} pçs ·{' '}
                        {formatDecimal(drawerEntry.prog.totalUps, 1)} UPs
                      </span>
                    </div>
                    {drawerEntry.linkedChildren.map((child) => (
                      <div
                        key={child.batch.id}
                        className="flex items-center justify-between text-blue-900"
                      >
                        <span className="font-sans">
                          + <strong className="font-mono">{child.batch.batchCode}</strong> (
                          {child.metrics.batchCategoryLabel})
                        </span>
                        <span>
                          {formatInt(child.prog.totalPieces)} pçs ·{' '}
                          {formatDecimal(child.prog.totalUps, 1)} UPs
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Consolidated Goal × Programmed × Realized */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">
                    {!drawerEntry.metrics.appliesGoal
                      ? `Volume Programado — ${drawerEntry.metrics.batchCategoryLabel}`
                      : drawerEntry.linkedChildren.length > 0
                        ? 'Indicadores Consolidados (Lote Principal + Agrupados)'
                        : 'Indicadores Consolidados do Lote (Linha 1 + Linha 2)'}
                  </h3>
                  {canEditRealized && !editingRealized && (
                    <button
                      type="button"
                      onClick={() => {
                        setRealizedPiecesInput(drawerEntry.batch.realizedPieces ?? 0);
                        setRealizedUpsInput(drawerEntry.batch.realizedUps ?? 0);
                        setEditingRealized(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      Apontar Realizado
                    </button>
                  )}
                </div>

                {editingRealized ? (
                  <div className="p-4 bg-blue-50/40 border border-blue-200 rounded-md space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Peças Realizadas (Total Lote)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={500000}
                          value={realizedPiecesInput}
                          onChange={(e) => setRealizedPiecesInput(Number(e.target.value))}
                          className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          UPs (42h) Realizadas (Total Lote)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={500000}
                          step="0.5"
                          value={realizedUpsInput}
                          onChange={(e) => setRealizedUpsInput(Number(e.target.value))}
                          className="w-full px-3 py-1.5 text-sm font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingRealized(false)}
                        className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={savingRealized}
                        onClick={handleSaveRealized}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {savingRealized ? 'Salvando...' : 'Salvar Apontamento'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-md p-4 font-mono tabular-nums">
                    <div className="space-y-1">
                      <div className="font-sans text-[11px] text-slate-500">Peças do Lote</div>
                      <div className="text-sm font-semibold text-slate-900">
                        {drawerEntry.metrics.appliesGoal
                          ? `Meta ${formatInt(drawerEntry.batch.weeklyPieceGoal)}`
                          : drawerEntry.metrics.noGoalLabel}
                      </div>
                      <div className="text-xs text-slate-700">
                        Prog. {formatInt(drawerEntry.consolidatedProg.totalPieces)} pçs
                        {drawerEntry.metrics.splitsByLine && (
                          <span className="text-slate-400">
                            {' '}
                            (L1 {formatInt(drawerEntry.consolidatedProg.line1Pieces)} · L2{' '}
                            {formatInt(drawerEntry.consolidatedProg.line2Pieces)})
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-blue-800 font-medium">
                        Realizado {formatInt(drawerEntry.batch.realizedPieces ?? 0)}
                        {drawerEntry.metrics.appliesGoal && (
                          <>
                            {' '}
                            · Saldo{' '}
                            {formatInt(
                              Math.max(
                                0,
                                drawerEntry.batch.weeklyPieceGoal -
                                  (drawerEntry.batch.realizedPieces ?? 0),
                              ),
                            )}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="font-sans text-[11px] text-slate-500">UPs (42h) do Lote</div>
                      <div className="text-sm font-semibold text-slate-900">
                        {drawerEntry.metrics.appliesGoal
                          ? `Meta ${formatDecimal(drawerEntry.batch.weeklyUpGoal, 1)}`
                          : 'Janela Única'}
                      </div>
                      <div className="text-xs text-slate-700">
                        Prog. {formatDecimal(drawerEntry.consolidatedProg.totalUps, 1)} UPs
                        {drawerEntry.metrics.splitsByLine && (
                          <span className="text-slate-400">
                            {' '}
                            (L1 {formatDecimal(drawerEntry.consolidatedProg.line1Ups, 1)} · L2{' '}
                            {formatDecimal(drawerEntry.consolidatedProg.line2Ups, 1)})
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-blue-800 font-medium">
                        Realizado {formatDecimal(drawerEntry.batch.realizedUps ?? 0, 1)}
                        {drawerEntry.metrics.appliesGoal && (
                          <>
                            {' '}
                            · Saldo{' '}
                            {formatDecimal(
                              Math.max(
                                0,
                                drawerEntry.batch.weeklyUpGoal -
                                  (drawerEntry.batch.realizedUps ?? 0),
                              ),
                              1,
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Pedidos com Prazo Especial / Embarque Antecipado */}
              <div className="pt-5 border-t border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      Pedidos com Prazo Especial / Embarque Antecipado
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Exceções com data de carregamento fora da semana padrão do lote (Linha Turbo,
                      Substituições, Pedidos Especiais).
                    </p>
                  </div>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() =>
                        openNewDeadlineForm(drawerEntry.metrics.expeditionWeekLine1Start)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      Adicionar Pedido
                    </button>
                  )}
                </div>

                {/* Auto-detected candidates from OBSERVAÇÕES */}
                {drawerEntry.detectedSpecials.length > 0 && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-md flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-1.5 font-medium text-amber-900">
                        <Sparkles className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>
                          {drawerEntry.detectedSpecials.length} pedido(s) detectado(s) na planilha
                          (Entrega Turbo / Substituição / Antecipado)
                        </span>
                      </div>
                      <div className="text-[11px] text-amber-800 font-mono truncate">
                        {drawerEntry.detectedSpecials
                          .slice(0, 4)
                          .map((c) => `${c.pedido} (${formatBRShortDate(c.suggestedDate)})`)
                          .join(' · ')}
                        {drawerEntry.detectedSpecials.length > 4 ? ' ...' : ''}
                      </div>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        disabled={importingDetected}
                        onClick={handleImportDetectedDeadlines}
                        className="px-3 py-1.5 text-[11px] font-medium text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        {importingDetected
                          ? 'Importando...'
                          : `Registrar ${drawerEntry.detectedSpecials.length} detectado(s)`}
                      </button>
                    )}
                  </div>
                )}

                {/* Add / Edit Special Deadline Form */}
                {deadlineFormOpen && canManage && (
                  <form
                    onSubmit={handleSaveDeadline}
                    className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-3"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Pedido Cliente/Rep *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={64}
                          placeholder="304.000786"
                          value={deadlineForm.pedido}
                          onChange={(e) =>
                            setDeadlineForm({ ...deadlineForm, pedido: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Data Carregamento *
                        </label>
                        <input
                          type="date"
                          required
                          value={deadlineForm.specialLoadDate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setDeadlineForm({
                              ...deadlineForm,
                              specialLoadDate: val,
                              specialLoadWeekLabel: formatSpecialWeekLabel(val),
                            });
                          }}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          PÁG (Caderno)
                        </label>
                        <input
                          type="text"
                          maxLength={24}
                          placeholder="Ex: 5, 18, 13"
                          value={deadlineForm.productionBookPage}
                          onChange={(e) =>
                            setDeadlineForm({
                              ...deadlineForm,
                              productionBookPage: e.target.value,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Semana / Rótulo de Carregamento
                        </label>
                        <input
                          type="text"
                          maxLength={64}
                          placeholder="Semana 23/11"
                          value={deadlineForm.specialLoadWeekLabel}
                          onChange={(e) =>
                            setDeadlineForm({
                              ...deadlineForm,
                              specialLoadWeekLabel: e.target.value,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Sinalizador (Tag de Prazo) *
                        </label>
                        <input
                          type="text"
                          required
                          list="special-deadline-categories"
                          maxLength={160}
                          placeholder="LINHA TURBO – NOVO CONCEITO"
                          value={deadlineForm.category}
                          onChange={(e) =>
                            setDeadlineForm({ ...deadlineForm, category: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                        <datalist id="special-deadline-categories">
                          {SPECIAL_DEADLINE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat} />
                          ))}
                        </datalist>
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Especificação Manual / Observação (se ainda não importado da planilha)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        placeholder="Ex: Cadeira Classic Estofada · 60 pçs · 1003 CASTANHO"
                        value={deadlineForm.notes}
                        onChange={(e) =>
                          setDeadlineForm({ ...deadlineForm, notes: e.target.value })
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setDeadlineFormOpen(false);
                          setDeadlineForm(EMPTY_DEADLINE_FORM);
                        }}
                        className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={savingDeadline}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                      >
                        {savingDeadline
                          ? 'Salvando...'
                          : deadlineForm.id
                            ? 'Atualizar'
                            : 'Salvar Pedido'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Saved Special Deadlines Table */}
                {drawerEntry.savedSpecials.length === 0 ? (
                  <div className="p-4 text-center text-slate-500 bg-slate-50 border border-slate-200 rounded-md">
                    Nenhum pedido com prazo especial cadastrado para este lote.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-md overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                          <th className="py-2 px-3 whitespace-nowrap">Pedido (Cliente/Rep)</th>
                          <th className="py-2 px-3 whitespace-nowrap">Carregamento</th>
                          <th className="py-2 px-3">Produto / Acabamento</th>
                          <th className="py-2 px-2 text-center whitespace-nowrap">Pág</th>
                          {canManage && <th className="py-2 px-2 text-right">Ações</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {drawerEntry.savedSpecials.map((sd) => {
                          const linkedItems = itemLookup.resolveForDeadline(sd);
                          const displayOrder =
                            linkedItems.length > 0
                              ? getPrimaryOrderNumber(linkedItems[0])
                              : sd.pedido;
                          const internalOrder =
                            linkedItems.length > 0
                              ? getSecondaryInternalOrder(linkedItems[0])
                              : '';

                          return (
                            <tr key={sd.id} className="hover:bg-slate-50">
                              <td className="py-2.5 px-3 align-top whitespace-nowrap">
                                <div className="font-mono font-semibold text-slate-900">
                                  {displayOrder}
                                </div>
                                {internalOrder && (
                                  <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                    Int. {internalOrder}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 align-top font-mono text-slate-700 whitespace-nowrap">
                                <div>
                                  {sd.specialLoadWeekLabel ||
                                    formatSpecialWeekLabel(sd.specialLoadDate)}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {formatBRDate(sd.specialLoadDate)}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 align-top text-slate-800 space-y-1.5">
                                {linkedItems.length > 0 ? (
                                  <div className="space-y-1.5">
                                    {linkedItems.map((it) => (
                                      <div key={it.id} className="leading-snug">
                                        <div className="flex flex-wrap items-baseline gap-x-1.5">
                                          <span className="font-medium text-slate-900">
                                            {it.descricao || it.produto}
                                          </span>
                                          <span className="font-mono font-semibold text-[11px] text-blue-800 whitespace-nowrap">
                                            · {formatInt(it.quantidade)} pçs
                                          </span>
                                        </div>
                                        {(it.descricaoPintura || it.opcionais) && (
                                          <div className="text-[11px] text-slate-600 mt-0.5">
                                            {it.descricaoPintura && (
                                              <span>
                                                <span className="text-slate-400">Pintura:</span>{' '}
                                                {it.descricaoPintura}
                                              </span>
                                            )}
                                            {it.descricaoPintura && it.opcionais && (
                                              <span className="text-slate-300 mx-1">·</span>
                                            )}
                                            {it.opcionais && (
                                              <span>
                                                <span className="text-slate-400">Opc/Rev:</span>{' '}
                                                {it.opcionais}
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <div className="text-slate-700">
                                    {sd.notes || (
                                      <span className="text-slate-400 italic">
                                        Especificação aguardando importação da planilha
                                      </span>
                                    )}
                                  </div>
                                )}
                                {sd.category && (
                                  <div className="pt-0.5">
                                    <span className="inline-block px-1.5 py-0.5 text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200/80 rounded-sm">
                                      {sd.category}
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 align-top text-center font-mono text-slate-700">
                                {sd.productionBookPage || '—'}
                              </td>
                              {canManage && (
                                <td className="py-2.5 px-2 align-top text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => openEditDeadlineForm(sd)}
                                    className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer"
                                    title="Editar"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteSpecialDeadline(sd.id)}
                                    className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                                    title="Remover"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Comercial & Férias */}
              <div className="pt-5 border-t border-slate-200 space-y-3">
                <h3 className="text-xs font-semibold text-slate-900">
                  Janela Comercial, Programação &amp; Férias
                </h3>
                <div className="grid grid-cols-2 gap-y-3 gap-x-4">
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
                      {drawerEntry.metrics.calendarVacationDaysL1 > 0 ? (
                        <span className="text-amber-700">
                          {drawerEntry.metrics.calendarVacationDaysL1}d via Calendário Fabril
                        </span>
                      ) : drawerEntry.batch.collectiveVacationDays > 0 ? (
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

              {/* Expedition Window(s) Complementary Calculations */}
              {!drawerEntry.metrics.splitsByLine ? (
                <div className="pt-5 border-t border-slate-200">
                  <div className="p-3.5 border border-slate-200 bg-slate-50/70 rounded-md space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Janela Única de Expedição — {drawerEntry.metrics.batchCategoryLabel}
                      </h3>
                      <span className="font-mono text-[11px] text-slate-700">
                        Sem. {String(drawerEntry.metrics.expeditionWeekLine1Num).padStart(2, '0')}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-slate-500">Expedição: </span>
                        <span className="text-slate-900 font-medium">
                          {formatBRShortDate(drawerEntry.metrics.expeditionWeekLine1Start)} a{' '}
                          {formatBRShortDate(drawerEntry.metrics.expeditionWeekLine1End)}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Tempo Útil: </span>
                        <span className="text-slate-900 font-semibold">
                          {formatDecimal(drawerEntry.metrics.realWorkdaysL1, 1)} DU ·{' '}
                          {formatDecimal(drawerEntry.metrics.realHoursL1, 1)}h
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Conta Com: </span>
                        <span>
                          {drawerEntry.metrics.contaComL1}d ({drawerEntry.metrics.contaComStartL1}d
                          início)
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Conta Fab: </span>
                        <span>{drawerEntry.metrics.contaFabL1} dias corridos</span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="pt-5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="p-3.5 border border-slate-200 rounded-md space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900">Linha 1 · Base</h3>
                      <span className="font-mono text-[11px] text-slate-500">
                        Sem. {String(drawerEntry.metrics.expeditionWeekLine1Num).padStart(2, '0')}
                      </span>
                    </div>
                    <div className="space-y-1.5 font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-slate-500">Expedição: </span>
                        <span className="text-slate-900 font-medium">
                          {formatBRShortDate(drawerEntry.metrics.expeditionWeekLine1Start)} a{' '}
                          {formatBRShortDate(drawerEntry.metrics.expeditionWeekLine1End)}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Tempo Útil: </span>
                        <span className="text-slate-900 font-semibold">
                          {formatDecimal(drawerEntry.metrics.realWorkdaysL1, 1)} DU ·{' '}
                          {formatDecimal(drawerEntry.metrics.realHoursL1, 1)}h
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Conta Com: </span>
                        <span>
                          {drawerEntry.metrics.contaComL1}d ({drawerEntry.metrics.contaComStartL1}d
                          início)
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Conta Fab: </span>
                        <span>{drawerEntry.metrics.contaFabL1} dias corridos</span>
                      </div>
                    </div>
                  </div>

                  <div className="p-3.5 border border-blue-200 bg-blue-50/20 rounded-md space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-blue-900">
                        Linha 2 · ZEALL - ENJOY
                      </h3>
                      <span className="font-mono text-[11px] text-blue-700">
                        Sem. {String(drawerEntry.metrics.expeditionWeekLine2Num).padStart(2, '0')}
                      </span>
                    </div>
                    <div className="space-y-1.5 font-mono tabular-nums">
                      <div>
                        <span className="font-sans text-slate-500">Expedição: </span>
                        <span className="text-slate-900 font-medium">
                          {formatBRShortDate(drawerEntry.metrics.expeditionWeekLine2Start)} a{' '}
                          {formatBRShortDate(drawerEntry.metrics.expeditionWeekLine2End)}
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Tempo Útil: </span>
                        <span className="text-slate-900 font-semibold">
                          {formatDecimal(drawerEntry.metrics.realWorkdaysL2, 1)} DU ·{' '}
                          {formatDecimal(drawerEntry.metrics.realHoursL2, 1)}h
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Conta Com: </span>
                        <span>
                          {drawerEntry.metrics.contaComL2}d ({drawerEntry.metrics.contaComStartL2}d
                          início)
                        </span>
                      </div>
                      <div>
                        <span className="font-sans text-slate-500">Conta Fab: </span>
                        <span>{drawerEntry.metrics.contaFabL2} dias corridos</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Observações */}
              <div className="pt-5 border-t border-slate-200 space-y-2">
                <h3 className="text-xs font-semibold text-slate-900">Observações do Lote</h3>
                <div className="text-slate-800 leading-relaxed bg-slate-50 border border-slate-200 rounded-md p-3">
                  {drawerEntry.batch.notes || 'Nenhuma observação cadastrada para este lote.'}
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Printable Folha de Programação Modal (Print/PDF via window.print) */}
      {printEntry && (
        <div
          onClick={() => setPrintBatchId(null)}
          className="pcp-print-overlay fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-3 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="pcp-print-sheet bg-white border border-slate-200 rounded-lg max-w-4xl w-full max-h-[92vh] flex flex-col shadow-xl overflow-hidden"
          >
            {/* Fixed Non-Printable Top Action Bar */}
            <div className="no-print shrink-0 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-slate-50 border-b border-slate-200">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setPrintBatchId(null)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Voltar / Fechar
                </button>
                <div className="text-xs font-semibold text-slate-700 truncate">
                  Folha de Programação — Lote {printEntry.batch.batchCode}
                </div>
                <span className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-200/70 rounded">
                  ESC
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenBatchPrintWindow}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Imprimir / Salvar PDF
                </button>
                <button
                  type="button"
                  onClick={handleDownloadBatchPdf}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar PDF Direto
                </button>
                <button
                  type="button"
                  onClick={() => setPrintBatchId(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded cursor-pointer"
                  aria-label="Fechar pré-visualização"
                  title="Fechar (ESC)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {printFeedback && (
              <div className="no-print shrink-0 px-5 py-2 bg-blue-50 border-b border-blue-200 text-xs text-blue-900 flex items-center justify-between gap-2">
                <span>{printFeedback}</span>
                <button
                  type="button"
                  onClick={() => setPrintFeedback(null)}
                  className="text-blue-700 hover:text-blue-900 cursor-pointer"
                  aria-label="Dispensar aviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Scrollable Actual Printable A4 Document */}
            <div className="pcp-print-body flex-1 overflow-y-auto p-6 sm:p-8 space-y-6 text-slate-900">
              <div className="border-b-2 border-slate-900 pb-4 flex items-start justify-between gap-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    PCP Industrial · Folha de Programação · {printEntry.metrics.batchCategoryLabel}
                  </div>
                  <h2 className="mt-1 text-2xl font-bold font-mono tracking-tight text-slate-900">
                    LOTE {printEntry.batch.batchCode}
                    {printEntry.metrics.batchCategory !== 'regular'
                      ? ` · ${printEntry.metrics.batchCategoryShortLabel.toUpperCase()}`
                      : ''}
                  </h2>
                </div>
                <div className="text-right font-mono text-xs tabular-nums space-y-0.5">
                  <div>
                    <span className="font-sans text-slate-500">Programação PCP: </span>
                    <strong>{formatBRDate(printEntry.batch.pcpScheduleDate)}</strong>
                  </div>
                  <div>
                    <span className="font-sans text-slate-500">Exercício: </span>
                    <strong>{printEntry.batch.exercise}</strong>
                  </div>
                </div>
              </div>

              {/* Standard Expedition Dates Box */}
              {!printEntry.metrics.splitsByLine ? (
                <div className="border border-slate-300 rounded p-3.5 text-xs">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Janela Única de Expedição — {printEntry.metrics.batchCategoryLabel}
                  </div>
                  <div className="mt-0.5 font-medium text-slate-700">
                    Todas as linhas unificadas em uma única janela de embarque
                  </div>
                  <div className="mt-1 font-mono font-bold text-sm text-slate-900">
                    Semana {String(printEntry.metrics.expeditionWeekLine1Num).padStart(2, '0')} ·{' '}
                    {formatBRDate(printEntry.metrics.expeditionWeekLine1Start)} a{' '}
                    {formatBRDate(printEntry.metrics.expeditionWeekLine1End)}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 border border-slate-300 rounded p-3.5 text-xs">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      Data de Expedição Padrão — Linha 1
                    </div>
                    <div className="mt-0.5 font-medium text-slate-700">
                      CLASSIC · TRENDS · L&apos;AVENIR · URBAN
                    </div>
                    <div className="mt-1 font-mono font-bold text-sm text-slate-900">
                      Semana {String(printEntry.metrics.expeditionWeekLine1Num).padStart(2, '0')} ·{' '}
                      {formatBRDate(printEntry.metrics.expeditionWeekLine1Start)} a{' '}
                      {formatBRDate(printEntry.metrics.expeditionWeekLine1End)}
                    </div>
                  </div>
                  <div className="border-l border-slate-200 pl-4">
                    <div className="text-[10px] font-semibold uppercase text-slate-500">
                      Data de Expedição Padrão — Linha 2 (+7d)
                    </div>
                    <div className="mt-0.5 font-medium text-slate-700">ZEALL · ENJOY</div>
                    <div className="mt-1 font-mono font-bold text-sm text-slate-900">
                      Semana {String(printEntry.metrics.expeditionWeekLine2Num).padStart(2, '0')} ·{' '}
                      {formatBRDate(printEntry.metrics.expeditionWeekLine2Start)} a{' '}
                      {formatBRDate(printEntry.metrics.expeditionWeekLine2End)}
                    </div>
                  </div>
                </div>
              )}

              {/* Consolidated Goals Strip */}
              <div className="grid grid-cols-3 gap-3 text-xs border border-slate-200 bg-slate-50 rounded p-3 font-mono tabular-nums">
                <div>
                  <div className="font-sans text-[10px] uppercase text-slate-500">
                    {printEntry.metrics.appliesGoal ? 'Meta Consolidada' : 'Regime de Meta'}
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {printEntry.metrics.appliesGoal
                      ? `${formatInt(printEntry.batch.weeklyPieceGoal)} pçs · ${formatDecimal(
                          printEntry.batch.weeklyUpGoal,
                          1,
                        )} UPs`
                      : printEntry.metrics.noGoalLabel}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] uppercase text-slate-500">Programado</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {formatInt(printEntry.consolidatedProg.totalPieces)} pçs ·{' '}
                    {formatDecimal(printEntry.consolidatedProg.totalUps, 1)} UPs
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] uppercase text-slate-500">
                    Tempo Útil (5x2 · 42h)
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {!printEntry.metrics.splitsByLine ? '' : 'L1 '}
                    {formatDecimal(printEntry.metrics.realWorkdaysL1, 1)} DU (
                    {formatDecimal(printEntry.metrics.realHoursL1, 1)}h)
                  </div>
                </div>
              </div>

              {/* Main Special Deadlines Table */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-900">
                  Pedidos com Prazo Especial / Carregamento Antecipado
                </h3>

                <table className="w-full text-left border-collapse border border-slate-400 text-xs">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-400 font-bold uppercase text-[11px]">
                      <th className="py-2.5 px-3 border-r border-slate-300 w-36 whitespace-nowrap">
                        Pedido (Cliente/Rep)
                      </th>
                      <th className="py-2.5 px-3 border-r border-slate-300 w-40 whitespace-nowrap">
                        Data Carregamento
                      </th>
                      <th className="py-2.5 px-3 border-r border-slate-300">
                        Produto / Acabamento
                      </th>
                      <th className="py-2.5 px-3 text-center w-16">Pág</th>
                    </tr>
                  </thead>
                  <tbody>
                    {printEntry.savedSpecials.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="py-6 px-4 text-center text-slate-500 italic"
                        >
                          Todos os pedidos deste lote seguem a data de expedição padrão das Linhas 1
                          e 2 (nenhuma exceção especial cadastrada).
                        </td>
                      </tr>
                    ) : (
                      printEntry.savedSpecials.map((sd) => {
                        const linkedItems = itemLookup.resolveForDeadline(sd);
                        const displayOrder =
                          linkedItems.length > 0
                            ? getPrimaryOrderNumber(linkedItems[0])
                            : sd.pedido;
                        const internalOrder =
                          linkedItems.length > 0
                            ? getSecondaryInternalOrder(linkedItems[0])
                            : '';

                        return (
                          <tr key={sd.id} className="border-b border-slate-300">
                            <td className="py-2.5 px-3 align-top border-r border-slate-300 font-mono">
                              <div className="font-bold text-slate-900">{displayOrder}</div>
                              {internalOrder && (
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  Int. {internalOrder}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top border-r border-slate-300 font-mono">
                              <div className="font-semibold text-slate-900">
                                {sd.specialLoadWeekLabel ||
                                  formatSpecialWeekLabel(sd.specialLoadDate)}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {formatBRDate(sd.specialLoadDate)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 align-top border-r border-slate-300 space-y-1.5">
                              {linkedItems.length > 0 ? (
                                <div className="space-y-1.5">
                                  {linkedItems.map((it) => (
                                    <div key={it.id} className="leading-snug">
                                      <div>
                                        <span className="font-semibold text-slate-900">
                                          {it.descricao || it.produto}
                                        </span>{' '}
                                        <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                                          ({formatInt(it.quantidade)} pçs)
                                        </span>
                                      </div>
                                      {(it.descricaoPintura || it.opcionais) && (
                                        <div className="text-[11px] text-slate-700 mt-0.5">
                                          {it.descricaoPintura && (
                                            <span>
                                              <strong>Pintura:</strong> {it.descricaoPintura}
                                            </span>
                                          )}
                                          {it.descricaoPintura && it.opcionais && ' · '}
                                          {it.opcionais && (
                                            <span>
                                              <strong>Opc/Rev:</strong> {it.opcionais}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-slate-700">
                                  {sd.notes || (
                                    <span className="text-slate-500 italic">
                                      Especificação aguardando importação da planilha
                                    </span>
                                  )}
                                </div>
                              )}
                              {sd.category && (
                                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                  [{sd.category}]
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 align-top text-center font-mono font-semibold">
                              {sd.productionBookPage || '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {printEntry.batch.notes && (
                <div className="text-xs border-t border-slate-200 pt-3">
                  <span className="font-semibold">Observações: </span>
                  <span className="text-slate-700">{printEntry.batch.notes}</span>
                </div>
              )}

              <div className="pt-6 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500 font-mono">
                <span>Emitido em {formatBRDate(todayISO())} · PCP Industrial</span>
                <span>Escala 5x2 (42h/sem · Seg–Qui 9,5h · Sex 4,0h)</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create/Edit Batch Modal */}
      {modalOpen && (
        <div className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full shadow-lg overflow-hidden my-8">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-semibold text-slate-900">
                    {form.id ? `Editar Lote ${form.batchCode}` : 'Cadastrar Novo Lote'}
                  </h3>
                  {form.batchCode.trim() && (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium border rounded ${CATEGORY_BADGE[modalClass.category]}`}
                    >
                      {modalClass.label}
                      {modalClass.lastDigit ? ` (Final ${modalClass.lastDigit})` : ''}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {form.batchCode.trim()
                    ? modalClass.summary
                    : 'Classificação automática pelo último dígito: 1 Regular · 3 Estoque · 4 Especial · 6 Terc. Zeall · 9 Assistência.'}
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
              {/* Header Row 1: Código, Exercício, Status */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Código do Lote *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={32}
                    placeholder="27/0001, 27/0003, 27/0004, 27/0006, 27/0009"
                    value={form.batchCode}
                    onChange={(e) => handleBatchCodeChange(e.target.value)}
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
              </div>

              {/* Optional Grouping Field for Final 4 (Especial) and Final 6 (Terceirizados Zeall) */}
              {modalClass.canLinkToMainBatch && (
                <div className="p-3.5 bg-blue-50/50 border border-blue-200 rounded-md space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="linkedMainBatchCode"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-950"
                    >
                      <Link2 className="w-3.5 h-3.5 text-blue-700" />
                      Agrupar ao Lote Principal (Final 1)
                    </label>
                    <span className="text-[11px] text-blue-700">
                      Soma peças e UPs na visão consolidada do lote principal
                    </span>
                  </div>
                  <select
                    id="linkedMainBatchCode"
                    value={form.linkedMainBatchCode || ''}
                    onChange={(e) =>
                      setForm({ ...form, linkedMainBatchCode: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-blue-300 rounded-md focus:outline-none focus:border-blue-600"
                  >
                    <option value="">Não agrupar (lote independente)</option>
                    {mainFinal1Batches.map((mb) => (
                      <option key={mb.id} value={mb.batchCode}>
                        {mb.batchCode} — Exerc. {mb.exercise} ({BATCH_STATUS_LABELS[mb.status]})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Header Row 2: Férias Coletivas + Meta Única Consolidada (hidden for Goal-Free Final 3 & Final 9) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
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
                {modalClass.appliesGoal ? (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Meta de Peças do Lote *
                      </label>
                      <input
                        type="number"
                        required
                        min={0}
                        max={500000}
                        value={form.weeklyPieceGoal}
                        onChange={(e) =>
                          setForm({ ...form, weeklyPieceGoal: Number(e.target.value) })
                        }
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Meta de UPs (42h) do Lote *
                      </label>
                      <input
                        type="number"
                        required
                        min={0}
                        max={500000}
                        step="0.5"
                        value={form.weeklyUpGoal}
                        onChange={(e) => setForm({ ...form, weeklyUpGoal: Number(e.target.value) })}
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </>
                ) : (
                  <div className="sm:col-span-2 flex items-center px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-md">
                    <div>
                      <div className="text-xs font-semibold text-slate-800">
                        {modalClass.noGoalLabel}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Lotes com final {modalClass.lastDigit} não aplicam meta de Peças/UPs e
                        exibem apenas o volume total programado em janela única.
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Sales Period + Live Sales Duration + PCP Tuesday */}
              <div className="space-y-2.5 pt-3 border-t border-slate-100">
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
                    {isModalUnified
                      ? 'Recalcular sugestão (+62d)'
                      : 'Recalcular sugestões (+62d / +69d)'}
                  </button>
                </div>
              </div>

              {/* Single Unified Expedition Window for Final 3 (Estoque) & Final 9 (Assistência) OR Split L1/L2 */}
              {isModalUnified ? (
                <div className="p-4 border border-slate-200 bg-slate-50/60 rounded-md space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-slate-900">
                      Janela Única de Expedição — {modalClass.label} (Final {modalClass.lastDigit})
                    </div>
                    {modalLiveMetrics && (
                      <span className="text-xs font-mono text-slate-700 tabular-nums">
                        {formatDecimal(modalLiveMetrics.realWorkdaysL1, 1)} dias úteis ·{' '}
                        {formatDecimal(modalLiveMetrics.realHoursL1, 1)}h{' '}
                        <span className="text-slate-500">
                          (Conta Fab {modalLiveMetrics.contaFabL1}d)
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Expedição Início
                      </label>
                      <input
                        type="date"
                        value={form.line1ExpStart}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            line1ExpStart: e.target.value,
                            line2ExpStart: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Expedição Fim
                      </label>
                      <input
                        type="date"
                        value={form.line1ExpEnd}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            line1ExpEnd: e.target.value,
                            line2ExpEnd: e.target.value,
                          })
                        }
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Line 1 Expedition Dates & Net Workdays/Hours Only */}
                  <div className="p-4 border border-slate-200 rounded-md space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-900">
                        Linha 1 — CLASSIC - TRENDS - L&apos;AVENIR - URBAN
                      </div>
                      {modalLiveMetrics && (
                        <span className="text-xs font-mono text-slate-700 tabular-nums">
                          {formatDecimal(modalLiveMetrics.realWorkdaysL1, 1)} dias úteis ·{' '}
                          {formatDecimal(modalLiveMetrics.realHoursL1, 1)}h{' '}
                          <span className="text-slate-400">
                            (Conta Fab {modalLiveMetrics.contaFabL1}d)
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Expedição Início
                        </label>
                        <input
                          type="date"
                          value={form.line1ExpStart}
                          onChange={(e) => setForm({ ...form, line1ExpStart: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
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
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Line 2 Expedition Dates & Net Workdays/Hours Only */}
                  <div className="p-4 border border-blue-200 bg-blue-50/20 rounded-md space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-blue-900">
                        Linha 2 — ZEALL - ENJOY (+7 dias após Linha 1)
                      </div>
                      {modalLiveMetrics && (
                        <span className="text-xs font-mono text-blue-800 tabular-nums">
                          {formatDecimal(modalLiveMetrics.realWorkdaysL2, 1)} dias úteis ·{' '}
                          {formatDecimal(modalLiveMetrics.realHoursL2, 1)}h{' '}
                          <span className="text-blue-500">
                            (Conta Fab {modalLiveMetrics.contaFabL2}d)
                          </span>
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Expedição Início
                        </label>
                        <input
                          type="date"
                          value={form.line2ExpStart}
                          onChange={(e) => setForm({ ...form, line2ExpStart: e.target.value })}
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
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
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Notes */}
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

              {/* Footer Summary + Actions */}
              <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-700">
                  {modalClass.appliesGoal ? (
                    <>
                      Meta Consolidada do Lote:{' '}
                      <strong className="font-mono text-slate-900 tabular-nums">
                        {formatInt(Number(form.weeklyPieceGoal) || 0)} peças ·{' '}
                        {formatDecimal(Number(form.weeklyUpGoal) || 0, 1)} UPs
                      </strong>{' '}
                      <span className="text-slate-500">(Linha 1 + Linha 2)</span>
                    </>
                  ) : (
                    <>
                      <strong className="text-slate-900">{modalClass.noGoalLabel}</strong>{' '}
                      <span className="text-slate-500">· Janela Única de Expedição</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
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
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cascade Delete Confirmation Modal */}
      {deleteEntry && canManage && (
        <div className="no-print fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-md bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4 text-red-700" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Excluir Lote{' '}
                    <span className="font-mono">{deleteEntry.batch.batchCode}</span>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Confirmação de exclusão completa em cascata
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingBatch}
                onClick={() => setDeleteModalBatchId(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer disabled:opacity-40"
                aria-label="Fechar confirmação"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4 text-xs">
              <p className="text-slate-700 leading-relaxed">
                Tem certeza que deseja excluir permanentemente o lote{' '}
                <strong className="font-mono text-slate-900">{deleteEntry.batch.batchCode}</strong>?
                Todos os registros vinculados abaixo serão removidos do Firestore:
              </p>

              <div className="bg-slate-50 border border-slate-200 rounded-md divide-y divide-slate-200 font-mono tabular-nums">
                <div className="px-3.5 py-2.5 flex items-center justify-between">
                  <span className="font-sans text-slate-600">Cadastro principal do lote</span>
                  <span className="font-semibold text-slate-900">1 lote</span>
                </div>
                <div className="px-3.5 py-2.5 flex items-center justify-between">
                  <span className="font-sans text-slate-600">Itens importados vinculados</span>
                  <span
                    className={`font-semibold ${
                      deleteEntry.prog.itemsCount > 0 ? 'text-red-700' : 'text-slate-500'
                    }`}
                  >
                    {formatInt(deleteEntry.prog.itemsCount)}{' '}
                    {deleteEntry.prog.itemsCount === 1 ? 'item' : 'itens'}
                    {deleteEntry.prog.totalPieces > 0
                      ? ` (${formatInt(deleteEntry.prog.totalPieces)} pçs)`
                      : ''}
                  </span>
                </div>
                <div className="px-3.5 py-2.5 flex items-center justify-between">
                  <span className="font-sans text-slate-600">Pedidos com prazo especial</span>
                  <span
                    className={`font-semibold ${
                      deleteEntry.savedSpecials.length > 0 ? 'text-red-700' : 'text-slate-500'
                    }`}
                  >
                    {formatInt(deleteEntry.savedSpecials.length)}{' '}
                    {deleteEntry.savedSpecials.length === 1 ? 'prazo' : 'prazos'}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
                Esta ação é definitiva e não pode ser desfeita.
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingBatch}
                onClick={() => setDeleteModalBatchId(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingBatch}
                onClick={handleConfirmDeleteBatch}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {deletingBatch ? 'Excluindo...' : 'Excluir Lote e Vínculos'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
