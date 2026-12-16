import React, { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CalendarDays,
  Factory,
  Filter,
  Search,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  BatchSpecialDeadline,
  FactoryCalendarException,
  OperationalSectorKey,
  ProductionBatch,
  ProductRouting,
  RoutingStage,
  SectorEmployee,
  SectorHeadcountMap,
  TeamVacationRecord,
} from '../../types/pcp';
import {
  canonicalizeSectorKey,
  getCalendarScopeLabel,
  getSectorDisplayName,
  isAbsenceActiveOnDate,
  isCollectiveVacationKind,
  isIndividualAbsenceKind,
  isSectorOpCompleted,
  SECTOR_LEADER_OPTIONS,
  TEAM_ABSENCE_SHORT_LABELS,
} from '../../types/pcp';
import {
  addDaysISO,
  buildCalendarWeightMap,
  computeBatchMetrics,
  computeFactoryDeadline,
  computeWorkdaysInRange,
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  formatInt,
  getActiveVacationsInRange,
  getDayEffectiveHours5x2,
  getISOWeekNumber,
  getItemMovementStatus,
  getMonthDateBounds,
  hasTapecariaInRouting,
  isBatchItemCompleted,
  isTotallyOutsourcedItem,
  normalizeProductRoutingKey,
  parseISODate,
  parseRoutingStages,
  todayISO,
  type ComputedBatchMetrics,
} from '../../utils/pcpEngine';

function normalizeEmployeeKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

type PeriodFilterMode = 'month' | 'week' | 'all';

interface SectorDashboardModuleProps {
  sector: OperationalSectorKey;
  onChangeSector?: (sector: OperationalSectorKey) => void;
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  specialDeadlines: BatchSpecialDeadline[];
  calendarExceptions: FactoryCalendarException[];
  teamVacations: TeamVacationRecord[];
  sectorEmployees?: SectorEmployee[];
  sectorHeadcounts?: SectorHeadcountMap;
  productRoutings: ProductRouting[];
  canManageCalendar: boolean;
  onOpenCalendarModal?: () => void;
  onOpenHeadcountModal?: () => void;
  loading: boolean;
}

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

interface DailyLogAttribution {
  dateISO: string;
  producedPieces: number;
  producedUps: number;
  scrapPieces: number;
  reworkPieces: number;
}

interface ProjectedSectorItem {
  item: BatchItem;
  batchCode: string;
  effectiveShipDate: string;
  shippingWeekMonday: string;
  productionWeekMonday: string;
  monthKey: string; // YYYY-MM
  monthLabel: string; // MM/YYYY
  programmedPieces: number;
  programmedUps: number;
  producedPieces: number;
  producedUps: number;
  scrapPieces: number;
  reworkPieces: number;
  dailyLogs: DailyLogAttribution[];
}

interface DailyChartDatum {
  dateISO: string;
  label: string;
  weekday: string;
  workdayWeight: number;
  dayInfoReason: string;
  producedPieces: number;
  producedUps: number;
  scrapPieces: number;
  reworkPieces: number;
}

interface BatchMatrixRow {
  rowKey: string;
  monthKey: string;
  monthLabel: string;
  batchCode: string;
  shippingWeekMonday: string;
  batchWeekLabel: string;
  produzir: number;
  produzido: number;
  dia: number;
  pct: number;
}

interface BatchMatrixMonthGroup {
  monthKey: string;
  monthLabel: string;
  rows: BatchMatrixRow[];
  subtotalProduzir: number;
  subtotalProduzido: number;
  subtotalDia: number;
  subtotalPct: number;
}

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function extractISODateFromTimestamp(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const dt = new Date(trimmed);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const d = String(dt.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return trimmed.slice(0, 10);
  }
  return '';
}

function monthKeyToLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  if (!y || !m) return monthKey;
  return `${m}/${y}`;
}

function DailyChartTooltip({
  active,
  payload,
  dailyAvgPieces,
}: {
  active?: boolean;
  payload?: Array<{ payload?: DailyChartDatum }>;
  dailyAvgPieces: number;
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) return null;
  const d = payload[0].payload;
  const totalOut = d.producedPieces + d.scrapPieces;
  const scrapPct = totalOut > 0 ? (d.scrapPieces / totalOut) * 100 : 0;
  const diffVsAvg = d.producedPieces - dailyAvgPieces;

  return (
    <div className="bg-white border border-slate-300 rounded-md shadow-md px-3 py-2.5 text-xs min-w-[215px]">
      <div className="flex items-center justify-between gap-3 pb-1.5 mb-1.5 border-b border-slate-100">
        <span className="font-mono font-semibold text-slate-900">
          {formatBRDate(d.dateISO)} ({d.weekday})
        </span>
        <span className="font-mono text-[11px] text-slate-500">
          {formatDecimal(d.workdayWeight, 1)} DU
        </span>
      </div>
      {d.workdayWeight < 1 && d.dayInfoReason && (
        <div className="text-[11px] text-amber-700 mb-1.5">{d.dayInfoReason}</div>
      )}
      <div className="space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-600">Produzido:</span>
          <span className="font-semibold text-emerald-700">
            {formatInt(d.producedPieces)} pçs · {formatDecimal(d.producedUps, 1)} UP
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-600">Refugo:</span>
          <span className={`font-semibold ${d.scrapPieces > 0 ? 'text-red-700' : 'text-slate-500'}`}>
            {formatInt(d.scrapPieces)} pçs ({formatDecimal(scrapPct, 1)}%)
          </span>
        </div>
        {d.reworkPieces > 0 && (
          <div className="flex items-center justify-between gap-4">
            <span className="font-sans text-slate-600">Retrabalho:</span>
            <span className="text-amber-700 font-medium">{formatInt(d.reworkPieces)} pçs</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-4 pt-1 mt-1 border-t border-slate-100">
          <span className="font-sans text-slate-500">vs. Média/Dia:</span>
          <span
            className={`font-medium ${
              diffVsAvg >= 0 ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {diffVsAvg >= 0 ? '+' : ''}
            {formatDecimal(diffVsAvg, 1)} pçs
          </span>
        </div>
      </div>
    </div>
  );
}

export function SectorDashboardModule({
  sector,
  onChangeSector,
  batches,
  batchItems,
  specialDeadlines,
  calendarExceptions,
  teamVacations,
  sectorEmployees = [],
  sectorHeadcounts = {},
  productRoutings,
  canManageCalendar,
  onOpenCalendarModal,
  onOpenHeadcountModal,
  loading,
}: SectorDashboardModuleProps) {
  const today = useMemo(() => todayISO(), []);
  const currentMonthKey = today.slice(0, 7);

  const [periodMode, setPeriodMode] = useState<PeriodFilterMode>('month');
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>('');
  const [selectedWeekMonday, setSelectedWeekMonday] = useState<string>('');
  const [refDateISO, setRefDateISO] = useState<string>(today);
  const [matrixSearch, setMatrixSearch] = useState<string>('');
  const [hideCompletedRows, setHideCompletedRows] = useState<boolean>(false);
  const [teamModalOpen, setTeamModalOpen] = useState<boolean>(false);
  const [teamSearch, setTeamSearch] = useState<string>('');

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

  // Project all active (non-cancelled) items routed through this sector
  const projectedItems = useMemo<ProjectedSectorItem[]>(() => {
    const deadlineByBatchPedido = new Map<string, BatchSpecialDeadline>();
    const deadlineByPedido = new Map<string, BatchSpecialDeadline>();
    for (const sd of specialDeadlines) {
      deadlineByBatchPedido.set(
        `${sd.batchCode.trim().toUpperCase()}__${sd.pedido.trim().toUpperCase()}`,
        sd,
      );
      deadlineByPedido.set(sd.pedido.trim().toUpperCase(), sd);
    }

    const list: ProjectedSectorItem[] = [];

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

      const isUsinagemSector = (canonicalizeSectorKey(sector) || sector) === 'usinagem';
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

      const deadlineInfo = computeFactoryDeadline(effectiveShipDate, weightMap);
      const shippingWeekMonday = deadlineInfo.shippingWeekMonday || effectiveShipDate;
      const productionWeekMonday = deadlineInfo.productionWeekMonday || shippingWeekMonday;
      const monthKey = effectiveShipDate.slice(0, 7);

      const programmedPieces = Math.max(0, Number(item.quantidade) || 0);
      const programmedUps = Math.max(0, Number(item.upTotal) || 0);
      const upPerPiece = programmedPieces > 0 ? programmedUps / programmedPieces : 0;

      const opState = item.sectorOperations?.[sector];
      const itemGloballyDone = isBatchItemCompleted(item, routingStages);
      const stageAllDone =
        matchingStages.length > 0 &&
        matchingStages.every((st) => (item.stageProgress?.[st.key] ?? 'pendente') === 'concluido');
      const opCompleted = isUsinagemSector
        ? opState
          ? isSectorOpCompleted(opState.status)
          : false
        : opState
          ? isSectorOpCompleted(opState.status)
          : itemGloballyDone || stageAllDone;

      const rawProduced = Number(opState?.producedQty) || 0;
      const producedPieces =
        rawProduced > 0 ? rawProduced : opCompleted ? programmedPieces : 0;
      const scrapPieces = Math.max(0, Number(opState?.scrapQty) || 0);
      const reworkPieces = Math.max(0, Number(opState?.reworkQty) || 0);
      const producedUps =
        programmedPieces > 0
          ? programmedUps * Math.min(1, producedPieces / programmedPieces)
          : 0;

      const dailyLogs: DailyLogAttribution[] = [];
      if (opState?.logs && opState.logs.length > 0) {
        for (const lg of opState.logs) {
          const dISO = extractISODateFromTimestamp(lg.at);
          if (!dISO) continue;
          const lgProd = Math.max(0, Number(lg.producedQty) || 0);
          const lgScrap = Math.max(0, Number(lg.scrapQty) || 0);
          const lgRework = Math.max(0, Number(lg.reworkQty) || 0);
          if (lgProd === 0 && lgScrap === 0 && lgRework === 0) continue;
          dailyLogs.push({
            dateISO: dISO,
            producedPieces: lgProd,
            producedUps: lgProd * upPerPiece,
            scrapPieces: lgScrap,
            reworkPieces: lgRework,
          });
        }
      } else if (producedPieces > 0 || scrapPieces > 0 || reworkPieces > 0) {
        const fallbackDate =
          extractISODateFromTimestamp(opState?.updatedAt) || productionWeekMonday;
        if (fallbackDate) {
          dailyLogs.push({
            dateISO: fallbackDate,
            producedPieces,
            producedUps,
            scrapPieces,
            reworkPieces,
          });
        }
      }

      list.push({
        item,
        batchCode: item.lote.trim().toUpperCase() || 'SEM LOTE',
        effectiveShipDate,
        shippingWeekMonday,
        productionWeekMonday,
        monthKey,
        monthLabel: monthKeyToLabel(monthKey),
        programmedPieces,
        programmedUps,
        producedPieces,
        producedUps,
        scrapPieces,
        reworkPieces,
        dailyLogs,
      });
    }

    return list;
  }, [batchItems, specialDeadlines, batchByCode, routingByProductKey, sector, weightMap]);

  // Available months & production weeks for filters
  const availableMonths = useMemo(() => {
    const set = new Set<string>([currentMonthKey]);
    for (const p of projectedItems) {
      if (p.monthKey) set.add(p.monthKey);
      if (p.productionWeekMonday) set.add(p.productionWeekMonday.slice(0, 7));
      for (const lg of p.dailyLogs) {
        set.add(lg.dateISO.slice(0, 7));
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [projectedItems, currentMonthKey]);

  const availableWeeks = useMemo(() => {
    const map = new Map<string, { mondayISO: string; fridayISO: string; isoWeek: number }>();
    for (const p of projectedItems) {
      const mon = p.productionWeekMonday;
      if (!mon || map.has(mon)) continue;
      map.set(mon, {
        mondayISO: mon,
        fridayISO: addDaysISO(mon, 4),
        isoWeek: getISOWeekNumber(mon),
      });
    }
    return Array.from(map.values()).sort((a, b) => a.mondayISO.localeCompare(b.mondayISO));
  }, [projectedItems]);

  // Resolve effective selected month / week safely
  const effectiveMonthKey = useMemo(() => {
    if (selectedMonthKey && availableMonths.includes(selectedMonthKey)) {
      return selectedMonthKey;
    }
    // Prefer current month if it has scheduled/produced items; otherwise pick closest active month
    const hasCurrentActivity = projectedItems.some(
      (p) =>
        p.monthKey === currentMonthKey ||
        p.productionWeekMonday.slice(0, 7) === currentMonthKey ||
        p.dailyLogs.some((lg) => lg.dateISO.slice(0, 7) === currentMonthKey),
    );
    if (hasCurrentActivity) return currentMonthKey;
    const itemMonths = Array.from(new Set(projectedItems.map((p) => p.monthKey))).sort();
    if (itemMonths.length > 0) {
      const upcoming = itemMonths.find((m) => m >= currentMonthKey);
      return upcoming ?? itemMonths[itemMonths.length - 1];
    }
    return currentMonthKey;
  }, [selectedMonthKey, availableMonths, projectedItems, currentMonthKey]);

  const effectiveWeekMonday = useMemo(() => {
    if (selectedWeekMonday && availableWeeks.some((w) => w.mondayISO === selectedWeekMonday)) {
      return selectedWeekMonday;
    }
    if (availableWeeks.length === 0) return '';
    const upcoming = availableWeeks.find((w) => w.fridayISO >= today);
    return upcoming ? upcoming.mondayISO : availableWeeks[availableWeeks.length - 1].mondayISO;
  }, [selectedWeekMonday, availableWeeks, today]);

  // Determine exact date bounds of the active period for calendar/workday/chart calculations
  const periodBounds = useMemo<{ startISO: string; endISO: string; label: string }>(() => {
    if (periodMode === 'month') {
      const [yStr, mStr] = effectiveMonthKey.split('-');
      const y = Number(yStr) || new Date().getFullYear();
      const mIdx = (Number(mStr) || 1) - 1;
      const bounds = getMonthDateBounds(y, mIdx);
      return {
        ...bounds,
        label: monthKeyToLabel(effectiveMonthKey),
      };
    }

    if (periodMode === 'week' && effectiveWeekMonday) {
      const fri = addDaysISO(effectiveWeekMonday, 4);
      const isoW = getISOWeekNumber(effectiveWeekMonday);
      return {
        startISO: effectiveWeekMonday,
        endISO: fri,
        label: `S${String(isoW).padStart(2, '0')} (${formatBRShortDate(effectiveWeekMonday)}–${formatBRShortDate(fri)})`,
      };
    }

    // All mode: span from earliest to latest relevant date (clamped to current month if empty)
    const dates: string[] = [];
    for (const p of projectedItems) {
      if (p.productionWeekMonday) dates.push(p.productionWeekMonday);
      if (p.effectiveShipDate) dates.push(p.effectiveShipDate);
      for (const lg of p.dailyLogs) dates.push(lg.dateISO);
    }
    if (dates.length === 0) {
      const [yStr, mStr] = currentMonthKey.split('-');
      const bounds = getMonthDateBounds(Number(yStr), Number(mStr) - 1);
      return { ...bounds, label: 'Período Completo' };
    }
    dates.sort();
    return {
      startISO: dates[0],
      endISO: dates[dates.length - 1],
      label: `${formatBRShortDate(dates[0])} a ${formatBRDate(dates[dates.length - 1])}`,
    };
  }, [periodMode, effectiveMonthKey, effectiveWeekMonday, projectedItems, currentMonthKey]);

  // Filter items belonging to the active period for KPIs & Batch Progress Matrix
  const periodItems = useMemo(() => {
    if (periodMode === 'all') return projectedItems;
    if (periodMode === 'week') {
      if (!effectiveWeekMonday) return projectedItems;
      return projectedItems.filter((p) => p.productionWeekMonday === effectiveWeekMonday);
    }
    return projectedItems.filter(
      (p) =>
        p.monthKey === effectiveMonthKey ||
        p.productionWeekMonday.slice(0, 7) === effectiveMonthKey ||
        p.dailyLogs.some((lg) => lg.dateISO.slice(0, 7) === effectiveMonthKey),
    );
  }, [projectedItems, periodMode, effectiveMonthKey, effectiveWeekMonday]);

  // Workdays summary for the selected period AND for the focused month (for "dias úteis restantes no mês")
  const periodWorkdaySummary = useMemo(
    () => computeWorkdaysInRange(periodBounds.startISO, periodBounds.endISO, weightMap, refDateISO, 42),
    [periodBounds, weightMap, refDateISO],
  );

  const focusedMonthKey =
    periodMode === 'month' ? effectiveMonthKey : refDateISO.slice(0, 7) || currentMonthKey;

  const focusedMonthWorkdays = useMemo(() => {
    const [yStr, mStr] = focusedMonthKey.split('-');
    const bounds = getMonthDateBounds(Number(yStr) || 2026, (Number(mStr) || 1) - 1);
    return {
      monthLabel: monthKeyToLabel(focusedMonthKey),
      ...computeWorkdaysInRange(bounds.startISO, bounds.endISO, weightMap, refDateISO, 42),
    };
  }, [focusedMonthKey, weightMap, refDateISO]);

  // Active vacations in the selected period
  const periodVacations = useMemo(
    () =>
      getActiveVacationsInRange(
        periodBounds.startISO,
        periodBounds.endISO,
        teamVacations,
        calendarExceptions,
        sector,
      ),
    [periodBounds, teamVacations, calendarExceptions, sector],
  );

  // Real-time workforce status (nominal roster + active vs absent headcount on refDateISO + preventive 15-day upcoming alert)
  const workforceStatus = useMemo(() => {
    const evalDate = refDateISO || today;
    const isRefToday = evalDate === today;

    const sectorCanon = canonicalizeSectorKey(sector) || sector;
    const isSameSector = (raw?: string | null): boolean => {
      if (!raw) return false;
      return raw === sector || (canonicalizeSectorKey(raw) || raw) === sectorCanon;
    };

    const sectorRoster = sectorEmployees
      .filter((emp) => isSameSector(emp.sector))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const roleByNormName = new Map<string, string>();
    for (const emp of sectorRoster) {
      const key = normalizeEmployeeKey(emp.name);
      if (key && emp.roleTitle.trim()) {
        roleByNormName.set(key, emp.roleTitle.trim());
      }
    }

    const totalHeadcount =
      sectorRoster.length > 0
        ? sectorRoster.length
        : Math.max(
            0,
            Math.round(
              Number(sectorHeadcounts?.[sector] ?? sectorHeadcounts?.[sectorCanon]) || 0,
            ),
          );

    const collectiveExToday = calendarExceptions.find(
      (ex) =>
        ex.type === 'ferias_coletivas' &&
        (!ex.scope || ex.scope === 'fabrica_geral' || isSameSector(ex.scope)) &&
        ex.date <= evalDate &&
        (ex.endDate || ex.date) >= evalDate,
    );
    const collectiveVacToday = teamVacations.find(
      (v) =>
        isCollectiveVacationKind(v.kind) &&
        (v.sector === 'fabrica_geral' || isSameSector(v.sector)) &&
        isAbsenceActiveOnDate(v, evalDate),
    );
    const collectiveStopToday = Boolean(collectiveExToday || collectiveVacToday);
    const collectiveStartISO =
      collectiveVacToday?.startDate || collectiveExToday?.date || evalDate;
    const collectiveEndISO =
      collectiveVacToday?.endDate ||
      (collectiveExToday ? collectiveExToday.endDate || collectiveExToday.date : '');
    const collectiveNotes =
      collectiveVacToday?.notes ||
      collectiveExToday?.notes ||
      collectiveVacToday?.employeeName ||
      collectiveExToday?.title ||
      '';

    const activeTodayMap = new Map<string, TeamVacationRecord>();
    for (const v of teamVacations) {
      if (
        isIndividualAbsenceKind(v.kind) &&
        isSameSector(v.sector) &&
        isAbsenceActiveOnDate(v, evalDate)
      ) {
        const key = normalizeEmployeeKey(v.employeeName) || v.id;
        if (!activeTodayMap.has(key)) activeTodayMap.set(key, v);
      }
    }
    const activeIndividualToday = Array.from(activeTodayMap.values()).map((v) => ({
      ...v,
      roleTitle: roleByNormName.get(normalizeEmployeeKey(v.employeeName)) ?? '',
    }));

    // Upcoming absences/vacations starting in the next 15 calendar days (used ONLY for the top card preventive alert)
    const tomorrowISO = addDaysISO(evalDate, 1);
    const horizonISO = addDaysISO(evalDate, 15);

    const upcomingIndividuals = teamVacations
      .filter(
        (v) =>
          isIndividualAbsenceKind(v.kind) &&
          isSameSector(v.sector) &&
          v.startDate >= tomorrowISO &&
          v.startDate <= horizonISO,
      )
      .sort((a, b) => a.startDate.localeCompare(b.startDate));

    // ALL future individual schedules (no day limit) sorted chronologically for the "Quadro da Equipe" modal
    const allFutureByNormName = new Map<string, TeamVacationRecord[]>();
    const allFutureIndividuals = teamVacations
      .filter(
        (v) =>
          isIndividualAbsenceKind(v.kind) &&
          isSameSector(v.sector) &&
          v.startDate > evalDate,
      )
      .sort((a, b) => {
        const cmpStart = a.startDate.localeCompare(b.startDate);
        if (cmpStart !== 0) return cmpStart;
        return (a.endDate || '9999-12-31').localeCompare(b.endDate || '9999-12-31');
      });

    for (const v of allFutureIndividuals) {
      const key = normalizeEmployeeKey(v.employeeName) || v.id;
      const list = allFutureByNormName.get(key) ?? [];
      list.push(v);
      allFutureByNormName.set(key, list);
    }

    const formatFutureScheduleEntry = (
      rec: TeamVacationRecord,
    ): { id: string; periodLine: string; notes: string; isFuture: boolean } => {
      const rangeText = !rec.endDate
        ? `desde ${formatBRDate(rec.startDate)} (Indeterminado)`
        : rec.endDate === rec.startDate
          ? formatBRDate(rec.startDate)
          : `${formatBRDate(rec.startDate)} a ${formatBRDate(rec.endDate)}`;

      const prefix =
        rec.kind === 'atestado'
          ? 'Atestado programado'
          : rec.kind === 'afastamento'
            ? 'Afastamento programado'
            : rec.kind === 'falta_justificada'
              ? 'Ocorrência programada'
              : 'Férias programadas';

      return {
        id: rec.id,
        periodLine: `${prefix}: ${rangeText}`,
        notes: rec.notes?.trim() ?? '',
        isFuture: true,
      };
    };

    const formatAbsenceStatus = (
      rec: TeamVacationRecord,
    ): {
      statusLabel: string;
      statusTone: 'vacation' | 'medical' | 'leave' | 'other';
      periodLabel: string;
    } => {
      const startShort = formatBRShortDate(rec.startDate);
      const endShort = rec.endDate ? formatBRShortDate(rec.endDate) : '';
      const periodLabel = rec.endDate
        ? rec.endDate === rec.startDate
          ? formatBRDate(rec.startDate)
          : `${formatBRDate(rec.startDate)} a ${formatBRDate(rec.endDate)}`
        : `Desde ${formatBRDate(rec.startDate)} (Indeterminado)`;

      if (rec.kind === 'atestado') {
        return {
          statusLabel: endShort
            ? `Atestado Médico (até ${endShort})`
            : 'Atestado Médico (Indeterminado)',
          statusTone: 'medical',
          periodLabel,
        };
      }
      if (rec.kind === 'afastamento') {
        return {
          statusLabel: endShort
            ? `Afastamento INSS / Licença (até ${endShort})`
            : 'Afastamento INSS / Licença (Indeterminado)',
          statusTone: 'leave',
          periodLabel,
        };
      }
      if (rec.kind === 'falta_justificada') {
        const rangeText =
          endShort && rec.endDate !== rec.startDate ? `${startShort} a ${endShort}` : startShort;
        return {
          statusLabel: `Falta / Ocorrência (${rangeText})`,
          statusTone: 'other',
          periodLabel,
        };
      }
      return {
        statusLabel: endShort
          ? `Férias (${startShort} a ${endShort})`
          : `Férias (desde ${startShort})`,
        statusTone: 'vacation',
        periodLabel,
      };
    };

    // Build detailed roster rows for "Consultar Equipe" modal (registered employees + any ad-hoc active absence record)
    const matchedVacKeys = new Set<string>();
    const rosterDetails: Array<{
      id: string;
      name: string;
      roleTitle: string;
      isAbsent: boolean;
      statusLabel: string;
      statusTone: 'active' | 'vacation' | 'medical' | 'leave' | 'other';
      scheduleEntries: Array<{
        id: string;
        periodLine: string;
        notes: string;
        isFuture: boolean;
      }>;
    }> = sectorRoster.map((emp) => {
      const normKey = normalizeEmployeeKey(emp.name);
      const activeVac = activeTodayMap.get(normKey);
      if (activeVac) matchedVacKeys.add(normKey);

      const futureEntries = (allFutureByNormName.get(normKey) ?? [])
        .filter((f) => f.id !== activeVac?.id)
        .map(formatFutureScheduleEntry);

      if (activeVac) {
        const formatted = formatAbsenceStatus(activeVac);
        return {
          id: emp.id,
          name: emp.name,
          roleTitle: emp.roleTitle.trim(),
          isAbsent: true,
          statusLabel: formatted.statusLabel,
          statusTone: formatted.statusTone,
          scheduleEntries: [
            {
              id: activeVac.id,
              periodLine: formatted.periodLabel,
              notes: activeVac.notes?.trim() ?? '',
              isFuture: false,
            },
            ...futureEntries,
          ],
        };
      }

      if (collectiveStopToday) {
        return {
          id: emp.id,
          name: emp.name,
          roleTitle: emp.roleTitle.trim(),
          isAbsent: true,
          statusLabel: collectiveEndISO
            ? `Férias Coletivas (até ${formatBRShortDate(collectiveEndISO)})`
            : 'Férias Coletivas',
          statusTone: 'vacation',
          scheduleEntries: [
            {
              id: `collective_${emp.id}`,
              periodLine: collectiveEndISO
                ? `${formatBRDate(collectiveStartISO)} a ${formatBRDate(collectiveEndISO)}`
                : formatBRDate(collectiveStartISO),
              notes: collectiveNotes,
              isFuture: false,
            },
            ...futureEntries,
          ],
        };
      }

      return {
        id: emp.id,
        name: emp.name,
        roleTitle: emp.roleTitle.trim(),
        isAbsent: false,
        statusLabel: 'Ativo',
        statusTone: 'active',
        scheduleEntries: futureEntries,
      };
    });

    for (const [normKey, vac] of activeTodayMap.entries()) {
      if (matchedVacKeys.has(normKey)) continue;
      const formatted = formatAbsenceStatus(vac);
      const futureEntries = (allFutureByNormName.get(normKey) ?? [])
        .filter((f) => f.id !== vac.id)
        .map(formatFutureScheduleEntry);
      rosterDetails.push({
        id: `vac_${vac.id}`,
        name: vac.employeeName,
        roleTitle: '',
        isAbsent: true,
        statusLabel: formatted.statusLabel,
        statusTone: formatted.statusTone,
        scheduleEntries: [
          {
            id: vac.id,
            periodLine: formatted.periodLabel,
            notes: vac.notes?.trim() ?? '',
            isFuture: false,
          },
          ...futureEntries,
        ],
      });
    }

    // Absent members first so leaders spot absences immediately, then alphabetical
    rosterDetails.sort((a, b) => {
      if (a.isAbsent !== b.isAbsent) return a.isAbsent ? -1 : 1;
      return a.name.localeCompare(b.name, 'pt-BR');
    });

    const absentNow = collectiveStopToday
      ? totalHeadcount > 0
        ? totalHeadcount
        : activeIndividualToday.length
      : activeIndividualToday.length;
    const activeNow = totalHeadcount > 0 ? Math.max(0, totalHeadcount - absentNow) : 0;

    const upcomingCollective: Array<{ startDate: string; endDate: string; label: string }> = [];
    for (const v of teamVacations) {
      if (
        isCollectiveVacationKind(v.kind) &&
        (v.sector === 'fabrica_geral' || isSameSector(v.sector)) &&
        v.startDate >= tomorrowISO &&
        v.startDate <= horizonISO
      ) {
        upcomingCollective.push({
          startDate: v.startDate,
          endDate: v.endDate,
          label: v.employeeName || `Férias ${getCalendarScopeLabel(v.sector)}`,
        });
      }
    }
    for (const ex of calendarExceptions) {
      if (
        ex.type === 'ferias_coletivas' &&
        (!ex.scope || ex.scope === 'fabrica_geral' || isSameSector(ex.scope)) &&
        ex.date >= tomorrowISO &&
        ex.date <= horizonISO
      ) {
        if (!upcomingCollective.some((c) => c.startDate === ex.date)) {
          upcomingCollective.push({
            startDate: ex.date,
            endDate: ex.endDate || ex.date,
            label: ex.title || 'Férias Coletivas',
          });
        }
      }
    }
    upcomingCollective.sort((a, b) => a.startDate.localeCompare(b.startDate));

    // Group upcoming individual absences by start date
    const byStartDate = new Map<string, TeamVacationRecord[]>();
    for (const v of upcomingIndividuals) {
      const list = byStartDate.get(v.startDate) ?? [];
      list.push(v);
      byStartDate.set(v.startDate, list);
    }
    const groupedUpcoming = Array.from(byStartDate.entries())
      .sort(([dA], [dB]) => dA.localeCompare(dB))
      .map(([startDate, records]) => ({ startDate, records }));

    let preventiveHeadline = '';
    let preventiveDetails = '';
    if (groupedUpcoming.length > 0) {
      const first = groupedUpcoming[0];
      const count = first.records.length;
      const allVacation = first.records.every((r) => r.kind === 'individual');
      const names = first.records
        .map((r) => {
          const role = roleByNormName.get(normalizeEmployeeKey(r.employeeName));
          const kindSuffix = r.kind !== 'individual' ? ` — ${TEAM_ABSENCE_SHORT_LABELS[r.kind]}` : '';
          return role
            ? `${r.employeeName} (${role}${kindSuffix})`
            : `${r.employeeName}${kindSuffix}`;
        })
        .join(', ');
      preventiveHeadline = allVacation
        ? `Próximas férias: ${count} ${
            count === 1 ? 'funcionário sai' : 'funcionários saem'
          } em ${formatBRDate(first.startDate)}`
        : `Próximas férias/ausências: ${count} ${
            count === 1 ? 'colaborador' : 'colaboradores'
          } em ${formatBRDate(first.startDate)}`;
      preventiveDetails = names;
      if (groupedUpcoming.length > 1) {
        const extraCount = upcomingIndividuals.length - count;
        preventiveDetails += ` (+${extraCount} saída${extraCount > 1 ? 's' : ''} nos próximos 15 dias)`;
      }
    } else if (upcomingCollective.length > 0) {
      const first = upcomingCollective[0];
      preventiveHeadline = `Próximas férias: ${first.label} inicia em ${formatBRDate(first.startDate)}`;
      preventiveDetails = first.endDate ? `Período até ${formatBRDate(first.endDate)}` : 'Prazo indeterminado';
    }

    return {
      evalDate,
      isRefToday,
      totalHeadcount,
      collectiveStopToday,
      activeIndividualToday,
      rosterDetails,
      absentNow,
      activeNow,
      hasUpcomingAlert: Boolean(preventiveHeadline),
      preventiveHeadline,
      preventiveDetails,
    };
  }, [sectorEmployees, sectorHeadcounts, sector, calendarExceptions, teamVacations, today, refDateISO]);

  const filteredTeamDetails = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return workforceStatus.rosterDetails;
    return workforceStatus.rosterDetails.filter((m) => {
      const schedulesText = m.scheduleEntries
        .map((e) => `${e.periodLine} ${e.notes}`)
        .join(' ');
      return `${m.name} ${m.roleTitle} ${m.statusLabel} ${schedulesText}`
        .toLowerCase()
        .includes(q);
    });
  }, [workforceStatus.rosterDetails, teamSearch]);

  // Aggregate daily production logs within periodBounds (across ALL projectedItems so production logged inside this period counts even if the batch ships next month)
  const dailyProductionMap = useMemo(() => {
    const map = new Map<
      string,
      { producedPieces: number; producedUps: number; scrapPieces: number; reworkPieces: number }
    >();
    for (const p of projectedItems) {
      for (const lg of p.dailyLogs) {
        if (lg.dateISO < periodBounds.startISO || lg.dateISO > periodBounds.endISO) continue;
        const curr = map.get(lg.dateISO) ?? {
          producedPieces: 0,
          producedUps: 0,
          scrapPieces: 0,
          reworkPieces: 0,
        };
        curr.producedPieces += lg.producedPieces;
        curr.producedUps += lg.producedUps;
        curr.scrapPieces += lg.scrapPieces;
        curr.reworkPieces += lg.reworkPieces;
        map.set(lg.dateISO, curr);
      }
    }
    return map;
  }, [projectedItems, periodBounds]);

  // Executive KPIs
  const kpis = useMemo(() => {
    let programmedPieces = 0;
    let realizedPieces = 0;
    let programmedUps = 0;
    let realizedUps = 0;
    let refDatePieces = 0;

    for (const p of periodItems) {
      programmedPieces += p.programmedPieces;
      realizedPieces += p.producedPieces;
      programmedUps += p.programmedUps;
      realizedUps += p.producedUps;
      for (const lg of p.dailyLogs) {
        if (lg.dateISO === refDateISO) {
          refDatePieces += lg.producedPieces;
        }
      }
    }

    // Period accumulated production, scrap, and rework from daily logs inside periodBounds
    let periodProducedPieces = 0;
    let periodProducedUps = 0;
    let periodScrapPieces = 0;
    let periodReworkPieces = 0;
    let workedDaysWithOutputWeight = 0;

    for (const [dateISO, agg] of dailyProductionMap.entries()) {
      periodProducedPieces += agg.producedPieces;
      periodProducedUps += agg.producedUps;
      periodScrapPieces += agg.scrapPieces;
      periodReworkPieces += agg.reworkPieces;
      if (agg.producedPieces > 0 || agg.scrapPieces > 0) {
        const w = getDayEffectiveHours5x2(dateISO, weightMap, 42).weight;
        workedDaysWithOutputWeight += w > 0 ? w : 1;
      }
    }

    // Effective worked business days denominator:
    // Use calendar business days elapsed in the period up to refDateISO (excluding weekends, holidays & vacations).
    // If refDateISO is before the period starts (future planning month) but logs exist, fall back to workedDaysWithOutputWeight.
    // If refDateISO is inside or after the period, use periodWorkdaySummary.workedDaysThroughRef (minimum 0).
    let effectiveWorkedDays = periodWorkdaySummary.workedDaysThroughRef;
    if (effectiveWorkedDays <= 0 && workedDaysWithOutputWeight > 0) {
      effectiveWorkedDays = workedDaysWithOutputWeight;
    }

    const dailyAvgPieces =
      effectiveWorkedDays > 0 ? periodProducedPieces / effectiveWorkedDays : 0;
    const dailyAvgUps = effectiveWorkedDays > 0 ? periodProducedUps / effectiveWorkedDays : 0;

    const piecePct = programmedPieces > 0 ? (realizedPieces / programmedPieces) * 100 : 0;
    const upPct = programmedUps > 0 ? (realizedUps / programmedUps) * 100 : 0;
    const totalProcessed = periodProducedPieces + periodScrapPieces;
    const scrapPct = totalProcessed > 0 ? (periodScrapPieces / totalProcessed) * 100 : 0;
    const qualityPct = totalProcessed > 0 ? (periodProducedPieces / totalProcessed) * 100 : 100;

    return {
      programmedPieces,
      realizedPieces,
      piecePct,
      programmedUps,
      realizedUps,
      upPct,
      refDatePieces,
      periodProducedPieces,
      periodProducedUps,
      periodScrapPieces,
      periodReworkPieces,
      scrapPct,
      qualityPct,
      effectiveWorkedDays: Math.round(effectiveWorkedDays * 10) / 10,
      dailyAvgPieces: Math.round(dailyAvgPieces * 10) / 10,
      dailyAvgUps: Math.round(dailyAvgUps * 10) / 10,
    };
  }, [periodItems, refDateISO, dailyProductionMap, periodWorkdaySummary, weightMap]);

  // Daily chart dataset (business days in period + any off-day that had production logs)
  const dailyChartData = useMemo<DailyChartDatum[]>(() => {
    const rows: DailyChartDatum[] = [];
    for (const day of periodWorkdaySummary.days) {
      const agg = dailyProductionMap.get(day.date);
      const hasActivity = Boolean(agg && (agg.producedPieces > 0 || agg.scrapPieces > 0));
      if (day.weight <= 0 && !hasActivity) continue;
      const dt = parseISODate(day.date);
      const dow = dt ? dt.getDay() : 1;
      rows.push({
        dateISO: day.date,
        label: formatBRShortDate(day.date),
        weekday: WEEKDAY_SHORT_PT[dow] ?? '',
        workdayWeight: day.weight,
        dayInfoReason: day.info.reason,
        producedPieces: agg?.producedPieces ?? 0,
        producedUps: Math.round((agg?.producedUps ?? 0) * 10) / 10,
        scrapPieces: agg?.scrapPieces ?? 0,
        reworkPieces: agg?.reworkPieces ?? 0,
      });
    }
    // Keep chart scannable if "Todos" spans many months
    return rows.length > 45 ? rows.slice(-45) : rows;
  }, [periodWorkdaySummary, dailyProductionMap]);

  // Batch Progress Matrix ("4 - Montagem Tampos" structure)
  const matrixGroups = useMemo<{
    groups: BatchMatrixMonthGroup[];
    grandProduzir: number;
    grandProduzido: number;
    grandDia: number;
    grandPct: number;
  }>(() => {
    const rowMap = new Map<string, BatchMatrixRow>();
    const q = matrixSearch.trim().toUpperCase();

    for (const p of periodItems) {
      const mKey = p.monthKey;
      const weekMon = p.shippingWeekMonday;
      const batchWeekLabel = `${p.batchCode} - ${formatBRShortDate(weekMon)}`;
      const rowKey = `${mKey}__${p.batchCode}__${weekMon}`;

      if (q) {
        const hay = `${p.monthLabel} ${batchWeekLabel} ${p.batchCode}`.toUpperCase();
        if (!hay.includes(q)) continue;
      }

      const dayQty = p.dailyLogs.reduce(
        (acc, lg) => (lg.dateISO === refDateISO ? acc + lg.producedPieces : acc),
        0,
      );

      const curr = rowMap.get(rowKey) ?? {
        rowKey,
        monthKey: mKey,
        monthLabel: p.monthLabel,
        batchCode: p.batchCode,
        shippingWeekMonday: weekMon,
        batchWeekLabel,
        produzir: 0,
        produzido: 0,
        dia: 0,
        pct: 0,
      };
      curr.produzir += p.programmedPieces;
      curr.produzido += p.producedPieces;
      curr.dia += dayQty;
      rowMap.set(rowKey, curr);
    }

    const byMonth = new Map<string, BatchMatrixRow[]>();
    for (const row of rowMap.values()) {
      row.pct = row.produzir > 0 ? Math.min(100, (row.produzido / row.produzir) * 100) : 0;
      if (hideCompletedRows && row.pct >= 99.95 && row.produzir > 0) continue;
      const list = byMonth.get(row.monthKey) ?? [];
      list.push(row);
      byMonth.set(row.monthKey, list);
    }

    const sortedMonthKeys = Array.from(byMonth.keys()).sort((a, b) => a.localeCompare(b));
    let grandProduzir = 0;
    let grandProduzido = 0;
    let grandDia = 0;

    const groups: BatchMatrixMonthGroup[] = sortedMonthKeys.map((mKey) => {
      const rows = (byMonth.get(mKey) ?? []).sort((a, b) => {
        const cmpBatch = a.batchCode.localeCompare(b.batchCode, 'pt-BR', { numeric: true });
        if (cmpBatch !== 0) return cmpBatch;
        return a.shippingWeekMonday.localeCompare(b.shippingWeekMonday);
      });
      const subtotalProduzir = rows.reduce((acc, r) => acc + r.produzir, 0);
      const subtotalProduzido = rows.reduce((acc, r) => acc + r.produzido, 0);
      const subtotalDia = rows.reduce((acc, r) => acc + r.dia, 0);
      const subtotalPct =
        subtotalProduzir > 0 ? Math.min(100, (subtotalProduzido / subtotalProduzir) * 100) : 0;

      grandProduzir += subtotalProduzir;
      grandProduzido += subtotalProduzido;
      grandDia += subtotalDia;

      return {
        monthKey: mKey,
        monthLabel: monthKeyToLabel(mKey),
        rows,
        subtotalProduzir,
        subtotalProduzido,
        subtotalDia,
        subtotalPct,
      };
    });

    const grandPct =
      grandProduzir > 0 ? Math.min(100, (grandProduzido / grandProduzir) * 100) : 0;

    return {
      groups,
      grandProduzir,
      grandProduzido,
      grandDia,
      grandPct,
    };
  }, [periodItems, refDateISO, matrixSearch, hideCompletedRows]);

  const sectorLabel = getSectorDisplayName(sector);

  return (
    <div className="space-y-4">
      {/* Header & Period Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold text-slate-900 tracking-tight">
              Dashboard — Setor {sectorLabel}
            </h1>
            {!canManageCalendar && (
              <span className="text-[11px] font-medium text-slate-500 border-l border-slate-200 pl-2">
                Somente leitura
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Acompanhamento de produção, refugo, média por dia útil (escala 5×2 · 42h/sem) e progresso por lote.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Optional Sector Selector (PCP / Gerência only) */}
          {onChangeSector && (
            <div className="flex items-center gap-1.5">
              <Factory className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={sector}
                onChange={(e) => onChangeSector(e.target.value as OperationalSectorKey)}
                aria-label="Selecionar setor produtivo"
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
              >
                {SECTOR_LEADER_OPTIONS.map((opt) => (
                  <option key={opt.sector} value={opt.sector}>
                    Setor: {opt.label}
                  </option>
                ))}
                {!SECTOR_LEADER_OPTIONS.some((o) => o.sector === sector) && (
                  <option value={sector}>Setor: {sectorLabel}</option>
                )}
              </select>
            </div>
          )}

          {/* Period Mode Segmented Control */}
          <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200">
            {(
              [
                { key: 'month', label: 'Mês' },
                { key: 'week', label: 'Semana' },
                { key: 'all', label: 'Todos' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setPeriodMode(opt.key)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                  periodMode === opt.key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Month or Week Picker */}
          {periodMode === 'month' && (
            <select
              value={effectiveMonthKey}
              onChange={(e) => setSelectedMonthKey(e.target.value)}
              aria-label="Selecionar mês de análise"
              className="px-2.5 py-1.5 text-xs font-mono font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
            >
              {availableMonths.map((mk) => (
                <option key={mk} value={mk}>
                  {monthKeyToLabel(mk)}
                </option>
              ))}
            </select>
          )}

          {periodMode === 'week' && (
            <select
              value={effectiveWeekMonday}
              onChange={(e) => setSelectedWeekMonday(e.target.value)}
              aria-label="Selecionar semana de produção"
              className="px-2.5 py-1.5 text-xs font-mono font-medium bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
            >
              {availableWeeks.length === 0 ? (
                <option value="">Sem semanas programadas</option>
              ) : (
                availableWeeks.map((wk) => (
                  <option key={wk.mondayISO} value={wk.mondayISO}>
                    S{String(wk.isoWeek).padStart(2, '0')} · {formatBRShortDate(wk.mondayISO)}–
                    {formatBRShortDate(wk.fridayISO)}
                  </option>
                ))
              )}
            </select>
          )}

          {/* Reference Date ("Dia" column) */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-md px-2 py-1">
            <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap">
              Data Ref.:
            </span>
            <input
              type="date"
              value={refDateISO}
              onChange={(e) => setRefDateISO(e.target.value || today)}
              aria-label="Data de referência para coluna Dia"
              className="text-xs font-mono text-slate-900 bg-transparent focus:outline-none"
            />
            {refDateISO !== today && (
              <button
                type="button"
                onClick={() => setRefDateISO(today)}
                className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer pl-1"
              >
                Hoje
              </button>
            )}
          </div>

          {/* Calendar & Vacations button (Full CRUD for PCP, Read-Only for Leaders/Management) */}
          {onOpenCalendarModal && (
            <button
              type="button"
              onClick={onOpenCalendarModal}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                canManageCalendar
                  ? 'text-white bg-blue-700 hover:bg-blue-800'
                  : 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-50'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              {canManageCalendar ? 'Calendário & Férias' : 'Ver Calendário & Férias'}
            </button>
          )}
        </div>
      </div>

      {/* Compact Single-Strip Executive Card: Mão de Obra Ativa & Alerta Preventivo (15 dias) */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              workforceStatus.collectiveStopToday || workforceStatus.absentNow > 0
                ? 'bg-amber-50 border border-amber-200 text-amber-700'
                : 'bg-blue-50 border border-blue-200 text-blue-700'
            }`}
          >
            <Users className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Mão de Obra Ativa — {sectorLabel}
              </span>
              {canManageCalendar && (onOpenHeadcountModal || onOpenCalendarModal) && (
                <button
                  type="button"
                  onClick={onOpenHeadcountModal ?? onOpenCalendarModal}
                  className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                >
                  {workforceStatus.totalHeadcount > 0 ? 'Ajustar quadro' : 'Cadastrar quadro'}
                </button>
              )}
            </div>

            {workforceStatus.totalHeadcount > 0 ? (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="font-mono tabular-nums text-xl font-bold text-slate-900 leading-none">
                  {workforceStatus.activeNow} / {workforceStatus.totalHeadcount} ativos
                </span>
                <span
                  className={`text-xs font-medium ${
                    workforceStatus.absentNow > 0 ? 'text-amber-800' : 'text-emerald-700'
                  }`}
                >
                  ·{' '}
                  {workforceStatus.collectiveStopToday
                    ? workforceStatus.isRefToday
                      ? 'Setor em férias coletivas hoje'
                      : `Setor em férias coletivas em ${formatBRShortDate(workforceStatus.evalDate)}`
                    : workforceStatus.absentNow > 0
                      ? `${workforceStatus.absentNow} ${
                          workforceStatus.absentNow === 1 ? 'ausente' : 'ausentes'
                        } ${
                          workforceStatus.isRefToday
                            ? 'hoje'
                            : `em ${formatBRShortDate(workforceStatus.evalDate)}`
                        }`
                      : `0 afastados/férias ${
                          workforceStatus.isRefToday
                            ? 'hoje'
                            : `em ${formatBRShortDate(workforceStatus.evalDate)}`
                        } · equipe completa`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTeamSearch('');
                    setTeamModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Users className="w-3.5 h-3.5 text-slate-500" />
                  Consultar Equipe
                </button>
              </div>
            ) : (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="text-sm font-semibold text-slate-700">
                  Quadro total ainda não informado pelo PCP
                </span>
                {workforceStatus.absentNow > 0 && (
                  <span className="text-xs font-semibold text-amber-800">
                    · {workforceStatus.absentNow}{' '}
                    {workforceStatus.absentNow === 1 ? 'ausente' : 'ausentes'}{' '}
                    {workforceStatus.isRefToday
                      ? 'hoje'
                      : `em ${formatBRShortDate(workforceStatus.evalDate)}`}
                  </span>
                )}
                {workforceStatus.rosterDetails.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setTeamSearch('');
                      setTeamModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Users className="w-3.5 h-3.5 text-slate-500" />
                    Consultar Equipe
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Preventive 15-Day Upcoming Vacations / Leaves Alert */}
        {workforceStatus.hasUpcomingAlert ? (
          <div className="px-3.5 py-2 bg-amber-50 border border-amber-300 border-l-4 border-l-amber-600 rounded-md flex items-start gap-2.5 lg:max-w-md shrink-0">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-amber-950 leading-snug">
                {workforceStatus.preventiveHeadline}
              </div>
              {workforceStatus.preventiveDetails && (
                <div className="text-[11px] text-amber-900 mt-0.5 leading-snug">
                  {workforceStatus.preventiveDetails}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 shrink-0">
            Sem novas saídas previstas nos próximos 15 dias.
          </div>
        )}
      </div>

      {/* 4 Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* KPI 1: Peças */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Programado × Realizado (Peças)
            </span>
            <span className="text-xs font-mono tabular-nums font-semibold text-emerald-700">
              {formatDecimal(kpis.piecePct, 1)}%
            </span>
          </div>
          <div className="font-mono tabular-nums">
            <span className="text-xl font-bold text-slate-900">
              {formatInt(kpis.realizedPieces)}
            </span>
            <span className="text-xs text-slate-400 mx-1">/</span>
            <span className="text-sm font-medium text-slate-600">
              {formatInt(kpis.programmedPieces)} pçs
            </span>
          </div>
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, kpis.piecePct))}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
            <span>Saldo: {formatInt(Math.max(0, kpis.programmedPieces - kpis.realizedPieces))} pçs</span>
            <span>
              Dia {formatBRShortDate(refDateISO)}: {formatInt(kpis.refDatePieces)}
            </span>
          </div>
        </div>

        {/* KPI 2: UPs */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Programado × Realizado (UPs)
            </span>
            <span className="text-xs font-mono tabular-nums font-semibold text-blue-700">
              {formatDecimal(kpis.upPct, 1)}%
            </span>
          </div>
          <div className="font-mono tabular-nums">
            <span className="text-xl font-bold text-slate-900">
              {formatDecimal(kpis.realizedUps, 1)}
            </span>
            <span className="text-xs text-slate-400 mx-1">/</span>
            <span className="text-sm font-medium text-slate-600">
              {formatDecimal(kpis.programmedUps, 1)} UPs
            </span>
          </div>
          <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{ width: `${Math.min(100, Math.max(0, kpis.upPct))}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums">
            <span>
              Saldo: {formatDecimal(Math.max(0, kpis.programmedUps - kpis.realizedUps), 1)} UPs
            </span>
            <span>{formatInt(periodItems.length)} itens</span>
          </div>
        </div>

        {/* KPI 3: Produção Acumulada & Refugo */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Produção Acumulada &amp; Refugo
            </span>
            <span
              className={`text-xs font-mono tabular-nums font-semibold ${
                kpis.scrapPct > 2
                  ? 'text-red-700'
                  : kpis.scrapPct > 0
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              Refugo {formatDecimal(kpis.scrapPct, 2)}%
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <div>
              <span className="text-xl font-bold text-slate-900">
                {formatInt(kpis.periodProducedPieces)}
              </span>
              <span className="text-xs text-slate-500 ml-1">pçs</span>
            </div>
            <div className="text-xs font-semibold text-red-700">
              {formatInt(kpis.periodScrapPieces)} ref.
            </div>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono tabular-nums pt-1 border-t border-slate-100">
            <span>Retrabalho: {formatInt(kpis.periodReworkPieces)} pçs</span>
            <span>Qualidade: {formatDecimal(kpis.qualityPct, 1)}%</span>
          </div>
        </div>

        {/* KPI 4: Média Diária Realizada (Dias Úteis Reais) */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Média Diária Realizada
            </span>
            <TrendingUp className="w-3.5 h-3.5 text-slate-400" />
          </div>
          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <div>
              <span className="text-xl font-bold text-slate-900">
                {formatDecimal(kpis.dailyAvgPieces, 1)}
              </span>
              <span className="text-xs text-slate-500 ml-1">pçs/dia</span>
            </div>
            <div className="text-xs font-semibold text-blue-700">
              {formatDecimal(kpis.dailyAvgUps, 1)} UPs/dia
            </div>
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums pt-1 border-t border-slate-100">
            Base: {formatDecimal(kpis.effectiveWorkedDays, 1)} dias úteis trabalhados ({periodBounds.label})
          </div>
        </div>
      </div>

      {/* Calendar & Team Vacations Status Strip */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <div className="flex items-center gap-1.5">
            <CalendarDays className="w-3.5 h-3.5 text-blue-700 shrink-0" />
            <span className="text-slate-600">
              Dias úteis restantes em{' '}
              <span className="font-mono font-semibold text-slate-800">
                {focusedMonthWorkdays.monthLabel}
              </span>
              :
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              {formatDecimal(focusedMonthWorkdays.remainingWorkdays, 1)} DU
            </span>
            <span className="text-slate-400 font-mono tabular-nums">
              ({formatDecimal(focusedMonthWorkdays.remainingHours, 1)}h de{' '}
              {formatDecimal(focusedMonthWorkdays.totalWorkdays, 1)} DU no mês)
            </span>
          </div>

          <div className="flex items-center gap-1.5 border-l border-slate-200 pl-4">
            {periodVacations.individualCount > 0 ? (
              <>
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span
                  className="font-medium text-amber-900"
                  title={periodVacations.overlapping
                    .map(
                      (v) =>
                        `${v.employeeName} (${getCalendarScopeLabel(v.sector)} · ${formatBRShortDate(v.startDate)}–${v.endDate ? formatBRShortDate(v.endDate) : 'Indet.'})`,
                    )
                    .join(' | ')}
                >
                  Capacidade reduzida: {periodVacations.reducedCapacityHeadline}
                </span>
              </>
            ) : (
              <>
                <Users className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span className="text-slate-600">Férias/Afast. no período:</span>
                {periodVacations.totalCount === 0 ? (
                  <span className="font-medium text-emerald-700">Equipe completa (0 registros)</span>
                ) : (
                  <span
                    className="font-medium text-amber-800"
                    title={periodVacations.overlapping
                      .map(
                        (v) =>
                          `${v.employeeName} (${getCalendarScopeLabel(v.sector)} · ${formatBRShortDate(v.startDate)}–${v.endDate ? formatBRShortDate(v.endDate) : 'Indet.'})`,
                      )
                      .join(' | ')}
                  >
                    <span className="font-mono tabular-nums font-semibold">
                      {periodVacations.totalCount}
                    </span>{' '}
                    {periodVacations.totalCount === 1 ? 'parada' : 'paradas'} (
                    {periodVacations.overlapping
                      .slice(0, 2)
                      .map(
                        (v) =>
                          `${v.employeeName} ${formatBRShortDate(v.startDate)}–${v.endDate ? formatBRShortDate(v.endDate) : 'Indet.'}`,
                      )
                      .join(', ')}
                    {periodVacations.overlapping.length > 2
                      ? ` +${periodVacations.overlapping.length - 2}`
                      : ''}
                    )
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
          {periodWorkdaySummary.holidaysAndStops.length > 0 ? (
            <span
              title={periodWorkdaySummary.holidaysAndStops
                .map((h) => `${formatBRShortDate(h.date)}: ${h.reason}`)
                .join(' | ')}
            >
              {periodWorkdaySummary.holidaysAndStops.length} dia(s) com feriado/ponte/férias no período
            </span>
          ) : (
            <span>Sem feriados/pontes no período</span>
          )}
        </div>
      </div>

      {/* Daily Combo Chart: Produção por Dia + Refugo + Média/Dia */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-100">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Produção por Dia + Refugo + Média Diária ({periodBounds.label})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Apontamento diário de peças boas e refugadas no setor {sectorLabel}, comparadas à média diária sobre dias úteis reais.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
            <span className="text-emerald-700 font-semibold">
              Produzido: {formatInt(kpis.periodProducedPieces)} pçs
            </span>
            <span className="text-red-700 font-semibold">
              Refugo: {formatInt(kpis.periodScrapPieces)} pçs
            </span>
            <span className="text-slate-800 font-semibold">
              Média: {formatDecimal(kpis.dailyAvgPieces, 1)} pçs/d
            </span>
          </div>
        </div>

        {loading ? (
          <div className="h-72 mt-4 bg-slate-50 rounded animate-pulse" />
        ) : dailyChartData.length === 0 ? (
          <div className="h-60 flex flex-col items-center justify-center text-center text-xs text-slate-500">
            <p className="font-medium text-slate-700">
              Nenhum dia útil ou apontamento encontrado neste período.
            </p>
            <p className="mt-1">
              Selecione outro mês/semana ou registre apontamentos na aba Setor {sectorLabel}.
            </p>
          </div>
        ) : (
          <div className="h-72 mt-4">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={dailyChartData}
                margin={{ top: 14, right: 20, left: 0, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#475569', fontFamily: 'IBM Plex Mono' }}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#475569', fontFamily: 'IBM Plex Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  content={<DailyChartTooltip dailyAvgPieces={kpis.dailyAvgPieces} />}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                <Bar
                  dataKey="producedPieces"
                  name="Produzido (pçs)"
                  fill="#16a34a"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={28}
                />
                <Bar
                  dataKey="scrapPieces"
                  name="Refugo (pçs)"
                  fill="#dc2626"
                  radius={[3, 3, 0, 0]}
                  maxBarSize={28}
                />
                {kpis.dailyAvgPieces > 0 && (
                  <ReferenceLine
                    y={kpis.dailyAvgPieces}
                    stroke="#0f172a"
                    strokeWidth={1.75}
                    strokeDasharray="5 4"
                    label={{
                      value: `Média ${formatDecimal(kpis.dailyAvgPieces, 1)}/d`,
                      position: 'insideTopRight',
                      fill: '#0f172a',
                      fontSize: 11,
                      fontFamily: 'IBM Plex Mono',
                    }}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Matriz de Andamento dos Lotes (inspirada na planilha "4 - Montagem Tampos") */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Matriz de Andamento dos Lotes — {sectorLabel}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Agrupamento por Mês/Ano e Lote - Semana com total programado, produzido acumulado e produção no dia{' '}
              <span className="font-mono font-medium text-slate-700">{formatBRDate(refDateISO)}</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={matrixSearch}
                onChange={(e) => setMatrixSearch(e.target.value)}
                placeholder="Filtrar lote ou mês..."
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 w-44"
              />
            </div>

            <button
              type="button"
              onClick={() => setHideCompletedRows((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                hideCompletedRows
                  ? 'bg-blue-50 border-blue-200 text-blue-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              {hideCompletedRows ? 'Exibindo pendentes' : 'Ocultar 100%'}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-5 space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-9 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : matrixGroups.groups.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Nenhum lote encontrado para o setor {sectorLabel} com os filtros selecionados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4 whitespace-nowrap w-28">Mês/Ano</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Lote - Semana</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap w-28">Produzir</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap w-28">Produzido</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap w-24">
                    Dia ({formatBRShortDate(refDateISO)})
                  </th>
                  <th className="py-2.5 px-4 whitespace-nowrap w-48">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {matrixGroups.groups.map((grp) => (
                  <React.Fragment key={grp.monthKey}>
                    {grp.rows.map((row, idx) => (
                      <tr key={row.rowKey} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2 px-4 font-mono tabular-nums font-semibold text-slate-700 whitespace-nowrap">
                          {idx === 0 ? grp.monthLabel : ''}
                        </td>
                        <td className="py-2 px-4 font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                          {row.batchWeekLabel}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700">
                          {formatInt(row.produzir)}
                        </td>
                        <td className="py-2 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatInt(row.produzido)}
                        </td>
                        <td
                          className={`py-2 px-4 text-right font-mono tabular-nums ${
                            row.dia > 0 ? 'font-semibold text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {row.dia > 0 ? formatInt(row.dia) : '—'}
                        </td>
                        <td className="py-2 px-4">
                          <div className="flex items-center gap-2.5">
                            <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden min-w-[76px]">
                              <div
                                className="h-full bg-emerald-500 transition-all"
                                style={{ width: `${Math.min(100, Math.max(0, row.pct))}%` }}
                              />
                            </div>
                            <span className="font-mono tabular-nums font-semibold text-slate-800 w-11 text-right">
                              {formatDecimal(row.pct, 0)}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}

                    {/* Subtotal por Mês/Ano */}
                    <tr className="bg-slate-50/90 border-t border-slate-200 font-semibold">
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        Subtotal
                      </td>
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {grp.monthLabel} ({grp.rows.length}{' '}
                        {grp.rows.length === 1 ? 'lote' : 'lotes'})
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-900">
                        {formatInt(grp.subtotalProduzir)}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-900">
                        {formatInt(grp.subtotalProduzido)}
                      </td>
                      <td
                        className={`py-2 px-4 text-right font-mono tabular-nums ${
                          grp.subtotalDia > 0 ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {grp.subtotalDia > 0 ? formatInt(grp.subtotalDia) : '—'}
                      </td>
                      <td className="py-2 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="flex-1 h-2 bg-slate-200/80 rounded-full overflow-hidden min-w-[76px]">
                            <div
                              className="h-full bg-emerald-600 transition-all"
                              style={{
                                width: `${Math.min(100, Math.max(0, grp.subtotalPct))}%`,
                              }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-slate-900 w-11 text-right">
                            {formatDecimal(grp.subtotalPct, 0)}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-900 text-white font-semibold">
                  <td className="py-2.5 px-4 whitespace-nowrap">Total Geral</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-300 whitespace-nowrap">
                    {matrixGroups.groups.reduce((acc, g) => acc + g.rows.length, 0)} lote(s)
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {formatInt(matrixGroups.grandProduzir)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {formatInt(matrixGroups.grandProduzido)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-emerald-300">
                    {matrixGroups.grandDia > 0 ? formatInt(matrixGroups.grandDia) : '—'}
                  </td>
                  <td className="py-2.5 px-4">
                    <div className="flex items-center gap-2.5">
                      <div className="flex-1 h-2 bg-slate-700 rounded-full overflow-hidden min-w-[76px]">
                        <div
                          className="h-full bg-emerald-400 transition-all"
                          style={{
                            width: `${Math.min(100, Math.max(0, matrixGroups.grandPct))}%`,
                          }}
                        />
                      </div>
                      <span className="font-mono tabular-nums w-11 text-right">
                        {formatDecimal(matrixGroups.grandPct, 0)}%
                      </span>
                    </div>
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Modal Read-Only: Consultar Equipe & Ocorrências do Setor */}
      {teamModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
          onClick={() => setTeamModalOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-900">
                    Quadro da Equipe — Setor {sectorLabel}
                  </h2>
                  <span className="text-[11px] font-medium text-slate-500 border-l border-slate-200 pl-2">
                    Ref.: {formatBRDate(workforceStatus.evalDate)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Situação atual de presença, férias, atestados e afastamentos cadastrados pelo PCP.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTeamModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                aria-label="Fechar consulta de equipe"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Summary & Search Bar */}
            <div className="px-5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono tabular-nums">
                <span className="text-emerald-700 font-semibold">
                  Ativos: {workforceStatus.activeNow}
                </span>
                <span
                  className={
                    workforceStatus.absentNow > 0
                      ? 'text-amber-800 font-semibold'
                      : 'text-slate-500'
                  }
                >
                  Ausentes / Férias: {workforceStatus.absentNow}
                </span>
                <span className="text-slate-700 font-semibold">
                  Quadro Total: {workforceStatus.totalHeadcount}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={teamSearch}
                    onChange={(e) => setTeamSearch(e.target.value)}
                    placeholder="Buscar funcionário ou situação..."
                    className="pl-8 pr-3 py-1 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 w-52"
                  />
                </div>
                {canManageCalendar && onOpenCalendarModal && (
                  <button
                    type="button"
                    onClick={() => {
                      setTeamModalOpen(false);
                      onOpenCalendarModal();
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <CalendarDays className="w-3.5 h-3.5" />
                    Registrar Ocorrência (PCP)
                  </button>
                )}
              </div>
            </div>

            {/* 4-Column Roster Table */}
            <div className="overflow-y-auto flex-1">
              {filteredTeamDetails.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {workforceStatus.rosterDetails.length === 0
                    ? `Nenhum funcionário cadastrado nominalmente no setor ${sectorLabel}.`
                    : 'Nenhum colaborador encontrado para o filtro digitado.'}
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-2.5 px-4">Nome do Funcionário</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Função</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Situação / Ocorrência Atual</th>
                      <th className="py-2.5 px-4">Observação / Período</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredTeamDetails.map((member) => {
                      const statusClass =
                        member.statusTone === 'active'
                          ? 'text-emerald-700 font-medium'
                          : member.statusTone === 'medical' || member.statusTone === 'leave'
                            ? 'text-rose-700 font-semibold'
                            : member.statusTone === 'other'
                              ? 'text-orange-700 font-semibold'
                              : 'text-amber-800 font-semibold';

                      const dotClass =
                        member.statusTone === 'active'
                          ? 'bg-emerald-500'
                          : member.statusTone === 'medical' || member.statusTone === 'leave'
                            ? 'bg-rose-500'
                            : member.statusTone === 'other'
                              ? 'bg-orange-500'
                              : 'bg-amber-500';

                      return (
                        <tr
                          key={member.id}
                          className={
                            member.isAbsent
                              ? 'bg-amber-50/30 hover:bg-amber-50/60'
                              : 'hover:bg-slate-50/70'
                          }
                        >
                          <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                            {member.name}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {member.roleTitle || <span className="text-slate-400">—</span>}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span className={`inline-flex items-center gap-1.5 ${statusClass}`}>
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`}
                                aria-hidden="true"
                              />
                              {member.statusLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 align-top">
                            {member.scheduleEntries.length > 0 ? (
                              <div className="space-y-1.5">
                                {member.scheduleEntries.map((entry, idx) => (
                                  <div
                                    key={`${entry.id}_${idx}`}
                                    className={
                                      idx > 0 ? 'pt-1.5 border-t border-slate-100 space-y-0.5' : 'space-y-0.5'
                                    }
                                  >
                                    <div
                                      className={`text-[11px] leading-snug ${
                                        entry.isFuture
                                          ? 'text-slate-700 font-medium'
                                          : 'font-mono text-slate-800 font-medium'
                                      }`}
                                    >
                                      {entry.periodLine}
                                    </div>
                                    {entry.notes && (
                                      <div className="text-[11px] text-slate-500 leading-snug">
                                        {entry.notes}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
              <span>
                Visualização restrita ao setor {sectorLabel}. Alterações de quadro e afastamentos são exclusivas do PCP.
              </span>
              <button
                type="button"
                onClick={() => setTeamModalOpen(false)}
                className="px-3 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
