import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardEdit,
  Clock,
  Download,
  Flame,
  Layers,
  PackageCheck,
  PackageX,
  Printer,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  canonicalizeSectorKey,
  getSectorDisplayName,
  getSectorStatusOptions,
  getSupplySectorLabel,
  isSectorOpCompleted,
  normalizeSectorOpStatus,
  PRODUCTION_SECTOR_LABELS,
  SECTOR_OPERATION_STATUS_LABELS,
  type BatchItem,
  type BatchSpecialDeadline,
  type FactoryCalendarException,
  type InterSectorRequest,
  type OperationalSectorKey,
  type ProductionBatch,
  type ProductRouting,
  type RoutingStage,
  type SectorOccurrenceReason,
  type SectorOperationState,
  type SectorOperationStatus,
  type TeamVacationRecord,
} from '../../types/pcp';
import {
  addDaysISO,
  buildCalendarWeightMap,
  classifyBatchByCode,
  classifyPriorityWave,
  computeBatchMetrics,
  computeFactoryDeadline,
  computeOverdueInfo,
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  formatInt,
  getISOWeekNumber,
  getItemMovementStatus,
  getMondayOfWeek,
  getNextStageLabel,
  getPrimaryOrderNumber,
  getSecondaryInternalOrder,
  hasTapecariaInRouting,
  isBatchItemCompleted,
  isTotallyOutsourcedItem,
  normalizeProductRoutingKey,
  parseISODate,
  parseRoutingStages,
  todayISO,
  validateDeliveryWindow,
  type ComputedBatchMetrics,
  type PriorityWave,
} from '../../utils/pcpEngine';
import {
  downloadSectorSchedulePdf,
  openSectorSchedulePrintWindow,
  type SectorScheduleBlockData,
  type SectorScheduleReportData,
  type SectorScheduleRowData,
} from '../../utils/pdfReports';
import {
  cleanOptionalDisplay,
  extractLaminadoAp,
  extractRevestimento,
} from '../../utils/spreadsheet';
import { LaminadoApTag } from '../LaminadoApTag';
import { RevestimentoTag } from '../RevestimentoTag';
import {
  formatShippingWeekOptionLabel,
  getShippingWeekMeta,
  getWeekdayShortPT,
  ShippingWeekCalendarButton,
} from '../ShippingWeekCalendarButton';
import { MissingMaterialModal, SectorReportingModal } from '../SectorReportingModal';
import { InterSectorPendenciesPanel } from '../InterSectorPendenciesPanel';

type WeekViewMode = 'production' | 'shipping';

type QuickStatusFilter =
  | 'ALL'
  | 'atrasados'
  | 'na_fila'
  | 'em_producao'
  | 'enviado_montagem'
  | 'aguardando_mp'
  | 'concluido';

const SECTOR_HINTS: Record<string, string> = {
  tampos: 'Fabricação de tampos, bordas, colagem e acabamentos planos',
  marcenaria: 'Corte, usinagem, caixas e estruturas de madeira',
  usinagem:
    'Usinagem CNC, furação, fresagem e preparação de componentes · Todos os itens programados (exceto Terceirizado Total)',
  preparacao: 'Preparação de peças, pré-acabamento e abastecimento produtivo',
  serraria_corte: 'Corte de chapas, painéis e peças brutas',
  lixacao: 'Lixação fina e preparação de superfícies',
  montagem: 'Bases, pré-montagem e montagem estrutural',
  pintura: 'Retoque, pintura, verniz e acabamento superficial',
  tapecaria: 'Estofamento, revestimento e costura',
  embalagem: 'Proteção, conferência e embalagem para expedição',
  almoxarifado: 'Separação de insumos, ferragens, componentes e PES',
  expedicao: 'Conferência final, embalagem e carregamento por onda',
};

function matchesExtendedSectorRouting(
  item: BatchItem,
  routingStages: RoutingStage[],
  sector: OperationalSectorKey,
): boolean {
  const canon = canonicalizeSectorKey(sector) || sector;
  if (canon === 'usinagem') return !isTotallyOutsourcedItem(item);
  const rawText = [
    item.etapaA,
    item.etapaB,
    item.etapaC,
    item.etapaD,
    item.etapaE,
    ...routingStages.map((s) => s.subAssembly),
  ]
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (!rawText) return false;
  if (canon === 'preparacao') return /prepar/.test(rawText);
  if (canon === 'serraria_corte') return /serrar|\bcorte\b/.test(rawText);
  if (canon === 'lixacao') return /lixa/.test(rawText);
  if (canon === 'embalagem') return /embalag/.test(rawText);
  return false;
}

const STATUS_SELECT_STYLES: Record<SectorOperationStatus, string> = {
  na_fila: 'bg-slate-100 text-slate-800 border-slate-300',
  em_producao: 'bg-blue-50 text-blue-900 border-blue-300',
  enviado_pintura: 'bg-indigo-50 text-indigo-900 border-indigo-300',
  enviado_montagem: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  concluido: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  aguardando_mp: 'bg-amber-50 text-amber-950 border-amber-400',
};

interface Props {
  sector: OperationalSectorKey;
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  specialDeadlines: BatchSpecialDeadline[];
  calendarExceptions: FactoryCalendarException[];
  teamVacations?: TeamVacationRecord[];
  productRoutings: ProductRouting[];
  interSectorRequests: InterSectorRequest[];
  canEdit: boolean;
  userName: string;
  loading: boolean;
  onUpdateSectorStatus: (
    item: BatchItem,
    sector: OperationalSectorKey,
    nextStatus: SectorOperationStatus,
    options?: {
      missingMaterialNote?: string;
      userName?: string;
      routingStages?: RoutingStage[];
    },
  ) => Promise<void>;
  onCreateInterSectorRequest: (
    item: BatchItem,
    fromSector: OperationalSectorKey,
    input: {
      toSector: string;
      missingDescription: string;
      requestedQty: number;
      userName: string;
      productionDeadlineISO?: string;
      shippingDeadlineISO?: string;
      uf?: string;
      routingStages?: RoutingStage[];
    },
  ) => Promise<void>;
  onFulfillInterSectorRequest: (
    request: InterSectorRequest,
    input: {
      qtyNow: number;
      note?: string;
      userName: string;
    },
  ) => Promise<{ completed: boolean; fulfilledTotal: number }>;
  onLogSectorProduction: (
    item: BatchItem,
    sector: OperationalSectorKey,
    input: {
      producedNow: number;
      reworkQty: number;
      scrapQty: number;
      reason: string;
      completionStatus: SectorOperationStatus;
      userName: string;
      routingStages?: RoutingStage[];
    },
  ) => Promise<void>;
  onReportSectorOccurrence: (
    item: BatchItem,
    sector: OperationalSectorKey,
    input: {
      reason: SectorOccurrenceReason;
      notes: string;
      userName: string;
      routingStages?: RoutingStage[];
    },
  ) => Promise<void>;
  onResolveSectorOccurrence: (
    item: BatchItem,
    sector: OperationalSectorKey,
    userName: string,
    routingStages?: RoutingStage[],
  ) => Promise<void>;
  onUpdateLaminadoAp?: (itemId: string, laminadoAp: string) => Promise<void>;
  onUpdateRevestimento?: (itemId: string, revestimento: string) => Promise<void>;
  canEditSpecification?: boolean;
  onOpenOccurrencesTab?: () => void;
}

interface SectorOpEntry {
  key: string;
  item: BatchItem;
  batchCode: string;
  pedido: string;
  internalPedido: string;
  produto: string;
  descricao: string;
  pintura: string;
  laminadoAp: string;
  revestimento: string;
  opcionais: string;
  observacoes: string;
  quantidade: number;
  upTotal: number;
  uf: string;
  isRedespacho: boolean;
  pesCode: string;
  isTurboOrEarly: boolean;
  specialCategory: string;
  effectiveShipDate: string;
  shippingWeekMonday: string;
  productionWeekMonday: string;
  factoryDeadlineDate: string;
  cutoffTime: string;
  wave: PriorityWave;
  hasTapecaria: boolean;
  queueOrder: number;
  routingStages: RoutingStage[];
  subConjuntoInstrucao: string;
  proximoSetor: string;
  isAnticipated: boolean;
  isSubstitution: boolean;
  replacesOrder: string;
  isTerceirizadoZeallBatch: boolean;
  opState: SectorOperationState | undefined;
  opStatus: SectorOperationStatus;
  producedQty: number;
  remainingQty: number;
  reworkQty: number;
  scrapQty: number;
  realizedUps: number;
  isCompletedInSector: boolean;
  isOverdueInSector: boolean;
  overdueDays: number;
  overdueLabel: string;
  hasMissingMaterial: boolean;
  missingMaterialNote: string;
  missingMaterialSector: string;
  missingMaterialSectorLabel: string;
  missingMaterialQty: number;
  mpReleasedAt: string;
  mpReleasedBy: string;
  mpReleasedFromSector: string;
  mpReleasedNote: string;
  hasActiveOccurrence: boolean;
  occurrenceReasonLabel: string;
  occurrenceNotes: string;
}

function resolveInitialSectorStatus(
  item: BatchItem,
  sector: OperationalSectorKey,
  matchingStages: RoutingStage[],
  isItemCompleted: boolean,
  _proximoSetor: string,
): SectorOperationStatus {
  const stored = item.sectorOperations?.[sector]?.status;
  if (stored) return normalizeSectorOpStatus(stored, sector);

  // Independent portfolio sector (Usinagem): status is tracked strictly in sectorOperations.usinagem
  // and must never inherit completion/status from other sectors' routing stages.
  if ((canonicalizeSectorKey(sector) || sector) === 'usinagem') {
    return 'na_fila';
  }

  const progressMap = item.stageProgress ?? {};
  if (matchingStages.length > 0) {
    const statuses = matchingStages.map((st) => progressMap[st.key] ?? 'pendente');
    const allDone = isItemCompleted || statuses.every((s) => s === 'concluido');
    if (allDone) {
      return sector === 'tampos' ? 'enviado_montagem' : 'concluido';
    }
    if (statuses.some((s) => s === 'em_andamento' || s === 'concluido')) {
      return 'em_producao';
    }
  } else if (isItemCompleted) {
    return sector === 'tampos' ? 'enviado_montagem' : 'concluido';
  }
  return 'na_fila';
}

function formatProductionWeekOptionLabel(
  prodMondayISO: string,
  weightMap: ReturnType<typeof buildCalendarWeightMap>,
  itemCount?: number,
): string {
  const prodFri = addDaysISO(prodMondayISO, 4);
  const isoWeek = getISOWeekNumber(prodMondayISO);
  // Associated shipping week is next week (or check deadline for prodMonday + 7)
  const shipMon = addDaysISO(prodMondayISO, 7);
  const dl = computeFactoryDeadline(shipMon, weightMap);
  const dlDay = getWeekdayShortPT(dl.factoryDeadlineDate);
  const base = `Produção S${String(isoWeek).padStart(2, '0')} (${formatBRShortDate(
    prodMondayISO,
  )} a ${formatBRShortDate(prodFri)}) · Prazo ${dlDay} ${formatBRShortDate(
    dl.factoryDeadlineDate,
  )} ${dl.cutoffTime}`;
  return typeof itemCount === 'number' ? `${base} (${itemCount})` : base;
}

function sortOpEntries(entries: SectorOpEntry[], isOverdueBlock: boolean): SectorOpEntry[] {
  return [...entries].sort((a, b) => {
    if (isOverdueBlock) {
      return (
        b.overdueDays - a.overdueDays ||
        (a.hasActiveOccurrence === b.hasActiveOccurrence ? 0 : a.hasActiveOccurrence ? -1 : 1) ||
        (a.hasMissingMaterial === b.hasMissingMaterial ? 0 : a.hasMissingMaterial ? -1 : 1) ||
        (a.hasTapecaria === b.hasTapecaria ? 0 : a.hasTapecaria ? -1 : 1) ||
        a.wave - b.wave ||
        a.effectiveShipDate.localeCompare(b.effectiveShipDate) ||
        a.pedido.localeCompare(b.pedido)
      );
    }
    return (
      (a.isCompletedInSector === b.isCompletedInSector ? 0 : a.isCompletedInSector ? 1 : -1) ||
      (a.isAnticipated === b.isAnticipated ? 0 : a.isAnticipated ? -1 : 1) ||
      (a.hasTapecaria === b.hasTapecaria ? 0 : a.hasTapecaria ? -1 : 1) ||
      (a.isTurboOrEarly === b.isTurboOrEarly ? 0 : a.isTurboOrEarly ? -1 : 1) ||
      a.queueOrder - b.queueOrder ||
      a.effectiveShipDate.localeCompare(b.effectiveShipDate) ||
      a.pedido.localeCompare(b.pedido)
    );
  });
}

function waveHeaderClasses(wave: PriorityWave | 'overdue'): string {
  if (wave === 'overdue') return 'bg-red-700 text-white border-red-800';
  if (wave === 1) return 'bg-red-50/70 text-slate-900 border-red-200';
  if (wave === 2) return 'bg-amber-50/70 text-slate-900 border-amber-200';
  if (wave === 3) return 'bg-blue-50/60 text-slate-900 border-blue-200';
  return 'bg-slate-100 text-slate-900 border-slate-200';
}

export function SectorOperationsModule({
  sector,
  batches,
  batchItems,
  specialDeadlines,
  calendarExceptions,
  teamVacations,
  productRoutings,
  interSectorRequests,
  canEdit,
  userName,
  loading,
  onUpdateSectorStatus,
  onCreateInterSectorRequest,
  onFulfillInterSectorRequest,
  onLogSectorProduction,
  onReportSectorOccurrence,
  onResolveSectorOccurrence,
  onUpdateLaminadoAp,
  onUpdateRevestimento,
  canEditSpecification = false,
  onOpenOccurrencesTab,
}: Props) {
  const today = todayISO();
  const currentWeekMonday = getMondayOfWeek(today);

  const [weekMode, setWeekMode] = useState<WeekViewMode>('production');
  const [selectedWeekMonday, setSelectedWeekMonday] = useState<string>(currentWeekMonday);
  const [statusFilter, setStatusFilter] = useState<QuickStatusFilter>('ALL');
  const [batchFilter, setBatchFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Modals state
  const [missingMpTarget, setMissingMpTarget] = useState<SectorOpEntry | null>(null);
  const [reportingTarget, setReportingTarget] = useState<{
    entry: SectorOpEntry;
    initialTab: 'producao' | 'ocorrencia';
  } | null>(null);

  const userPickedWeekRef = useRef(false);
  const sectorCanon = canonicalizeSectorKey(sector) || sector;
  const statusOptions = useMemo(() => getSectorStatusOptions(sector), [sector]);

  const weightMap = useMemo(
    () => buildCalendarWeightMap(calendarExceptions, { sector, teamVacations }),
    [calendarExceptions, sector, teamVacations],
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

  // Project all active (non-cancelled) items that pass through this sector
  const allSectorEntries = useMemo<SectorOpEntry[]>(() => {
    const deadlineByBatchPedido = new Map<string, BatchSpecialDeadline>();
    const deadlineByPedido = new Map<string, BatchSpecialDeadline>();
    for (const sd of specialDeadlines) {
      deadlineByBatchPedido.set(
        `${sd.batchCode.trim().toUpperCase()}__${sd.pedido.trim().toUpperCase()}`,
        sd,
      );
      deadlineByPedido.set(sd.pedido.trim().toUpperCase(), sd);
    }

    const list: SectorOpEntry[] = [];
    for (const item of batchItems) {
      const movement = getItemMovementStatus(item);
      if (movement.isCancelled) continue;

      const batchKey = item.lote.trim().toUpperCase();
      const repKey = item.pedidoClienteRep.trim().toUpperCase();
      const intKey = item.pedido.trim().toUpperCase();
      const matchedSd =
        (repKey ? deadlineByBatchPedido.get(`${batchKey}__${repKey}`) : undefined) ??
        (intKey ? deadlineByBatchPedido.get(`${batchKey}__${intKey}`) : undefined) ??
        (repKey ? deadlineByPedido.get(repKey) : undefined) ??
        (intKey ? deadlineByPedido.get(intKey) : undefined);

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

      const isUsinagemSector = sectorCanon === 'usinagem';
      if (isUsinagemSector && isTotallyOutsourcedItem(item)) {
        continue;
      }

      const matchingStages = isUsinagemSector
        ? []
        : routingStages.filter((st) => st.sector === sector);
      const hasTapecaria = hasTapecariaInRouting(routingStages, [
        item.etapaA,
        item.etapaB,
        item.etapaC,
        item.etapaD,
        item.etapaE,
      ]);

      const fallbackTapecaria = sector === 'tapecaria' && hasTapecaria && matchingStages.length === 0;
      const fallbackExpedicao = sector === 'expedicao' && routingStages.length === 0;
      const matchedExtended =
        !isUsinagemSector &&
        matchingStages.length === 0 &&
        matchesExtendedSectorRouting(item, routingStages, sector);
      if (
        !isUsinagemSector &&
        matchingStages.length === 0 &&
        !fallbackTapecaria &&
        !fallbackExpedicao &&
        !matchedExtended
      ) {
        continue;
      }

      let subConjuntoInstrucao = '';
      let proximoSetor = '';
      if (matchingStages.length > 0) {
        subConjuntoInstrucao = matchingStages
          .map((st) => `Etapa ${st.etapa} · ${st.subAssembly || PRODUCTION_SECTOR_LABELS[st.sector]}`)
          .join(' + ');
        proximoSetor = getNextStageLabel(routingStages, matchingStages[matchingStages.length - 1]);
      } else if (isUsinagemSector) {
        subConjuntoInstrucao = 'Usinagem / Preparação de Peças';
        const firstStage = routingStages[0];
        proximoSetor = firstStage ? PRODUCTION_SECTOR_LABELS[firstStage.sector] : 'Próxima Etapa';
      } else if (fallbackTapecaria) {
        subConjuntoInstrucao = 'Tapeçaria / Estofamento';
        proximoSetor = 'Expedição';
      } else if (sector === 'expedicao') {
        subConjuntoInstrucao = 'Conferência Final · Carregamento';
        proximoSetor = 'Embarque Final';
      } else if (matchedExtended) {
        subConjuntoInstrucao = getSectorDisplayName(sector);
        proximoSetor = 'Próxima Etapa';
      }

      const deadlineInfo = computeFactoryDeadline(effectiveShipDate, weightMap);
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

      const isItemCompleted = isBatchItemCompleted(item, routingStages);
      const opState = item.sectorOperations?.[sector];
      const opStatus = resolveInitialSectorStatus(
        item,
        sector,
        matchingStages,
        isItemCompleted,
        proximoSetor,
      );
      const isCompletedInSector = isSectorOpCompleted(opStatus);
      const totalQty = Math.max(0, Number(item.quantidade) || 0);
      const producedQty = isCompletedInSector
        ? Math.max(totalQty, Number(opState?.producedQty) || totalQty)
        : Math.min(totalQty, Math.max(0, Number(opState?.producedQty) || 0));
      const remainingQty = Math.max(0, totalQty - producedQty);
      const realizedRatio = totalQty > 0 ? Math.min(1, producedQty / totalQty) : isCompletedInSector ? 1 : 0;
      const realizedUps = Math.round(item.upTotal * realizedRatio * 10) / 10;

      const overdue = computeOverdueInfo(deadlineInfo.factoryDeadlineDate, isCompletedInSector, today);
      const resolvedLaminadoAp =
        item.laminadoAp ||
        extractLaminadoAp(item.descricao, '', item.opcionais, [item.observacoes]);
      const resolvedRevestimento =
        item.revestimento ||
        extractRevestimento(item.descricao, '', item.opcionais, [item.observacoes]);

      const activeOcc = opState?.occurrence?.active ? opState.occurrence : null;

      list.push({
        key: item.id,
        item,
        batchCode: item.lote,
        pedido: getPrimaryOrderNumber(item),
        internalPedido: getSecondaryInternalOrder(item),
        produto: item.produto,
        descricao: item.descricao,
        pintura: item.descricaoPintura || '',
        laminadoAp: resolvedLaminadoAp,
        revestimento: resolvedRevestimento,
        opcionais: cleanOptionalDisplay(
          item.opcionais || '',
          resolvedLaminadoAp,
          resolvedRevestimento,
        ),
        observacoes: String(item.observacoes || '').trim(),
        quantidade: totalQty,
        upTotal: item.upTotal,
        uf,
        isRedespacho,
        pesCode: item.pesCode || '',
        isTurboOrEarly,
        specialCategory:
          matchedSd?.category ||
          (hasTurboOrSub ? 'ENTREGA TURBO' : validation.status === 'adiantado' ? 'ANTECIPADO' : ''),
        effectiveShipDate,
        shippingWeekMonday: deadlineInfo.shippingWeekMonday,
        productionWeekMonday: deadlineInfo.productionWeekMonday,
        factoryDeadlineDate: deadlineInfo.factoryDeadlineDate,
        cutoffTime: deadlineInfo.cutoffTime,
        wave,
        hasTapecaria,
        queueOrder: typeof item.queueOrder === 'number' ? item.queueOrder : isTurboOrEarly ? 500 : 1000,
        routingStages,
        subConjuntoInstrucao,
        proximoSetor,
        isAnticipated: movement.isAnticipated,
        isSubstitution: movement.isSubstitution,
        replacesOrder: movement.replacesOrder,
        isTerceirizadoZeallBatch: batchCls.category === 'terceirizados_zeall',
        opState,
        opStatus,
        producedQty,
        remainingQty,
        reworkQty: Math.max(0, Number(opState?.reworkQty) || 0),
        scrapQty: Math.max(0, Number(opState?.scrapQty) || 0),
        realizedUps,
        isCompletedInSector,
        isOverdueInSector: overdue.isOverdue,
        overdueDays: overdue.overdueDays,
        overdueLabel: overdue.label,
        hasMissingMaterial: opStatus === 'aguardando_mp',
        missingMaterialNote: opState?.missingMaterialNote || '',
        missingMaterialSector: opState?.missingMaterialSector || '',
        missingMaterialSectorLabel:
          opState?.missingMaterialSectorLabel ||
          (opState?.missingMaterialSector
            ? getSupplySectorLabel(opState.missingMaterialSector)
            : ''),
        missingMaterialQty: Math.max(0, Number(opState?.missingMaterialQty) || 0),
        mpReleasedAt: opState?.mpReleasedAt || '',
        mpReleasedBy: opState?.mpReleasedBy || '',
        mpReleasedFromSector: opState?.mpReleasedFromSector || '',
        mpReleasedNote: opState?.mpReleasedNote || '',
        hasActiveOccurrence: Boolean(activeOcc),
        occurrenceReasonLabel: activeOcc?.reasonLabel || '',
        occurrenceNotes: activeOcc?.notes || '',
      });
    }

    return list;
  }, [batchItems, specialDeadlines, batchByCode, weightMap, routingByProductKey, sector, sectorCanon, today]);

  // Real-time inter-sector pendencies assigned to THIS sector (canonicalized match)
  const incomingPendencies = useMemo(
    () =>
      interSectorRequests.filter(
        (r) => (canonicalizeSectorKey(r.toSector) || r.toSector) === sectorCanon,
      ),
    [interSectorRequests, sectorCanon],
  );
  const incomingOpenCount = useMemo(
    () => incomingPendencies.filter((r) => r.status !== 'concluido').length,
    [incomingPendencies],
  );

  // Quick lookup of open inter-sector request by itemId for THIS requesting sector
  const outgoingRequestByItemId = useMemo(() => {
    const map = new Map<string, InterSectorRequest>();
    for (const r of interSectorRequests) {
      if (
        (canonicalizeSectorKey(r.fromSector) || r.fromSector) === sectorCanon &&
        r.status !== 'concluido'
      ) {
        map.set(r.itemId, r);
      }
    }
    return map;
  }, [interSectorRequests, sectorCanon]);

  // Items in THIS sector recently unblocked after MP delivery
  const recentlyReleasedItems = useMemo(
    () => allSectorEntries.filter((e) => e.opStatus === 'na_fila' && Boolean(e.mpReleasedAt)),
    [allSectorEntries],
  );

  const getEntryWeekMonday = (e: SectorOpEntry): string =>
    weekMode === 'production' ? e.productionWeekMonday : e.shippingWeekMonday;

  // Available batches in this sector
  const availableBatches = useMemo(() => {
    const map = new Map<string, { code: string; count: number }>();
    for (const e of allSectorEntries) {
      const code = e.batchCode.trim();
      const key = code.toUpperCase();
      if (!key) continue;
      const curr = map.get(key) ?? { code, count: 0 };
      curr.count++;
      map.set(key, curr);
    }
    return Array.from(map.values()).sort((a, b) =>
      a.code.localeCompare(b.code, 'pt-BR', { numeric: true }),
    );
  }, [allSectorEntries]);

  // Available weeks for current weekMode
  const availableWeeks = useMemo(() => {
    const map = new Map<string, { mondayISO: string; itemCount: number }>();
    for (const e of allSectorEntries) {
      if (batchFilter !== 'ALL' && e.batchCode.trim().toUpperCase() !== batchFilter) continue;
      const mon = weekMode === 'production' ? e.productionWeekMonday : e.shippingWeekMonday;
      if (!mon) continue;
      const curr = map.get(mon) ?? { mondayISO: mon, itemCount: 0 };
      curr.itemCount++;
      map.set(mon, curr);
    }
    return Array.from(map.values()).sort((a, b) => a.mondayISO.localeCompare(b.mondayISO));
  }, [allSectorEntries, batchFilter, weekMode]);

  const calendarOrderDates = useMemo(() => {
    const set = new Set<string>();
    for (const e of allSectorEntries) {
      if (batchFilter !== 'ALL' && e.batchCode.trim().toUpperCase() !== batchFilter) continue;
      const dt = weekMode === 'production' ? e.factoryDeadlineDate : e.effectiveShipDate;
      if (dt) set.add(dt);
    }
    return set;
  }, [allSectorEntries, batchFilter, weekMode]);

  // Auto-select first populated week if current week has 0 entries
  useEffect(() => {
    if (loading || userPickedWeekRef.current || selectedWeekMonday === 'ALL') return;
    const hasInSelected = allSectorEntries.some((e) => {
      if (batchFilter !== 'ALL' && e.batchCode.trim().toUpperCase() !== batchFilter) return false;
      const mon = weekMode === 'production' ? e.productionWeekMonday : e.shippingWeekMonday;
      return (
        mon === selectedWeekMonday ||
        (selectedWeekMonday >= currentWeekMonday &&
          e.isOverdueInSector &&
          mon < selectedWeekMonday)
      );
    });
    if (hasInSelected) return;
    const first = availableWeeks[0];
    if (first && first.mondayISO !== selectedWeekMonday) {
      setSelectedWeekMonday(first.mondayISO);
    }
  }, [
    loading,
    allSectorEntries,
    batchFilter,
    weekMode,
    selectedWeekMonday,
    currentWeekMonday,
    availableWeeks,
  ]);

  const handleToggleWeekMode = (nextMode: WeekViewMode) => {
    if (nextMode === weekMode) return;
    setWeekMode(nextMode);
    if (selectedWeekMonday !== 'ALL') {
      // Shift by ±7 days so the leader stays looking at the corresponding week
      const shifted = addDaysISO(selectedWeekMonday, nextMode === 'shipping' ? 7 : -7);
      setSelectedWeekMonday(shifted);
    }
  };

  const handleSelectWeek = (monISO: string) => {
    userPickedWeekRef.current = true;
    setSelectedWeekMonday(monISO);
  };

  const handleShiftWeek = (delta: -7 | 7) => {
    if (selectedWeekMonday === 'ALL') {
      handleSelectWeek(availableWeeks[0]?.mondayISO ?? currentWeekMonday);
      return;
    }
    handleSelectWeek(addDaysISO(selectedWeekMonday, delta));
  };

  // Scope entries by Lote + Semana (Production or Shipping) + Search
  const { scopedPeriodEntries, scopedOverdueEntries } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchesSearch = (e: SectorOpEntry): boolean => {
      if (batchFilter !== 'ALL' && e.batchCode.trim().toUpperCase() !== batchFilter) return false;
      if (!q) return true;
      return (
        e.pedido.toLowerCase().includes(q) ||
        e.internalPedido.toLowerCase().includes(q) ||
        e.batchCode.toLowerCase().includes(q) ||
        e.produto.toLowerCase().includes(q) ||
        e.descricao.toLowerCase().includes(q) ||
        e.laminadoAp.toLowerCase().includes(q) ||
        e.revestimento.toLowerCase().includes(q) ||
        e.pintura.toLowerCase().includes(q) ||
        e.opcionais.toLowerCase().includes(q) ||
        e.missingMaterialNote.toLowerCase().includes(q) ||
        e.occurrenceNotes.toLowerCase().includes(q)
      );
    };

    const period: SectorOpEntry[] = [];
    const overdue: SectorOpEntry[] = [];

    for (const e of allSectorEntries) {
      if (!matchesSearch(e)) continue;
      const mon = weekMode === 'production' ? e.productionWeekMonday : e.shippingWeekMonday;

      if (selectedWeekMonday === 'ALL') {
        if (!e.isCompletedInSector && e.isOverdueInSector) {
          overdue.push(e);
        } else {
          period.push(e);
        }
      } else {
        if (mon === selectedWeekMonday) {
          if (!e.isCompletedInSector && e.isOverdueInSector) {
            overdue.push(e);
          } else {
            period.push(e);
          }
        } else if (
          selectedWeekMonday >= currentWeekMonday &&
          !e.isCompletedInSector &&
          e.isOverdueInSector &&
          mon < selectedWeekMonday
        ) {
          overdue.push(e);
        }
      }
    }

    return { scopedPeriodEntries: period, scopedOverdueEntries: overdue };
  }, [allSectorEntries, batchFilter, search, weekMode, selectedWeekMonday, currentWeekMonday]);

  // Quick status counts (computed over scoped period + overdue)
  const quickStatusCounts = useMemo(() => {
    const all = [...scopedOverdueEntries, ...scopedPeriodEntries];
    return {
      ALL: all.length,
      atrasados: scopedOverdueEntries.length,
      na_fila: all.filter((e) => e.opStatus === 'na_fila').length,
      em_producao: all.filter((e) => e.opStatus === 'em_producao').length,
      enviado_montagem: all.filter((e) => e.opStatus === 'enviado_montagem').length,
      aguardando_mp: all.filter((e) => e.opStatus === 'aguardando_mp').length,
      concluido: all.filter((e) => e.opStatus === 'concluido').length,
    };
  }, [scopedOverdueEntries, scopedPeriodEntries]);

  const matchesStatusFilter = (e: SectorOpEntry, isInOverdue: boolean): boolean => {
    if (statusFilter === 'ALL') return true;
    if (statusFilter === 'atrasados') return isInOverdue || e.isOverdueInSector;
    if (statusFilter === 'na_fila') return e.opStatus === 'na_fila';
    if (statusFilter === 'em_producao') return e.opStatus === 'em_producao';
    if (statusFilter === 'enviado_montagem') return e.opStatus === 'enviado_montagem';
    if (statusFilter === 'aguardando_mp') return e.opStatus === 'aguardando_mp';
    if (statusFilter === 'concluido') return e.opStatus === 'concluido';
    return true;
  };

  // Filtered entries for both the 4 KPI cards and the tables
  const visibleOverdue = useMemo(
    () => sortOpEntries(scopedOverdueEntries.filter((e) => matchesStatusFilter(e, true)), true),
    [scopedOverdueEntries, statusFilter],
  );

  const visiblePeriod = useMemo(
    () => scopedPeriodEntries.filter((e) => matchesStatusFilter(e, false)),
    [scopedPeriodEntries, statusFilter],
  );

  // 4-Card Mini-Dashboard KPIs (dynamically updated by all selected filters)
  const dashboardKpis = useMemo(() => {
    const rows = [...visibleOverdue, ...visiblePeriod];
    let programmedPieces = 0;
    let programmedUps = 0;
    let realizedPieces = 0;
    let realizedUps = 0;
    let inProgressItems = 0;
    let overdueItems = 0;
    let waitingMpItems = 0;
    let occurrenceItems = 0;

    for (const r of rows) {
      programmedPieces += r.quantidade;
      programmedUps += r.upTotal;
      realizedPieces += r.producedQty;
      realizedUps += r.realizedUps;
      if (!r.isCompletedInSector) inProgressItems++;
      if (r.isOverdueInSector) overdueItems++;
      if (r.hasMissingMaterial) waitingMpItems++;
      if (r.hasActiveOccurrence) occurrenceItems++;
    }

    const remainingPieces = Math.max(0, programmedPieces - realizedPieces);
    const remainingUps = Math.max(0, Math.round((programmedUps - realizedUps) * 10) / 10);
    const realizedPct =
      programmedPieces > 0
        ? Math.min(100, Math.round((realizedPieces / programmedPieces) * 100))
        : 0;
    const blockedCount = rows.filter(
      (r) => r.hasMissingMaterial || r.hasActiveOccurrence,
    ).length;

    return {
      totalItems: rows.length,
      programmedPieces,
      programmedUps: Math.round(programmedUps * 10) / 10,
      realizedPieces,
      realizedUps: Math.round(realizedUps * 10) / 10,
      realizedPct,
      remainingPieces,
      remainingUps,
      inProgressItems,
      overdueItems,
      waitingMpItems,
      occurrenceItems,
      blockedCount,
    };
  }, [visibleOverdue, visiblePeriod]);

  // Blocks (Bloco 0 Atrasados + Onda 1 / Onda 2 / Onda 3 + Sem UF)
  const blocks = useMemo(() => {
    const byWave: Record<PriorityWave, SectorOpEntry[]> = { 1: [], 2: [], 3: [], 0: [] };
    for (const e of visiblePeriod) {
      byWave[e.wave].push(e);
    }

    const sum = (rows: SectorOpEntry[]) => ({
      totalPieces: rows.reduce((acc, r) => acc + r.quantidade, 0),
      realizedPieces: rows.reduce((acc, r) => acc + r.producedQty, 0),
      totalUps: Math.round(rows.reduce((acc, r) => acc + r.upTotal, 0) * 10) / 10,
    });

    const list: Array<{
      id: string;
      title: string;
      subtitle: string;
      wave: PriorityWave | 'overdue';
      isOverdueBlock: boolean;
      rows: SectorOpEntry[];
      totalPieces: number;
      realizedPieces: number;
      totalUps: number;
    }> = [];

    if (visibleOverdue.length > 0) {
      list.push({
        id: 'overdue',
        title: 'ATRASADOS / PENDÊNCIAS ANTERIORES',
        subtitle:
          'Pedidos com prazo fabril vencido no setor — prioridade máxima de execução.',
        wave: 'overdue',
        isOverdueBlock: true,
        rows: visibleOverdue,
        ...sum(visibleOverdue),
      });
    }

    const waveDefs: Array<{ wave: PriorityWave; title: string; subtitle: string }> = [
      {
        wave: 1,
        title: 'SEQUÊNCIA 1 — Embarque Segunda',
        subtitle: 'Tapeçaria priorizada no topo · Entrega Turbo / Antecipados · SP + Norte/Redespacho',
      },
      {
        wave: 2,
        title: 'SEQUÊNCIA 2 — Embarque Terça',
        subtitle: 'Tapeçaria priorizada no topo · Região Sul (PR, RS, SC)',
      },
      {
        wave: 3,
        title: 'SEQUÊNCIA 3 — Embarque Quinta',
        subtitle: 'Tapeçaria priorizada no topo · Sudeste (ES, MG, RJ), Centro-Oeste e Nordeste',
      },
    ];

    for (const wd of waveDefs) {
      const sorted = sortOpEntries(byWave[wd.wave], false);
      if (sorted.length === 0 && statusFilter !== 'ALL') continue;
      list.push({
        id: `wave_${wd.wave}`,
        title: wd.title,
        subtitle: wd.subtitle,
        wave: wd.wave,
        isOverdueBlock: false,
        rows: sorted,
        ...sum(sorted),
      });
    }

    if (byWave[0].length > 0) {
      const sorted = sortOpEntries(byWave[0], false);
      list.push({
        id: 'wave_0',
        title: 'SEM UF DEFINIDA — Conferir Destino',
        subtitle: 'Pedidos sem UF definida para classificação de sequência',
        wave: 0,
        isOverdueBlock: false,
        rows: sorted,
        ...sum(sorted),
      });
    }

    return list;
  }, [visibleOverdue, visiblePeriod, statusFilter]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  const handleStatusChange = async (entry: SectorOpEntry, nextStatus: SectorOperationStatus) => {
    if (!canEdit) return;
    if (nextStatus === entry.opStatus) return;

    if (nextStatus === 'aguardando_mp') {
      setMissingMpTarget(entry);
      return;
    }

    setBusyId(entry.key);
    try {
      await onUpdateSectorStatus(entry.item, sector, nextStatus, {
        userName,
        routingStages: entry.routingStages,
      });
      showToast(
        `Pedido ${entry.pedido} atualizado para "${SECTOR_OPERATION_STATUS_LABELS[nextStatus]}".`,
      );
    } finally {
      setBusyId(null);
    }
  };

  const selectedWeekLabel = useMemo(() => {
    if (selectedWeekMonday === 'ALL') return 'Todas as Semanas';
    if (weekMode === 'shipping') {
      const meta = getShippingWeekMeta(selectedWeekMonday, weightMap);
      return `Embarque S${String(meta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
        meta.shipMonday,
      )} a ${formatBRShortDate(meta.shipFriday)})`;
    }
    const isoW = getISOWeekNumber(selectedWeekMonday);
    const fri = addDaysISO(selectedWeekMonday, 4);
    return `Produção S${String(isoW).padStart(2, '0')} (${formatBRShortDate(
      selectedWeekMonday,
    )} a ${formatBRShortDate(fri)})`;
  }, [selectedWeekMonday, weekMode, weightMap]);

  const sectorLabel = getSectorDisplayName(sector);
  const sectorHint =
    SECTOR_HINTS[sectorCanon] ??
    `Operação diária do setor ${sectorLabel} · apontamentos e ocorrências`;

  const buildSectorReportData = (): SectorScheduleReportData => {
    const filterParts: string[] = [`Setor: ${sectorLabel}`, selectedWeekLabel];
    if (batchFilter !== 'ALL') {
      filterParts.push(`Lote ${batchFilter}`);
    }
    if (statusFilter !== 'ALL') {
      filterParts.push(`Filtro: ${statusFilter}`);
    }
    if (search.trim()) {
      filterParts.push(`Busca: "${search.trim()}"`);
    }

    let totalItems = 0;
    let totalPieces = 0;
    let totalUps = 0;
    let priorityCount = 0;
    let tapecariaCount = 0;

    const reportBlocks: SectorScheduleBlockData[] = blocks
      .filter((b) => b.rows.length > 0)
      .map((b) => {
        for (const r of b.rows) {
          totalItems++;
          totalPieces += r.quantidade;
          totalUps += r.upTotal;
          if (r.hasTapecaria) tapecariaCount++;
          if (r.hasTapecaria || r.isTurboOrEarly) priorityCount++;
        }
        return {
          id: b.id,
          title: b.title,
          subtitle: b.subtitle,
          totalItems: b.rows.length,
          totalPiecesLabel: formatInt(b.totalPieces),
          totalUpsLabel: formatDecimal(b.totalUps, 1),
          isOverdueBlock: b.isOverdueBlock,
          rows: b.rows.map((r, idx): SectorScheduleRowData => {
            const tags: string[] = [];
            if (b.isOverdueBlock) tags.push(r.overdueLabel.toUpperCase());
            if (r.isAnticipated) tags.push('ANTECIPADO');
            if (r.isSubstitution) {
              tags.push(
                r.replacesOrder
                  ? `SUBSTITUIÇÃO (ex-pedido ${r.replacesOrder})`
                  : 'SUBSTITUIÇÃO',
              );
            }
            if (r.isTerceirizadoZeallBatch) tags.push('TERC. ZEALL');
            if (r.hasTapecaria) tags.push('TAPEÇARIA');
            if (r.isTurboOrEarly && !r.isAnticipated && !r.isSubstitution) tags.push('TURBO');
            if (r.pesCode) tags.push(r.pesCode);

            const specParts: string[] = [];
            if (r.revestimento) specParts.push(`Rev.: ${r.revestimento}`);
            if (r.pintura) specParts.push(`Pintura: ${r.pintura}`);
            if (r.laminadoAp) specParts.push(`Laminado AP: ${r.laminadoAp}`);
            if (r.opcionais) specParts.push(`Opc: ${r.opcionais}`);

            return {
              orderLabel: String(idx + 1).padStart(2, '0'),
              pedido: r.pedido,
              internalPedido: r.internalPedido,
              tags,
              lote: r.batchCode,
              produto: r.produto,
              descricao: r.descricao,
              especificacao: specParts.join(' · ') || 'Padrão de fábrica',
              pintura: r.pintura,
              laminadoAp: r.laminadoAp,
              revestimento: r.revestimento,
              opcionais: r.opcionais,
              pesCode: r.pesCode,
              subConjuntoInstrucao: r.subConjuntoInstrucao,
              proximoSetor: r.proximoSetor,
              observacoes: r.observacoes,
              uf: r.uf,
              isRedespacho: r.isRedespacho,
              shipDate: formatBRDate(r.effectiveShipDate),
              qtyLabel: formatInt(r.quantidade),
              statusLabel: SECTOR_OPERATION_STATUS_LABELS[r.opStatus],
              isCompletedInSector: r.isCompletedInSector,
            };
          }),
        };
      });

    const isExpedicao = sectorCanon === 'expedicao';
    const deadlineLimitLabel =
      selectedWeekMonday !== 'ALL'
        ? (() => {
            const shipMon =
              weekMode === 'shipping' ? selectedWeekMonday : addDaysISO(selectedWeekMonday, 7);
            const dl = computeFactoryDeadline(shipMon, weightMap);
            return `${getWeekdayShortPT(dl.factoryDeadlineDate)} ${formatBRDate(
              dl.factoryDeadlineDate,
            )} · ${dl.cutoffTime}`;
          })()
        : '1 sem. útil antes da entrega';

    return {
      sectorLabel,
      sectorTitle: `PROGRAMAÇÃO OFICIAL PCP — ${sectorLabel.toUpperCase()}`,
      sectorHint,
      sectorSubtitle: `${sectorHint} · Meta da Semana: 100% dos itens listados (não deixar pendências)`,
      referenceLabel:
        batchFilter !== 'ALL' ? `Lote ${batchFilter} · ${selectedWeekLabel}` : selectedWeekLabel,
      deadlineLimitLabel,
      isExpedicao,
      weekLabel: selectedWeekLabel,
      periodLabel: deadlineLimitLabel,
      factoryDeadlineBanner: `PRAZO DE CONCLUSÃO NO SETOR: ${deadlineLimitLabel} · Itens com Tapeçaria priorizados no topo · Alterações somente via PCP`,
      issuedDate: formatBRDate(today),
      filtersSummary: filterParts.join(' · '),
      totalItemsLabel: formatInt(totalItems),
      totalPiecesLabel: formatInt(totalPieces),
      totalUpsLabel: formatDecimal(Math.round(totalUps * 10) / 10, 1),
      priorityCountLabel: `${formatInt(priorityCount)} (${formatInt(tapecariaCount)} Tapeç.)`,
      blocks: reportBlocks,
    };
  };

  const handlePrintSectorReport = () => {
    const reportData = buildSectorReportData();
    const { opened } = openSectorSchedulePrintWindow(reportData);
    if (!opened) {
      downloadSectorSchedulePdf(reportData);
      showToast('Pop-up bloqueado — PDF A4 paisagem baixado automaticamente.');
    }
  };

  const handleDownloadSectorPdf = () => {
    const reportData = buildSectorReportData();
    downloadSectorSchedulePdf(reportData);
    showToast(`PDF A4 paisagem gerado: Programação Oficial PCP — ${sectorLabel}.`);
  };

  const totalVisibleRows = useMemo(
    () => blocks.reduce((acc, b) => acc + b.rows.length, 0),
    [blocks],
  );

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Operação Diária · Setor {sectorLabel}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {sectorHint} · Conectado em tempo real ao PCP
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mr-1">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span className="font-medium text-slate-700">{selectedWeekLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatBRDate(today)}</span>
          </div>
          <button
            type="button"
            disabled={totalVisibleRows === 0}
            onClick={handlePrintSectorReport}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            title={`Imprimir Programação Oficial PCP — ${sectorLabel} (A4 Paisagem)`}
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir
          </button>
          <button
            type="button"
            disabled={totalVisibleRows === 0}
            onClick={handleDownloadSectorPdf}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            title={`Baixar PDF A4 Paisagem — Programação Oficial PCP — ${sectorLabel}`}
          >
            <Download className="w-3.5 h-3.5" />
            PDF (Paisagem)
          </button>
        </div>
      </div>

      {/* 4-Card Mini-Dashboard of Sector Load */}
      <section aria-label={`Carga do setor ${sectorLabel}`} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Card 1: Carga Programada */}
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium">Carga Programada</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-400">
              {formatInt(dashboardKpis.totalItems)}{' '}
              {dashboardKpis.totalItems === 1 ? 'item' : 'itens'}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-mono font-bold text-slate-900 tabular-nums">
              {formatInt(dashboardKpis.programmedPieces)}{' '}
              <span className="text-xs font-sans font-normal text-slate-500">pçs</span>
            </span>
            <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
              {formatDecimal(dashboardKpis.programmedUps, 1)} UPs
            </span>
          </div>
        </div>

        {/* Card 2: Realizado */}
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium">Realizado</span>
            <span className="font-mono font-bold text-emerald-700 tabular-nums">
              {dashboardKpis.realizedPct}%
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-mono font-bold text-emerald-700 tabular-nums">
              {formatInt(dashboardKpis.realizedPieces)}{' '}
              <span className="text-xs font-sans font-normal text-emerald-600">pçs</span>
            </span>
            <span className="text-xs font-mono font-semibold text-emerald-700 tabular-nums">
              {formatDecimal(dashboardKpis.realizedUps, 1)} UPs
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all"
              style={{ width: `${dashboardKpis.realizedPct}%` }}
            />
          </div>
        </div>

        {/* Card 3: Saldo / Em Andamento */}
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium">Saldo / Em Andamento</span>
            <span className="font-mono tabular-nums text-[11px] text-blue-700 font-medium">
              {formatInt(dashboardKpis.inProgressItems)} pendentes
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-mono font-bold text-blue-800 tabular-nums">
              {formatInt(dashboardKpis.remainingPieces)}{' '}
              <span className="text-xs font-sans font-normal text-blue-600">pçs</span>
            </span>
            <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
              {formatDecimal(dashboardKpis.remainingUps, 1)} UPs
            </span>
          </div>
        </div>

        {/* Card 4: Atrasados & Bloqueados */}
        <div
          className={`rounded-lg px-4 py-3 border flex flex-col justify-between ${
            dashboardKpis.overdueItems > 0 || dashboardKpis.blockedCount > 0
              ? 'bg-red-50/40 border-red-200'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-medium">Atrasados &amp; Bloqueados</span>
            <AlertTriangle
              className={`w-3.5 h-3.5 ${
                dashboardKpis.overdueItems > 0 || dashboardKpis.blockedCount > 0
                  ? 'text-red-600'
                  : 'text-slate-400'
              }`}
            />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span
              className={`text-2xl font-mono font-bold tabular-nums ${
                dashboardKpis.overdueItems > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {formatInt(dashboardKpis.overdueItems)}{' '}
              <span className="text-xs font-sans font-normal text-slate-600">atrasados</span>
            </span>
            <div className="text-right text-[11px] font-mono tabular-nums space-x-1.5">
              <span className="text-amber-800 font-semibold">
                {formatInt(dashboardKpis.waitingMpItems)} MP
              </span>
              <span className="text-slate-300">·</span>
              <span className="text-red-700 font-semibold">
                {formatInt(dashboardKpis.occurrenceItems)} Ocorr.
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Incoming Inter-Sector Pendencies / Occurrences assigned to THIS sector */}
      <InterSectorPendenciesPanel
        requests={incomingPendencies}
        title="Pendências / Ocorrências Solicitadas por Outros Setores"
        subtitle={`Solicitações direcionadas ao setor ${sectorLabel}. Ao concluir 100% da quantidade, o item é liberado automaticamente no setor solicitante.`}
        canFulfill={canEdit}
        userName={userName}
        onFulfill={onFulfillInterSectorRequest}
        onFeedback={showToast}
      />

      {/* Released MP Notice for THIS Requesting Sector */}
      {recentlyReleasedItems.length > 0 && (
        <section className="bg-emerald-50 border border-emerald-300 border-l-4 border-l-emerald-600 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-emerald-950 min-w-0">
            <PackageCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <strong className="font-bold">
                Matéria-Prima Entregue / Liberada ({recentlyReleasedItems.length}{' '}
                {recentlyReleasedItems.length === 1 ? 'pedido desbloqueado' : 'pedidos desbloqueados'})
              </strong>
              <span className="text-emerald-800 ml-1.5">
                — {recentlyReleasedItems.slice(0, 3).map((e) => `Pedido ${e.pedido}`).join(', ')}
                {recentlyReleasedItems.length > 3
                  ? ` e +${recentlyReleasedItems.length - 3}`
                  : ''}{' '}
                disponível na fila para produção.
              </span>
            </div>
          </div>
          {statusFilter !== 'na_fila' && (
            <button
              type="button"
              onClick={() => setStatusFilter('na_fila')}
              className="px-2.5 py-1 text-[11px] font-semibold text-emerald-950 bg-emerald-200/70 hover:bg-emerald-200 rounded cursor-pointer whitespace-nowrap"
            >
              Filtrar Na Fila
            </button>
          )}
        </section>
      )}

      {/* Lean Filter Bar: Search + Week Mode (Production x Shipping) + Quick Status Strip */}
      <section className="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search input */}
          <div className="relative flex-1 min-w-[230px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                sectorCanon === 'tapecaria'
                  ? 'Buscar Pedido, Lote, Produto ou Revestimento...'
                  : 'Buscar Pedido, Lote, Produto ou Laminado AP...'
              }
              className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Batch Filter */}
          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            aria-label="Filtrar por lote"
            className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 font-mono focus:outline-none focus:border-blue-600"
          >
            <option value="ALL">Todos os Lotes</option>
            {availableBatches.map((b) => (
              <option key={b.code} value={b.code.toUpperCase()}>
                Lote {b.code} ({b.count})
              </option>
            ))}
          </select>

          {/* Week Mode Toggle: Production (Default) vs Shipping */}
          <div
            className="inline-flex items-center p-0.5 bg-slate-100 border border-slate-200 rounded-md"
            role="group"
            aria-label="Modo de visão de semana"
          >
            <button
              type="button"
              onClick={() => handleToggleWeekMode('production')}
              className={`h-7 px-2.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                weekMode === 'production'
                  ? 'bg-white text-blue-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semana de Produção
            </button>
            <button
              type="button"
              onClick={() => handleToggleWeekMode('shipping')}
              className={`h-7 px-2.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                weekMode === 'shipping'
                  ? 'bg-white text-blue-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semana de Embarque
            </button>
          </div>

          {/* Week Stepper + Dropdown + Calendar */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleShiftWeek(-7)}
              className="h-8 w-8 inline-flex items-center justify-center bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-slate-700 cursor-pointer shrink-0"
              title="Semana anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <select
              value={selectedWeekMonday}
              onChange={(e) => handleSelectWeek(e.target.value)}
              aria-label="Selecionar semana"
              className="h-8 max-w-[330px] px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 font-medium focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">Todas as Semanas</option>
              {selectedWeekMonday !== 'ALL' &&
                !availableWeeks.some((w) => w.mondayISO === selectedWeekMonday) && (
                  <option value={selectedWeekMonday}>
                    {weekMode === 'production'
                      ? formatProductionWeekOptionLabel(selectedWeekMonday, weightMap, 0)
                      : formatShippingWeekOptionLabel(selectedWeekMonday, weightMap, 0)}
                  </option>
                )}
              {availableWeeks.map((w) => (
                <option key={w.mondayISO} value={w.mondayISO}>
                  {weekMode === 'production'
                    ? formatProductionWeekOptionLabel(w.mondayISO, weightMap, w.itemCount)
                    : formatShippingWeekOptionLabel(w.mondayISO, weightMap, w.itemCount)}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => handleShiftWeek(7)}
              className="h-8 w-8 inline-flex items-center justify-center bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-slate-700 cursor-pointer shrink-0"
              title="Próxima semana"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            <ShippingWeekCalendarButton
              selectedShipMonday={selectedWeekMonday}
              onSelectShipMonday={handleSelectWeek}
              weightMap={weightMap}
              shipDatesWithOrders={calendarOrderDates}
              today={today}
              buttonLabel="Calendário"
              align="right"
            />
          </div>
        </div>

        {/* Quick Status Filter Buttons */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          {(
            [
              { key: 'ALL', label: 'Todos', count: quickStatusCounts.ALL },
              { key: 'atrasados', label: 'Atrasados', count: quickStatusCounts.atrasados },
              { key: 'na_fila', label: 'Na Fila', count: quickStatusCounts.na_fila },
              { key: 'em_producao', label: 'Em Produção', count: quickStatusCounts.em_producao },
              ...(sector === 'tampos'
                ? [
                    {
                      key: 'enviado_montagem' as QuickStatusFilter,
                      label: 'Enviado para Montagem',
                      count: quickStatusCounts.enviado_montagem,
                    },
                  ]
                : []),
              {
                key: 'aguardando_mp',
                label: 'Aguardando Matéria-Prima',
                count: quickStatusCounts.aguardando_mp,
              },
              {
                key: 'concluido',
                label: 'Concluído / Disponível',
                count: quickStatusCounts.concluido,
              },
            ] as Array<{ key: QuickStatusFilter; label: string; count: number }>
          ).map((f) => {
            const active = statusFilter === f.key;
            const alertAccent =
              !active && f.key === 'atrasados' && f.count > 0
                ? 'text-red-700 border-red-200 bg-red-50/60 hover:bg-red-50'
                : !active && f.key === 'aguardando_mp' && f.count > 0
                  ? 'text-amber-900 border-amber-300 bg-amber-50/70 hover:bg-amber-50'
                  : active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50';

            return (
              <button
                key={f.key}
                type="button"
                onClick={() => setStatusFilter(f.key)}
                className={`h-7 px-2.5 text-xs font-medium border rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${alertAccent}`}
              >
                <span>{f.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-slate-300' : 'text-slate-400'
                  }`}
                >
                  {formatInt(f.count)}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {toast && (
        <div className="px-3.5 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Operational Blocks */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-12 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : dashboardKpis.totalItems === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-2">
          <CalendarClock className="w-7 h-7 text-slate-400 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-900">
            Nenhum item encontrado para o setor {sectorLabel} neste filtro
          </h2>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Ajuste o filtro de status, limpe a busca ou alterne para &ldquo;Todas as Semanas&rdquo; para visualizar toda a carteira do setor.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            {statusFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                Mostrar Todos os Status
              </button>
            )}
            {selectedWeekMonday !== 'ALL' && (
              <button
                type="button"
                onClick={() => handleSelectWeek('ALL')}
                className="px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
              >
                Ver Todas as Semanas
              </button>
            )}
            {onOpenOccurrencesTab && incomingOpenCount > 0 && (
              <button
                type="button"
                onClick={onOpenOccurrencesTab}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-md cursor-pointer"
              >
                Abrir Ocorrências &amp; Pendências ({incomingOpenCount})
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {blocks.map((block) => (
            <section
              key={block.id}
              className="bg-white border border-slate-200 rounded-lg overflow-hidden"
            >
              <div
                className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${waveHeaderClasses(
                  block.wave,
                )}`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {block.isOverdueBlock && (
                      <AlertTriangle className="w-4 h-4 text-white shrink-0" />
                    )}
                    <h2
                      className={`text-xs font-bold tracking-tight ${
                        block.isOverdueBlock ? 'text-white' : 'text-slate-900'
                      }`}
                    >
                      {block.title}
                    </h2>
                  </div>
                  <p
                    className={`text-[11px] mt-0.5 ${
                      block.isOverdueBlock ? 'text-red-100' : 'text-slate-500'
                    }`}
                  >
                    {block.subtitle}
                  </p>
                </div>

                <div
                  className={`font-mono text-xs tabular-nums whitespace-nowrap ${
                    block.isOverdueBlock ? 'text-white font-semibold' : 'text-slate-700'
                  }`}
                >
                  {block.rows.length} {block.rows.length === 1 ? 'item' : 'itens'} ·{' '}
                  <strong>
                    {formatInt(block.realizedPieces)}/{formatInt(block.totalPieces)} pçs
                  </strong>{' '}
                  · {formatDecimal(block.totalUps, 1)} UPs
                </div>
              </div>

              {block.rows.length === 0 ? (
                <div className="px-4 py-3.5 text-xs text-slate-400 italic">
                  Nenhum item para {sectorLabel} neste bloco.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-2 w-[13%]">Pedido / Alertas</th>
                        <th className="py-2 px-2 w-[7%]">Lote</th>
                        <th className="py-2 px-2 w-[21%]">Produto / Referência</th>
                        <th className="py-2 px-2 w-[19%]">
                          {sectorCanon === 'tapecaria'
                            ? 'Especificação / Revestimento'
                            : sectorCanon === 'tampos'
                              ? 'Especificação / Lam. AP'
                              : 'Especificação / Acabamento'}
                        </th>
                        <th className="py-2 px-2 w-[10%]">Prazo / UF</th>
                        <th className="py-2 px-2 text-right w-[8%]">Produção</th>
                        <th className="py-2 px-2 w-[14%]">Status ({sectorLabel})</th>
                        <th className="py-2 px-2 text-right w-[8%]">Apontamento</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {block.rows.map((entry) => {
                        const isBusy = busyId === entry.key;
                        const rowPct =
                          entry.quantidade > 0
                            ? Math.min(100, Math.round((entry.producedQty / entry.quantidade) * 100))
                            : 0;

                        return (
                          <tr
                            key={`${block.id}_${entry.key}`}
                            className={`transition-colors ${
                              entry.hasActiveOccurrence
                                ? 'bg-red-50/45 hover:bg-red-50/70'
                                : entry.hasMissingMaterial
                                  ? 'bg-amber-50/50 hover:bg-amber-50/80'
                                  : block.isOverdueBlock
                                    ? 'bg-red-50/25 hover:bg-red-50/50'
                                    : entry.isCompletedInSector
                                      ? 'bg-emerald-50/25 hover:bg-emerald-50/45'
                                      : 'hover:bg-slate-50/80'
                            }`}
                          >
                            {/* Pedido + Priority & Occurrence Alerts */}
                            <td className="py-2.5 px-2.5 align-top space-y-1">
                              <div>
                                <div className="font-mono font-semibold text-slate-900 break-words">
                                  {entry.pedido}
                                </div>
                                {entry.internalPedido && (
                                  <div className="font-mono text-[10px] text-slate-400">
                                    Int. {entry.internalPedido}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1 text-[10px] font-semibold">
                                {block.isOverdueBlock && (
                                  <span className="text-red-700">{entry.overdueLabel}</span>
                                )}
                                {entry.isAnticipated && (
                                  <span className="inline-flex items-center gap-0.5 text-orange-800">
                                    <Flame className="w-2.5 h-2.5 text-orange-600" />
                                    Antecipado
                                  </span>
                                )}
                                {entry.isSubstitution && (
                                  <span className="inline-flex items-center gap-0.5 text-purple-800">
                                    <RefreshCw className="w-2.5 h-2.5 text-purple-600" />
                                    Substituição
                                  </span>
                                )}
                                {entry.hasTapecaria && (
                                  <span className="inline-flex items-center gap-0.5 text-amber-800">
                                    <Layers className="w-2.5 h-2.5" />
                                    Tapeçaria
                                  </span>
                                )}
                              </div>

                              {entry.hasActiveOccurrence && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReportingTarget({ entry, initialTab: 'ocorrencia' })
                                  }
                                  title={`${entry.occurrenceReasonLabel}${
                                    entry.occurrenceNotes ? ` — ${entry.occurrenceNotes}` : ''
                                  }`}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-red-600 text-white rounded-sm hover:bg-red-700 cursor-pointer text-left"
                                >
                                  <AlertOctagon className="w-3 h-3 shrink-0" />
                                  Ocorrência registrada
                                </button>
                              )}
                              {entry.hasActiveOccurrence && (
                                <div className="text-[10.5px] text-red-800 leading-snug">
                                  {entry.occurrenceReasonLabel}
                                  {entry.occurrenceNotes ? `: ${entry.occurrenceNotes}` : ''}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap align-top">
                              {entry.batchCode}
                            </td>

                            <td className="py-2.5 px-2.5 align-top">
                              <div className="font-semibold text-slate-900">{entry.produto}</div>
                              {entry.descricao && (
                                <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                                  {entry.descricao}
                                </div>
                              )}
                              {entry.observacoes && (
                                <div className="text-[10.5px] text-slate-500 mt-1 italic leading-snug">
                                  Obs.: {entry.observacoes}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-2.5 align-top">
                              {entry.revestimento ||
                              entry.pintura ||
                              entry.laminadoAp ||
                              entry.opcionais ||
                              entry.pesCode ||
                              (canEditSpecification &&
                                Boolean(onUpdateRevestimento) &&
                                sectorCanon === 'tapecaria') ? (
                                <div className="space-y-1 text-[11px] leading-snug">
                                  {(entry.revestimento ||
                                    (canEditSpecification &&
                                      Boolean(onUpdateRevestimento) &&
                                      sectorCanon === 'tapecaria')) && (
                                    <div>
                                      <RevestimentoTag
                                        value={entry.revestimento}
                                        canEdit={
                                          canEditSpecification && Boolean(onUpdateRevestimento)
                                        }
                                        allowEmptyAdd={sectorCanon === 'tapecaria'}
                                        onSave={
                                          onUpdateRevestimento
                                            ? (nextVal) =>
                                                onUpdateRevestimento(entry.item.id, nextVal)
                                            : undefined
                                        }
                                      />
                                    </div>
                                  )}
                                  {entry.pintura && (
                                    <div className="text-slate-700">
                                      <span className="text-slate-400">Pintura: </span>
                                      {entry.pintura}
                                    </div>
                                  )}
                                  {entry.laminadoAp && (
                                    <div className="pt-0.5">
                                      <LaminadoApTag
                                        value={entry.laminadoAp}
                                        canEdit={
                                          canEditSpecification && Boolean(onUpdateLaminadoAp)
                                        }
                                        onSave={
                                          onUpdateLaminadoAp
                                            ? (nextVal) =>
                                                onUpdateLaminadoAp(entry.item.id, nextVal)
                                            : undefined
                                        }
                                      />
                                    </div>
                                  )}
                                  {entry.opcionais && (
                                    <div className="text-slate-700">
                                      <span className="text-slate-400">Opc.: </span>
                                      {entry.opcionais}
                                    </div>
                                  )}
                                  {entry.pesCode && (
                                    <div className="font-mono text-[10px] font-semibold text-amber-800">
                                      {entry.pesCode}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-300">—</span>
                              )}
                            </td>

                            <td className="py-2.5 px-2 font-mono whitespace-nowrap align-top">
                              <div className="font-semibold text-slate-900 tabular-nums">
                                {formatBRShortDate(entry.factoryDeadlineDate)}{' '}
                                <span className="text-[10px] font-normal text-slate-500">
                                  {entry.cutoffTime}
                                </span>
                              </div>
                              <div className="text-[10.5px] text-slate-500 tabular-nums">
                                Emb. {formatBRShortDate(entry.effectiveShipDate)} · {entry.uf || '—'}
                              </div>
                            </td>

                            {/* Quantity & Partial Progress */}
                            <td className="py-2.5 px-2.5 text-right align-top">
                              <div className="font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                                <span
                                  className={
                                    entry.isCompletedInSector
                                      ? 'text-emerald-700'
                                      : entry.producedQty > 0
                                        ? 'text-blue-700'
                                        : 'text-slate-500'
                                  }
                                >
                                  {formatInt(entry.producedQty)}
                                </span>
                                <span className="text-slate-400 font-normal"> / </span>
                                {formatInt(entry.quantidade)}
                              </div>
                              <div className="mt-1 h-1 w-full bg-slate-200 rounded-full overflow-hidden">
                                <div
                                  className={`h-full ${
                                    entry.isCompletedInSector ? 'bg-emerald-600' : 'bg-blue-600'
                                  }`}
                                  style={{ width: `${rowPct}%` }}
                                />
                              </div>
                              {(entry.reworkQty > 0 || entry.scrapQty > 0) && (
                                <div className="mt-1 text-[10px] font-mono tabular-nums space-x-1.5">
                                  {entry.reworkQty > 0 && (
                                    <span className="text-amber-800">
                                      Ret:{formatInt(entry.reworkQty)}
                                    </span>
                                  )}
                                  {entry.scrapQty > 0 && (
                                    <span className="text-red-700">
                                      Ref:{formatInt(entry.scrapQty)}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* Detailed Sector Status Dropdown + Missing MP Alert */}
                            <td className="py-2.5 px-2.5 align-top space-y-1.5">
                              <select
                                value={entry.opStatus}
                                disabled={!canEdit || isBusy}
                                onChange={(e) =>
                                  void handleStatusChange(
                                    entry,
                                    e.target.value as SectorOperationStatus,
                                  )
                                }
                                aria-label={`Status do pedido ${entry.pedido} em ${sectorLabel}`}
                                className={`w-full h-7 px-2 text-[11px] font-semibold border rounded-md transition-colors focus:outline-none ${
                                  STATUS_SELECT_STYLES[entry.opStatus]
                                } ${canEdit ? 'cursor-pointer' : 'opacity-80 cursor-default'}`}
                              >
                                {statusOptions.map((st) => (
                                  <option key={st} value={st}>
                                    {SECTOR_OPERATION_STATUS_LABELS[st]}
                                  </option>
                                ))}
                              </select>

                              {entry.hasMissingMaterial && (() => {
                                const linkedReq = outgoingRequestByItemId.get(entry.item.id);
                                const respLabel =
                                  linkedReq?.toSectorLabel || entry.missingMaterialSectorLabel;
                                const reqQty = linkedReq?.requestedQty || entry.missingMaterialQty;
                                const fulQty = linkedReq?.fulfilledQty || 0;
                                return (
                                  <button
                                    type="button"
                                    disabled={!canEdit}
                                    onClick={() => setMissingMpTarget(entry)}
                                    className="w-full text-left px-2 py-1.5 bg-amber-100/90 border border-amber-300 rounded text-[10.5px] text-amber-950 leading-snug space-y-0.5 hover:bg-amber-100 cursor-pointer disabled:cursor-default"
                                  >
                                    <div className="flex items-start gap-1">
                                      <PackageX className="w-3 h-3 text-amber-700 shrink-0 mt-0.5" />
                                      <span>
                                        <strong>Falta MP:</strong>{' '}
                                        {entry.missingMaterialNote || 'Informar item faltante'}
                                      </span>
                                    </div>
                                    {(respLabel || reqQty > 0) && (
                                      <div className="pl-4 text-[10px] font-medium text-amber-900 flex flex-wrap items-center gap-x-1.5">
                                        {respLabel && (
                                          <span>
                                            Atendimento: <strong>{respLabel}</strong>
                                          </span>
                                        )}
                                        {reqQty > 0 && (
                                          <span className="font-mono tabular-nums">
                                            · {formatInt(fulQty)}/{formatInt(reqQty)} pçs
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </button>
                                );
                              })()}

                              {entry.opStatus === 'na_fila' && entry.mpReleasedAt && (
                                <div className="w-full px-2 py-1.5 bg-emerald-50 border border-emerald-300 rounded text-[10.5px] text-emerald-950 leading-snug space-y-0.5">
                                  <div className="flex items-center gap-1 font-bold text-emerald-800">
                                    <PackageCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>Matéria-Prima Entregue / Liberada</span>
                                  </div>
                                  {entry.mpReleasedFromSector && (
                                    <div className="pl-4.5 text-[10px] text-emerald-800">
                                      Por <strong>{entry.mpReleasedFromSector}</strong>
                                      {entry.mpReleasedBy ? ` (${entry.mpReleasedBy})` : ''}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* Apontar / Ocorrência Button */}
                            <td className="py-2.5 px-2.5 text-right align-top whitespace-nowrap">
                              <button
                                type="button"
                                disabled={!canEdit || isBusy}
                                onClick={() =>
                                  setReportingTarget({ entry, initialTab: 'producao' })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-blue-50 hover:border-blue-400 hover:text-blue-900 rounded-md transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                              >
                                <ClipboardEdit className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                                Apontar / Ocorrência
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Mandatory Missing Material -> Inter-Sector Pendency Modal */}
      <MissingMaterialModal
        open={Boolean(missingMpTarget)}
        item={missingMpTarget?.item ?? null}
        sector={sector}
        initialNote={missingMpTarget?.missingMaterialNote ?? ''}
        initialResponsibleSector={missingMpTarget?.missingMaterialSector ?? ''}
        defaultMissingQty={
          missingMpTarget
            ? missingMpTarget.missingMaterialQty > 0
              ? missingMpTarget.missingMaterialQty
              : Math.max(1, missingMpTarget.remainingQty || missingMpTarget.quantidade)
            : undefined
        }
        onCancel={() => setMissingMpTarget(null)}
        onConfirm={async ({ responsibleSector, missingQty, note }) => {
          if (!missingMpTarget) return;
          const target = missingMpTarget;
          setBusyId(target.key);
          try {
            await onCreateInterSectorRequest(target.item, sector, {
              toSector: responsibleSector,
              missingDescription: note,
              requestedQty: missingQty,
              userName,
              productionDeadlineISO: target.factoryDeadlineDate,
              shippingDeadlineISO: target.effectiveShipDate,
              uf: target.uf,
              routingStages: target.routingStages,
            });
            setMissingMpTarget(null);
            showToast(
              `Pendência aberta no pedido ${target.pedido} → ${getSupplySectorLabel(
                responsibleSector,
              )} (${formatInt(missingQty)} pçs).`,
            );
          } finally {
            setBusyId(null);
          }
        }}
      />

      {/* Partial Production Reporting + Occurrence Modal */}
      <SectorReportingModal
        open={Boolean(reportingTarget)}
        item={reportingTarget?.entry.item ?? null}
        sector={sector}
        nextSectorHint={reportingTarget?.entry.proximoSetor ?? ''}
        initialTab={reportingTarget?.initialTab ?? 'producao'}
        userName={userName}
        onClose={() => setReportingTarget(null)}
        onLogProduction={async (input) => {
          if (!reportingTarget) return;
          const target = reportingTarget.entry;
          setBusyId(target.key);
          try {
            await onLogSectorProduction(target.item, sector, {
              ...input,
              userName,
              routingStages: target.routingStages,
            });
            showToast(
              `Apontamento salvo no pedido ${target.pedido} (+${formatInt(input.producedNow)} pçs).`,
            );
          } finally {
            setBusyId(null);
          }
        }}
        onReportOccurrence={async (input) => {
          if (!reportingTarget) return;
          const target = reportingTarget.entry;
          setBusyId(target.key);
          try {
            await onReportSectorOccurrence(target.item, sector, {
              ...input,
              userName,
              routingStages: target.routingStages,
            });
            showToast(
              `Ocorrência registrada no pedido ${target.pedido} — visível imediatamente para o PCP.`,
            );
          } finally {
            setBusyId(null);
          }
        }}
        onResolveOccurrence={async () => {
          if (!reportingTarget) return;
          const target = reportingTarget.entry;
          setBusyId(target.key);
          try {
            await onResolveSectorOccurrence(
              target.item,
              sector,
              userName,
              target.routingStages,
            );
            showToast(`Ocorrência encerrada no pedido ${target.pedido}.`);
          } finally {
            setBusyId(null);
          }
        }}
      />
    </div>
  );
}
