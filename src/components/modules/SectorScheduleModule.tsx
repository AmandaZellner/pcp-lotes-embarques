import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Ban,
  CalendarClock,
  Check,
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
import type {
  BatchItem,
  BatchSpecialDeadline,
  FactoryCalendarException,
  InterSectorRequest,
  OperationalSectorKey,
  ProductionBatch,
  ProductRouting,
  QueueStatus,
  RoutingStage,
  SectorOccurrenceReason,
  SectorOperationState,
  SectorOperationStatus,
  StageStatus,
} from '../../types/pcp';
import {
  canonicalizeSectorKey,
  getActiveItemOccurrences,
  getActiveMissingMaterialAlerts,
  getSectorDisplayName,
  getSectorStatusOptions,
  getSupplySectorLabel,
  isSectorOpCompleted,
  normalizeSectorOpStatus,
  PRODUCTION_SECTOR_LABELS,
  SECTOR_OPERATION_STATUS_LABELS,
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
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  formatInt,
  getItemMovementStatus,
  getMondayOfWeek,
  getNextStageLabel,
  getPrimaryOrderNumber,
  getSecondaryInternalOrder,
  hasTapecariaInRouting,
  isBatchItemCompleted,
  isTotallyOutsourcedItem,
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
  downloadSectorSchedulePdf,
  openSectorSchedulePrintWindow,
  type SectorScheduleBlockData,
  type SectorScheduleReportData,
  type SectorScheduleRowData,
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
import { MissingMaterialModal, SectorReportingModal } from '../SectorReportingModal';
import { InterSectorPendenciesPanel } from '../InterSectorPendenciesPanel';

type SectorFilterOption =
  | 'ALL'
  | 'marcenaria'
  | 'usinagem'
  | 'tampos'
  | 'montagem'
  | 'pintura'
  | 'tapecaria'
  | 'almoxarifado'
  | 'expedicao';

const SECTOR_OPTIONS: Array<{
  key: SectorFilterOption;
  label: string;
  hint: string;
}> = [
  {
    key: 'ALL',
    label: 'Todos',
    hint: 'Visão consolidada de todos os setores produtivos',
  },
  {
    key: 'marcenaria',
    label: 'Marcenaria',
    hint: 'Corte, usinagem, caixas e estruturas de madeira',
  },
  {
    key: 'usinagem',
    label: 'Usinagem',
    hint: 'Usinagem CNC, furação, fresagem e preparação de componentes (todos os itens exceto Terceirizado Total)',
  },
  {
    key: 'tampos',
    label: 'Tampos',
    hint: 'Fabricação de tampos, bordas e acabamentos planos',
  },
  {
    key: 'montagem',
    label: 'Montagem',
    hint: 'Bases, pré-montagem e montagem estrutural',
  },
  {
    key: 'pintura',
    label: 'Pintura',
    hint: 'Preparação, cor, verniz e acabamento superficial',
  },
  {
    key: 'tapecaria',
    label: 'Tapeçaria',
    hint: 'Estofamento, revestimento e costura — prioridade no topo de cada Onda',
  },
  {
    key: 'almoxarifado',
    label: 'Almoxarifado',
    hint: 'Separação de insumos, ferragens, componentes e PES',
  },
  {
    key: 'expedicao',
    label: 'Expedição',
    hint: 'Conferência final, embalagem e carregamento por onda',
  },
];

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  specialDeadlines: BatchSpecialDeadline[];
  calendarExceptions: FactoryCalendarException[];
  productRoutings: ProductRouting[];
  interSectorRequests?: InterSectorRequest[];
  importVersion?: number;
  canUpdateStatus: boolean;
  canEditLaminado?: boolean;
  canEditRevestimento?: boolean;
  isAdmin: boolean;
  userName?: string;
  loading: boolean;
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
  onUpdateSectorStatus?: (
    item: BatchItem,
    sector: OperationalSectorKey,
    nextStatus: SectorOperationStatus,
    options?: {
      missingMaterialNote?: string;
      userName?: string;
      routingStages?: RoutingStage[];
    },
  ) => Promise<void>;
  onCreateInterSectorRequest?: (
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
  onFulfillInterSectorRequest?: (
    request: InterSectorRequest,
    input: {
      qtyNow: number;
      note?: string;
      userName: string;
    },
  ) => Promise<{ completed: boolean; fulfilledTotal: number }>;
  onLogSectorProduction?: (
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
  onReportSectorOccurrence?: (
    item: BatchItem,
    sector: OperationalSectorKey,
    input: {
      reason: SectorOccurrenceReason;
      notes: string;
      userName: string;
      routingStages?: RoutingStage[];
    },
  ) => Promise<void>;
  onResolveSectorOccurrence?: (
    item: BatchItem,
    sector: OperationalSectorKey,
    userName: string,
    routingStages?: RoutingStage[],
  ) => Promise<void>;
}

interface SectorBaseEntry {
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
  isSpecial: boolean;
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
  queueStatus: QueueStatus;
  routingStages: RoutingStage[];
  stageProgress: Record<string, StageStatus>;
  isItemCompleted: boolean;
  movement: OrderMovementStatus;
  isCancelled: boolean;
  isAnticipated: boolean;
  isSubstitution: boolean;
  replacesOrder: string;
  isTerceirizadoZeallBatch: boolean;
}

interface SectorProjectedEntry extends SectorBaseEntry {
  sectorStages: RoutingStage[];
  sectorStatus: StageStatus;
  sectorOp?: SectorOperationState;
  sectorOpStatus: SectorOperationStatus;
  isCompletedInSector: boolean;
  isOverdueInSector: boolean;
  overdueDays: number;
  overdueLabel: string;
  subConjuntoInstrucao: string;
  proximoSetor: string;
  especificacao: string;
}

function deriveQueueStatus(item: BatchItem): QueueStatus {
  if (item.queueStatus) return item.queueStatus;
  if (item.shippingStatus === 'embarcado') return 'embarcado';
  if (item.shippingStatus === 'carregado' || item.shippingStatus === 'separado') {
    return 'pronto_embalado';
  }
  if (item.productionStatus === 'concluido') return 'pronto_embalado';
  if (item.productionStatus === 'em_fabricacao') return 'em_producao';
  return 'na_fila';
}

function formatFullRoutingInstruction(stages: RoutingStage[]): string {
  if (stages.length === 0) return 'Sem roteiro definido';
  const groups: Array<{ etapa: string; labels: string[] }> = [];
  for (const st of stages) {
    const secLabel = PRODUCTION_SECTOR_LABELS[st.sector];
    const normSec = secLabel
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    const normSub = (st.subAssembly || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase();
    const label = !normSub || normSub === normSec ? secLabel : `${secLabel} (${st.subAssembly})`;
    const last = groups[groups.length - 1];
    if (last && last.etapa === st.etapa) {
      last.labels.push(label);
    } else {
      groups.push({ etapa: st.etapa, labels: [label] });
    }
  }
  return groups.map((g) => `${g.etapa}: ${g.labels.join(' + ')}`).join(' → ');
}

function buildSpecificationText(
  entry: Pick<
    SectorBaseEntry,
    'pintura' | 'laminadoAp' | 'revestimento' | 'opcionais' | 'pesCode' | 'specialCategory'
  >,
  sector: SectorFilterOption,
): string {
  const parts: string[] = [];
  if (sector === 'tapecaria') {
    if (entry.revestimento) parts.push(`Rev.: ${entry.revestimento}`);
    if (entry.pintura) parts.push(`Pintura: ${entry.pintura}`);
    if (entry.laminadoAp) parts.push(`Lam. AP: ${entry.laminadoAp}`);
    if (entry.opcionais) parts.push(`Opc.: ${entry.opcionais}`);
  } else {
    if (entry.revestimento) parts.push(`Rev.: ${entry.revestimento}`);
    if (entry.pintura) parts.push(`Pintura: ${entry.pintura}`);
    if (entry.laminadoAp) parts.push(`Lam. AP: ${entry.laminadoAp}`);
    if (entry.opcionais) parts.push(`Opc.: ${entry.opcionais}`);
  }
  if (entry.pesCode) parts.push(entry.pesCode);
  return parts.join(' · ');
}

function projectEntryForSector(
  entry: SectorBaseEntry,
  sector: SectorFilterOption,
  today: string,
): SectorProjectedEntry | null {
  if (sector === 'ALL') {
    const completion = computeRoutingCompletion(entry.routingStages, entry.stageProgress);
    const isCompletedInSector = entry.isItemCompleted;
    const sectorStatus: StageStatus = isCompletedInSector
      ? 'concluido'
      : completion.inProgress > 0 || completion.done > 0 || entry.queueStatus === 'em_producao'
        ? 'em_andamento'
        : 'pendente';
    const overdue = computeOverdueInfo(entry.factoryDeadlineDate, isCompletedInSector, today);
    return {
      ...entry,
      sectorStages: entry.routingStages,
      sectorStatus,
      sectorOp: undefined,
      sectorOpStatus:
        sectorStatus === 'concluido'
          ? 'concluido'
          : sectorStatus === 'em_andamento'
            ? 'em_producao'
            : 'na_fila',
      isCompletedInSector,
      isOverdueInSector: overdue.isOverdue,
      overdueDays: overdue.overdueDays,
      overdueLabel: overdue.label,
      subConjuntoInstrucao: formatFullRoutingInstruction(entry.routingStages),
      proximoSetor: '',
      especificacao: buildSpecificationText(entry, sector),
    };
  }

  if (sector === 'usinagem') {
    if (isTotallyOutsourcedItem(entry.item)) {
      return null;
    }
    const sectorOp = entry.item.sectorOperations?.usinagem;
    const sectorOpStatus: SectorOperationStatus = sectorOp?.status
      ? normalizeSectorOpStatus(sectorOp.status, 'usinagem')
      : 'na_fila';
    const isCompletedInSector = isSectorOpCompleted(sectorOpStatus);
    const sectorStatus: StageStatus = isCompletedInSector
      ? 'concluido'
      : sectorOpStatus === 'em_producao' || sectorOpStatus === 'aguardando_mp'
        ? 'em_andamento'
        : 'pendente';
    const overdue = computeOverdueInfo(entry.factoryDeadlineDate, isCompletedInSector, today);
    const firstStage = entry.routingStages[0];

    return {
      ...entry,
      sectorStages: [],
      sectorStatus,
      sectorOp,
      sectorOpStatus,
      isCompletedInSector,
      isOverdueInSector: overdue.isOverdue,
      overdueDays: overdue.overdueDays,
      overdueLabel: overdue.label,
      subConjuntoInstrucao: 'Usinagem / Preparação de Peças',
      proximoSetor: firstStage ? PRODUCTION_SECTOR_LABELS[firstStage.sector] : 'Próxima Etapa',
      especificacao: buildSpecificationText(entry, sector),
    };
  }

  const matchingStages = entry.routingStages.filter((st) => st.sector === sector);

  // For Tapeçaria, also include items flagged via raw etapas even if routingStages was empty
  const fallbackTapecaria =
    sector === 'tapecaria' && entry.hasTapecaria && matchingStages.length === 0;
  // For Expedição, also include items that have no routing stages defined so no shipment is missed
  const fallbackExpedicao = sector === 'expedicao' && entry.routingStages.length === 0;
  if (matchingStages.length === 0 && !fallbackExpedicao && !fallbackTapecaria) {
    return null;
  }

  const sectorOp = entry.item.sectorOperations?.[sector];
  let isCompletedInSector = entry.isItemCompleted;
  let sectorStatus: StageStatus = 'pendente';

  if (sectorOp) {
    isCompletedInSector = entry.isItemCompleted || isSectorOpCompleted(sectorOp.status);
    sectorStatus = isCompletedInSector
      ? 'concluido'
      : sectorOp.status === 'em_producao' || sectorOp.status === 'aguardando_mp'
        ? 'em_andamento'
        : 'pendente';
  } else if (matchingStages.length > 0) {
    const statuses = matchingStages.map((st) => entry.stageProgress[st.key] ?? 'pendente');
    const allDone = statuses.every((s) => s === 'concluido');
    const anyActive = statuses.some((s) => s === 'em_andamento' || s === 'concluido');
    isCompletedInSector = entry.isItemCompleted || allDone;
    sectorStatus = isCompletedInSector ? 'concluido' : anyActive ? 'em_andamento' : 'pendente';
  } else {
    isCompletedInSector = entry.isItemCompleted;
    sectorStatus = isCompletedInSector
      ? 'concluido'
      : entry.queueStatus === 'pronto_embalado' || entry.queueStatus === 'em_producao'
        ? 'em_andamento'
        : 'pendente';
  }

  const defaultDoneStatus: SectorOperationStatus =
    sector === 'tampos' ? 'enviado_montagem' : 'concluido';
  const sectorOpStatus: SectorOperationStatus = sectorOp?.status
    ? normalizeSectorOpStatus(sectorOp.status, sector)
    : isCompletedInSector
      ? defaultDoneStatus
      : sectorStatus === 'em_andamento'
        ? 'em_producao'
        : 'na_fila';

  const overdue = computeOverdueInfo(entry.factoryDeadlineDate, isCompletedInSector, today);

  // Build sector-adapted Sub-conjunto / Instrução
  let subConjuntoInstrucao = '';
  let proximoSetor = '';

  if (matchingStages.length > 0) {
    subConjuntoInstrucao = matchingStages
      .map((st) => {
        const sub = st.subAssembly || PRODUCTION_SECTOR_LABELS[st.sector];
        return `Etapa ${st.etapa} · ${sub}`;
      })
      .join(' + ');

    const lastStage = matchingStages[matchingStages.length - 1];
    proximoSetor = getNextStageLabel(entry.routingStages, lastStage);
  } else if (fallbackTapecaria) {
    subConjuntoInstrucao = 'Tapeçaria / Estofamento';
    proximoSetor = 'Expedição';
  } else if (sector === 'expedicao') {
    subConjuntoInstrucao = entry.isRedespacho
      ? 'Conferência Final · Redespacho'
      : 'Conferência Final · Carregamento';
    proximoSetor = 'Embarque Final';
  }

  return {
    ...entry,
    sectorStages: matchingStages,
    sectorStatus,
    sectorOp,
    sectorOpStatus,
    isCompletedInSector,
    isOverdueInSector: overdue.isOverdue,
    overdueDays: overdue.overdueDays,
    overdueLabel: overdue.label,
    subConjuntoInstrucao,
    proximoSetor,
    especificacao: buildSpecificationText(entry, sector),
  };
}

function sortBlockEntries(entries: SectorProjectedEntry[], isOverdueBlock: boolean): SectorProjectedEntry[] {
  return [...entries].sort((a, b) => {
    if (isOverdueBlock) {
      return (
        b.overdueDays - a.overdueDays ||
        (a.hasTapecaria === b.hasTapecaria ? 0 : a.hasTapecaria ? -1 : 1) ||
        (a.isTurboOrEarly === b.isTurboOrEarly ? 0 : a.isTurboOrEarly ? -1 : 1) ||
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

const SECTOR_STATUS_STYLES: Record<StageStatus, string> = {
  pendente: 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100',
  em_andamento: 'bg-blue-50 text-blue-800 border-blue-300 hover:bg-blue-100',
  concluido: 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100',
};

const SECTOR_OP_SELECT_STYLES: Record<SectorOperationStatus, string> = {
  na_fila: 'bg-slate-50 text-slate-800 border-slate-300',
  em_producao: 'bg-blue-50 text-blue-900 border-blue-300',
  enviado_pintura: 'bg-indigo-50 text-indigo-900 border-indigo-300',
  enviado_montagem: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  concluido: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  aguardando_mp: 'bg-amber-50 text-amber-950 border-amber-400',
};

export function SectorScheduleModule({
  batches,
  batchItems,
  specialDeadlines,
  calendarExceptions,
  productRoutings,
  interSectorRequests = [],
  importVersion = 0,
  canUpdateStatus,
  canEditLaminado = false,
  canEditRevestimento = false,
  isAdmin,
  userName = 'PCP',
  loading,
  onUpdateStageProgress,
  onUpdateLaminadoAp,
  onUpdateRevestimento,
  onUpdateItemMovement,
  onCancelOrderByNumber,
  onUpdateSectorStatus,
  onCreateInterSectorRequest,
  onFulfillInterSectorRequest,
  onLogSectorProduction,
  onReportSectorOccurrence,
  onResolveSectorOccurrence,
}: Props) {
  const today = todayISO();
  const currentShipWeekMonday = getMondayOfWeek(today);

  const [selectedSector, setSelectedSector] = useState<SectorFilterOption>('ALL');
  const [batchFilter, setBatchFilter] = useState<string>('ALL');
  const [selectedShipMonday, setSelectedShipMonday] = useState<string>(() =>
    getMondayOfWeek(todayISO()),
  );
  const [waveFilter, setWaveFilter] = useState<'ALL' | '1' | '2' | '3'>('ALL');
  const [hideCompletedInSector, setHideCompletedInSector] = useState(true);
  const [showCancelled, setShowCancelled] = useState(false);
  const [search, setSearch] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [movementFeedback, setMovementFeedback] = useState<string | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [printFeedback, setPrintFeedback] = useState<string | null>(null);
  const [missingMpTarget, setMissingMpTarget] = useState<{
    entry: SectorProjectedEntry;
    sector: OperationalSectorKey;
  } | null>(null);
  const [reportingTarget, setReportingTarget] = useState<{
    itemId: string;
    sector: OperationalSectorKey;
    nextSectorHint: string;
    routingStages: RoutingStage[];
    initialTab: 'producao' | 'ocorrencia';
  } | null>(null);

  const userPickedWeekRef = useRef(false);
  const lastImportVersionRef = useRef(importVersion);

  const reportingLiveItem = useMemo(
    () => (reportingTarget ? batchItems.find((i) => i.id === reportingTarget.itemId) ?? null : null),
    [reportingTarget, batchItems],
  );

  useEffect(() => {
    if (!printOpen) {
      setPrintFeedback(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPrintOpen(false);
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

  // Build normalized entries across all weeks with 1-week-prior deadline & vacation/holiday skipping
  const allBaseEntries = useMemo<SectorBaseEntry[]>(() => {
    const deadlineByBatchPedido = new Map<string, BatchSpecialDeadline>();
    const deadlineByPedido = new Map<string, BatchSpecialDeadline>();
    for (const sd of specialDeadlines) {
      deadlineByBatchPedido.set(
        `${sd.batchCode.trim().toUpperCase()}__${sd.pedido.trim().toUpperCase()}`,
        sd,
      );
      deadlineByPedido.set(sd.pedido.trim().toUpperCase(), sd);
    }

    const entries: SectorBaseEntry[] = [];
    for (const item of batchItems) {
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

      const deadlineInfo = computeFactoryDeadline(effectiveShipDate, weightMap);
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

      const resolvedLaminadoAp =
        item.laminadoAp ||
        extractLaminadoAp(item.descricao, '', item.opcionais, [item.observacoes]);
      const resolvedRevestimento =
        item.revestimento ||
        extractRevestimento(item.descricao, '', item.opcionais, [item.observacoes]);

      entries.push({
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
        quantidade: item.quantidade,
        upTotal: item.upTotal,
        uf,
        isRedespacho,
        isSpecial: item.isSpecial || Boolean(item.pesCode) || normFabrication !== 'INTERNA',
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
        queueStatus: deriveQueueStatus(item),
        routingStages,
        stageProgress: item.stageProgress ?? {},
        isItemCompleted: isBatchItemCompleted(item, routingStages),
        movement,
        isCancelled: movement.isCancelled,
        isAnticipated: movement.isAnticipated,
        isSubstitution: movement.isSubstitution,
        replacesOrder: movement.replacesOrder,
        isTerceirizadoZeallBatch: batchCls.category === 'terceirizados_zeall',
      });
    }
    return entries;
  }, [batchItems, specialDeadlines, batchByCode, weightMap, routingByProductKey]);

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

  // Active (non-cancelled) entries only for production counts, blocks & PDFs
  const activeBaseEntries = useMemo(
    () => allBaseEntries.filter((e) => !e.isCancelled),
    [allBaseEntries],
  );

  // Cancelled entries in current Lote + Semana + Setor scope (for optional inspection & reactivation)
  const cancelledEntriesInScope = useMemo(() => {
    const list: SectorProjectedEntry[] = [];
    for (const base of allBaseEntries) {
      if (!base.isCancelled) continue;
      if (batchFilter !== 'ALL' && base.batchCode.trim().toUpperCase() !== batchFilter) continue;
      if (selectedShipMonday !== 'ALL' && base.shippingWeekMonday !== selectedShipMonday) continue;
      const proj = projectEntryForSector(base, selectedSector, today);
      if (proj) list.push(proj);
    }
    return list;
  }, [allBaseEntries, batchFilter, selectedShipMonday, selectedSector, today]);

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

    for (const base of activeBaseEntries) {
      const code = base.batchCode.trim();
      const key = code.toUpperCase();
      if (!key) continue;
      const curr = map.get(key) ?? { code, itemCount: 0 };
      const proj = projectEntryForSector(base, selectedSector, today);
      if (proj && (!hideCompletedInSector || !proj.isCompletedInSector)) {
        curr.itemCount++;
      }
      map.set(key, curr);
    }

    return Array.from(map.values()).sort((a, b) =>
      a.code.localeCompare(b.code, 'pt-BR', { numeric: true }),
    );
  }, [batches, activeBaseEntries, selectedSector, hideCompletedInSector, today]);

  // Discover all relevant shipping weeks (combining registered batches + items matching sector & Lote)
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
      for (const expStart of [m.expeditionWeekLine1Start, m.expeditionWeekLine2Start]) {
        if (!expStart) continue;
        const shipMon = getMondayOfWeek(expStart);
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

    for (const base of activeBaseEntries) {
      if (batchFilter !== 'ALL' && base.batchCode.trim().toUpperCase() !== batchFilter) continue;
      const projected = projectEntryForSector(base, selectedSector, today);
      if (!projected) continue;
      if (hideCompletedInSector && projected.isCompletedInSector) continue;
      const curr = map.get(projected.shippingWeekMonday) ?? {
        shipMondayISO: projected.shippingWeekMonday,
        itemCount: 0,
        batchTags: new Set(),
      };
      curr.itemCount++;
      map.set(projected.shippingWeekMonday, curr);
    }

    return Array.from(map.values()).sort((a, b) =>
      a.shipMondayISO.localeCompare(b.shipMondayISO),
    );
  }, [
    batches,
    batchByCode,
    activeBaseEntries,
    batchFilter,
    selectedSector,
    hideCompletedInSector,
    today,
  ]);

  // Highlight active shipping dates in the monthly calendar popover
  const shipDatesWithOrders = useMemo(() => {
    const set = new Set<string>();
    for (const base of activeBaseEntries) {
      if (batchFilter !== 'ALL' && base.batchCode.trim().toUpperCase() !== batchFilter) continue;
      const proj = projectEntryForSector(base, selectedSector, today);
      if (!proj) continue;
      if (hideCompletedInSector && proj.isCompletedInSector) continue;
      if (proj.effectiveShipDate) set.add(proj.effectiveShipDate);
    }
    return set;
  }, [activeBaseEntries, batchFilter, selectedSector, hideCompletedInSector, today]);

  // Reset manual week selection on new spreadsheet import
  useEffect(() => {
    if (importVersion !== lastImportVersionRef.current) {
      lastImportVersionRef.current = importVersion;
      userPickedWeekRef.current = false;
    }
  }, [importVersion]);

  // Auto-select the first populated shipping week when current week has 0 active items
  useEffect(() => {
    if (loading || userPickedWeekRef.current || selectedShipMonday === 'ALL') return;
    const hasActiveInSelected = activeBaseEntries.some((base) => {
      if (batchFilter !== 'ALL' && base.batchCode.trim().toUpperCase() !== batchFilter) {
        return false;
      }
      const projected = projectEntryForSector(base, selectedSector, today);
      if (!projected) return false;
      if (hideCompletedInSector && projected.isCompletedInSector) return false;
      return (
        projected.shippingWeekMonday === selectedShipMonday ||
        (selectedShipMonday >= currentShipWeekMonday &&
          projected.isOverdueInSector &&
          projected.shippingWeekMonday < selectedShipMonday)
      );
    });
    if (hasActiveInSelected) return;
    const firstPopulated = availableShipWeeks.find((w) => w.itemCount > 0);
    if (firstPopulated && firstPopulated.shipMondayISO !== selectedShipMonday) {
      setSelectedShipMonday(firstPopulated.shipMondayISO);
    }
  }, [
    loading,
    activeBaseEntries,
    batchFilter,
    selectedSector,
    hideCompletedInSector,
    selectedShipMonday,
    currentShipWeekMonday,
    availableShipWeeks,
    importVersion,
    today,
  ]);

  const selectShipMonday = (shipMondayISO: string) => {
    userPickedWeekRef.current = true;
    setSelectedShipMonday(shipMondayISO);
  };

  const handleShiftShipWeek = (deltaDays: -7 | 7) => {
    if (selectedShipMonday === 'ALL') {
      const firstPopulated = availableShipWeeks.find((w) => w.itemCount > 0);
      selectShipMonday(firstPopulated?.shipMondayISO ?? currentShipWeekMonday);
      return;
    }
    selectShipMonday(addDaysISO(selectedShipMonday, deltaDays));
  };

  const handleBatchFilterChange = (nextBatch: string) => {
    setBatchFilter(nextBatch);
    if (nextBatch !== 'ALL' && selectedShipMonday !== 'ALL') {
      const hasInCurrentWeek = activeBaseEntries.some((base) => {
        if (base.batchCode.trim().toUpperCase() !== nextBatch) return false;
        const proj = projectEntryForSector(base, selectedSector, today);
        if (!proj) return false;
        if (hideCompletedInSector && proj.isCompletedInSector) return false;
        return (
          proj.shippingWeekMonday === selectedShipMonday ||
          (selectedShipMonday >= currentShipWeekMonday &&
            proj.isOverdueInSector &&
            proj.shippingWeekMonday < selectedShipMonday)
        );
      });
      if (!hasInCurrentWeek) {
        userPickedWeekRef.current = true;
        setSelectedShipMonday('ALL');
      }
    }
  };

  // Compute live active item counts per sector for the active Lote + Semana de Embarque
  const sectorCounts = useMemo(() => {
    const counts: Record<SectorFilterOption, number> = {
      ALL: 0,
      marcenaria: 0,
      usinagem: 0,
      tampos: 0,
      montagem: 0,
      pintura: 0,
      tapecaria: 0,
      almoxarifado: 0,
      expedicao: 0,
    };
    const inPeriod = (e: SectorBaseEntry, isOverdue: boolean) => {
      if (selectedShipMonday === 'ALL') return true;
      return (
        e.shippingWeekMonday === selectedShipMonday ||
        (selectedShipMonday >= currentShipWeekMonday &&
          isOverdue &&
          e.shippingWeekMonday < selectedShipMonday)
      );
    };

    for (const opt of SECTOR_OPTIONS) {
      let c = 0;
      for (const base of activeBaseEntries) {
        if (batchFilter !== 'ALL' && base.batchCode.trim().toUpperCase() !== batchFilter) continue;
        const proj = projectEntryForSector(base, opt.key, today);
        if (!proj) continue;
        if (hideCompletedInSector && proj.isCompletedInSector) continue;
        if (!inPeriod(base, proj.isOverdueInSector)) continue;
        c++;
      }
      counts[opt.key] = c;
    }
    return counts;
  }, [
    activeBaseEntries,
    batchFilter,
    selectedShipMonday,
    currentShipWeekMonday,
    hideCompletedInSector,
    today,
  ]);

  // Project all active items for the selected sector (respecting Lote filter)
  const sectorEntries = useMemo(() => {
    const list: SectorProjectedEntry[] = [];
    for (const base of activeBaseEntries) {
      if (batchFilter !== 'ALL' && base.batchCode.trim().toUpperCase() !== batchFilter) continue;
      const proj = projectEntryForSector(base, selectedSector, today);
      if (proj) list.push(proj);
    }
    return list;
  }, [activeBaseEntries, batchFilter, selectedSector, today]);

  // Period entries + overdue carry-overs from previous shipping weeks
  const { periodEntries, overdueCarryOver, hiddenCompletedCount } = useMemo(() => {
    const inPeriod: SectorProjectedEntry[] = [];
    const overduePrev: SectorProjectedEntry[] = [];
    let completedHidden = 0;

    for (const e of sectorEntries) {
      if (selectedShipMonday === 'ALL') {
        if (hideCompletedInSector && e.isCompletedInSector) {
          completedHidden++;
          continue;
        }
        if (!e.isCompletedInSector && e.isOverdueInSector) {
          overduePrev.push(e);
        } else {
          inPeriod.push(e);
        }
      } else {
        if (e.shippingWeekMonday === selectedShipMonday) {
          if (hideCompletedInSector && e.isCompletedInSector) {
            completedHidden++;
            continue;
          }
          inPeriod.push(e);
        } else if (
          selectedShipMonday >= currentShipWeekMonday &&
          !e.isCompletedInSector &&
          e.isOverdueInSector &&
          e.shippingWeekMonday < selectedShipMonday
        ) {
          overduePrev.push(e);
        }
      }
    }

    return {
      periodEntries: inPeriod,
      overdueCarryOver: overduePrev,
      hiddenCompletedCount: completedHidden,
    };
  }, [
    sectorEntries,
    selectedShipMonday,
    currentShipWeekMonday,
    hideCompletedInSector,
  ]);

  // Apply Wave & Search filters
  const matchesFilters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (e: SectorProjectedEntry): boolean => {
      if (waveFilter !== 'ALL' && String(e.wave) !== waveFilter) return false;
      if (
        q &&
        !e.pedido.toLowerCase().includes(q) &&
        !e.internalPedido.toLowerCase().includes(q) &&
        !e.batchCode.toLowerCase().includes(q) &&
        !e.produto.toLowerCase().includes(q) &&
        !e.descricao.toLowerCase().includes(q) &&
        !e.observacoes.toLowerCase().includes(q) &&
        !e.laminadoAp.toLowerCase().includes(q) &&
        !e.revestimento.toLowerCase().includes(q) &&
        !e.especificacao.toLowerCase().includes(q) &&
        !e.subConjuntoInstrucao.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    };
  }, [waveFilter, search]);

  // Build Bloco 0 (Atrasados) + Bloco 1 (Onda 1) + Bloco 2 (Onda 2) + Bloco 3 (Onda 3) (+ Sem UF if present)
  const blocks = useMemo(() => {
    const overdueRows = sortBlockEntries(
      overdueCarryOver.filter(matchesFilters),
      true,
    );

    const periodFiltered = periodEntries.filter(matchesFilters);
    const byWave: Record<PriorityWave, SectorProjectedEntry[]> = { 1: [], 2: [], 3: [], 0: [] };
    for (const e of periodFiltered) {
      byWave[e.wave].push(e);
    }

    const wave1Rows = sortBlockEntries(byWave[1], false);
    const wave2Rows = sortBlockEntries(byWave[2], false);
    const wave3Rows = sortBlockEntries(byWave[3], false);
    const wave0Rows = sortBlockEntries(byWave[0], false);

    const list: Array<{
      id: string;
      blockNumber: number;
      title: string;
      subtitle: string;
      isOverdueBlock: boolean;
      wave: PriorityWave | 'overdue';
      rows: SectorProjectedEntry[];
      totalPieces: number;
      totalUps: number;
    }> = [];

    const sumBlock = (rows: SectorProjectedEntry[]) => ({
      totalPieces: rows.reduce((acc, r) => acc + r.quantidade, 0),
      totalUps: Math.round(rows.reduce((acc, r) => acc + r.upTotal, 0) * 10) / 10,
    });

    if (overdueRows.length > 0) {
      const s = sumBlock(overdueRows);
      list.push({
        id: 'overdue',
        blockNumber: 0,
        title: 'ATRASADOS / PENDÊNCIAS ANTERIORES',
        subtitle:
          'Pedidos de semanas anteriores ainda pendentes no setor — executar com prioridade máxima.',
        isOverdueBlock: true,
        wave: 'overdue',
        rows: overdueRows,
        ...s,
      });
    }

    const wavesToInclude: Array<{
      wave: PriorityWave;
      blockNumber: number;
      title: string;
      subtitle: string;
      rows: SectorProjectedEntry[];
    }> = [
      {
        wave: 1,
        blockNumber: 1,
        title: 'SEQUÊNCIA 1 — Embarque Segunda',
        subtitle:
          'Itens com Tapeçaria no topo · Entrega Turbo / Antecipados · SP + Norte/Redespacho (AC, AM, AP, PA, RO, RR, TO)',
        rows: wave1Rows,
      },
      {
        wave: 2,
        blockNumber: 2,
        title: 'SEQUÊNCIA 2 — Embarque Terça',
        subtitle: 'Itens com Tapeçaria no topo · Região Sul (PR, RS, SC)',
        rows: wave2Rows,
      },
      {
        wave: 3,
        blockNumber: 3,
        title: 'SEQUÊNCIA 3 — Embarque Quinta',
        subtitle:
          'Itens com Tapeçaria no topo · Sudeste (ES, MG, RJ), Centro-Oeste (DF, GO, MT, MS) e Nordeste',
        rows: wave3Rows,
      },
    ];

    if (wave0Rows.length > 0 && waveFilter === 'ALL') {
      wavesToInclude.push({
        wave: 0,
        blockNumber: 4,
        title: 'SEM UF DEFINIDA — Conferir Destino',
        subtitle: 'Pedidos aguardando definição de UF para classificação de embarque',
        rows: wave0Rows,
      });
    }

    for (const w of wavesToInclude) {
      if (waveFilter !== 'ALL' && String(w.wave) !== waveFilter) continue;
      const s = sumBlock(w.rows);
      list.push({
        id: `wave_${w.wave}`,
        blockNumber: w.blockNumber,
        title: w.title,
        subtitle: w.subtitle,
        isOverdueBlock: false,
        wave: w.wave,
        rows: w.rows,
        ...s,
      });
    }

    return list;
  }, [overdueCarryOver, periodEntries, matchesFilters, waveFilter]);

  // Sector-only summary KPIs
  const sectorSummary = useMemo(() => {
    let totalItems = 0;
    let totalPieces = 0;
    let totalUps = 0;
    let tapecariaCount = 0;
    let turboCount = 0;
    let priorityCount = 0;
    let overdueCount = 0;

    for (const b of blocks) {
      for (const r of b.rows) {
        totalItems++;
        totalPieces += r.quantidade;
        totalUps += r.upTotal;
        if (r.hasTapecaria) tapecariaCount++;
        if (r.isTurboOrEarly) turboCount++;
        if (r.hasTapecaria || r.isTurboOrEarly) priorityCount++;
        if (b.isOverdueBlock) overdueCount++;
      }
    }

    return {
      totalItems,
      totalPieces,
      totalUps: Math.round(totalUps * 10) / 10,
      tapecariaCount,
      turboCount,
      priorityCount,
      overdueCount,
    };
  }, [blocks]);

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

  const selectedSectorMeta =
    SECTOR_OPTIONS.find((s) => s.key === selectedSector) ?? SECTOR_OPTIONS[0];

  // Toggle status directly in Firestore for the selected sector's stage(s)
  const handleToggleSectorStatus = async (entry: SectorProjectedEntry) => {
    if (!canUpdateStatus) return;
    if (!isAdmin && entry.item.shippingStatus === 'embarcado') return;
    if (entry.routingStages.length === 0) return;

    const targetStages =
      selectedSector === 'ALL' ? entry.routingStages : entry.sectorStages;
    if (targetStages.length === 0) return;

    const nextStatus = nextStageStatus(entry.sectorStatus);
    const nextMap: Record<string, StageStatus> = { ...entry.stageProgress };
    for (const st of targetStages) {
      nextMap[st.key] = nextStatus;
    }

    const allCompleted = entry.routingStages.every(
      (st) => (nextMap[st.key] ?? 'pendente') === 'concluido',
    );
    const hasProgress = entry.routingStages.some(
      (st) => (nextMap[st.key] ?? 'pendente') !== 'pendente',
    );

    setBusyKey(entry.key);
    try {
      await onUpdateStageProgress(entry.item.id, nextMap, {
        allCompleted,
        hasProgress,
        currentQueueStatus: entry.queueStatus,
      });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSectorDetailedStatusChange = async (
    entry: SectorProjectedEntry,
    sector: OperationalSectorKey,
    nextStatus: SectorOperationStatus,
  ) => {
    if (!canUpdateStatus || !onUpdateSectorStatus) return;
    if (!isAdmin && entry.item.shippingStatus === 'embarcado') return;
    if (nextStatus === 'aguardando_mp') {
      setMissingMpTarget({ entry, sector });
      return;
    }
    setBusyKey(entry.key);
    try {
      await onUpdateSectorStatus(entry.item, sector, nextStatus, {
        userName,
        routingStages: entry.routingStages,
      });
    } finally {
      setBusyKey(null);
    }
  };

  // Unified header metadata shared by Print Preview modal, Print Window, and direct PDF
  const reportHeaderMeta = useMemo(() => {
    const isExpedicao = selectedSector === 'expedicao';
    const sectorUpper =
      selectedSector === 'ALL' ? 'TODOS OS SETORES' : selectedSectorMeta.label.toUpperCase();
    const sectorTitle = `PROGRAMAÇÃO OFICIAL PCP — ${sectorUpper}`;

    const cleanSectorDescription = selectedSectorMeta.hint
      .replace(/\s*[—–-]\s*prioridade no topo de cada Onda/i, '')
      .trim();
    const sectorSubtitle = `${cleanSectorDescription} · Meta da Semana: 100% dos itens listados (não deixar pendências)`;

    // Distinct batches currently present in visible blocks
    const visibleBatchCodes = Array.from(
      new Set(
        blocks
          .flatMap((b) => b.rows.map((r) => r.batchCode.trim()))
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));

    const weekRefShort = selectedShipMeta
      ? `S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
          selectedShipMeta.shipMonday,
        )} a ${formatBRShortDate(selectedShipMeta.shipFriday)})`
      : '';

    let referenceLabel = '';
    if (isExpedicao) {
      if (batchFilter !== 'ALL' && selectedShipMeta) {
        referenceLabel = `${selectedBatchLabel} · Embarque ${weekRefShort}`;
      } else if (batchFilter !== 'ALL') {
        referenceLabel = `${selectedBatchLabel} · Embarque`;
      } else if (selectedShipMeta) {
        referenceLabel = `Embarque ${weekRefShort}`;
      } else {
        referenceLabel = 'Todas as Semanas de Embarque';
      }
    } else {
      if (batchFilter !== 'ALL' && selectedShipMeta) {
        referenceLabel = `${selectedBatchLabel} · Ref. S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')}`;
      } else if (batchFilter !== 'ALL') {
        referenceLabel = selectedBatchLabel;
      } else if (visibleBatchCodes.length > 0 && visibleBatchCodes.length <= 3) {
        const prefix = visibleBatchCodes.length === 1 ? 'Lote' : 'Lotes';
        referenceLabel = selectedShipMeta
          ? `${prefix} ${visibleBatchCodes.join(', ')} · S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')}`
          : `${prefix} ${visibleBatchCodes.join(', ')}`;
      } else if (selectedShipMeta) {
        referenceLabel = `Semana ${weekRefShort}`;
      } else {
        referenceLabel =
          visibleBatchCodes.length > 0
            ? `Todos os Lotes (${visibleBatchCodes.length})`
            : 'Todas as Semanas';
      }
    }

    // Determine factory completion deadline & whether collective vacation applies to this period
    let deadlineLimitLabel = '1 sem. útil antes da entrega';
    let bannerDeadlineText = '1 semana útil antes da entrega';
    let vacationNote = '';

    if (selectedShipMeta) {
      const dateStr = formatBRDate(selectedShipMeta.deadline.factoryDeadlineDate);
      const dayShort = selectedShipMeta.deadlineWeekdayShort;
      const cutoff = selectedShipMeta.deadline.cutoffTime;
      deadlineLimitLabel = `${dayShort} ${dateStr} · ${cutoff}`;
      bannerDeadlineText = `${dayShort} ${dateStr} às ${cutoff}`;
      if (
        selectedShipMeta.deadline.adjustedForException &&
        selectedShipMeta.deadline.adjustmentReason
      ) {
        const reason = selectedShipMeta.deadline.adjustmentReason;
        if (/f[eé]rias/i.test(reason)) {
          vacationNote = ` (ajustado por ${reason})`;
        } else {
          vacationNote = ` (${reason})`;
        }
      }
    } else {
      // Inspect visible rows: if all share the exact same deadline date, show it; check if any touches collective vacation
      const distinctDeadlines = new Map<string, { date: string; cutoff: string }>();
      let touchesVacation = false;
      for (const b of blocks) {
        for (const r of b.rows) {
          if (r.factoryDeadlineDate) {
            distinctDeadlines.set(`${r.factoryDeadlineDate}__${r.cutoffTime}`, {
              date: r.factoryDeadlineDate,
              cutoff: r.cutoffTime,
            });
          }
          if (r.effectiveShipDate) {
            const dl = computeFactoryDeadline(r.effectiveShipDate, weightMap);
            if (dl.adjustedForException && /f[eé]rias/i.test(dl.adjustmentReason)) {
              touchesVacation = true;
            }
          }
        }
      }
      if (distinctDeadlines.size === 1) {
        const only = Array.from(distinctDeadlines.values())[0];
        const d = parseISODate(only.date);
        const wdNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
        const wd = d ? wdNames[d.getDay()] : '';
        deadlineLimitLabel = `${wd ? `${wd} ` : ''}${formatBRDate(only.date)} · ${only.cutoff}`;
        bannerDeadlineText = `${wd ? `${wd} ` : ''}${formatBRDate(only.date)} às ${only.cutoff}`;
      }
      if (touchesVacation) {
        vacationNote = ' (considerando Férias Coletivas)';
      }
    }

    const factoryDeadlineBanner = `PRAZO DE CONCLUSÃO NO SETOR: ${bannerDeadlineText}${vacationNote} · Itens com Tapeçaria priorizados no topo · Alterações somente via PCP`;

    return {
      isExpedicao,
      sectorTitle,
      sectorSubtitle,
      referenceLabel,
      deadlineLimitLabel,
      factoryDeadlineBanner,
    };
  }, [selectedSector, selectedSectorMeta, blocks, batchFilter, selectedBatchLabel, selectedShipMeta, weightMap]);

  // Build A4 Landscape Print/PDF payload
  const buildSectorReportData = (): SectorScheduleReportData => {
    const filterParts: string[] = [`Setor: ${selectedSectorMeta.label}`];
    if (batchFilter !== 'ALL') {
      filterParts.push(selectedBatchLabel);
    }
    if (selectedShipMonday === 'ALL') {
      filterParts.push(
        reportHeaderMeta.isExpedicao ? 'Todas as Semanas de Embarque' : 'Todas as Semanas',
      );
    }
    if (waveFilter !== 'ALL') {
      const wMeta = PRIORITY_WAVES[Number(waveFilter) as PriorityWave];
      filterParts.push(`${wMeta.code} (${wMeta.shippingDayLabel})`);
    }
    if (hideCompletedInSector) {
      filterParts.push('Ocultando concluídos no setor');
    } else {
      filterParts.push('Incluindo concluídos no setor');
    }
    if (search.trim()) {
      filterParts.push(`Busca: "${search.trim()}"`);
    }

    const reportBlocks: SectorScheduleBlockData[] = blocks.map((b) => ({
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
        return {
          orderLabel: String(idx + 1).padStart(2, '0'),
          pedido: r.pedido,
          internalPedido: r.internalPedido,
          tags,
          lote: r.batchCode,
          produto: r.produto,
          descricao: r.descricao,
          especificacao: r.especificacao,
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
          statusLabel:
            selectedSector !== 'ALL' && r.sectorOp
              ? SECTOR_OPERATION_STATUS_LABELS[r.sectorOpStatus]
              : STAGE_STATUS_LABELS[r.sectorStatus],
          isCompletedInSector: r.isCompletedInSector,
        };
      }),
    }));

    return {
      sectorLabel: selectedSectorMeta.label,
      sectorTitle: reportHeaderMeta.sectorTitle,
      sectorHint: selectedSectorMeta.hint,
      sectorSubtitle: reportHeaderMeta.sectorSubtitle,
      referenceLabel: reportHeaderMeta.referenceLabel,
      deadlineLimitLabel: reportHeaderMeta.deadlineLimitLabel,
      isExpedicao: reportHeaderMeta.isExpedicao,
      weekLabel: reportHeaderMeta.referenceLabel,
      periodLabel: reportHeaderMeta.deadlineLimitLabel,
      factoryDeadlineBanner: reportHeaderMeta.factoryDeadlineBanner,
      shippingWeekSummary: undefined,
      issuedDate: formatBRDate(today),
      filtersSummary: filterParts.join(' · '),
      totalItemsLabel: formatInt(sectorSummary.totalItems),
      totalPiecesLabel: formatInt(sectorSummary.totalPieces),
      totalUpsLabel: formatDecimal(sectorSummary.totalUps, 1),
      priorityCountLabel: `${formatInt(sectorSummary.priorityCount)} (${formatInt(
        sectorSummary.tapecariaCount,
      )} Tapeç.)`,
      blocks: reportBlocks,
    };
  };

  const handleOpenPrintWindow = () => {
    const reportData = buildSectorReportData();
    const { opened } = openSectorSchedulePrintWindow(reportData);
    if (!opened) {
      downloadSectorSchedulePdf(reportData);
      setPrintFeedback(
        'Pop-up bloqueado pelo navegador — PDF A4 Paisagem baixado automaticamente.',
      );
    } else {
      setPrintFeedback(null);
    }
  };

  const handleDownloadDirectPdf = () => {
    downloadSectorSchedulePdf(buildSectorReportData());
    setPrintFeedback('PDF A4 Paisagem do setor gerado e baixado.');
  };

  const waveHeaderClasses = (wave: PriorityWave | 'overdue') => {
    if (wave === 'overdue') return 'bg-red-700 text-white border-red-800';
    if (wave === 1) return 'bg-red-50/70 text-slate-900 border-red-200';
    if (wave === 2) return 'bg-amber-50/70 text-slate-900 border-amber-200';
    if (wave === 3) return 'bg-blue-50/60 text-slate-900 border-blue-200';
    return 'bg-slate-100 text-slate-900 border-slate-200';
  };

  return (
    <>
      <div className={printOpen ? 'no-print -mt-2 space-y-3' : '-mt-2 space-y-3'}>
        {/* Row 1: Compact Title + Primary A4 Landscape Print CTA */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
            <h1 className="text-lg font-semibold text-slate-900 tracking-tight whitespace-nowrap">
              Programação por Setor
            </h1>
            <span className="text-xs text-slate-500 truncate">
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

          <button
            type="button"
            disabled={loading}
            onClick={() => setPrintOpen(true)}
            className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            Imprimir Programação do Setor (PDF Paisagem)
          </button>
        </div>

        {/* Row 2: Highlighted Sector Switcher + Clean Single-Row Filters */}
        <div className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2">
          {/* Highlighted Sector Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md"
              role="tablist"
              aria-label="Selecionar setor produtivo"
            >
              {SECTOR_OPTIONS.map((opt) => {
                const isActive = selectedSector === opt.key;
                const count = sectorCounts[opt.key];
                return (
                  <button
                    key={opt.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setSelectedSector(opt.key)}
                    className={`h-7 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-blue-700 text-white shadow-xs'
                        : 'text-slate-700 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isActive ? 'text-blue-100' : 'text-slate-400'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <span className="text-[11px] text-slate-500 hidden 2xl:inline">
              {selectedSectorMeta.hint}
            </span>
          </div>

          {/* Single-Line Objective Filter Controls: Lote + Semana de Embarque + Calendário + Onda + Busca */}
          <div className="flex flex-wrap xl:flex-nowrap items-center gap-1.5 pt-2 border-t border-slate-100">
            {/* Direct Lote Selector */}
            <select
              value={batchFilter}
              onChange={(e) => handleBatchFilterChange(e.target.value)}
              aria-label="Filtrar por Lote"
              className={`h-8 px-2 text-xs font-mono border rounded-md focus:outline-none focus:border-blue-600 shrink-0 ${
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

            {/* Semana de Embarque Selector */}
            <div className="inline-flex items-center gap-1 shrink-0 min-w-0">
              <button
                type="button"
                onClick={() => handleShiftShipWeek(-7)}
                className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer shrink-0"
                title="Semana de embarque anterior"
                aria-label="Semana de embarque anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <select
                value={selectedShipMonday}
                onChange={(e) => selectShipMonday(e.target.value)}
                aria-label="Semana de Embarque"
                className="h-8 px-2 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 font-medium focus:outline-none focus:border-blue-600 max-w-[400px] truncate"
              >
                <option value="ALL">Todas as Semanas de Embarque</option>
                {selectedShipMonday !== 'ALL' &&
                  !availableShipWeeks.some((w) => w.shipMondayISO === selectedShipMonday) && (
                    <option value={selectedShipMonday}>
                      {formatShippingWeekOptionLabel(selectedShipMonday, weightMap, 0)}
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
                className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer shrink-0"
                title="Próxima semana de embarque"
                aria-label="Próxima semana de embarque"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Compact Shipping Calendar Popover */}
            <ShippingWeekCalendarButton
              selectedShipMonday={selectedShipMonday}
              onSelectShipMonday={selectShipMonday}
              weightMap={weightMap}
              shipDatesWithOrders={shipDatesWithOrders}
              today={today}
              align="left"
            />

            {/* Sequence Filter */}
            <select
              value={waveFilter}
              onChange={(e) => setWaveFilter(e.target.value as typeof waveFilter)}
              aria-label="Filtrar por sequência"
              className="h-8 px-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600 shrink-0"
            >
              <option value="ALL">Sequências: Todas</option>
              <option value="1">Sequência 1 - Segunda</option>
              <option value="2">Sequência 2 - Terça</option>
              <option value="3">Sequência 3 - Quinta</option>
            </select>

            {/* Quick Search */}
            <div className="relative flex-1 min-w-[140px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar pedido, lote, produto..."
                className="w-full h-8 pl-8 pr-2 text-xs bg-slate-50/70 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-blue-600"
              />
            </div>

            {/* Hide Completed Checkbox (Checked by Default) */}
            <label className="h-8 inline-flex items-center gap-1.5 px-2.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md cursor-pointer select-none whitespace-nowrap shrink-0 hover:bg-slate-100/80">
              <input
                type="checkbox"
                checked={hideCompletedInSector}
                onChange={(e) => setHideCompletedInSector(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600 cursor-pointer"
              />
              <span>
                Ocultar concluídos
                {hiddenCompletedCount > 0 ? ` (${hiddenCompletedCount})` : ''}
              </span>
            </label>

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

        {/* Row 3: Compact Sector Summary Strip */}
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-2 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="font-semibold text-slate-900">
              Setor: <span className="text-blue-700">{selectedSectorMeta.label}</span>
            </span>
            {batchFilter !== 'ALL' && (
              <span className="font-mono font-semibold text-slate-800">
                {selectedBatchLabel}
              </span>
            )}
            <span className="text-slate-300 hidden sm:inline">|</span>
            <span className="text-slate-600">
              Total de Peças:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {formatInt(sectorSummary.totalPieces)}
              </strong>{' '}
              <span className="text-slate-400 font-mono tabular-nums">
                ({formatInt(sectorSummary.totalItems)}{' '}
                {sectorSummary.totalItems === 1 ? 'item' : 'itens'})
              </span>
            </span>
            <span className="text-slate-600">
              Total de UPs:{' '}
              <strong className="font-mono tabular-nums text-slate-900">
                {formatDecimal(sectorSummary.totalUps, 1)}
              </strong>
            </span>
            <span className="text-slate-600">
              Prioritários / Tapeçaria:{' '}
              <strong className="font-mono tabular-nums text-amber-800">
                {formatInt(sectorSummary.priorityCount)}
              </strong>
              {sectorSummary.tapecariaCount > 0 && (
                <span className="text-slate-400 ml-1 font-mono tabular-nums">
                  ({formatInt(sectorSummary.tapecariaCount)} Tapeç.
                  {sectorSummary.turboCount > 0
                    ? ` · ${formatInt(sectorSummary.turboCount)} Turbo`
                    : ''}
                  )
                </span>
              )}
            </span>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
            {sectorSummary.overdueCount > 0 && (
              <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {sectorSummary.overdueCount} atrasado
                {sectorSummary.overdueCount === 1 ? '' : 's'}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-slate-500 font-sans">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              {selectedShipMeta
                ? `Prod. Fábrica até ${selectedShipMeta.deadlineShortLabel}`
                : 'Todas as Semanas de Embarque'}
            </span>
          </div>
        </div>

        {/* Inter-Sector Pendencies Panel (All sectors in ALL view, or targeted sector in specific view) */}
        {onFulfillInterSectorRequest && (
          <InterSectorPendenciesPanel
            requests={
              selectedSector === 'ALL'
                ? interSectorRequests
                : interSectorRequests.filter(
                    (r) => (canonicalizeSectorKey(r.toSector) || r.toSector) === selectedSector,
                  )
            }
            title={
              selectedSector === 'ALL'
                ? 'Pendências / Ocorrências Intersetoriais em Aberto (Toda a Fábrica)'
                : `Pendências / Ocorrências Solicitadas ao Setor ${selectedSectorMeta.label}`
            }
            subtitle="Fluxo integrado em tempo real entre setores solicitantes, setores fornecedores e PCP."
            canFulfill={canUpdateStatus || isAdmin}
            userName={userName}
            onFulfill={onFulfillInterSectorRequest}
            onFeedback={(msg) => setMovementFeedback(msg)}
          />
        )}

        {/* Row 4: Priority Blocks & Adapted Sector Tables */}
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-2.5">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : sectorSummary.totalItems === 0 ? (
          <div className="bg-white border border-slate-200 rounded-lg p-12 text-center space-y-2">
            <CalendarClock className="w-7 h-7 text-slate-400 mx-auto" />
            <h2 className="text-sm font-semibold text-slate-900">
              {hiddenCompletedCount > 0
                ? `Todos os ${hiddenCompletedCount} itens de ${selectedSectorMeta.label} neste filtro já foram concluídos`
                : `Nenhum item programado para ${selectedSectorMeta.label} ${
                    batchFilter !== 'ALL' ? `no ${selectedBatchLabel}` : ''
                  } ${
                    selectedShipMeta
                      ? `na Semana de Embarque S${String(selectedShipMeta.shipIsoWeek).padStart(2, '0')}`
                      : ''
                  }`}
            </h2>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {hiddenCompletedCount > 0
                ? 'Desmarque "Ocultar concluídos" acima se desejar consultar ou reabrir os itens finalizados.'
                : 'Selecione outro Lote, escolha outra Semana de Embarque no Calendário ou altere para "Todas as Semanas".'}
            </p>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
              {hiddenCompletedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setHideCompletedInSector(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Mostrar concluídos ({hiddenCompletedCount})
                </button>
              )}
              {selectedShipMonday !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => selectShipMonday('ALL')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
                >
                  Ver Todas as Semanas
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
                {/* Block Header */}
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
                    <strong>{formatInt(block.totalPieces)} pçs</strong> ·{' '}
                    {formatDecimal(block.totalUps, 1)} UPs
                  </div>
                </div>

                {block.rows.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-slate-400 italic">
                    Nenhum item para {selectedSectorMeta.label} neste bloco.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                          <th className="py-2 px-2.5 text-center w-11">Ord</th>
                          <th className="py-2 px-2.5 min-w-[145px]">Pedido Cliente/Repre</th>
                          <th className="py-2 px-2.5 w-20">Lote</th>
                          <th className="py-2 px-2.5 min-w-[180px]">Produto / Referência</th>
                          <th className="py-2 px-2.5 min-w-[170px]">
                            {selectedSector === 'tapecaria'
                              ? 'Especificação (Revestimento / Pintura / Opcionais)'
                              : 'Especificação (Pintura / Opcionais)'}
                          </th>
                          <th className="py-2 px-2.5 min-w-[185px]">
                            Sub-conjunto / Instrução
                          </th>
                          <th className="py-2 px-2.5 min-w-[170px]">Observações</th>
                          <th className="py-2 px-2.5 w-28">UF / Embarque</th>
                          <th className="py-2 px-2.5 text-right w-14">Qtd</th>
                          <th className="py-2 px-2.5 text-center w-36">Status / Visto</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {block.rows.map((entry, idx) => {
                          const isBusy = busyKey === entry.key;
                          const canToggle =
                            canUpdateStatus &&
                            entry.routingStages.length > 0 &&
                            (isAdmin || entry.item.shippingStatus !== 'embarcado');
                          const canUseDetailedStatus =
                            selectedSector !== 'ALL' && Boolean(onUpdateSectorStatus);
                          const canReport =
                            selectedSector !== 'ALL' &&
                            canUpdateStatus &&
                            (isAdmin || entry.item.shippingStatus !== 'embarcado') &&
                            Boolean(
                              onLogSectorProduction &&
                                onReportSectorOccurrence &&
                                onResolveSectorOccurrence,
                            );
                          const rowOccurrences = getActiveItemOccurrences(entry.item).filter(
                            (o) => selectedSector === 'ALL' || o.sector === selectedSector,
                          );
                          const rowMpAlerts = getActiveMissingMaterialAlerts(entry.item).filter(
                            (m) => selectedSector === 'ALL' || m.sector === selectedSector,
                          );
                          const producedQty = Math.max(0, Number(entry.sectorOp?.producedQty) || 0);
                          const reworkTotal = Math.max(0, Number(entry.sectorOp?.reworkQty) || 0);
                          const scrapTotal = Math.max(0, Number(entry.sectorOp?.scrapQty) || 0);

                          return (
                            <tr
                              key={`${block.id}_${entry.key}`}
                              className={`transition-colors ${
                                rowOccurrences.length > 0
                                  ? 'bg-red-50/45 hover:bg-red-50/70'
                                  : rowMpAlerts.length > 0
                                    ? 'bg-amber-50/40 hover:bg-amber-50/65'
                                    : block.isOverdueBlock
                                      ? 'bg-red-50/35 hover:bg-red-50/65'
                                      : entry.isCompletedInSector
                                        ? 'bg-emerald-50/25 hover:bg-emerald-50/45'
                                        : entry.hasTapecaria
                                          ? 'bg-amber-50/20 hover:bg-amber-50/40'
                                          : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td className="py-2 px-2.5 text-center font-mono font-semibold text-slate-500 tabular-nums align-top">
                                {String(idx + 1).padStart(2, '0')}
                              </td>

                              <td className="py-2 px-2.5 align-top">
                                <div className="font-mono font-semibold text-slate-900 break-words">
                                  {entry.pedido}
                                </div>
                                {entry.internalPedido && (
                                  <div className="font-mono text-[10px] text-slate-400">
                                    Int. {entry.internalPedido}
                                  </div>
                                )}
                                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] font-semibold">
                                  {block.isOverdueBlock && (
                                    <span className="text-red-700">{entry.overdueLabel}</span>
                                  )}
                                  {entry.isAnticipated && (
                                    <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded-sm bg-orange-50 text-orange-900 border border-orange-300">
                                      <Flame className="w-2.5 h-2.5 text-orange-600" />
                                      Antecipado
                                    </span>
                                  )}
                                  {entry.isSubstitution && (
                                    <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded-sm bg-purple-50 text-purple-900 border border-purple-300">
                                      <RefreshCw className="w-2.5 h-2.5 text-purple-600" />
                                      {entry.replacesOrder
                                        ? `Subst. ex-${entry.replacesOrder}`
                                        : 'Substituição'}
                                    </span>
                                  )}
                                  {entry.isTerceirizadoZeallBatch && (
                                    <span className="px-1 py-0.2 rounded-sm bg-indigo-50 text-indigo-800 border border-indigo-200">
                                      Terc. Zeall
                                    </span>
                                  )}
                                  {entry.hasTapecaria && (
                                    <span className="text-amber-800 inline-flex items-center gap-0.5">
                                      <Layers className="w-2.5 h-2.5" />
                                      Prioridade Tapeçaria
                                    </span>
                                  )}
                                  {entry.isTurboOrEarly &&
                                    !entry.isAnticipated &&
                                    !entry.isSubstitution && (
                                      <span className="text-blue-800">
                                        {entry.specialCategory || 'Entrega Turbo'}
                                      </span>
                                    )}
                                </div>
                                {rowOccurrences.length > 0 && (
                                  <div className="mt-1 space-y-0.5">
                                    {rowOccurrences.map((occ) => (
                                      <button
                                        key={`occ_${occ.sector}`}
                                        type="button"
                                        disabled={!canReport}
                                        onClick={() => {
                                          if (!canReport) return;
                                          setReportingTarget({
                                            itemId: entry.item.id,
                                            sector: selectedSector,
                                            nextSectorHint: entry.proximoSetor,
                                            routingStages: entry.routingStages,
                                            initialTab: 'ocorrencia',
                                          });
                                        }}
                                        title={occ.occurrence.notes || occ.occurrence.reasonLabel}
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-red-600 text-white text-[10px] font-semibold text-left leading-tight ${
                                          canReport ? 'hover:bg-red-700 cursor-pointer' : 'cursor-default'
                                        }`}
                                      >
                                        <AlertOctagon className="w-2.5 h-2.5 shrink-0" />
                                        <span>
                                          Ocorrência registrada
                                          {selectedSector === 'ALL'
                                            ? ` · ${getSectorDisplayName(occ.sector)}`
                                            : `: ${occ.occurrence.reasonLabel}`}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {rowMpAlerts.length > 0 && (
                                  <div className="mt-1 space-y-0.5">
                                    {rowMpAlerts.map((mp) => (
                                      <div
                                        key={`mp_${mp.sector}`}
                                        className="inline-flex items-start gap-1 px-1.5 py-0.5 rounded-sm bg-amber-100 border border-amber-300 text-amber-950 text-[10px] font-medium leading-tight"
                                      >
                                        <PackageX className="w-2.5 h-2.5 text-amber-700 shrink-0 mt-0.5" />
                                        <span>
                                          <strong>
                                            Falta MP
                                            {selectedSector === 'ALL'
                                              ? ` (${getSectorDisplayName(mp.sector)})`
                                              : ''}
                                            :
                                          </strong>{' '}
                                          {mp.note || 'Matéria-prima pendente'}
                                          {mp.responsibleSectorLabel && (
                                            <span className="ml-1 font-semibold text-amber-900">
                                              · Resp.: {mp.responsibleSectorLabel}
                                            </span>
                                          )}
                                          {mp.missingQty && mp.missingQty > 0 ? (
                                            <span className="ml-1 font-mono">
                                              ({formatInt(mp.missingQty)} pçs)
                                            </span>
                                          ) : null}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {selectedSector !== 'ALL' &&
                                  entry.sectorOpStatus === 'na_fila' &&
                                  entry.sectorOp?.mpReleasedAt && (
                                    <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-emerald-50 border border-emerald-300 text-emerald-900 text-[10px] font-semibold leading-tight">
                                      <PackageCheck className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                                      <span>
                                        Matéria-Prima Entregue / Liberada
                                        {entry.sectorOp.mpReleasedFromSector
                                          ? ` (${entry.sectorOp.mpReleasedFromSector})`
                                          : ''}
                                      </span>
                                    </div>
                                  )}
                                {entry.replacesOrder &&
                                  onCancelOrderByNumber &&
                                  isAdmin &&
                                  countActiveMatchingOrder(entry.replacesOrder, entry.item.id) >
                                    0 && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={async () => {
                                        setBusyKey(entry.key);
                                        try {
                                          const count = await onCancelOrderByNumber(
                                            entry.replacesOrder,
                                            entry.item.id,
                                            `Substituído pelo pedido ${entry.pedido} (Lote ${entry.batchCode})`,
                                          );
                                          if (count > 0) {
                                            setMovementFeedback(
                                              `Ex-pedido ${entry.replacesOrder} cancelado (${count} ${count === 1 ? 'item' : 'itens'} removido(s) da produção).`,
                                            );
                                          }
                                        } finally {
                                          setBusyKey(null);
                                        }
                                      }}
                                      className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded cursor-pointer disabled:opacity-50"
                                    >
                                      <Ban className="w-2.5 h-2.5" />
                                      Cancelar ex-{entry.replacesOrder}
                                    </button>
                                  )}
                              </td>

                              <td className="py-2 px-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap align-top">
                                {entry.batchCode}
                              </td>

                              <td className="py-2 px-2.5 align-top">
                                <div className="font-semibold text-slate-900">
                                  {entry.produto}
                                </div>
                                {entry.descricao && (
                                  <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                                    {entry.descricao}
                                  </div>
                                )}
                              </td>

                              <td className="py-2 px-2.5 align-top">
                                {entry.revestimento ||
                                entry.pintura ||
                                entry.laminadoAp ||
                                entry.opcionais ||
                                entry.pesCode ||
                                (isAdmin &&
                                  canEditRevestimento &&
                                  Boolean(onUpdateRevestimento) &&
                                  selectedSector === 'tapecaria') ? (
                                  <div className="space-y-1 text-[11px] leading-snug">
                                    {(entry.revestimento ||
                                      (isAdmin &&
                                        canEditRevestimento &&
                                        Boolean(onUpdateRevestimento) &&
                                        selectedSector === 'tapecaria')) && (
                                      <div>
                                        <RevestimentoTag
                                          value={entry.revestimento}
                                          canEdit={
                                            isAdmin &&
                                            canEditRevestimento &&
                                            Boolean(onUpdateRevestimento)
                                          }
                                          allowEmptyAdd={selectedSector === 'tapecaria'}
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
                                      <div
                                        className={
                                          selectedSector === 'pintura'
                                            ? 'font-semibold text-slate-900'
                                            : 'text-slate-700'
                                        }
                                      >
                                        <span className="text-slate-400 font-normal">Pintura: </span>
                                        {entry.pintura}
                                      </div>
                                    )}
                                    {entry.laminadoAp && (
                                      <div className="pt-0.5">
                                        <LaminadoApTag
                                          value={entry.laminadoAp}
                                          canEdit={
                                            isAdmin &&
                                            canEditLaminado &&
                                            Boolean(onUpdateLaminadoAp)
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

                              <td className="py-2 px-2.5 align-top">
                                <div className="font-medium text-slate-900 leading-snug">
                                  {entry.subConjuntoInstrucao || '—'}
                                </div>
                                {entry.proximoSetor && (
                                  <div className="text-[10px] text-slate-500 mt-0.5">
                                    Próx.: {entry.proximoSetor}
                                  </div>
                                )}
                              </td>

                              <td className="py-2 px-2.5 align-top">
                                {entry.observacoes ? (
                                  <div className="text-[11px] text-slate-700 whitespace-pre-wrap break-words leading-snug">
                                    {entry.observacoes}
                                  </div>
                                ) : (
                                  <span className="text-slate-300">—</span>
                                )}
                              </td>

                              <td className="py-2 px-2.5 font-mono whitespace-nowrap align-top">
                                <div className="font-semibold text-slate-900">
                                  {entry.uf || '—'}
                                  {entry.isRedespacho && (
                                    <span className="ml-1 text-[10px] font-sans font-semibold text-slate-500">
                                      RED
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 tabular-nums">
                                  {formatBRDate(entry.effectiveShipDate)}
                                </div>
                              </td>

                              <td className="py-2 px-2.5 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap align-top">
                                <div>{formatInt(entry.quantidade)}</div>
                                {selectedSector !== 'ALL' && producedQty > 0 && (
                                  <div className="text-[10px] font-medium text-emerald-700">
                                    {formatInt(producedQty)}/{formatInt(entry.quantidade)}
                                  </div>
                                )}
                                {selectedSector !== 'ALL' && (reworkTotal > 0 || scrapTotal > 0) && (
                                  <div className="text-[9px] font-semibold text-amber-800">
                                    {reworkTotal > 0 ? `Ret:${reworkTotal}` : ''}
                                    {reworkTotal > 0 && scrapTotal > 0 ? ' ' : ''}
                                    {scrapTotal > 0 ? `Ref:${scrapTotal}` : ''}
                                  </div>
                                )}
                              </td>

                              <td className="py-2 px-2.5 text-center align-top">
                                <div className="space-y-1">
                                  <div className="inline-flex items-center justify-center gap-1 w-full">
                                    {canUseDetailedStatus ? (
                                      <select
                                        value={entry.sectorOpStatus}
                                        disabled={
                                          !canUpdateStatus ||
                                          isBusy ||
                                          (!isAdmin && entry.item.shippingStatus === 'embarcado')
                                        }
                                        onChange={(e) =>
                                          handleSectorDetailedStatusChange(
                                            entry,
                                            selectedSector,
                                            e.target.value as SectorOperationStatus,
                                          )
                                        }
                                        aria-label={`Status no setor ${selectedSectorMeta.label}`}
                                        className={`flex-1 min-w-0 h-7 px-1.5 text-[11px] font-semibold border rounded transition-colors focus:outline-none focus:border-blue-600 ${
                                          SECTOR_OP_SELECT_STYLES[entry.sectorOpStatus]
                                        } ${
                                          canUpdateStatus &&
                                          (isAdmin || entry.item.shippingStatus !== 'embarcado')
                                            ? 'cursor-pointer'
                                            : 'cursor-default opacity-80'
                                        }`}
                                      >
                                        {getSectorStatusOptions(selectedSector).map((st) => (
                                          <option key={st} value={st}>
                                            {SECTOR_OPERATION_STATUS_LABELS[st]}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={!canToggle || isBusy}
                                        onClick={() => handleToggleSectorStatus(entry)}
                                        title={
                                          canToggle
                                            ? `Clique para alternar status em ${selectedSectorMeta.label}`
                                            : STAGE_STATUS_LABELS[entry.sectorStatus]
                                        }
                                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2 py-1 text-[11px] font-medium border rounded transition-colors whitespace-nowrap ${
                                          SECTOR_STATUS_STYLES[entry.sectorStatus]
                                        } ${
                                          canToggle ? 'cursor-pointer' : 'cursor-default opacity-80'
                                        }`}
                                      >
                                        <span
                                          className={`w-3.5 h-3.5 rounded-[2px] border flex items-center justify-center shrink-0 ${
                                            entry.isCompletedInSector
                                              ? 'bg-emerald-600 border-emerald-600 text-white'
                                              : 'border-slate-400 bg-white'
                                          }`}
                                        >
                                          {entry.isCompletedInSector && (
                                            <Check className="w-2.5 h-2.5" />
                                          )}
                                        </span>
                                        <span>
                                          {isBusy ? '...' : STAGE_STATUS_LABELS[entry.sectorStatus]}
                                        </span>
                                      </button>
                                    )}
                                    {onUpdateItemMovement && isAdmin && (
                                      <ItemMovementActions
                                        compact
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
                                  {canReport && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        setReportingTarget({
                                          itemId: entry.item.id,
                                          sector: selectedSector,
                                          nextSectorHint: entry.proximoSetor,
                                          routingStages: entry.routingStages,
                                          initialTab: 'producao',
                                        })
                                      }
                                      className="w-full h-6 inline-flex items-center justify-center gap-1 px-2 text-[10px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 hover:border-slate-300 rounded cursor-pointer transition-colors"
                                    >
                                      <ClipboardEdit className="w-3 h-3 text-slate-500" />
                                      Apontar / Ocorrência
                                    </button>
                                  )}
                                </div>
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

        {/* Optional Cancelled Items Audit/Reactivation Panel */}
        {showCancelled && cancelledEntriesInScope.length > 0 && (
          <section className="bg-white border border-red-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2 bg-red-50/70 border-b border-red-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-red-900">
                <Ban className="w-3.5 h-3.5 text-red-700" />
                Pedidos Cancelados — fora da programação do setor ({cancelledEntriesInScope.length})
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
                    <th className="py-2 px-3">Pedido · Lote</th>
                    <th className="py-2 px-3">Produto / Motivo</th>
                    <th className="py-2 px-3 text-right">Qtd</th>
                    <th className="py-2 px-3 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cancelledEntriesInScope.map((entry) => (
                    <tr key={`sec_canc_${entry.key}`} className="bg-slate-50/50 text-slate-500">
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className="font-mono font-semibold line-through">{entry.pedido}</span>
                        <span className="ml-1.5 font-mono text-[11px]">· {entry.batchCode}</span>
                        <span className="ml-2 px-1.5 py-0.5 text-[10px] font-semibold bg-red-100 text-red-800 rounded-sm">
                          CANCELADO
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <div className="line-through">
                          {entry.produto}
                          {entry.descricao ? ` — ${entry.descricao}` : ''}
                        </div>
                        {(entry.item.cancellationNote ||
                          entry.item.statusPlanilha ||
                          entry.observacoes) && (
                          <div className="text-[11px] text-red-700/80 mt-0.5">
                            {entry.item.cancellationNote ||
                              entry.item.statusPlanilha ||
                              entry.observacoes}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums line-through whitespace-nowrap">
                        {formatInt(entry.quantidade)}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        {onUpdateItemMovement && isAdmin && (
                          <ItemMovementActions
                            itemId={entry.item.id}
                            pedido={entry.pedido}
                            movement={entry.movement}
                            canEdit={true}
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

      {/* A4 Landscape Print & Direct PDF Preview Modal */}
      {printOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto print:static print:inset-auto print:bg-white print:overflow-visible">
          <div className="no-print sticky top-0 z-20 bg-slate-900 text-white px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setPrintOpen(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-md cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Voltar
              </button>
              <span className="text-xs font-semibold">
                Pré-visualização A4 Paisagem — Setor {selectedSectorMeta.label}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleOpenPrintWindow}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                Imprimir / Salvar PDF
              </button>
              <button
                type="button"
                onClick={handleDownloadDirectPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-900 bg-emerald-400 hover:bg-emerald-300 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Baixar PDF Direto
              </button>
              <button
                type="button"
                onClick={() => setPrintOpen(false)}
                aria-label="Fechar pré-visualização"
                className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-md cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {printFeedback && (
            <div className="no-print bg-emerald-950 text-emerald-100 px-5 py-2 text-xs text-center border-b border-emerald-800">
              {printFeedback}
            </div>
          )}

          {/* Landscape A4 Sheet Preview */}
          <div className="max-w-[1120px] mx-auto my-6 bg-white border border-slate-200 rounded-md shadow-xl p-6 space-y-3.5">
            <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4 border-b-2 border-slate-900 pb-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded bg-slate-900 text-white font-bold text-xs flex items-center justify-center shrink-0">
                  FB
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                    FRANCO BACHOT · PCP INDUSTRIAL
                  </div>
                  <h2 className="text-base font-bold text-slate-900 leading-tight">
                    {reportHeaderMeta.sectorTitle}
                  </h2>
                </div>
              </div>

              <div className="text-right font-mono text-[11px] text-slate-800 space-y-0.5 tabular-nums max-w-[480px] shrink-0">
                <div>
                  <span className="font-sans text-slate-500">Lote(s) / Ref.: </span>
                  <strong className="text-slate-900">{reportHeaderMeta.referenceLabel}</strong>
                </div>
                <div>
                  <span className="font-sans text-slate-500">Concluir até: </span>
                  <strong className="text-slate-900">{reportHeaderMeta.deadlineLimitLabel}</strong>
                </div>
                <div>
                  <span className="font-sans text-slate-500">Emissão PCP: </span>
                  <strong className="text-slate-700">{formatBRDate(today)}</strong>
                </div>
                {reportHeaderMeta.factoryDeadlineBanner && (
                  <div className="pt-1 font-sans text-[10px] font-semibold text-amber-900 leading-snug">
                    {reportHeaderMeta.factoryDeadlineBanner}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 border border-slate-300 rounded divide-y sm:divide-y-0 sm:divide-x divide-slate-200 text-xs">
              <div className="p-2.5">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">
                  Itens no Setor
                </div>
                <div className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                  {formatInt(sectorSummary.totalItems)}
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">
                  Total de Peças
                </div>
                <div className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                  {formatInt(sectorSummary.totalPieces)} pçs
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">
                  Total de UPs
                </div>
                <div className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                  {formatDecimal(sectorSummary.totalUps, 1)} UPs
                </div>
              </div>
              <div className="p-2.5">
                <div className="text-[10px] font-semibold text-slate-500 uppercase">
                  Prioritários / Tapeçaria
                </div>
                <div className="font-mono font-bold text-slate-900 text-sm tabular-nums">
                  {formatInt(sectorSummary.priorityCount)} ({formatInt(sectorSummary.tapecariaCount)}{' '}
                  Tapeç.)
                </div>
              </div>
            </div>

            {blocks
              .filter((b) => b.rows.length > 0)
              .map((block) => (
                <div key={`print_${block.id}`} className="space-y-1">
                  <div
                    className={`px-3 py-1.5 rounded-t text-xs font-bold text-white flex items-center justify-between ${
                      block.isOverdueBlock ? 'bg-red-800' : 'bg-slate-900'
                    }`}
                  >
                    <span>{block.title}</span>
                    <span className="font-mono text-[11px] tabular-nums">
                      {block.rows.length} itens · {formatInt(block.totalPieces)} pçs ·{' '}
                      {formatDecimal(block.totalUps, 1)} UPs
                    </span>
                  </div>
                  <div className="overflow-x-auto border border-slate-400">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-400 text-[10px] font-bold text-slate-800 uppercase">
                          <th className="py-1.5 px-1.5 border-r border-slate-300">
                            Pedido Cliente/Repre
                          </th>
                          <th className="py-1.5 px-1.5 border-r border-slate-300">Lote</th>
                          <th className="py-1.5 px-1.5 border-r border-slate-300">
                            Produto / Referência
                          </th>
                          <th className="py-1.5 px-1.5 border-r border-slate-300">
                            Especificação
                          </th>
                          <th className="py-1.5 px-1.5 border-r border-slate-300">Observações</th>
                          <th className="py-1.5 px-1.5 text-right border-r border-slate-300">
                            Qtd
                          </th>
                          <th className="py-1.5 px-1.5 text-center">Visto</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-300">
                        {block.rows.map((r) => (
                          <tr key={`pr_${block.id}_${r.key}`}>
                            <td className="py-1.5 px-1.5 font-mono border-r border-slate-200">
                              <div className="font-bold text-slate-900">{r.pedido}</div>
                              {r.internalPedido && (
                                <div className="text-[9.5px] text-slate-500">
                                  Int. {r.internalPedido}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-1.5 font-mono font-bold whitespace-nowrap border-r border-slate-200">
                              {r.batchCode}
                            </td>
                            <td className="py-1.5 px-1.5 border-r border-slate-200">
                              <div className="font-semibold text-slate-900">{r.produto}</div>
                              {r.descricao && (
                                <div className="text-[10px] text-slate-600">{r.descricao}</div>
                              )}
                            </td>
                            <td className="py-1.5 px-1.5 text-[10px] text-slate-700 border-r border-slate-200">
                              {r.revestimento || r.pintura || r.laminadoAp || r.opcionais || r.pesCode ? (
                                <div className="space-y-0.5 leading-snug">
                                  {r.revestimento && (
                                    <div>
                                      <span className="inline-block px-1.5 py-0.2 bg-teal-50 border border-teal-500 text-teal-950 font-mono text-[9.5px] font-bold rounded-sm">
                                        Rev.: {r.revestimento}
                                      </span>
                                    </div>
                                  )}
                                  {r.pintura && (
                                    <div>
                                      <strong className="text-slate-800">Pintura:</strong>{' '}
                                      {r.pintura}
                                    </div>
                                  )}
                                  {r.laminadoAp && (
                                    <div>
                                      <span className="inline-block px-1.5 py-0.2 bg-indigo-50 border border-indigo-400 text-indigo-900 font-mono text-[9.5px] font-bold rounded-sm">
                                        Lam. AP: {r.laminadoAp}
                                      </span>
                                    </div>
                                  )}
                                  {r.opcionais && (
                                    <div>
                                      <strong className="text-slate-600">Opc.:</strong>{' '}
                                      {r.opcionais}
                                    </div>
                                  )}
                                  {r.pesCode && (
                                    <div className="font-mono text-[9.5px] font-bold text-amber-900">
                                      {r.pesCode}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-1.5 px-1.5 text-[10px] text-slate-700 whitespace-pre-wrap border-r border-slate-200">
                              {r.observacoes || '—'}
                            </td>
                            <td className="py-1.5 px-1.5 text-right font-mono font-bold whitespace-nowrap border-r border-slate-200">
                              {formatInt(r.quantidade)}
                            </td>
                            <td className="py-1.5 px-1.5 text-center align-middle">
                              <span className="inline-block w-3.5 h-3.5 border border-slate-900 rounded-[2px]" />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Mandatory Missing Material -> Inter-Sector Pendency Modal */}
      {missingMpTarget && (onCreateInterSectorRequest || onUpdateSectorStatus) && (
        <MissingMaterialModal
          open={true}
          item={missingMpTarget.entry.item}
          sector={missingMpTarget.sector}
          initialNote={missingMpTarget.entry.sectorOp?.missingMaterialNote || ''}
          initialResponsibleSector={missingMpTarget.entry.sectorOp?.missingMaterialSector || ''}
          defaultMissingQty={
            missingMpTarget.entry.sectorOp?.missingMaterialQty &&
            missingMpTarget.entry.sectorOp.missingMaterialQty > 0
              ? missingMpTarget.entry.sectorOp.missingMaterialQty
              : Math.max(
                  1,
                  missingMpTarget.entry.quantidade -
                    Math.max(0, Number(missingMpTarget.entry.sectorOp?.producedQty) || 0),
                )
          }
          onCancel={() => setMissingMpTarget(null)}
          onConfirm={async ({ responsibleSector, missingQty, note }) => {
            const { entry, sector } = missingMpTarget;
            setBusyKey(entry.key);
            try {
              if (onCreateInterSectorRequest) {
                await onCreateInterSectorRequest(entry.item, sector, {
                  toSector: responsibleSector,
                  missingDescription: note,
                  requestedQty: missingQty,
                  userName,
                  productionDeadlineISO: entry.factoryDeadlineDate,
                  shippingDeadlineISO: entry.effectiveShipDate,
                  uf: entry.uf,
                  routingStages: entry.routingStages,
                });
                setMovementFeedback(
                  `Pendência registrada no pedido ${entry.pedido} → ${getSupplySectorLabel(
                    responsibleSector,
                  )} (${formatInt(missingQty)} pçs).`,
                );
              } else if (onUpdateSectorStatus) {
                await onUpdateSectorStatus(entry.item, sector, 'aguardando_mp', {
                  missingMaterialNote: note,
                  userName,
                  routingStages: entry.routingStages,
                });
              }
              setMissingMpTarget(null);
            } finally {
              setBusyKey(null);
            }
          }}
        />
      )}

      {/* Partial Reporting & Non-Delivery Occurrence Modal */}
      {reportingTarget &&
        reportingLiveItem &&
        onLogSectorProduction &&
        onReportSectorOccurrence &&
        onResolveSectorOccurrence && (
          <SectorReportingModal
            open={true}
            item={reportingLiveItem}
            sector={reportingTarget.sector}
            nextSectorHint={reportingTarget.nextSectorHint}
            initialTab={reportingTarget.initialTab}
            userName={userName}
            onClose={() => setReportingTarget(null)}
            onLogProduction={async (input) => {
              await onLogSectorProduction(reportingLiveItem, reportingTarget.sector, {
                ...input,
                userName,
                routingStages: reportingTarget.routingStages,
              });
            }}
            onReportOccurrence={async (input) => {
              await onReportSectorOccurrence(reportingLiveItem, reportingTarget.sector, {
                ...input,
                userName,
                routingStages: reportingTarget.routingStages,
              });
            }}
            onResolveOccurrence={async () => {
              await onResolveSectorOccurrence(
                reportingLiveItem,
                reportingTarget.sector,
                userName,
                reportingTarget.routingStages,
              );
            }}
          />
        )}
    </>
  );
}
