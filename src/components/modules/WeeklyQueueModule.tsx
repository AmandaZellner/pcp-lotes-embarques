import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Ban,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Flame,
  Layers,
  PackageX,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  BatchSpecialDeadline,
  FabricationType,
  FactoryCalendarException,
  ProductionBatch,
  ProductionSector,
  ProductRouting,
  QueueStatus,
  RoutingStage,
  StageStatus,
} from '../../types/pcp';
import {
  ALL_ROUTING_SECTORS,
  getActiveItemOccurrences,
  getActiveMissingMaterialAlerts,
  getSectorDisplayName,
  PRODUCTION_SECTOR_LABELS,
  QUEUE_STATUS_LABELS,
  STAGE_STATUS_LABELS,
} from '../../types/pcp';
import {
  addDaysISO,
  buildCalendarWeightMap,
  classifyBatchByCode,
  classifyPriorityWave,
  computeBatchMetrics,
  computeFactoryDeadline,
  computeOverdueInfo,
  computeRoutingCompletion,
  FABRICATION_LABELS,
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  formatInt,
  getFabricationShortLabel,
  getItemMovementStatus,
  getMondayOfWeek,
  getPrimaryOrderNumber,
  getSecondaryInternalOrder,
  getWeekDailySchedule5x2,
  hasTapecariaInRouting,
  isBatchItemCompleted,
  nextStageStatus,
  normalizeFabricationType,
  normalizeProductRoutingKey,
  parseISODate,
  parseRoutingStages,
  PRIORITY_WAVES,
  todayISO,
  validateDeliveryWindow,
  type ComputedBatchMetrics,
  type OrderMovementStatus,
  type PriorityWave,
} from '../../utils/pcpEngine';
import {
  downloadWeeklyLeaderPdf,
  openWeeklyLeaderPrintWindow,
  type WeeklyLeaderReportData,
} from '../../utils/pdfReports';
import {
  formatShippingWeekOptionLabel,
  getShippingWeekMeta,
  ShippingWeekCalendarButton,
} from '../ShippingWeekCalendarButton';
import {
  cleanOptionalDisplay,
  extractLaminadoAp,
  extractRevestimento,
} from '../../utils/spreadsheet';
import { LaminadoApTag } from '../LaminadoApTag';
import { RevestimentoTag } from '../RevestimentoTag';
import { ItemMovementActions } from '../ItemMovementActions';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  specialDeadlines: BatchSpecialDeadline[];
  calendarExceptions: FactoryCalendarException[];
  productRoutings: ProductRouting[];
  importVersion?: number;
  canReorder: boolean;
  canUpdateStatus: boolean;
  canEditLaminado?: boolean;
  canEditRevestimento?: boolean;
  isAdmin: boolean;
  loading: boolean;
  onUpdateQueueItem: (
    itemId: string,
    payload: { queueStatus?: QueueStatus; queueOrder?: number },
  ) => Promise<void>;
  onReorderQueueItems: (
    updates: Array<{ itemId: string; queueOrder: number }>,
  ) => Promise<void>;
  onUpdateStageProgress: (
    itemId: string,
    stageProgress: Record<string, StageStatus>,
    syncOptions?: {
      allCompleted?: boolean;
      hasProgress?: boolean;
      currentQueueStatus?: QueueStatus;
    },
  ) => Promise<void>;
  onUpdateLaminadoAp?: (itemId: string, laminadoAp: string) => Promise<void>;
  onUpdateRevestimento?: (itemId: string, revestimento: string) => Promise<void>;
  onUpdateItemMovement?: (
    itemId: string,
    payload: {
      isAnticipated?: boolean;
      isCancelled?: boolean;
      replacesOrder?: string;
      cancellationNote?: string;
    },
  ) => Promise<void>;
  onCancelOrderByNumber?: (
    orderNumber: string,
    excludeItemId?: string,
    note?: string,
  ) => Promise<number>;
}

interface QueuedEntry {
  key: string;
  kind: 'batch_item' | 'manual_deadline';
  item?: BatchItem;
  deadline?: BatchSpecialDeadline;
  batchCode: string;
  pedido: string;
  internalPedido: string;
  produto: string;
  descricao: string;
  laminadoAp: string;
  revestimento: string;
  cleanOpcionais: string;
  observacoes: string;
  tipoFabricacao: FabricationType | '—';
  quantidade: number;
  upTotal: number;
  uf: string;
  nomeEstado: string;
  isRedespacho: boolean;
  isSpecial: boolean;
  pesCode: string;
  isTurboOrEarly: boolean;
  specialCategory: string;
  productionBookPage: string;
  effectiveShipDate: string;
  shippingWeekMonday: string;
  productionWeekMonday: string;
  factoryDeadlineDate: string;
  cutoffTime: string;
  adjustedForException: boolean;
  adjustmentReason: string;
  isCompleted: boolean;
  isOverdue: boolean;
  overdueDays: number;
  overdueLabel: string;
  wave: PriorityWave;
  hasTapecaria: boolean;
  queueOrder: number;
  queueStatus: QueueStatus;
  routingStages: RoutingStage[];
  stageProgress: Record<string, StageStatus>;
  movement: OrderMovementStatus;
  isCancelled: boolean;
  isAnticipated: boolean;
  isSubstitution: boolean;
  replacesOrder: string;
  isTerceirizadoZeallBatch: boolean;
}

const QUEUE_STATUS_STYLES: Record<QueueStatus, string> = {
  na_fila: 'bg-slate-50 text-slate-700 border-slate-300',
  em_producao: 'bg-blue-50 text-blue-800 border-blue-200',
  pronto_embalado: 'bg-amber-50 text-amber-800 border-amber-200',
  embarcado: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

const STAGE_CHIP_STYLES: Record<StageStatus, { pill: string; dot: string }> = {
  pendente: {
    pill: 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200/80',
    dot: 'bg-slate-400',
  },
  em_andamento: {
    pill: 'bg-blue-50 text-blue-800 border-blue-300 hover:bg-blue-100',
    dot: 'bg-blue-600',
  },
  concluido: {
    pill: 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100',
    dot: 'bg-emerald-600',
  },
};

function formatStageChipLabel(stage: RoutingStage): string {
  const sectorLabel = PRODUCTION_SECTOR_LABELS[stage.sector];
  const normSector = sectorLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const normSub = (stage.subAssembly || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (!normSub || normSub === normSector) {
    return sectorLabel;
  }
  return `${sectorLabel} · ${stage.subAssembly}`;
}

function formatRoutingSummaryText(stages: RoutingStage[]): string {
  if (stages.length === 0) return '';
  const groups: Array<{ etapa: string; labels: string[] }> = [];
  for (const st of stages) {
    const label = formatStageChipLabel(st);
    const last = groups[groups.length - 1];
    if (last && last.etapa === st.etapa) {
      last.labels.push(label);
    } else {
      groups.push({ etapa: st.etapa, labels: [label] });
    }
  }
  return groups.map((g) => `${g.etapa}: ${g.labels.join(' + ')}`).join(' → ');
}

const WAVE_HEADER_STYLES: Record<PriorityWave, { bg: string; badge: string; accent: string }> = {
  1: {
    bg: 'bg-red-50/50 border-red-200',
    badge: 'bg-red-700 text-white',
    accent: 'text-red-800',
  },
  2: {
    bg: 'bg-amber-50/50 border-amber-200',
    badge: 'bg-amber-700 text-white',
    accent: 'text-amber-900',
  },
  3: {
    bg: 'bg-blue-50/40 border-blue-200',
    badge: 'bg-blue-700 text-white',
    accent: 'text-blue-900',
  },
  0: {
    bg: 'bg-slate-100 border-slate-300',
    badge: 'bg-slate-700 text-white',
    accent: 'text-slate-800',
  },
};

function deriveInitialQueueStatus(item: BatchItem): QueueStatus {
  if (item.queueStatus) return item.queueStatus;
  if (item.shippingStatus === 'embarcado') return 'embarcado';
  if (item.shippingStatus === 'carregado' || item.shippingStatus === 'separado') {
    return 'pronto_embalado';
  }
  if (item.productionStatus === 'concluido') return 'pronto_embalado';
  if (item.productionStatus === 'em_fabricacao') return 'em_producao';
  return 'na_fila';
}

export function WeeklyQueueModule({
  batches,
  batchItems,
  specialDeadlines,
  calendarExceptions,
  productRoutings,
  importVersion = 0,
  canReorder,
  canUpdateStatus,
  canEditLaminado = false,
  canEditRevestimento = false,
  isAdmin,
  loading,
  onUpdateQueueItem,
  onReorderQueueItems,
  onUpdateStageProgress,
  onUpdateLaminadoAp,
  onUpdateRevestimento,
  onUpdateItemMovement,
  onCancelOrderByNumber,
}: Props) {
  const today = todayISO();
  const currentShipWeekMonday = getMondayOfWeek(today);

  const [batchFilter, setBatchFilter] = useState<string>('ALL');
  const [selectedShipMonday, setSelectedShipMonday] = useState<string>(() =>
    getMondayOfWeek(todayISO()),
  );
  const userPickedWeekRef = useRef(false);
  const lastImportVersionRef = useRef(importVersion);

  // Filters
  const [search, setSearch] = useState('');
  const [waveFilter, setWaveFilter] = useState<'ALL' | '1' | '2' | '3' | '0'>('ALL');
  const [ufFilter, setUfFilter] = useState<string>('ALL');
  const [fabFilter, setFabFilter] = useState<'ALL' | FabricationType>('ALL');
  const [sectorPendingFilter, setSectorPendingFilter] = useState<'ALL' | ProductionSector>('ALL');
  const [onlySpecials, setOnlySpecials] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [showCancelled, setShowCancelled] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [movementFeedback, setMovementFeedback] = useState<string | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [printFeedback, setPrintFeedback] = useState<string | null>(null);

  // Close print preview modal on Escape
  useEffect(() => {
    if (!printOpen) {
      setPrintFeedback(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPrintOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [printOpen]);

  const weightMap = useMemo(
    () => buildCalendarWeightMap(calendarExceptions),
    [calendarExceptions],
  );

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

  const routingByProductKey = useMemo(() => {
    const map = new Map<string, ProductRouting>();
    for (const pr of productRoutings) {
      map.set(pr.id, pr);
      const normKey = normalizeProductRoutingKey(pr.productCode);
      if (normKey) map.set(normKey, pr);
    }
    return map;
  }, [productRoutings]);

  // Build unified entries across all weeks so we can discover populated weeks and filter cleanly
  const allEntries = useMemo<QueuedEntry[]>(() => {
    const deadlineByBatchPedido = new Map<string, BatchSpecialDeadline>();
    const deadlineByPedido = new Map<string, BatchSpecialDeadline>();
    for (const sd of specialDeadlines) {
      const bpKey = `${sd.batchCode.trim().toUpperCase()}__${sd.pedido.trim().toUpperCase()}`;
      deadlineByBatchPedido.set(bpKey, sd);
      deadlineByPedido.set(sd.pedido.trim().toUpperCase(), sd);
    }

    const matchedDeadlineIds = new Set<string>();
    const entries: QueuedEntry[] = [];

    for (const item of batchItems) {
      const batchKey = item.lote.trim().toUpperCase();
      const repKey = item.pedidoClienteRep.trim().toUpperCase();
      const intKey = item.pedido.trim().toUpperCase();
      const matchedSd =
        (repKey ? deadlineByBatchPedido.get(`${batchKey}__${repKey}`) : undefined) ??
        (intKey ? deadlineByBatchPedido.get(`${batchKey}__${intKey}`) : undefined) ??
        (repKey ? deadlineByPedido.get(repKey) : undefined) ??
        (intKey ? deadlineByPedido.get(intKey) : undefined);

      if (matchedSd) {
        matchedDeadlineIds.add(matchedSd.id);
      }

      const batchInfo = batchByCode.get(batchKey);
      const standardShipDate = batchInfo
        ? item.productLine === 'LINHA_2'
          ? batchInfo.metrics.expeditionWeekLine2Start
          : batchInfo.metrics.expeditionWeekLine1Start
        : '';

      const effectiveShipDate =
        matchedSd?.specialLoadDate ||
        (item.dataEntrega && parseISODate(item.dataEntrega) ? item.dataEntrega : standardShipDate);

      if (!effectiveShipDate || !parseISODate(effectiveShipDate)) continue;
      // Factory completion target: 1 week (5 business days) before loading week,
      // skipping Mafra-SC collective vacation (18/12/2026–10/01/2027) and holidays
      const deadlineInfo = computeFactoryDeadline(effectiveShipDate, weightMap);
      const {
        shippingWeekMonday,
        productionWeekMonday,
        factoryDeadlineDate,
        cutoffTime,
        adjustedForException,
        adjustmentReason,
      } = deadlineInfo;

      const movement = getItemMovementStatus(item);
      const batchCls = classifyBatchByCode(item.lote);
      const obsNorm = `${item.observacoes || ''} ${(item.badges || []).join(' ')}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      const hasTurboOrSub =
        /ENTREGA\s+TURBO|\bTURBO\b/.test(obsNorm) || movement.isSubstitution;
      const validation = validateDeliveryWindow(item, batchByCode);
      const isTurboOrEarly =
        Boolean(matchedSd) ||
        movement.isAnticipated ||
        hasTurboOrSub ||
        validation.status === 'adiantado';

      const { wave, uf, isRedespacho } = classifyPriorityWave(
        item.uf || item.nomeEstado,
        isTurboOrEarly,
        item.lote,
      );
      const normFabrication = normalizeFabricationType(item.tipoFabricacao);

      // Resolve routing stages: item's stored stages > raw etapaA..E > memorized product_routings
      let routingStages: RoutingStage[] =
        item.routingStages && item.routingStages.length > 0 ? item.routingStages : [];
      if (
        routingStages.length === 0 &&
        (item.etapaA || item.etapaB || item.etapaC || item.etapaD || item.etapaE)
      ) {
        routingStages = parseRoutingStages(
          item.etapaA,
          item.etapaB,
          item.etapaC,
          item.etapaD,
          item.etapaE,
        );
      }
      if (routingStages.length === 0 && item.produto) {
        const prodKey = normalizeProductRoutingKey(item.produto);
        const memorized = prodKey ? routingByProductKey.get(prodKey) : undefined;
        if (memorized && memorized.routingStages && memorized.routingStages.length > 0) {
          routingStages = memorized.routingStages;
        }
      }

      const hasTapecaria = hasTapecariaInRouting(routingStages, [
        item.etapaA,
        item.etapaB,
        item.etapaC,
        item.etapaD,
        item.etapaE,
      ]);

      const completed = isBatchItemCompleted(item, routingStages);
      const overdue = computeOverdueInfo(factoryDeadlineDate, completed, today);

      const resolvedLaminadoAp =
        item.laminadoAp ||
        extractLaminadoAp(item.descricao, '', item.opcionais, [item.observacoes]);
      const resolvedRevestimento =
        item.revestimento ||
        extractRevestimento(item.descricao, '', item.opcionais, [item.observacoes]);

      entries.push({
        key: item.id,
        kind: 'batch_item',
        item,
        deadline: matchedSd,
        batchCode: item.lote,
        pedido: getPrimaryOrderNumber(item),
        internalPedido: getSecondaryInternalOrder(item),
        produto: item.produto,
        descricao: item.descricao,
        laminadoAp: resolvedLaminadoAp,
        revestimento: resolvedRevestimento,
        cleanOpcionais: cleanOptionalDisplay(
          item.opcionais || '',
          resolvedLaminadoAp,
          resolvedRevestimento,
        ),
        observacoes: String(item.observacoes || '').trim(),
        tipoFabricacao: normFabrication,
        quantidade: item.quantidade,
        upTotal: item.upTotal,
        uf,
        nomeEstado: item.nomeEstado,
        isRedespacho,
        isSpecial: item.isSpecial || Boolean(item.pesCode) || normFabrication !== 'INTERNA',
        pesCode: item.pesCode,
        isTurboOrEarly,
        specialCategory:
          matchedSd?.category ||
          (hasTurboOrSub ? 'ENTREGA TURBO / SUBSTITUIÇÃO' : validation.status === 'adiantado' ? 'ANTECIPADO' : ''),
        productionBookPage: matchedSd?.productionBookPage || '',
        effectiveShipDate,
        shippingWeekMonday,
        productionWeekMonday,
        factoryDeadlineDate,
        cutoffTime,
        adjustedForException,
        adjustmentReason,
        isCompleted: completed,
        isOverdue: overdue.isOverdue,
        overdueDays: overdue.overdueDays,
        overdueLabel: overdue.label,
        wave,
        hasTapecaria,
        queueOrder: typeof item.queueOrder === 'number' ? item.queueOrder : isTurboOrEarly ? 500 : 1000,
        queueStatus: deriveInitialQueueStatus(item),
        routingStages,
        stageProgress: item.stageProgress ?? {},
        movement,
        isCancelled: movement.isCancelled,
        isAnticipated: movement.isAnticipated,
        isSubstitution: movement.isSubstitution,
        replacesOrder: movement.replacesOrder,
        isTerceirizadoZeallBatch: batchCls.category === 'terceirizados_zeall',
      });
    }

    // Add standalone manual special deadlines whose pedidos aren't yet in batch_items
    for (const sd of specialDeadlines) {
      if (matchedDeadlineIds.has(sd.id)) continue;
      if (!sd.specialLoadDate || !parseISODate(sd.specialLoadDate)) continue;
      const deadlineInfo = computeFactoryDeadline(sd.specialLoadDate, weightMap);
      const overdue = computeOverdueInfo(deadlineInfo.factoryDeadlineDate, false, today);

      entries.push({
        key: `sd_${sd.id}`,
        kind: 'manual_deadline',
        deadline: sd,
        batchCode: sd.batchCode,
        pedido: sd.pedido,
        internalPedido: '',
        produto: 'Prazo Especial',
        descricao: sd.category,
        laminadoAp: '',
        revestimento: '',
        cleanOpcionais: '',
        observacoes: String(sd.notes || '').trim(),
        tipoFabricacao: '—',
        quantidade: 0,
        upTotal: 0,
        uf: '',
        nomeEstado: '',
        isRedespacho: false,
        isSpecial: false,
        pesCode: '',
        isTurboOrEarly: true,
        specialCategory: sd.category,
        productionBookPage: sd.productionBookPage,
        effectiveShipDate: sd.specialLoadDate,
        shippingWeekMonday: deadlineInfo.shippingWeekMonday,
        productionWeekMonday: deadlineInfo.productionWeekMonday,
        factoryDeadlineDate: deadlineInfo.factoryDeadlineDate,
        cutoffTime: deadlineInfo.cutoffTime,
        adjustedForException: deadlineInfo.adjustedForException,
        adjustmentReason: deadlineInfo.adjustmentReason,
        isCompleted: false,
        isOverdue: overdue.isOverdue,
        overdueDays: overdue.overdueDays,
        overdueLabel: overdue.label,
        wave: 1, // Antecipado / Turbo enters ONDA 1
        hasTapecaria: false,
        queueOrder: 100,
        queueStatus: 'na_fila',
        routingStages: [],
        stageProgress: {},
        movement: {
          isAnticipated: true,
          isCancelled: false,
          isSubstitution: false,
          replacesOrder: '',
        },
        isCancelled: false,
        isAnticipated: true,
        isSubstitution: false,
        replacesOrder: '',
        isTerceirizadoZeallBatch: false,
      });
    }

    return entries;
  }, [batchItems, specialDeadlines, batchByCode, routingByProductKey, weightMap, today]);

  // Index of active (non-cancelled) items per order number so substitution items can offer 1-click cancel of old order
  const activeOrderItemsByNum = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of batchItems) {
      if (getItemMovementStatus(item).isCancelled) continue;
      const keys = new Set<string>();
      const rep = String(item.pedidoClienteRep || '').trim().toUpperCase();
      const internal = String(item.pedido || '').trim().toUpperCase();
      if (rep) keys.add(rep);
      if (internal) keys.add(internal);
      for (const k of keys) {
        const list = map.get(k) ?? [];
        list.push(item.id);
        map.set(k, list);
      }
    }
    return map;
  }, [batchItems]);

  const countActiveMatchingOrder = (orderNum: string, excludeItemId?: string): number => {
    const norm = orderNum.trim().toUpperCase();
    if (!norm) return 0;
    const ids = activeOrderItemsByNum.get(norm);
    if (!ids) return 0;
    return excludeItemId ? ids.filter((id) => id !== excludeItemId).length : ids.length;
  };

  // Active (non-cancelled) entries only — cancelled items are excluded from production waves, KPIs & PDFs
  const activeAllEntries = useMemo(
    () => allEntries.filter((e) => !e.isCancelled),
    [allEntries],
  );

  // Active batches list (registered batches + distinct item batches) with live item count
  const availableBatches = useMemo(() => {
    const map = new Map<string, { code: string; itemCount: number }>();

    for (const b of batches) {
      const code = b.batchCode.trim();
      const key = code.toUpperCase();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, { code, itemCount: 0 });
      }
    }

    for (const e of activeAllEntries) {
      const code = e.batchCode.trim();
      const key = code.toUpperCase();
      if (!key) continue;
      const curr = map.get(key) ?? { code, itemCount: 0 };
      if (!e.isCompleted || showCompleted) {
        curr.itemCount++;
      }
      map.set(key, curr);
    }

    return Array.from(map.values()).sort((a, b) =>
      a.code.localeCompare(b.code, 'pt-BR', { numeric: true }),
    );
  }, [batches, activeAllEntries, showCompleted]);

  // Active entries scoped by Lote filter (excluding cancelled items)
  const batchScopedEntries = useMemo(() => {
    if (batchFilter === 'ALL') return activeAllEntries;
    return activeAllEntries.filter((e) => e.batchCode.trim().toUpperCase() === batchFilter);
  }, [activeAllEntries, batchFilter]);

  // Cancelled entries in the current Lote + Semana scope (for optional inspection & reactivation)
  const cancelledEntriesInScope = useMemo(() => {
    return allEntries.filter((e) => {
      if (!e.isCancelled) return false;
      if (batchFilter !== 'ALL' && e.batchCode.trim().toUpperCase() !== batchFilter) return false;
      if (selectedShipMonday !== 'ALL' && e.shippingWeekMonday !== selectedShipMonday) return false;
      return true;
    });
  }, [allEntries, batchFilter, selectedShipMonday]);

  // Discover all relevant shipping weeks (combining registered batches + items matching Lote)
  const availableShipWeeks = useMemo(() => {
    const map = new Map<
      string,
      { shipMondayISO: string; itemCount: number; batchTags: Set<string> }
    >();

    for (const b of batches) {
      const normCode = b.batchCode.trim().toUpperCase();
      if (batchFilter !== 'ALL' && normCode !== batchFilter) continue;
      const m = batchByCode.get(normCode)?.metrics;
      if (!m) continue;
      if (m.expeditionWeekLine1Start) {
        const shipMon = getMondayOfWeek(m.expeditionWeekLine1Start);
        if (shipMon) {
          const curr = map.get(shipMon) ?? {
            shipMondayISO: shipMon,
            itemCount: 0,
            batchTags: new Set(),
          };
          curr.batchTags.add(b.batchCode);
          map.set(shipMon, curr);
        }
      }
      if (m.expeditionWeekLine2Start) {
        const shipMon = getMondayOfWeek(m.expeditionWeekLine2Start);
        if (shipMon) {
          const curr = map.get(shipMon) ?? {
            shipMondayISO: shipMon,
            itemCount: 0,
            batchTags: new Set(),
          };
          curr.batchTags.add(b.batchCode);
          map.set(shipMon, curr);
        }
      }
    }

    for (const e of batchScopedEntries) {
      const curr = map.get(e.shippingWeekMonday) ?? {
        shipMondayISO: e.shippingWeekMonday,
        itemCount: 0,
        batchTags: new Set(),
      };
      if (!e.isCompleted || showCompleted) {
        curr.itemCount++;
      }
      map.set(e.shippingWeekMonday, curr);
    }

    return Array.from(map.values()).sort((a, b) =>
      a.shipMondayISO.localeCompare(b.shipMondayISO),
    );
  }, [batches, batchByCode, batchScopedEntries, batchFilter, showCompleted]);

  // Reset manual week lock whenever a new spreadsheet import completes
  useEffect(() => {
    if (importVersion !== lastImportVersionRef.current) {
      lastImportVersionRef.current = importVersion;
      userPickedWeekRef.current = false;
    }
  }, [importVersion]);

  // Auto-jump to first shipping week with active items whenever current week is empty and user hasn't manually picked a week
  useEffect(() => {
    if (loading || userPickedWeekRef.current || selectedShipMonday === 'ALL') return;
    const hasInCurrent = batchScopedEntries.some(
      (e) =>
        !e.isCompleted &&
        (e.shippingWeekMonday === selectedShipMonday ||
          (selectedShipMonday >= currentShipWeekMonday &&
            e.isOverdue &&
            e.shippingWeekMonday < selectedShipMonday)),
    );
    if (hasInCurrent) return;
    const firstPopulated = availableShipWeeks.find((w) => w.itemCount > 0);
    if (firstPopulated && firstPopulated.shipMondayISO !== selectedShipMonday) {
      setSelectedShipMonday(firstPopulated.shipMondayISO);
    }
  }, [
    loading,
    batchScopedEntries,
    selectedShipMonday,
    currentShipWeekMonday,
    availableShipWeeks,
    importVersion,
  ]);

  // Highlight active shipping dates on the monthly calendar popover
  const shipDatesWithOrders = useMemo(() => {
    const set = new Set<string>();
    for (const e of batchScopedEntries) {
      if ((!e.isCompleted || showCompleted) && e.effectiveShipDate) {
        set.add(e.effectiveShipDate);
      }
    }
    return set;
  }, [batchScopedEntries, showCompleted]);

  // Raw entries in the selected shipping week (or all shipping weeks, avoiding duplicating overdue carry-over)
  const rawWeekEntries = useMemo(() => {
    if (selectedShipMonday === 'ALL') {
      return batchScopedEntries.filter((e) => e.isCompleted || !e.isOverdue);
    }
    return batchScopedEntries.filter((e) => e.shippingWeekMonday === selectedShipMonday);
  }, [batchScopedEntries, selectedShipMonday]);

  const completedInWeekCount = useMemo(() => {
    if (selectedShipMonday === 'ALL') {
      return batchScopedEntries.filter((e) => e.isCompleted).length;
    }
    return rawWeekEntries.filter((e) => e.isCompleted).length;
  }, [batchScopedEntries, rawWeekEntries, selectedShipMonday]);

  // Hide completed orders from active schedule unless PCP toggles "Concluídos"
  const weekEntries = useMemo(
    () => (showCompleted ? rawWeekEntries : rawWeekEntries.filter((e) => !e.isCompleted)),
    [rawWeekEntries, showCompleted],
  );

  // Carry-over of uncompleted overdue orders from previous weeks onto current/following week schedule
  const rawOverdueCarryOver = useMemo(() => {
    if (selectedShipMonday === 'ALL') {
      return batchScopedEntries.filter((e) => !e.isCompleted && e.isOverdue);
    }
    if (selectedShipMonday < currentShipWeekMonday) return [];
    return batchScopedEntries.filter(
      (e) => !e.isCompleted && e.isOverdue && e.shippingWeekMonday < selectedShipMonday,
    );
  }, [batchScopedEntries, selectedShipMonday, currentShipWeekMonday]);

  const combinedScopeEntries = useMemo(
    () => [...rawOverdueCarryOver, ...weekEntries],
    [rawOverdueCarryOver, weekEntries],
  );

  const availableUfs = useMemo(() => {
    const set = new Set<string>();
    for (const e of combinedScopeEntries) {
      if (e.uf) set.add(e.uf);
    }
    return Array.from(set).sort();
  }, [combinedScopeEntries]);

  // Pending counts per production sector across active week + carried-over overdue items
  const sectorPendingStats = useMemo(() => {
    const counts: Record<ProductionSector, number> = {
      marcenaria: 0,
      tampos: 0,
      montagem: 0,
      pintura: 0,
      tapecaria: 0,
      expedicao: 0,
      almoxarifado: 0,
    };
    let entriesWithRouting = 0;

    for (const e of combinedScopeEntries) {
      if (e.isCompleted || e.routingStages.length === 0) continue;
      entriesWithRouting++;
      const pendingSectorsInOrder = new Set<ProductionSector>();
      for (const st of e.routingStages) {
        const status = e.stageProgress[st.key] ?? 'pendente';
        if (status !== 'concluido') {
          pendingSectorsInOrder.add(st.sector);
        }
      }
      for (const sec of pendingSectorsInOrder) {
        counts[sec]++;
      }
    }
    return { counts, entriesWithRouting };
  }, [combinedScopeEntries]);

  const matchesActiveFilters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (e: QueuedEntry): boolean => {
      if (waveFilter !== 'ALL' && String(e.wave) !== waveFilter) return false;
      if (ufFilter !== 'ALL' && e.uf !== ufFilter) return false;
      if (fabFilter !== 'ALL' && e.tipoFabricacao !== fabFilter) return false;
      if (onlySpecials && !e.isSpecial) return false;
      if (sectorPendingFilter !== 'ALL') {
        const hasPendingInSector = e.routingStages.some(
          (st) =>
            st.sector === sectorPendingFilter &&
            (e.stageProgress[st.key] ?? 'pendente') !== 'concluido',
        );
        if (!hasPendingInSector) return false;
      }
      if (
        q &&
        !e.pedido.toLowerCase().includes(q) &&
        !e.internalPedido.toLowerCase().includes(q) &&
        !e.batchCode.toLowerCase().includes(q) &&
        !e.produto.toLowerCase().includes(q) &&
        !e.descricao.toLowerCase().includes(q) &&
        !e.laminadoAp.toLowerCase().includes(q) &&
        !e.revestimento.toLowerCase().includes(q) &&
        !e.observacoes.toLowerCase().includes(q) &&
        !e.specialCategory.toLowerCase().includes(q) &&
        !(e.item?.pedidoClienteRep || '').toLowerCase().includes(q) &&
        !(e.item?.pedido || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    };
  }, [waveFilter, ufFilter, fabFilter, sectorPendingFilter, onlySpecials, search]);

  // Filtered carried-over overdue items (sorted by most overdue first, then Tapeçaria priority, then wave)
  const overdueCarryOverEntries = useMemo(() => {
    return rawOverdueCarryOver
      .filter(matchesActiveFilters)
      .sort(
        (a, b) =>
          b.overdueDays - a.overdueDays ||
          (a.hasTapecaria === b.hasTapecaria ? 0 : a.hasTapecaria ? -1 : 1) ||
          a.wave - b.wave ||
          a.effectiveShipDate.localeCompare(b.effectiveShipDate) ||
          a.pedido.localeCompare(b.pedido),
      );
  }, [rawOverdueCarryOver, matchesActiveFilters]);

  // Filtered entries for the selected week / custom range
  const filteredEntries = useMemo(
    () => weekEntries.filter(matchesActiveFilters),
    [weekEntries, matchesActiveFilters],
  );

  // Group into Priority Waves (1, 2, 3, and 0 if present), sorting Tapeçaria items first inside each wave
  const groupedByWave = useMemo(() => {
    const groups: Record<PriorityWave, QueuedEntry[]> = { 1: [], 2: [], 3: [], 0: [] };
    for (const e of filteredEntries) {
      groups[e.wave].push(e);
    }
    for (const w of [1, 2, 3, 0] as PriorityWave[]) {
      groups[w].sort(
        (a, b) =>
          (a.isCompleted === b.isCompleted ? 0 : a.isCompleted ? 1 : -1) ||
          (a.isAnticipated === b.isAnticipated ? 0 : a.isAnticipated ? -1 : 1) ||
          (a.hasTapecaria === b.hasTapecaria ? 0 : a.hasTapecaria ? -1 : 1) ||
          a.queueOrder - b.queueOrder ||
          (a.isTurboOrEarly === b.isTurboOrEarly ? 0 : a.isTurboOrEarly ? -1 : 1) ||
          a.effectiveShipDate.localeCompare(b.effectiveShipDate) ||
          a.pedido.localeCompare(b.pedido),
      );
    }
    return groups;
  }, [filteredEntries]);

  const selectedShipMeta = useMemo(
    () =>
      selectedShipMonday !== 'ALL'
        ? getShippingWeekMeta(selectedShipMonday, weightMap)
        : null,
    [selectedShipMonday, weightMap],
  );

  const selectedBatchLabel = useMemo(() => {
    if (batchFilter === 'ALL') return 'Todos os Lotes';
    const found = availableBatches.find((b) => b.code.toUpperCase() === batchFilter);
    return `Lote ${found?.code ?? batchFilter}`;
  }, [batchFilter, availableBatches]);

  // Reference UP goal for the selected shipping week (or active batch)
  const weekReferenceUpGoal = useMemo(() => {
    if (batchFilter !== 'ALL') {
      const match = batchByCode.get(batchFilter);
      if (match?.batch.weeklyUpGoal) return match.batch.weeklyUpGoal;
    }
    if (selectedShipMeta) {
      const matchingBatches = batches.filter((b) => {
        const m = batchByCode.get(b.batchCode.trim().toUpperCase())?.metrics;
        if (!m) return false;
        return (
          getMondayOfWeek(m.expeditionWeekLine1Start) === selectedShipMeta.shipMonday ||
          getMondayOfWeek(m.expeditionWeekLine2Start) === selectedShipMeta.shipMonday
        );
      });
      if (matchingBatches.length > 0) {
        return Math.max(...matchingBatches.map((b) => b.weeklyUpGoal || 4200));
      }
    }
    return batches.length > 0 ? batches[batches.length - 1].weeklyUpGoal || 4200 : 4200;
  }, [batches, batchByCode, batchFilter, selectedShipMeta]);

  const capacitySummary = useMemo(() => {
    if (selectedShipMeta) {
      const sched = getWeekDailySchedule5x2(
        selectedShipMeta.prodMonday,
        weightMap,
        weekReferenceUpGoal,
        42,
      );
      return {
        effectiveHours: sched.totalEffectiveHours,
        workdays: sched.totalWorkdays,
        upGoal: sched.adjustedWeeklyUpGoal,
        activeWeeksCount: 1,
      };
    }

    const distinctProdMondays = new Set<string>();
    for (const e of combinedScopeEntries) {
      if (e.productionWeekMonday) distinctProdMondays.add(e.productionWeekMonday);
    }
    if (distinctProdMondays.size === 0) {
      const fallback = getWeekDailySchedule5x2(
        currentShipWeekMonday,
        weightMap,
        weekReferenceUpGoal,
        42,
      );
      return {
        effectiveHours: fallback.totalEffectiveHours,
        workdays: fallback.totalWorkdays,
        upGoal: fallback.adjustedWeeklyUpGoal,
        activeWeeksCount: 0,
      };
    }

    let totalHours = 0;
    let totalDays = 0;
    let totalGoal = 0;
    for (const prodMon of distinctProdMondays) {
      const sched = getWeekDailySchedule5x2(prodMon, weightMap, weekReferenceUpGoal, 42);
      totalHours += sched.totalEffectiveHours;
      totalDays += sched.totalWorkdays;
      totalGoal += sched.adjustedWeeklyUpGoal;
    }
    return {
      effectiveHours: Math.round(totalHours * 10) / 10,
      workdays: Math.round(totalDays * 10) / 10,
      upGoal: Math.round(totalGoal),
      activeWeeksCount: distinctProdMondays.size,
    };
  }, [selectedShipMeta, combinedScopeEntries, weightMap, weekReferenceUpGoal, currentShipWeekMonday]);

  const activeEffectiveHours = capacitySummary.effectiveHours;
  const activeWorkdays = capacitySummary.workdays;
  const activeUpGoal = capacitySummary.upGoal;

  const hasActiveFilters =
    batchFilter !== 'ALL' ||
    waveFilter !== 'ALL' ||
    ufFilter !== 'ALL' ||
    fabFilter !== 'ALL' ||
    sectorPendingFilter !== 'ALL' ||
    onlySpecials ||
    search.trim().length > 0;

  // Totals & Wave distribution synchronized with active Lote/Semana + overdue carry-overs AND active filters
  const weekTotals = useMemo(() => {
    let pieces = 0;
    let ups = 0;
    let readyCount = 0;
    let overdueCount = 0;
    let overduePieces = 0;
    let overdueUps = 0;

    const byWave: Record<PriorityWave, { count: number; pieces: number; ups: number }> = {
      1: { count: 0, pieces: 0, ups: 0 },
      2: { count: 0, pieces: 0, ups: 0 },
      3: { count: 0, pieces: 0, ups: 0 },
      0: { count: 0, pieces: 0, ups: 0 },
    };

    for (const e of overdueCarryOverEntries) {
      overdueCount++;
      overduePieces += e.quantidade;
      overdueUps += e.upTotal;
      pieces += e.quantidade;
      ups += e.upTotal;
    }

    for (const e of filteredEntries) {
      if (e.isCompleted) continue; // Keep KPI load focused on active remaining work
      pieces += e.quantidade;
      ups += e.upTotal;
      if (e.queueStatus === 'pronto_embalado') {
        readyCount++;
      }
      byWave[e.wave].count++;
      byWave[e.wave].pieces += e.quantidade;
      byWave[e.wave].ups += e.upTotal;
    }

    for (const w of [1, 2, 3, 0] as PriorityWave[]) {
      byWave[w].ups = Math.round(byWave[w].ups * 10) / 10;
    }

    const activeCount =
      overdueCarryOverEntries.length + filteredEntries.filter((e) => !e.isCompleted).length;

    return {
      count: activeCount,
      pieces,
      ups: Math.round(ups * 10) / 10,
      readyCount,
      overdueCount,
      overduePieces,
      overdueUps: Math.round(overdueUps * 10) / 10,
      byWave,
    };
  }, [filteredEntries, overdueCarryOverEntries]);

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (batchFilter !== 'ALL') {
      parts.push(selectedBatchLabel);
    }
    if (selectedShipMonday === 'ALL') {
      parts.push('Todas as Semanas de Embarque');
    }
    if (sectorPendingFilter !== 'ALL') {
      parts.push(`Pendentes em: ${PRODUCTION_SECTOR_LABELS[sectorPendingFilter]}`);
    }
    if (fabFilter !== 'ALL') {
      parts.push(`Somente ${FABRICATION_LABELS[fabFilter]}`);
    }
    if (waveFilter !== 'ALL') {
      const wMeta = PRIORITY_WAVES[Number(waveFilter) as PriorityWave];
      parts.push(`${wMeta.code} (${wMeta.shippingDayLabel})`);
    }
    if (ufFilter !== 'ALL') {
      parts.push(`UF: ${ufFilter}`);
    }
    if (onlySpecials) {
      parts.push('Somente Nº PES / Especiais');
    }
    if (showCompleted) {
      parts.push('Incluindo concluídos');
    }
    if (search.trim()) {
      parts.push(`Busca: "${search.trim()}"`);
    }
    return parts.length > 0 ? parts.join(' · ') : 'Todos os pedidos ativos da semana';
  }, [
    batchFilter,
    selectedBatchLabel,
    selectedShipMonday,
    sectorPendingFilter,
    fabFilter,
    waveFilter,
    ufFilter,
    onlySpecials,
    showCompleted,
    search,
  ]);

  const selectShipMonday = (shipMondayISO: string, markUserPicked = true) => {
    if (markUserPicked) {
      userPickedWeekRef.current = true;
    }
    setSelectedShipMonday(shipMondayISO);
  };

  const handleShiftShipWeek = (deltaDays: -7 | 7) => {
    if (selectedShipMonday === 'ALL') {
      const firstPopulated = availableShipWeeks.find((w) => w.itemCount > 0);
      selectShipMonday(firstPopulated?.shipMondayISO ?? currentShipWeekMonday, true);
      return;
    }
    selectShipMonday(addDaysISO(selectedShipMonday, deltaDays), true);
  };

  const handleBatchFilterChange = (nextBatch: string) => {
    setBatchFilter(nextBatch);
    if (nextBatch !== 'ALL' && selectedShipMonday !== 'ALL') {
      const hasInCurrentWeek = activeAllEntries.some((e) => {
        if (e.batchCode.trim().toUpperCase() !== nextBatch) return false;
        if (!showCompleted && e.isCompleted) return false;
        return (
          e.shippingWeekMonday === selectedShipMonday ||
          (selectedShipMonday >= currentShipWeekMonday &&
            !e.isCompleted &&
            e.isOverdue &&
            e.shippingWeekMonday < selectedShipMonday)
        );
      });
      if (!hasInCurrentWeek) {
        userPickedWeekRef.current = true;
        setSelectedShipMonday('ALL');
      }
    }
  };

  const handleMoveInWave = async (
    waveEntries: QueuedEntry[],
    idx: number,
    direction: -1 | 1,
  ) => {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= waveEntries.length) return;
    const current = waveEntries[idx];
    const neighbor = waveEntries[targetIdx];
    if (current.kind !== 'batch_item' || neighbor.kind !== 'batch_item') return;
    // Keep Tapeçaria priority items pinned above standard items within each wave
    if (current.hasTapecaria !== neighbor.hasTapecaria) return;

    // Assign clean sequential order numbers (10, 20, 30...) for all batch_items in this wave
    const reordered = [...waveEntries];
    reordered[idx] = neighbor;
    reordered[targetIdx] = current;

    const updates: Array<{ itemId: string; queueOrder: number }> = [];
    reordered.forEach((entry, i) => {
      if (entry.kind === 'batch_item' && entry.item) {
        const nextOrder = (i + 1) * 10;
        if (entry.queueOrder !== nextOrder) {
          updates.push({ itemId: entry.item.id, queueOrder: nextOrder });
        }
      }
    });

    if (updates.length === 0) return;
    setBusyId(current.key);
    try {
      await onReorderQueueItems(updates);
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (entry: QueuedEntry, nextStatus: QueueStatus) => {
    if (entry.kind !== 'batch_item' || !entry.item) return;
    setBusyId(entry.key);
    try {
      await onUpdateQueueItem(entry.item.id, { queueStatus: nextStatus });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleStageStatus = async (entry: QueuedEntry, stage: RoutingStage) => {
    if (entry.kind !== 'batch_item' || !entry.item || !canUpdateStatus) return;
    if (!isAdmin && entry.item.shippingStatus === 'embarcado') return;
    const currentStatus: StageStatus = entry.stageProgress[stage.key] ?? 'pendente';
    const nextStatus = nextStageStatus(currentStatus);
    const nextMap: Record<string, StageStatus> = {
      ...entry.stageProgress,
      [stage.key]: nextStatus,
    };

    const allCompleted =
      entry.routingStages.length > 0 &&
      entry.routingStages.every((st) => (nextMap[st.key] ?? 'pendente') === 'concluido');
    const hasProgress = entry.routingStages.some(
      (st) => (nextMap[st.key] ?? 'pendente') !== 'pendente',
    );

    setBusyId(`${entry.key}__${stage.key}`);
    try {
      await onUpdateStageProgress(entry.item.id, nextMap, {
        allCompleted,
        hasProgress,
        currentQueueStatus: entry.queueStatus,
      });
    } finally {
      setBusyId(null);
    }
  };

  const wavesToRender: PriorityWave[] =
    groupedByWave[0].length > 0 ? [1, 2, 3, 0] : [1, 2, 3];

  const loadPct =
    activeUpGoal > 0 ? Math.round((weekTotals.ups / activeUpGoal) * 100) : 0;

  const printWavesToRender: PriorityWave[] = useMemo(() => {
    const base: PriorityWave[] = groupedByWave[0].length > 0 ? [1, 2, 3, 0] : [1, 2, 3];
    if (waveFilter !== 'ALL') {
      return base.filter((w) => String(w) === waveFilter);
    }
    return base;
  }, [groupedByWave, waveFilter]);

  const mapEntryToReportRow = (entry: QueuedEntry, idx: number, includeWaveTag = false) => {
    const tags: string[] = [];
    if (entry.isOverdue) tags.push(entry.overdueLabel.toUpperCase());
    if (includeWaveTag && entry.wave > 0) tags.push(PRIORITY_WAVES[entry.wave].code);
    if (entry.isAnticipated) tags.push('ANTECIPADO');
    if (entry.isSubstitution) {
      tags.push(
        entry.replacesOrder
          ? `SUBSTITUIÇÃO (ex-pedido ${entry.replacesOrder})`
          : 'SUBSTITUIÇÃO',
      );
    }
    if (entry.isTerceirizadoZeallBatch) tags.push('TERC. ZEALL · QUI');
    if (entry.hasTapecaria) tags.push('PRIORIDADE TAPEÇARIA');
    if (entry.productionBookPage) tags.push(`PÁG ${entry.productionBookPage}`);
    if (entry.pesCode) tags.push(entry.pesCode);
    if (entry.isTurboOrEarly && !entry.isAnticipated && !entry.isSubstitution) {
      tags.push('PRIORIDADE');
    }
    return {
      orderLabel: entry.kind === 'batch_item' ? String(idx + 1).padStart(2, '0') : 'ESP',
      pedido: entry.pedido,
      internalPedido: entry.internalPedido,
      tags,
      lote: entry.batchCode,
      productTitle: `${entry.produto}${entry.descricao ? ` — ${entry.descricao}` : ''}`,
      pintura: entry.item?.descricaoPintura || '',
      laminadoAp: entry.laminadoAp,
      revestimento: entry.revestimento,
      opcionais: entry.cleanOpcionais,
      observacoes: entry.observacoes || '',
      routingSummary: formatRoutingSummaryText(entry.routingStages),
      specialCategory: entry.isTurboOrEarly ? entry.specialCategory : '',
      tipoFabricacao: getFabricationShortLabel(entry.tipoFabricacao),
      uf: entry.uf || '—',
      isRedespacho: entry.isRedespacho,
      shipDate: formatBRDate(entry.effectiveShipDate),
      qtyLabel: entry.kind === 'batch_item' ? formatInt(entry.quantidade) : '—',
      upsLabel: entry.kind === 'batch_item' ? formatDecimal(entry.upTotal, 1) : '—',
    };
  };

  const deadlineSummaryLabel = selectedShipMeta
    ? `${selectedShipMeta.deadlineWeekdayShort} ${formatBRDate(
        selectedShipMeta.deadline.factoryDeadlineDate,
      )} às ${selectedShipMeta.deadline.cutoffTime}${
        selectedShipMeta.deadline.adjustedForException &&
        selectedShipMeta.deadline.adjustmentReason
          ? ` (antecipado: ${selectedShipMeta.deadline.adjustmentReason})`
          : ''
      }`
    : '1 semana útil antes da data de embarque de cada pedido';

  const buildWeeklyReportData = (): WeeklyLeaderReportData => {
    const reportWaves: WeeklyLeaderReportData['waves'] = [];

    if (overdueCarryOverEntries.length > 0) {
      reportWaves.push({
        wave: -1,
        title: 'PENDÊNCIAS / ATRASADOS DE SEMANAS ANTERIORES — PRIORIDADE IMEDIATA',
        regionsSummary:
          'Pedidos não concluídos com prazo fabril vencido em semanas anteriores — concluir antes da carga regular da semana.',
        totalItems: overdueCarryOverEntries.length,
        totalPiecesLabel: formatInt(weekTotals.overduePieces),
        totalUpsLabel: formatDecimal(weekTotals.overdueUps, 1),
        isOverdueSection: true,
        rows: overdueCarryOverEntries.map((entry, idx) => mapEntryToReportRow(entry, idx, true)),
      });
    }

    for (const waveNum of printWavesToRender) {
      const meta = PRIORITY_WAVES[waveNum];
      const rows = groupedByWave[waveNum].filter((r) => !r.isCompleted);
      const wavePieces = rows.reduce((acc, r) => acc + r.quantidade, 0);
      const waveUps = Math.round(rows.reduce((acc, r) => acc + r.upTotal, 0) * 10) / 10;
      const deadlineShort = selectedShipMeta
        ? `até ${selectedShipMeta.deadlineShortLabel}`
        : '1 sem. antes';
      const title =
        waveNum === 1
          ? `ONDA 1 — Embarque Segunda (Concluir fábrica ${deadlineShort})`
          : waveNum === 2
            ? `ONDA 2 — Embarque Terça (Concluir fábrica ${deadlineShort})`
            : waveNum === 3
              ? `ONDA 3 — Embarque Quinta (Concluir fábrica ${deadlineShort})`
              : 'SEM UF — Destino pendente de definição';

      reportWaves.push({
        wave: waveNum,
        title,
        regionsSummary: meta.regionsSummary,
        totalItems: rows.length,
        totalPiecesLabel: formatInt(wavePieces),
        totalUpsLabel: formatDecimal(waveUps, 1),
        rows: rows.map((entry, idx) => mapEntryToReportRow(entry, idx, false)),
      });
    }

    return {
      weekLabel: selectedShipMeta
        ? `Embarque S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
            selectedShipMeta.shipMonday,
          )} a ${formatBRShortDate(selectedShipMeta.shipFriday)})`
        : batchFilter !== 'ALL'
          ? `${selectedBatchLabel} · Todas as Semanas`
          : 'Todas as Semanas de Embarque',
      periodLabel: selectedShipMeta
        ? `Prod. Fábrica até ${selectedShipMeta.deadlineShortLabel}`
        : selectedBatchLabel,
      shippingWeekSummary: selectedShipMeta
        ? `Semana ${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
            selectedShipMeta.shipMonday,
          )} a ${formatBRShortDate(selectedShipMeta.shipFriday)})`
        : 'Todas as Semanas',
      factoryDeadlineBanner: selectedShipMeta
        ? `META DE CONCLUSÃO FABRIL: ${deadlineSummaryLabel} (para Embarque S${String(
            selectedShipMeta.shipIsoWeek,
          ).padStart(2, '0')} · ${formatBRShortDate(selectedShipMeta.shipMonday)} a ${formatBRShortDate(
            selectedShipMeta.shipFriday,
          )}) · Tapeçaria no topo de cada Onda`
        : 'META DE CONCLUSÃO FABRIL: 1 semana útil antes da data de embarque (pulando férias coletivas 18/12/2026–10/01/2027 e feriados) · Tapeçaria no topo de cada Onda',
      issuedDate: formatBRDate(today),
      filtersSummary: activeFilterSummary,
      totalItemsLabel: formatInt(weekTotals.count),
      totalPiecesLabel: formatInt(weekTotals.pieces),
      upsSummaryLabel: `${formatDecimal(weekTotals.ups, 1)} / ${formatDecimal(activeUpGoal, 0)} (${loadPct}%)`,
      capacitySummaryLabel: `${formatDecimal(activeEffectiveHours, 1)}h (${formatDecimal(activeWorkdays, 1)} DU)`,
      waves: reportWaves,
    };
  };

  const handleOpenWeeklyPrintWindow = () => {
    const report = buildWeeklyReportData();
    const { opened } = openWeeklyLeaderPrintWindow(report);
    if (opened) {
      setPrintFeedback(null);
    } else {
      downloadWeeklyLeaderPdf(report);
      setPrintFeedback(
        'A janela de impressão foi bloqueada pelo navegador — iniciamos o download direto do PDF automaticamente.',
      );
    }
  };

  const handleDownloadWeeklyPdf = () => {
    const report = buildWeeklyReportData();
    downloadWeeklyLeaderPdf(report);
    setPrintFeedback('Arquivo PDF gerado e enviado para download.');
  };

  const renderQueueRow = (
    entry: QueuedEntry,
    idx: number,
    rows: QueuedEntry[],
    options: { allowReorder: boolean; showWaveTag?: boolean },
  ) => {
    const lockedForNonAdmin = !isAdmin && entry.item?.shippingStatus === 'embarcado';
    const statusDisabled =
      !canUpdateStatus ||
      entry.kind !== 'batch_item' ||
      lockedForNonAdmin ||
      busyId === entry.key;
    const canMoveUp =
      options.allowReorder && idx > 0 && rows[idx - 1].hasTapecaria === entry.hasTapecaria;
    const canMoveDown =
      options.allowReorder &&
      idx < rows.length - 1 &&
      rows[idx + 1].hasTapecaria === entry.hasTapecaria;

    return (
      <tr
        key={`${options.showWaveTag ? 'overdue_' : ''}${entry.key}`}
        className={`transition-colors ${
          entry.isCompleted
            ? 'bg-slate-50/70 opacity-75 hover:bg-slate-100/70'
            : entry.isOverdue
              ? 'bg-red-50/20 hover:bg-red-50/40'
              : 'hover:bg-slate-50/70'
        }`}
      >
        {canReorder && options.allowReorder && (
          <td className="py-3 px-3 text-center whitespace-nowrap">
            {entry.kind === 'batch_item' ? (
              <div className="inline-flex items-center gap-0.5">
                <button
                  type="button"
                  disabled={!canMoveUp || busyId === entry.key}
                  onClick={() => handleMoveInWave(rows, idx, -1)}
                  title="Subir prioridade"
                  className="p-1 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-25 cursor-pointer"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canMoveDown || busyId === entry.key}
                  onClick={() => handleMoveInWave(rows, idx, 1)}
                  title="Descer prioridade"
                  className="p-1 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-25 cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <span className="font-mono text-[10px] text-amber-700">ESP</span>
            )}
          </td>
        )}

        <td className="py-3 px-4 align-top whitespace-nowrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-mono font-semibold text-slate-900">{entry.pedido}</span>
            <span className="font-mono text-[11px] text-slate-500">· Lote {entry.batchCode}</span>
            {entry.productionBookPage && (
              <span className="font-mono text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded-sm">
                PÁG {entry.productionBookPage}
              </span>
            )}
          </div>
          {entry.internalPedido && (
            <div className="text-[10px] font-mono text-slate-400 mt-0.5">
              Int. {entry.internalPedido}
            </div>
          )}
          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
            {entry.isOverdue && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-red-600 text-white rounded-sm">
                <AlertTriangle className="w-2.5 h-2.5" />
                {entry.overdueLabel}
              </span>
            )}
            {entry.isCompleted && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-sm">
                <CheckCircle2 className="w-2.5 h-2.5" />
                CONCLUÍDO
              </span>
            )}
            {options.showWaveTag && entry.wave > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold bg-slate-800 text-white rounded-sm">
                {PRIORITY_WAVES[entry.wave].code}
              </span>
            )}
            {entry.isAnticipated && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-orange-50 text-orange-900 border border-orange-300 rounded-sm">
                <Flame className="w-2.5 h-2.5 text-orange-600" />
                Antecipado
              </span>
            )}
            {entry.isSubstitution && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-purple-50 text-purple-900 border border-purple-300 rounded-sm">
                <RefreshCw className="w-2.5 h-2.5 text-purple-600" />
                {entry.replacesOrder
                  ? `Substituição (ex-pedido ${entry.replacesOrder})`
                  : 'Substituição'}
              </span>
            )}
            {entry.isTerceirizadoZeallBatch && (
              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-sm">
                Terc. Zeall · Qui
              </span>
            )}
            {entry.hasTapecaria && (
              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-sm">
                Prioridade Tapeçaria
              </span>
            )}
            {entry.isTurboOrEarly && !entry.isAnticipated && !entry.isSubstitution && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-red-50 text-red-800 border border-red-200 rounded-sm">
                <AlertTriangle className="w-2.5 h-2.5" />
                {entry.specialCategory || 'ENTREGA TURBO'}
              </span>
            )}
            {entry.pesCode && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded-sm">
                {entry.pesCode}
              </span>
            )}
            {entry.isRedespacho && (
              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-slate-100 text-slate-700 rounded-sm">
                REDESPACHO
              </span>
            )}
            {getActiveItemOccurrences(entry.item).map(({ sector: occSec, occurrence }) => (
              <span
                key={`occ_${occSec}`}
                title={`${getSectorDisplayName(occSec)} — ${occurrence.reasonLabel}${
                  occurrence.notes ? `: ${occurrence.notes}` : ''
                } (${occurrence.reportedByName})`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-red-600 text-white rounded-sm"
              >
                <AlertOctagon className="w-2.5 h-2.5 shrink-0" />
                Ocorrência registrada · {getSectorDisplayName(occSec)}
              </span>
            ))}
            {getActiveMissingMaterialAlerts(entry.item).map(({ sector: mpSec, note }) => (
              <span
                key={`mp_${mpSec}`}
                title={`Falta de matéria-prima em ${getSectorDisplayName(mpSec)}: ${note}`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold bg-amber-100 text-amber-950 border border-amber-300 rounded-sm"
              >
                <PackageX className="w-2.5 h-2.5 text-amber-700 shrink-0" />
                Falta MP ({getSectorDisplayName(mpSec)}): {note}
              </span>
            ))}
          </div>
          {entry.kind === 'batch_item' &&
            entry.item &&
            entry.replacesOrder &&
            onCancelOrderByNumber &&
            isAdmin &&
            countActiveMatchingOrder(entry.replacesOrder, entry.item.id) > 0 && (
              <button
                type="button"
                disabled={busyId === entry.key}
                onClick={async () => {
                  setBusyId(entry.key);
                  try {
                    const count = await onCancelOrderByNumber(
                      entry.replacesOrder,
                      entry.item!.id,
                      `Substituído pelo pedido ${entry.pedido} (Lote ${entry.batchCode})`,
                    );
                    if (count > 0) {
                      setMovementFeedback(
                        `Ex-pedido ${entry.replacesOrder} cancelado (${count} ${count === 1 ? 'item' : 'itens'} removido(s) da produção).`,
                      );
                    }
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded cursor-pointer disabled:opacity-50"
              >
                <Ban className="w-2.5 h-2.5" />
                Cancelar ex-pedido {entry.replacesOrder} (
                {countActiveMatchingOrder(entry.replacesOrder, entry.item.id)})
              </button>
            )}
        </td>

        <td className="py-3 px-4 align-top max-w-[340px]">
          <div className="font-medium text-slate-900">
            {entry.produto}
            {entry.descricao ? ` — ${entry.descricao}` : ''}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1 font-medium text-slate-600">
              <Layers className="w-3 h-3 text-slate-400" />
              {getFabricationShortLabel(entry.tipoFabricacao)}
            </span>
            {entry.item?.descricaoPintura && <span>· {entry.item.descricaoPintura}</span>}
            {entry.cleanOpcionais && (
              <span className="text-slate-400">· Opc: {entry.cleanOpcionais}</span>
            )}
          </div>
          {(entry.revestimento ||
            (entry.hasTapecaria &&
              isAdmin &&
              canEditRevestimento &&
              Boolean(onUpdateRevestimento) &&
              entry.kind === 'batch_item' &&
              Boolean(entry.item))) && (
            <div className="mt-1">
              <RevestimentoTag
                value={entry.revestimento}
                canEdit={
                  isAdmin &&
                  canEditRevestimento &&
                  Boolean(onUpdateRevestimento) &&
                  entry.kind === 'batch_item' &&
                  Boolean(entry.item)
                }
                allowEmptyAdd={entry.hasTapecaria && isAdmin}
                onSave={
                  isAdmin && onUpdateRevestimento && entry.item
                    ? (nextVal) => onUpdateRevestimento(entry.item!.id, nextVal)
                    : undefined
                }
              />
            </div>
          )}
          {entry.laminadoAp && (
            <div className="mt-1">
              <LaminadoApTag
                value={entry.laminadoAp}
                canEdit={
                  isAdmin &&
                  canEditLaminado &&
                  Boolean(onUpdateLaminadoAp) &&
                  entry.kind === 'batch_item' &&
                  Boolean(entry.item)
                }
                onSave={
                  isAdmin && onUpdateLaminadoAp && entry.item
                    ? (nextVal) => onUpdateLaminadoAp(entry.item!.id, nextVal)
                    : undefined
                }
              />
            </div>
          )}
          {entry.observacoes && (
            <div className="mt-1.5 px-2 py-1 bg-slate-50 border-l-2 border-slate-300 rounded-r text-[11px] text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
              <span className="font-semibold text-slate-500">Obs.: </span>
              {entry.observacoes}
            </div>
          )}
        </td>

        {/* Clickable Sector Routing Stage Tags */}
        <td className="py-3 px-4 align-top min-w-[220px]">
          {entry.routingStages.length === 0 ? (
            <span className="text-[11px] text-slate-400 italic">Sem roteiro</span>
          ) : (
            (() => {
              const completion = computeRoutingCompletion(entry.routingStages, entry.stageProgress);
              const stageGroups: Array<{
                etapa: string;
                stages: RoutingStage[];
              }> = [];
              for (const st of entry.routingStages) {
                const last = stageGroups[stageGroups.length - 1];
                if (last && last.etapa === st.etapa) {
                  last.stages.push(st);
                } else {
                  stageGroups.push({ etapa: st.etapa, stages: [st] });
                }
              }

              return (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1">
                    {stageGroups.map((grp, gIdx) => (
                      <React.Fragment key={`${entry.key}_${grp.etapa}_${gIdx}`}>
                        {gIdx > 0 && (
                          <span
                            aria-hidden="true"
                            className="text-[10px] text-slate-300 font-mono select-none"
                          >
                            →
                          </span>
                        )}
                        {grp.stages.map((st, sIdx) => {
                          const stStatus: StageStatus = entry.stageProgress[st.key] ?? 'pendente';
                          const chipStyle = STAGE_CHIP_STYLES[stStatus];
                          const nextLabel = STAGE_STATUS_LABELS[nextStageStatus(stStatus)];
                          const chipBusy = busyId === `${entry.key}__${st.key}`;
                          const isHighlightedSector =
                            sectorPendingFilter === st.sector && stStatus !== 'concluido';
                          const canClickChip =
                            canUpdateStatus &&
                            entry.kind === 'batch_item' &&
                            !lockedForNonAdmin &&
                            !chipBusy;

                          return (
                            <React.Fragment key={st.key}>
                              {sIdx > 0 && (
                                <span
                                  aria-hidden="true"
                                  className="text-[10px] text-slate-400 font-mono font-bold select-none"
                                >
                                  +
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={!canClickChip}
                                onClick={() => handleToggleStageStatus(entry, st)}
                                title={`Etapa ${st.etapa} · ${formatStageChipLabel(st)} — ${
                                  STAGE_STATUS_LABELS[stStatus]
                                }${canClickChip ? ` (clique para mudar para ${nextLabel})` : ''}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium border rounded transition-colors whitespace-nowrap disabled:opacity-60 ${
                                  canClickChip ? 'cursor-pointer' : 'cursor-default'
                                } ${chipStyle.pill} ${
                                  isHighlightedSector ? 'ring-1 ring-blue-600' : ''
                                }`}
                              >
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${chipStyle.dot}`}
                                />
                                <span className="font-mono text-[9.5px] opacity-60">
                                  {st.etapa}
                                </span>
                                <span>{formatStageChipLabel(st)}</span>
                              </button>
                            </React.Fragment>
                          );
                        })}
                      </React.Fragment>
                    ))}
                  </div>
                  <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                    {completion.done}/{completion.total} etapas concluídas
                    {completion.inProgress > 0 ? ` · ${completion.inProgress} em andamento` : ''}
                  </div>
                </div>
              );
            })()
          )}
        </td>

        <td className="py-3 px-4 align-top whitespace-nowrap font-mono tabular-nums">
          <div className="font-semibold text-slate-900">
            {entry.uf || '—'}
            {entry.nomeEstado && !entry.uf && (
              <span className="font-sans font-normal text-slate-500 ml-1">
                ({entry.nomeEstado})
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-600 mt-0.5">
            Emb. {formatBRDate(entry.effectiveShipDate)}
          </div>
          <div
            title={entry.adjustmentReason || undefined}
            className={`text-[10px] mt-0.5 ${
              entry.isOverdue
                ? 'text-red-700 font-semibold'
                : entry.adjustedForException
                  ? 'text-amber-700 font-medium'
                  : 'text-slate-400'
            }`}
          >
            Fáb. até {formatBRShortDate(entry.factoryDeadlineDate)} {entry.cutoffTime}
            {entry.adjustedForException ? ' *' : ''}
          </div>
        </td>

        <td className="py-3 px-4 align-top text-right whitespace-nowrap font-mono tabular-nums">
          <div className="font-semibold text-slate-900">
            {entry.kind === 'batch_item' ? `${formatInt(entry.quantidade)} pçs` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {entry.kind === 'batch_item' ? `${formatDecimal(entry.upTotal, 1)} UPs` : 'Manual'}
          </div>
        </td>

        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
          {entry.kind === 'batch_item' && entry.item ? (
            <div className="inline-flex items-center justify-end gap-1.5">
              <select
                value={entry.queueStatus}
                disabled={statusDisabled}
                onChange={(e) => handleStatusChange(entry, e.target.value as QueueStatus)}
                aria-label={`Status na fila do pedido ${entry.pedido}`}
                className={`px-2.5 py-1 text-xs font-medium border rounded-md focus:outline-none focus:border-blue-600 disabled:opacity-60 ${
                  QUEUE_STATUS_STYLES[entry.queueStatus]
                }`}
              >
                {(Object.keys(QUEUE_STATUS_LABELS) as QueueStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {QUEUE_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
              {onUpdateItemMovement && isAdmin && (
                <ItemMovementActions
                  itemId={entry.item.id}
                  pedido={entry.pedido}
                  movement={entry.movement}
                  canEdit={isAdmin}
                  matchingReplacedOrderCount={countActiveMatchingOrder(
                    entry.replacesOrder,
                    entry.item.id,
                  )}
                  onUpdateMovement={onUpdateItemMovement}
                  onCancelReplacedOrder={
                    onCancelOrderByNumber
                      ? (orderNum, excludeId) =>
                          onCancelOrderByNumber(
                            orderNum,
                            excludeId,
                            `Substituído pelo pedido ${entry.pedido} (Lote ${entry.batchCode})`,
                          )
                      : undefined
                  }
                />
              )}
            </div>
          ) : (
            <span className="inline-block px-2 py-1 text-[11px] font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded-md">
              Prazo Especial
            </span>
          )}
        </td>
      </tr>
    );
  };

  return (
    <>
    <div className={printOpen ? 'no-print -mt-2 space-y-3' : '-mt-2 space-y-3'}>
      {/* Compact Header & Week Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
          <h1 className="text-lg font-semibold text-slate-900 tracking-tight whitespace-nowrap">
            Fila Semanal &amp; Escala 5x2
          </h1>
          <span className="text-[11px] text-slate-500 truncate">
            {batchFilter !== 'ALL' && (
              <strong className="font-mono text-slate-800 mr-1.5">{selectedBatchLabel} ·</strong>
            )}
            {selectedShipMeta ? (
              <>
                Embarque S{String(selectedShipMeta.shipIsoWeek).padStart(2, '0')} (
                {formatBRShortDate(selectedShipMeta.shipMonday)} a{' '}
                {formatBRShortDate(selectedShipMeta.shipFriday)}) · Prod. Fábrica até{' '}
                <strong className="font-medium text-slate-700">
                  {selectedShipMeta.deadlineShortLabel}
                </strong>
              </>
            ) : (
              <>Todas as Semanas de Embarque</>
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Direct Lote Selector */}
          <select
            value={batchFilter}
            onChange={(e) => handleBatchFilterChange(e.target.value)}
            aria-label="Filtrar por Lote"
            className={`h-8 px-2 text-xs font-mono border rounded-md focus:outline-none focus:border-blue-600 ${
              batchFilter !== 'ALL'
                ? 'border-blue-400 bg-blue-50/60 text-blue-900 font-semibold'
                : 'border-slate-200 bg-white text-slate-800 font-medium'
            }`}
          >
            <option value="ALL">Todos os Lotes</option>
            {availableBatches.map((b) => (
              <option key={b.code} value={b.code.toUpperCase()}>
                Lote {b.code} ({b.itemCount})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => handleShiftShipWeek(-7)}
            className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
            title="Semana de embarque anterior"
            aria-label="Semana de embarque anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <select
            value={selectedShipMonday}
            onChange={(e) => selectShipMonday(e.target.value, true)}
            aria-label="Selecionar Semana de Embarque"
            className="h-8 px-2.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 font-medium focus:outline-none focus:border-blue-600 max-w-[400px] truncate"
          >
            <option value="ALL">Todas as Semanas de Embarque</option>
            {selectedShipMonday !== 'ALL' &&
              !availableShipWeeks.some((w) => w.shipMondayISO === selectedShipMonday) && (
                <option value={selectedShipMonday}>
                  {formatShippingWeekOptionLabel(selectedShipMonday, weightMap, weekEntries.length)}
                </option>
              )}
            {availableShipWeeks.map((w) => (
              <option key={w.shipMondayISO} value={w.shipMondayISO}>
                {formatShippingWeekOptionLabel(w.shipMondayISO, weightMap, w.itemCount)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => handleShiftShipWeek(7)}
            className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
            title="Próxima semana de embarque"
            aria-label="Próxima semana de embarque"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {/* Compact Monthly Shipping Calendar Popover */}
          <ShippingWeekCalendarButton
            selectedShipMonday={selectedShipMonday}
            onSelectShipMonday={(mon) => selectShipMonday(mon, true)}
            weightMap={weightMap}
            shipDatesWithOrders={shipDatesWithOrders}
            today={today}
            align="right"
          />

          <button
            type="button"
            disabled={loading}
            onClick={() => setPrintOpen(true)}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir PDF
          </button>
        </div>
      </div>

      {/* Compact Single-Strip 5x2 Capacity Summary (42h/sem) */}
      <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-slate-600">
            <Clock className="w-3.5 h-3.5 text-blue-700 shrink-0" />
            <span className="font-sans font-semibold text-slate-800">Escala 5x2:</span>
            <strong className="text-slate-900">{formatDecimal(activeEffectiveHours, 1)}h</strong>
            <span className="text-slate-400">
              ({formatDecimal(activeWorkdays, 1)} DU
              {selectedShipMonday === 'ALL' && capacitySummary.activeWeeksCount > 1
                ? ` · ${capacitySummary.activeWeeksCount} sem.`
                : ''}
              )
            </span>
          </span>

          <span className="inline-flex items-center gap-2 text-slate-600">
            <span className="font-sans">{hasActiveFilters ? 'Filtrado:' : 'Na Fila:'}</span>
            <strong className="text-slate-900">{formatInt(weekTotals.pieces)} pçs</strong>
            <span className="text-slate-300">·</span>
            <strong
              className={
                loadPct > 100
                  ? 'text-red-700'
                  : loadPct >= 80
                    ? 'text-emerald-700'
                    : 'text-blue-700'
              }
            >
              {formatDecimal(weekTotals.ups, 1)} / {formatDecimal(activeUpGoal, 0)} UPs ({loadPct}%)
            </strong>
            <span className="hidden sm:inline-block w-20 h-1.5 bg-slate-100 rounded-full overflow-hidden">
              <span
                className={`block h-full rounded-full ${
                  loadPct > 100
                    ? 'bg-red-600'
                    : loadPct >= 80
                      ? 'bg-emerald-600'
                      : 'bg-blue-600'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, loadPct))}%` }}
              />
            </span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums">
          {weekTotals.overdueCount > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-600 text-white font-semibold">
              <AlertTriangle className="w-3 h-3 shrink-0" />
              ATRASADOS: {weekTotals.overdueCount} ({formatInt(weekTotals.overduePieces)} pçs)
            </span>
          )}
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 border border-red-200/80 text-red-900">
            <strong className="font-sans">O1:</strong>
            {formatInt(weekTotals.byWave[1].pieces)} pçs
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 border border-amber-200/80 text-amber-900">
            <strong className="font-sans">O2:</strong>
            {formatInt(weekTotals.byWave[2].pieces)} pçs
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 border border-blue-200/80 text-blue-900">
            <strong className="font-sans">O3:</strong>
            {formatInt(weekTotals.byWave[3].pieces)} pçs
          </span>
          {weekTotals.byWave[0].count > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700">
              <strong className="font-sans">Sem UF:</strong>
              {formatInt(weekTotals.byWave[0].pieces)} pçs
            </span>
          )}
        </div>
      </div>

      {/* Essential Filters in One Compact Horizontal Line */}
      <div className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 flex flex-wrap xl:flex-nowrap items-center gap-1.5">
        <div className="relative flex-1 min-w-[160px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar pedido, lote, produto, obs..."
            className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50/70 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-blue-600"
          />
        </div>

        <select
          value={waveFilter}
          onChange={(e) => setWaveFilter(e.target.value as typeof waveFilter)}
          aria-label="Filtrar por onda de embarque"
          className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
        >
          <option value="ALL">Ondas: Todas</option>
          <option value="1">Onda 1 · Seg</option>
          <option value="2">Onda 2 · Ter</option>
          <option value="3">Onda 3 · Qui</option>
          {groupedByWave[0].length > 0 && <option value="0">Sem UF</option>}
        </select>

        <select
          value={ufFilter}
          onChange={(e) => setUfFilter(e.target.value)}
          aria-label="Filtrar por UF"
          className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
        >
          <option value="ALL">UF: Todas</option>
          {availableUfs.map((uf) => (
            <option key={uf} value={uf}>
              {uf}
            </option>
          ))}
        </select>

        <select
          value={fabFilter}
          onChange={(e) => setFabFilter(e.target.value as typeof fabFilter)}
          aria-label="Filtrar por tipo de fabricação"
          className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
        >
          <option value="ALL">Fabr.: Todas</option>
          <option value="INTERNA">{FABRICATION_LABELS.INTERNA}</option>
          <option value="TERCEIRIZADA">{FABRICATION_LABELS.TERCEIRIZADA}</option>
          <option value="MISTA">{FABRICATION_LABELS.MISTA}</option>
        </select>

        <select
          value={sectorPendingFilter}
          onChange={(e) => setSectorPendingFilter(e.target.value as typeof sectorPendingFilter)}
          aria-label="Filtrar pedidos pendentes em um setor"
          className={`h-8 px-2 text-xs border rounded-md focus:outline-none focus:border-blue-600 ${
            sectorPendingFilter !== 'ALL'
              ? 'border-blue-400 text-blue-900 bg-blue-50/50 font-medium'
              : 'border-slate-200 text-slate-700 bg-white'
          }`}
        >
          <option value="ALL">Setor: Todos</option>
          {ALL_ROUTING_SECTORS.map((sec) => {
            if (
              sec === 'almoxarifado' &&
              sectorPendingStats.counts[sec] === 0 &&
              sectorPendingFilter !== 'almoxarifado'
            ) {
              return null;
            }
            return (
              <option key={sec} value={sec}>
                {PRODUCTION_SECTOR_LABELS[sec]} ({sectorPendingStats.counts[sec]})
              </option>
            );
          })}
        </select>

        <button
          type="button"
          onClick={() => setOnlySpecials((v) => !v)}
          className={`h-8 inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            onlySpecials
              ? 'bg-amber-50 text-amber-900 border-amber-300'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Somente Nº PES / Especiais
        </button>

        <button
          type="button"
          onClick={() => setShowCompleted((v) => !v)}
          title="Alternar exibição de pedidos já concluídos/expedidos"
          className={`h-8 inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            showCompleted
              ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          Concluídos{completedInWeekCount > 0 ? ` (${completedInWeekCount})` : ''}
        </button>

        {(cancelledEntriesInScope.length > 0 || showCancelled) && (
          <button
            type="button"
            onClick={() => setShowCancelled((v) => !v)}
            title="Inspecionar ou reativar itens cancelados (não entram na produção)"
            className={`h-8 inline-flex items-center gap-1 px-2.5 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              showCancelled
                ? 'bg-red-50 text-red-900 border-red-300'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Ban className="w-3.5 h-3.5" />
            Cancelados ({cancelledEntriesInScope.length})
          </button>
        )}
      </div>

      {movementFeedback && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
          <span>{movementFeedback}</span>
          <button
            type="button"
            onClick={() => setMovementFeedback(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Priority Waves Queue Tables */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : weekEntries.length === 0 && overdueCarryOverEntries.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-14 text-center space-y-2.5">
          <CalendarClock className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="text-base font-semibold text-slate-900">
            {completedInWeekCount > 0 && !showCompleted
              ? `Todos os ${completedInWeekCount} pedidos desta programação já foram concluídos`
              : `Nenhum pedido na fila ${
                  batchFilter !== 'ALL' ? `do ${selectedBatchLabel} ` : ''
                }${
                  selectedShipMeta
                    ? `para Embarque S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
                        selectedShipMeta.shipMonday,
                      )} a ${formatBRShortDate(selectedShipMeta.shipFriday)})`
                    : ''
                }`}
          </h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            {completedInWeekCount > 0 && !showCompleted
              ? 'Os itens concluídos ficam ocultos automaticamente da fila ativa. Clique abaixo se desejar consultá-los ou reabrir algum pedido.'
              : 'Selecione outro Lote, escolha outra Semana de Embarque no Calendário ou clique abaixo para ver Todas as Semanas.'}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            {completedInWeekCount > 0 && !showCompleted && (
              <button
                type="button"
                onClick={() => setShowCompleted(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Exibir Concluídos ({completedInWeekCount})
              </button>
            )}
            {selectedShipMonday !== 'ALL' && (
              <button
                type="button"
                onClick={() => selectShipMonday('ALL', true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
              >
                Ver Todas as Semanas
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Dedicated Carry-Over Overdue Section from Previous Weeks */}
          {overdueCarryOverEntries.length > 0 && (
            <section className="bg-white border border-red-300 rounded-lg overflow-hidden shadow-xs">
              <div className="px-5 py-3.5 border-b border-red-200 bg-red-50 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-bold bg-red-700 text-white rounded-sm">
                      <AlertTriangle className="w-3 h-3" />
                      ATRASADOS
                    </span>
                    <h3 className="text-sm font-semibold text-red-900">
                      PENDÊNCIAS / ATRASADOS DE SEMANAS ANTERIORES
                    </h3>
                  </div>
                  <div className="text-[11px] text-red-800/80">
                    Pedidos não concluídos com prazo fabril já vencido — transportados
                    automaticamente para o topo da programação até a baixa completa.
                  </div>
                </div>

                <div className="flex items-center gap-3 font-mono tabular-nums text-xs">
                  <span className="text-red-900">
                    <strong>{overdueCarryOverEntries.length}</strong>{' '}
                    {overdueCarryOverEntries.length === 1 ? 'item' : 'itens'}
                  </span>
                  <span className="text-red-300">|</span>
                  <span className="text-red-950 font-semibold">
                    {formatInt(weekTotals.overduePieces)} pçs
                  </span>
                  <span className="text-red-300">|</span>
                  <span className="text-red-950 font-semibold">
                    {formatDecimal(weekTotals.overdueUps, 1)} UPs
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-red-50/50 border-b border-red-200 text-[11px] font-semibold text-red-900/70">
                      <th className="py-2.5 px-4 whitespace-nowrap">Pedido Cliente/Repre · Lote</th>
                      <th className="py-2.5 px-4">Produto / Acabamento / Obs.</th>
                      <th className="py-2.5 px-4">Etapas por Setor</th>
                      <th className="py-2.5 px-4 whitespace-nowrap">UF / Embarque</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Qtde · UPs</th>
                      <th className="py-2.5 px-4 text-right whitespace-nowrap">Status na Fila</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-100 text-xs">
                    {overdueCarryOverEntries.map((entry, idx) =>
                      renderQueueRow(entry, idx, overdueCarryOverEntries, {
                        allowReorder: false,
                        showWaveTag: true,
                      }),
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {wavesToRender.map((waveNum) => {
            if (waveFilter !== 'ALL' && String(waveNum) !== waveFilter) return null;
            const meta = PRIORITY_WAVES[waveNum];
            const style = WAVE_HEADER_STYLES[waveNum];
            const rows = groupedByWave[waveNum];
            const wavePieces = rows.reduce((acc, r) => acc + r.quantidade, 0);
            const waveUps = Math.round(rows.reduce((acc, r) => acc + r.upTotal, 0) * 10) / 10;
            const dynamicDeadlineLabel =
              waveNum > 0 && selectedShipMeta
                ? `Concluir fábrica até ${selectedShipMeta.deadlineShortLabel}`
                : meta.factoryDeadline;

            return (
              <section
                key={waveNum}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                {/* Wave Header */}
                <div
                  className={`px-5 py-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${style.bg}`}
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded-sm ${style.badge}`}
                      >
                        {meta.code}
                      </span>
                      <h3 className={`text-sm font-semibold ${style.accent}`}>{meta.title}</h3>
                      <span className="text-xs font-medium text-slate-700">
                        · {dynamicDeadlineLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">{meta.regionsSummary}</div>
                  </div>

                  <div className="flex items-center gap-3 font-mono tabular-nums text-xs">
                    <span className="text-slate-700">
                      <strong>{rows.length}</strong> {rows.length === 1 ? 'item' : 'itens'}
                    </span>
                    <span className="text-slate-300">|</span>
                    <span className="text-slate-900 font-semibold">{formatInt(wavePieces)} pçs</span>
                    <span className="text-slate-300">|</span>
                    <span className="text-slate-900 font-semibold">
                      {formatDecimal(waveUps, 1)} UPs
                    </span>
                  </div>
                </div>

                {/* Wave Items Table */}
                {rows.length === 0 ? (
                  <div className="px-5 py-6 text-xs text-slate-500 text-center">
                    Nenhum pedido nesta onda para os filtros aplicados.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                          {canReorder && <th className="py-2.5 px-3 w-16 text-center">Ordem</th>}
                          <th className="py-2.5 px-4 whitespace-nowrap">Pedido Cliente/Repre · Lote</th>
                          <th className="py-2.5 px-4">Produto / Acabamento / Obs.</th>
                          <th className="py-2.5 px-4">Etapas por Setor</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">UF / Embarque</th>
                          <th className="py-2.5 px-4 text-right whitespace-nowrap">Qtde · UPs</th>
                          <th className="py-2.5 px-4 text-right whitespace-nowrap">Status na Fila</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {rows.map((entry, idx) =>
                          renderQueueRow(entry, idx, rows, { allowReorder: true }),
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Optional Cancelled Items Audit/Reactivation Panel (excluded from active production & PDFs) */}
      {showCancelled && cancelledEntriesInScope.length > 0 && (
        <section className="bg-white border border-red-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-red-50/70 border-b border-red-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-red-900">
              <Ban className="w-3.5 h-3.5 text-red-700" />
              Pedidos Cancelados — fora da produção e dos totais ({cancelledEntriesInScope.length})
            </div>
            <button
              type="button"
              onClick={() => setShowCancelled(false)}
              className="text-[11px] font-medium text-red-800 hover:text-red-950 cursor-pointer"
            >
              Ocultar
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                  <th className="py-2 px-4">Pedido · Lote</th>
                  <th className="py-2 px-4">Produto / Motivo</th>
                  <th className="py-2 px-4 text-right">Qtd · UPs</th>
                  <th className="py-2 px-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {cancelledEntriesInScope.map((entry) => (
                  <tr key={`canc_${entry.key}`} className="bg-slate-50/50 text-slate-500">
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="font-mono font-semibold line-through">{entry.pedido}</span>
                      <span className="ml-1.5 font-mono text-[11px]">· Lote {entry.batchCode}</span>
                      <span className="ml-2 px-1.5 py-0.5 text-[10px] font-semibold bg-red-100 text-red-800 rounded-sm">
                        CANCELADO
                      </span>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="line-through">
                        {entry.produto}
                        {entry.descricao ? ` — ${entry.descricao}` : ''}
                      </div>
                      {(entry.item?.cancellationNote || entry.item?.statusPlanilha || entry.observacoes) && (
                        <div className="text-[11px] text-red-700/80 mt-0.5">
                          {entry.item?.cancellationNote ||
                            entry.item?.statusPlanilha ||
                            entry.observacoes}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap line-through">
                      {formatInt(entry.quantidade)} pçs · {formatDecimal(entry.upTotal, 1)} UPs
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {entry.item && onUpdateItemMovement && isAdmin && (
                        <ItemMovementActions
                          itemId={entry.item.id}
                          pedido={entry.pedido}
                          movement={entry.movement}
                          canEdit={isAdmin}
                          onUpdateMovement={onUpdateItemMovement}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>

    {/* Printable Weekly Production Schedule Modal for Shop-Floor Sector Leaders */}
    {printOpen && (
      <div
        onClick={() => setPrintOpen(false)}
        className="pcp-print-overlay fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-3 sm:p-6"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="pcp-print-sheet pcp-print-landscape bg-white border border-slate-200 rounded-lg max-w-7xl w-full max-h-[92vh] flex flex-col shadow-xl overflow-hidden"
        >
          {/* Fixed Non-Printable Action Bar */}
          <div className="no-print shrink-0 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-slate-50 border-b border-slate-200">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setPrintOpen(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Voltar
              </button>
              <div className="text-xs font-semibold text-slate-800 truncate">
                Programação Semanal para Líderes (A4 Paisagem) —{' '}
                {selectedShipMeta
                  ? `Embarque S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
                      selectedShipMeta.shipMonday,
                    )} a ${formatBRShortDate(selectedShipMeta.shipFriday)})`
                  : 'Todas as Semanas de Embarque'}
              </div>
              <span className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-mono text-slate-500 bg-slate-200/70 rounded">
                ESC
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenWeeklyPrintWindow}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Imprimir / Salvar PDF
              </button>
              <button
                type="button"
                onClick={handleDownloadWeeklyPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar PDF Direto
              </button>
              <button
                type="button"
                onClick={() => setPrintOpen(false)}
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

          {/* Scrollable Printable A4 Document */}
          <div className="pcp-print-body flex-1 overflow-y-auto p-6 sm:p-8 space-y-5 text-slate-900">
            {/* Document Header: Brand + Week/Period */}
            <div className="border-b-2 border-slate-900 pb-3.5 flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded bg-slate-900 text-white font-display font-bold text-sm flex items-center justify-center tracking-wider shrink-0">
                  FB
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-widest text-slate-900">
                    FRANCO BACHOT
                  </div>
                  <h2 className="text-lg font-bold tracking-tight text-slate-900 leading-tight">
                    Programação Semanal de Produção &amp; Embarque
                  </h2>
                  <div className="text-[11px] text-slate-600">
                    Folha de Acompanhamento para Líderes de Setor · A4 Paisagem · Escala 5x2 (42h/sem)
                  </div>
                </div>
              </div>

              <div className="text-right font-mono text-xs tabular-nums space-y-0.5">
                <div>
                  <span className="font-sans text-slate-500">Carregamento: </span>
                  <strong className="text-slate-900">
                    {selectedShipMeta
                      ? `Embarque S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
                          selectedShipMeta.shipMonday,
                        )} a ${formatBRShortDate(selectedShipMeta.shipFriday)})`
                      : 'Todas as Semanas'}
                  </strong>
                </div>
                {selectedShipMeta && (
                  <div>
                    <span className="font-sans text-slate-500">Prod. Fábrica até: </span>
                    <strong className="text-slate-900">{selectedShipMeta.deadlineShortLabel}</strong>
                  </div>
                )}
                {batchFilter !== 'ALL' && (
                  <div>
                    <strong className="text-slate-900">{selectedBatchLabel}</strong>
                  </div>
                )}
                <div className="text-[11px] text-slate-500">
                  Emitido em {formatBRDate(today)}
                </div>
              </div>
            </div>

            {/* Highlighted Factory Completion Deadline Banner */}
            <div className="px-3.5 py-2 bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 rounded text-xs font-semibold text-amber-950">
              {selectedShipMeta
                ? `META DE CONCLUSÃO FABRIL: ${deadlineSummaryLabel} (para Embarque S${String(
                    selectedShipMeta.shipIsoWeek,
                  ).padStart(2, '0')} · ${formatBRShortDate(
                    selectedShipMeta.shipMonday,
                  )} a ${formatBRShortDate(selectedShipMeta.shipFriday)}) · Itens com Tapeçaria priorizados no topo de cada Onda`
                : 'META DE CONCLUSÃO FABRIL: 1 semana útil antes da data de embarque (pulando férias coletivas 18/12/2026–10/01/2027 e feriados) · Itens com Tapeçaria priorizados no topo de cada Onda'}
            </div>

            {/* Active Filters & Summary KPI Box */}
            <div className="border border-slate-300 rounded overflow-hidden text-xs">
              <div className="px-3.5 py-2 bg-slate-100 border-b border-slate-300 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold uppercase text-[10px] tracking-wide text-slate-600 mr-1.5">
                    Filtros Aplicados:
                  </span>
                  <span className="font-semibold text-slate-900">{activeFilterSummary}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  Seg–Qui 07:00–17:30 · Sex 07:00–11:00
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-white font-mono tabular-nums">
                <div className="px-3.5 py-2">
                  <div className="font-sans text-[10px] uppercase text-slate-500">Itens na Lista</div>
                  <div className="font-bold text-sm text-slate-900 mt-0.5">
                    {formatInt(weekTotals.count)}
                  </div>
                </div>
                <div className="px-3.5 py-2">
                  <div className="font-sans text-[10px] uppercase text-slate-500">Total de Peças</div>
                  <div className="font-bold text-sm text-slate-900 mt-0.5">
                    {formatInt(weekTotals.pieces)} pçs
                  </div>
                </div>
                <div className="px-3.5 py-2">
                  <div className="font-sans text-[10px] uppercase text-slate-500">UPs / Meta 5x2</div>
                  <div className="font-bold text-sm text-slate-900 mt-0.5">
                    {formatDecimal(weekTotals.ups, 1)} / {formatDecimal(activeUpGoal, 0)} ({loadPct}%)
                  </div>
                </div>
                <div className="px-3.5 py-2">
                  <div className="font-sans text-[10px] uppercase text-slate-500">
                    Capacidade Útil
                  </div>
                  <div className="font-bold text-sm text-slate-900 mt-0.5">
                    {formatDecimal(activeEffectiveHours, 1)}h ({formatDecimal(activeWorkdays, 1)} DU)
                  </div>
                </div>
              </div>
            </div>

            {/* Priority Wave Tables (including Overdue Carry-Over Section) */}
            {filteredEntries.filter((e) => !e.isCompleted).length === 0 &&
            overdueCarryOverEntries.length === 0 ? (
              <div className="border border-slate-300 rounded p-8 text-center text-xs text-slate-500 italic">
                Nenhum pedido pendente encontrado para esta semana/período com os filtros atualmente selecionados.
              </div>
            ) : (
              <div className="space-y-5">
                {overdueCarryOverEntries.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="pcp-print-wave-header flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-red-800 text-white rounded-t text-xs">
                      <div className="font-bold tracking-tight">
                        PENDÊNCIAS / ATRASADOS DE SEMANAS ANTERIORES — PRIORIDADE IMEDIATA
                      </div>
                      <div className="font-mono tabular-nums text-[11px]">
                        {overdueCarryOverEntries.length}{' '}
                        {overdueCarryOverEntries.length === 1 ? 'item' : 'itens'} ·{' '}
                        {formatInt(weekTotals.overduePieces)} pçs ·{' '}
                        {formatDecimal(weekTotals.overdueUps, 1)} UPs
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse border border-slate-400 text-[11px]">
                        <thead>
                          <tr className="bg-red-50 border-b border-slate-400 font-bold text-[10px] uppercase text-slate-800">
                            <th className="py-1.5 px-1.5 border-r border-slate-300 text-center w-9">
                              Ord
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 w-32">
                              Pedido Cliente/Repre
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 w-16 whitespace-nowrap">
                              Lote
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 min-w-[200px]">
                              Produto + Pintura + Opcionais
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 min-w-[160px]">
                              Observações
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 min-w-[150px]">
                              Roteiro / Etapas
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 w-20 whitespace-nowrap">
                              Tipo Fabr.
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 w-24 whitespace-nowrap">
                              UF / Data Emb.
                            </th>
                            <th className="py-1.5 px-2 border-r border-slate-300 text-right w-12 whitespace-nowrap">
                              Qtde
                            </th>
                            <th className="py-1.5 px-1.5 text-center w-12 whitespace-nowrap">
                              Visto
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {overdueCarryOverEntries.map((entry, idx) => (
                            <tr key={`print_overdue_${entry.key}`} className="border-b border-slate-300">
                              <td className="py-2 px-1.5 align-top border-r border-slate-300 text-center font-mono font-bold text-slate-800">
                                {entry.kind === 'batch_item'
                                  ? String(idx + 1).padStart(2, '0')
                                  : 'ESP'}
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 font-mono leading-snug">
                                <div className="font-bold text-slate-900 break-words">
                                  {entry.pedido}
                                </div>
                                {entry.internalPedido && (
                                  <div className="text-[9.5px] text-slate-500">
                                    Int. {entry.internalPedido}
                                  </div>
                                )}
                                <div className="mt-0.5 flex flex-wrap gap-1 font-sans text-[9px] font-bold">
                                  {entry.isOverdue && (
                                    <span className="px-1 py-0.2 bg-red-700 text-white rounded-sm">
                                      {entry.overdueLabel.toUpperCase()}
                                    </span>
                                  )}
                                  {entry.wave > 0 && (
                                    <span className="px-1 py-0.2 bg-slate-800 text-white rounded-sm">
                                      {PRIORITY_WAVES[entry.wave].code}
                                    </span>
                                  )}
                                  {entry.hasTapecaria && (
                                    <span className="px-1 py-0.2 bg-slate-900 text-white rounded-sm">
                                      PRIORIDADE TAPEÇARIA
                                    </span>
                                  )}
                                  {entry.productionBookPage && (
                                    <span className="px-1 py-0.2 bg-slate-200 text-slate-900 rounded-sm">
                                      PÁG {entry.productionBookPage}
                                    </span>
                                  )}
                                  {entry.pesCode && (
                                    <span className="px-1 py-0.2 border border-slate-500 text-slate-900 rounded-sm">
                                      {entry.pesCode}
                                    </span>
                                  )}
                                  {entry.isTurboOrEarly && (
                                    <span className="px-1 py-0.2 bg-slate-900 text-white rounded-sm">
                                      PRIORIDADE
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 font-mono font-semibold whitespace-nowrap text-slate-900">
                                {entry.batchCode}
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 leading-snug">
                                <div className="font-semibold text-slate-900">
                                  {entry.produto}
                                  {entry.descricao ? ` — ${entry.descricao}` : ''}
                                </div>
                                {(entry.item?.descricaoPintura ||
                                  entry.revestimento ||
                                  entry.laminadoAp ||
                                  entry.cleanOpcionais) && (
                                  <div className="text-[10px] text-slate-700 mt-0.5 space-y-0.5">
                                    {entry.revestimento && (
                                      <div>
                                        <span className="inline-block px-1.5 py-0.2 bg-teal-50 border border-teal-400 text-teal-900 font-mono text-[9.5px] font-bold rounded-sm">
                                          Rev.: {entry.revestimento}
                                        </span>
                                      </div>
                                    )}
                                    {entry.item?.descricaoPintura && (
                                      <div>
                                        <strong>Pintura:</strong> {entry.item.descricaoPintura}
                                      </div>
                                    )}
                                    {entry.laminadoAp && (
                                      <div>
                                        <span className="inline-block px-1.5 py-0.2 bg-indigo-50 border border-indigo-400 text-indigo-900 font-mono text-[9.5px] font-bold rounded-sm">
                                          Lam. AP: {entry.laminadoAp}
                                        </span>
                                      </div>
                                    )}
                                    {entry.cleanOpcionais && (
                                      <div>
                                        <strong>Opc.:</strong> {entry.cleanOpcionais}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 leading-snug text-[10px] text-slate-800 whitespace-pre-wrap break-words">
                                {entry.observacoes || <span className="text-slate-400">—</span>}
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 leading-snug text-[10px] text-slate-800">
                                {entry.routingStages.length > 0 ? (
                                  formatRoutingSummaryText(entry.routingStages)
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 whitespace-nowrap font-medium text-slate-800">
                                {getFabricationShortLabel(entry.tipoFabricacao)}
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 font-mono whitespace-nowrap leading-snug">
                                <div className="font-bold text-slate-900">
                                  {entry.uf || '—'}
                                  {entry.isRedespacho && (
                                    <span className="ml-1 font-sans text-[9px] font-semibold text-slate-600">
                                      RED
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-600">
                                  {formatBRDate(entry.effectiveShipDate)}
                                </div>
                              </td>
                              <td className="py-2 px-2 align-top border-r border-slate-300 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                {entry.kind === 'batch_item' ? formatInt(entry.quantidade) : '—'}
                              </td>
                              <td className="py-2 px-1.5 align-middle text-center">
                                <span
                                  aria-label="Caixa de visto manual"
                                  className="inline-block w-4 h-4 border-[1.5px] border-slate-800 rounded-[2px] bg-white"
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="text-[10px] text-red-700">
                      Pedidos não concluídos com prazo fabril vencido em semanas anteriores —
                      concluir antes da carga regular da semana.
                    </div>
                  </div>
                )}

                {printWavesToRender.map((waveNum) => {
                  const meta = PRIORITY_WAVES[waveNum];
                  const rows = groupedByWave[waveNum].filter((r) => !r.isCompleted);
                  const wavePieces = rows.reduce((acc, r) => acc + r.quantidade, 0);
                  const waveUps =
                    Math.round(rows.reduce((acc, r) => acc + r.upTotal, 0) * 10) / 10;

                  const deadlineShort = selectedShipMeta
                    ? `até ${selectedShipMeta.deadlineShortLabel}`
                    : '1 sem. antes';
                  const printWaveTitle =
                    waveNum === 1
                      ? `ONDA 1 — Embarque Segunda (Concluir fábrica ${deadlineShort})`
                      : waveNum === 2
                        ? `ONDA 2 — Embarque Terça (Concluir fábrica ${deadlineShort})`
                        : waveNum === 3
                          ? `ONDA 3 — Embarque Quinta (Concluir fábrica ${deadlineShort})`
                          : 'SEM UF — Destino pendente de definição';

                  return (
                    <div key={waveNum} className="space-y-1.5">
                      <div className="pcp-print-wave-header flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-900 text-white rounded-t text-xs">
                        <div className="font-bold tracking-tight">{printWaveTitle}</div>
                        <div className="font-mono tabular-nums text-[11px]">
                          {rows.length} {rows.length === 1 ? 'item' : 'itens'} ·{' '}
                          {formatInt(wavePieces)} pçs · {formatDecimal(waveUps, 1)} UPs
                        </div>
                      </div>

                      {rows.length === 0 ? (
                        <div className="border border-t-0 border-slate-300 px-3 py-2.5 text-[11px] text-slate-500 italic">
                          Nenhum pedido pendente programado nesta onda para os filtros aplicados.
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse border border-slate-400 text-[11px]">
                            <thead>
                              <tr className="bg-slate-100 border-b border-slate-400 font-bold text-[10px] uppercase text-slate-800">
                                <th className="py-1.5 px-1.5 border-r border-slate-300 text-center w-9">
                                  Ord
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 w-32">
                                  Pedido Cliente/Repre
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 w-16 whitespace-nowrap">
                                  Lote
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 min-w-[200px]">
                                  Produto + Pintura + Opcionais
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 min-w-[160px]">
                                  Observações
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 min-w-[150px]">
                                  Roteiro / Etapas
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 w-20 whitespace-nowrap">
                                  Tipo Fabr.
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 w-24 whitespace-nowrap">
                                  UF / Data Emb.
                                </th>
                                <th className="py-1.5 px-2 border-r border-slate-300 text-right w-12 whitespace-nowrap">
                                  Qtde
                                </th>
                                <th className="py-1.5 px-1.5 text-center w-12 whitespace-nowrap">
                                  Visto
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map((entry, idx) => (
                                <tr key={entry.key} className="border-b border-slate-300">
                                  <td className="py-2 px-1.5 align-top border-r border-slate-300 text-center font-mono font-bold text-slate-800">
                                    {entry.kind === 'batch_item'
                                      ? String(idx + 1).padStart(2, '0')
                                      : 'ESP'}
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 font-mono leading-snug">
                                    <div className="font-bold text-slate-900 break-words">
                                      {entry.pedido}
                                    </div>
                                    {entry.internalPedido && (
                                      <div className="text-[9.5px] text-slate-500">
                                        Int. {entry.internalPedido}
                                      </div>
                                    )}
                                    {(entry.isOverdue ||
                                      entry.hasTapecaria ||
                                      entry.productionBookPage ||
                                      entry.pesCode ||
                                      entry.isTurboOrEarly) && (
                                      <div className="mt-0.5 flex flex-wrap gap-1 font-sans text-[9px] font-bold">
                                        {entry.isOverdue && (
                                          <span className="px-1 py-0.2 bg-red-700 text-white rounded-sm">
                                            {entry.overdueLabel.toUpperCase()}
                                          </span>
                                        )}
                                        {entry.hasTapecaria && (
                                          <span className="px-1 py-0.2 bg-slate-900 text-white rounded-sm">
                                            PRIORIDADE TAPEÇARIA
                                          </span>
                                        )}
                                        {entry.productionBookPage && (
                                          <span className="px-1 py-0.2 bg-slate-200 text-slate-900 rounded-sm">
                                            PÁG {entry.productionBookPage}
                                          </span>
                                        )}
                                        {entry.pesCode && (
                                          <span className="px-1 py-0.2 border border-slate-500 text-slate-900 rounded-sm">
                                            {entry.pesCode}
                                          </span>
                                        )}
                                        {entry.isTurboOrEarly && (
                                          <span className="px-1 py-0.2 bg-slate-900 text-white rounded-sm">
                                            PRIORIDADE
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 font-mono font-semibold whitespace-nowrap text-slate-900">
                                    {entry.batchCode}
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 leading-snug">
                                    <div className="font-semibold text-slate-900">
                                      {entry.produto}
                                      {entry.descricao ? ` — ${entry.descricao}` : ''}
                                    </div>
                                    {(entry.item?.descricaoPintura ||
                                      entry.revestimento ||
                                      entry.laminadoAp ||
                                      entry.cleanOpcionais) && (
                                      <div className="text-[10px] text-slate-700 mt-0.5 space-y-0.5">
                                        {entry.revestimento && (
                                          <div>
                                            <span className="inline-block px-1.5 py-0.2 bg-teal-50 border border-teal-400 text-teal-900 font-mono text-[9.5px] font-bold rounded-sm">
                                              Rev.: {entry.revestimento}
                                            </span>
                                          </div>
                                        )}
                                        {entry.item?.descricaoPintura && (
                                          <div>
                                            <strong>Pintura:</strong> {entry.item.descricaoPintura}
                                          </div>
                                        )}
                                        {entry.laminadoAp && (
                                          <div>
                                            <span className="inline-block px-1.5 py-0.2 bg-indigo-50 border border-indigo-400 text-indigo-900 font-mono text-[9.5px] font-bold rounded-sm">
                                              Lam. AP: {entry.laminadoAp}
                                            </span>
                                          </div>
                                        )}
                                        {entry.cleanOpcionais && (
                                          <div>
                                            <strong>Opc.:</strong> {entry.cleanOpcionais}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {entry.isTurboOrEarly && entry.specialCategory && (
                                      <div className="text-[9.5px] font-semibold text-slate-600 mt-0.5">
                                        [{entry.specialCategory}]
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 leading-snug text-[10px] text-slate-800 whitespace-pre-wrap break-words">
                                    {entry.observacoes || (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 leading-snug text-[10px] text-slate-800">
                                    {entry.routingStages.length > 0 ? (
                                      formatRoutingSummaryText(entry.routingStages)
                                    ) : (
                                      <span className="text-slate-400">—</span>
                                    )}
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 whitespace-nowrap font-medium text-slate-800">
                                    {getFabricationShortLabel(entry.tipoFabricacao)}
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 font-mono whitespace-nowrap leading-snug">
                                    <div className="font-bold text-slate-900">
                                      {entry.uf || '—'}
                                      {entry.isRedespacho && (
                                        <span className="ml-1 font-sans text-[9px] font-semibold text-slate-600">
                                          RED
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-600">
                                      {formatBRDate(entry.effectiveShipDate)}
                                    </div>
                                  </td>
                                  <td className="py-2 px-2 align-top border-r border-slate-300 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                    {entry.kind === 'batch_item'
                                      ? formatInt(entry.quantidade)
                                      : '—'}
                                  </td>
                                  <td className="py-2 px-1.5 align-middle text-center">
                                    <span
                                      aria-label="Caixa de visto manual"
                                      className="inline-block w-4 h-4 border-[1.5px] border-slate-800 rounded-[2px] bg-white"
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      <div className="text-[10px] text-slate-500">{meta.regionsSummary}</div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Leader Sign-Off Footer */}
            <div className="pt-5 border-t border-slate-300 grid grid-cols-1 sm:grid-cols-3 gap-4 text-[10px] text-slate-600">
              <div>
                <div className="mb-4 font-semibold uppercase text-slate-500">Líder de Setor</div>
                <div className="border-b border-slate-400" />
              </div>
              <div>
                <div className="mb-4 font-semibold uppercase text-slate-500">
                  Conferência / Data
                </div>
                <div className="border-b border-slate-400" />
              </div>
              <div className="sm:text-right font-mono self-end text-slate-500">
                <div>FRANCO BACHOT · PCP Industrial</div>
                <div>Escala 5x2 (42h/sem · Seg–Qui 9,5h · Sex 4,0h)</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    )}
    </>
  );
}

