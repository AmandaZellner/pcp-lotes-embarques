import type {
  BatchCategory,
  BatchItem,
  CalendarScope,
  FabricationType,
  FactoryCalendarException,
  ProductionBatch,
  ProductionSector,
  ProductLine,
  RoutingStage,
  RoutingStepCode,
  ShippingDay,
  SpecialStatus,
  StageStatus,
  TeamVacationRecord,
} from '../types/pcp';
import {
  doesAbsenceOverlapRange,
  getCalendarScopeLabel,
  isCollectiveVacationKind,
  isIndividualAbsenceKind,
  PRODUCTION_SECTOR_LABELS,
  sanitizeDocId,
} from '../types/pcp';

// ---------------------------------------------------------------------------
// Timezone-safe ISO Date Utilities (local noon anchor prevents DST/UTC drift)
// ---------------------------------------------------------------------------
export function parseISODate(iso: string): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function formatISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatBRDate(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

export function formatBRShortDate(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '—';
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

export function addDaysISO(iso: string, days: number): string {
  const dt = parseISODate(iso);
  if (!dt) return '';
  dt.setDate(dt.getDate() + days);
  return formatISODate(dt);
}

export function diffCalendarDays(startISO: string, endISO: string): number {
  const a = parseISODate(startISO);
  const b = parseISODate(endISO);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function getMondayOfWeek(iso: string): string {
  const dt = parseISODate(iso);
  if (!dt) return '';
  const day = dt.getDay(); // 0=Sun, 1=Mon...6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  dt.setDate(dt.getDate() + diff);
  return formatISODate(dt);
}

export function getFridayOfWeek(iso: string): string {
  const mon = getMondayOfWeek(iso);
  return mon ? addDaysISO(mon, 4) : '';
}

export function getISOWeekNumber(iso: string): number {
  const dt = parseISODate(iso);
  if (!dt) return 0;
  const target = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export function todayISO(): string {
  return formatISODate(new Date());
}

// ---------------------------------------------------------------------------
// Factory Calendar Workday Weight Engine
// ---------------------------------------------------------------------------
export interface CalendarWeightInfo {
  weight: number; // 0 | 0.5 | 1
  reason: string;
  type: FactoryCalendarException['type'] | 'normal' | 'fim_de_semana';
}

export const OFFICIAL_MAFRA_VACATION = {
  id: 'ferias_coletivas_mafra_2026_2027',
  date: '2026-12-18',
  endDate: '2027-01-10',
  returnDate: '2027-01-11',
  title: 'Férias Coletivas Mafra-SC (18/12/2026 a 10/01/2027)',
  notes: 'Parada fabril coletiva Mafra-SC (18/12/2026 a 10/01/2027) · Retorno das atividades em 11/01/2027.',
} as const;

export interface CalendarWeightMapOptions {
  sector?: CalendarScope;
  teamVacations?: TeamVacationRecord[];
}

export function buildCalendarWeightMap(
  exceptions: FactoryCalendarException[],
  options?: CalendarWeightMapOptions,
): Map<string, CalendarWeightInfo> {
  const map = new Map<string, CalendarWeightInfo>();
  const targetSector = options?.sector;

  // Built-in floor for official Mafra-SC collective vacation (18/12/2026 to 10/01/2027; return 11/01/2027)
  // so deadline calculations immediately skip vacation days even before Firestore seeding completes.
  {
    let cursor: string = OFFICIAL_MAFRA_VACATION.date;
    let guard = 0;
    while (cursor && cursor <= OFFICIAL_MAFRA_VACATION.endDate && guard < 120) {
      map.set(cursor, {
        weight: 0,
        reason: OFFICIAL_MAFRA_VACATION.title,
        type: 'ferias_coletivas',
      });
      cursor = addDaysISO(cursor, 1);
      guard++;
    }
  }

  for (const ex of exceptions) {
    if (!parseISODate(ex.date)) continue;

    // Respect sector scoping: global ('fabrica_geral' or omitted) applies everywhere;
    // sector-specific exceptions only apply when computing for that sector.
    const scope: CalendarScope = ex.scope || 'fabrica_geral';
    if (scope !== 'fabrica_geral' && scope !== targetSector) continue;

    if (ex.type === 'ferias_coletivas') {
      const endISO = ex.endDate && parseISODate(ex.endDate) && ex.endDate >= ex.date ? ex.endDate : ex.date;
      let cursor = ex.date;
      let guard = 0;
      while (cursor && cursor <= endISO && guard < 120) {
        map.set(cursor, {
          weight: 0,
          reason: ex.title,
          type: 'ferias_coletivas',
        });
        cursor = addDaysISO(cursor, 1);
        guard++;
      }
    } else if (ex.type === 'troca_feriado') {
      // Original holiday date gets workdayWeight (usually 1 = worked), swapped date gets opposite (0 = off)
      map.set(ex.date, {
        weight: ex.workdayWeight,
        reason: `${ex.title}${ex.swappedWithDate ? ` (trocado c/ ${formatBRShortDate(ex.swappedWithDate)})` : ''}`,
        type: 'troca_feriado',
      });
      if (ex.swappedWithDate && parseISODate(ex.swappedWithDate)) {
        const compWeight = ex.workdayWeight === 0 ? 1 : 0;
        map.set(ex.swappedWithDate, {
          weight: compWeight,
          reason: `Compensação: ${ex.title} (${formatBRShortDate(ex.date)})`,
          type: 'troca_feriado',
        });
      }
    } else if (ex.type === 'meio_turno') {
      map.set(ex.date, {
        weight: 0.5,
        reason: ex.title,
        type: 'meio_turno',
      });
    } else {
      // feriado or ponte — supports single date or multi-day period (date..endDate)
      const endISO =
        ex.endDate && parseISODate(ex.endDate) && ex.endDate >= ex.date ? ex.endDate : ex.date;
      let cursor = ex.date;
      let guard = 0;
      while (cursor && cursor <= endISO && guard < 60) {
        map.set(cursor, {
          weight: 0,
          reason: ex.title,
          type: ex.type === 'ponte' ? 'ponte' : 'feriado',
        });
        cursor = addDaysISO(cursor, 1);
        guard++;
      }
    }
  }

  // Apply collective vacations and sector-wide stops registered in team_vacations
  if (options?.teamVacations && options.teamVacations.length > 0) {
    for (const vac of options.teamVacations) {
      if (!isCollectiveVacationKind(vac.kind)) continue; // Individual leave/absence does not halt factory/sector workday
      if (!parseISODate(vac.startDate) || !parseISODate(vac.endDate)) continue;
      if (vac.kind === 'setor') {
        if (!targetSector || vac.sector !== targetSector) continue;
      } else if (vac.kind === 'coletiva') {
        if (vac.sector !== 'fabrica_geral' && vac.sector !== targetSector) continue;
      }

      let cursor = vac.startDate;
      let guard = 0;
      const label =
        vac.kind === 'coletiva'
          ? `Férias Coletivas — ${vac.employeeName}`
          : `Férias do Setor ${getCalendarScopeLabel(vac.sector)}`;
      while (cursor && cursor <= vac.endDate && guard < 120) {
        map.set(cursor, {
          weight: 0,
          reason: label,
          type: 'ferias_coletivas',
        });
        cursor = addDaysISO(cursor, 1);
        guard++;
      }
    }
  }

  return map;
}

export interface PeriodWorkdaySummary {
  totalWorkdays: number;
  workedDaysThroughRef: number;
  remainingWorkdays: number;
  totalHours: number;
  remainingHours: number;
  holidaysAndStops: Array<{ date: string; reason: string; type: CalendarWeightInfo['type'] }>;
  days: Array<{ date: string; weight: number; hours: number; info: CalendarWeightInfo }>;
}

export function computeWorkdaysInRange(
  startISO: string,
  endISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
  refDateISO: string = todayISO(),
  baseWeeklyHours = 42,
): PeriodWorkdaySummary {
  const days: PeriodWorkdaySummary['days'] = [];
  const holidaysAndStops: PeriodWorkdaySummary['holidaysAndStops'] = [];
  let totalWorkdays = 0;
  let workedDaysThroughRef = 0;
  let remainingWorkdays = 0;
  let totalHours = 0;
  let remainingHours = 0;

  if (!parseISODate(startISO) || !parseISODate(endISO) || startISO > endISO) {
    return {
      totalWorkdays: 0,
      workedDaysThroughRef: 0,
      remainingWorkdays: 0,
      totalHours: 0,
      remainingHours: 0,
      holidaysAndStops,
      days,
    };
  }

  let cursor = startISO;
  let guard = 0;
  while (cursor && cursor <= endISO && guard < 400) {
    const { weight, hours, info } = getDayEffectiveHours5x2(cursor, weightMap, baseWeeklyHours);
    days.push({ date: cursor, weight, hours, info });
    totalWorkdays += weight;
    totalHours += hours;

    if (cursor <= refDateISO) {
      workedDaysThroughRef += weight;
    } else {
      remainingWorkdays += weight;
      remainingHours += hours;
    }

    if (info.type !== 'normal' && info.type !== 'fim_de_semana') {
      holidaysAndStops.push({ date: cursor, reason: info.reason, type: info.type });
    }

    cursor = addDaysISO(cursor, 1);
    guard++;
  }

  return {
    totalWorkdays: Math.round(totalWorkdays * 10) / 10,
    workedDaysThroughRef: Math.round(workedDaysThroughRef * 10) / 10,
    remainingWorkdays: Math.round(remainingWorkdays * 10) / 10,
    totalHours: Math.round(totalHours * 10) / 10,
    remainingHours: Math.round(remainingHours * 10) / 10,
    holidaysAndStops,
    days,
  };
}

export function getMonthDateBounds(year: number, monthIndex: number): {
  startISO: string;
  endISO: string;
} {
  const mm = String(monthIndex + 1).padStart(2, '0');
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  return {
    startISO: `${year}-${mm}-01`,
    endISO: `${year}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export interface VacationPeriodSummary {
  overlapping: Array<{
    id: string;
    kind: TeamVacationRecord['kind'];
    employeeName: string;
    sector: CalendarScope;
    startDate: string;
    endDate: string;
    notes: string;
    source: 'team_vacations' | 'factory_calendar';
  }>;
  totalCount: number;
  individualCount: number;
  collectiveOrSectorCount: number;
  individualBySector: Array<{
    sector: CalendarScope;
    sectorLabel: string;
    count: number;
    employees: string[];
    summaryText: string;
  }>;
  reducedCapacityHeadline: string;
}

export function getActiveVacationsInRange(
  startISO: string,
  endISO: string,
  teamVacations: TeamVacationRecord[],
  calendarExceptions: FactoryCalendarException[],
  sector?: CalendarScope,
): VacationPeriodSummary {
  const overlapping: VacationPeriodSummary['overlapping'] = [];

  for (const v of teamVacations) {
    if (!v.startDate) continue;
    if (!doesAbsenceOverlapRange(v, startISO, endISO)) continue;
    if (sector && sector !== 'fabrica_geral' && v.sector !== 'fabrica_geral' && v.sector !== sector) {
      continue;
    }
    overlapping.push({
      id: v.id,
      kind: v.kind,
      employeeName: v.employeeName,
      sector: v.sector,
      startDate: v.startDate,
      endDate: v.endDate,
      notes: v.notes,
      source: 'team_vacations',
    });
  }

  // Also include collective vacations registered directly in factory_calendar if not already duplicated
  for (const ex of calendarExceptions) {
    if (ex.type !== 'ferias_coletivas') continue;
    const exEnd = ex.endDate || ex.date;
    if (ex.date > endISO || exEnd < startISO) continue;
    const exScope: CalendarScope = ex.scope || 'fabrica_geral';
    if (
      sector &&
      sector !== 'fabrica_geral' &&
      exScope !== 'fabrica_geral' &&
      exScope !== sector
    ) {
      continue;
    }
    const dup = overlapping.some(
      (o) => o.kind === 'coletiva' && o.startDate === ex.date && o.endDate === exEnd,
    );
    if (!dup) {
      overlapping.push({
        id: `cal_${ex.id}`,
        kind: 'coletiva',
        employeeName: ex.title,
        sector: exScope,
        startDate: ex.date,
        endDate: exEnd,
        notes: ex.notes,
        source: 'factory_calendar',
      });
    }
  }

  overlapping.sort((a, b) => a.startDate.localeCompare(b.startDate));
  const individuals = overlapping.filter((o) => isIndividualAbsenceKind(o.kind));
  const individualCount = individuals.length;
  const collectiveOrSectorCount = overlapping.length - individualCount;

  const sectorBuckets = new Map<CalendarScope, string[]>();
  for (const ind of individuals) {
    const list = sectorBuckets.get(ind.sector) ?? [];
    const endText = ind.endDate ? formatBRShortDate(ind.endDate) : 'Indet.';
    list.push(`${ind.employeeName} (${formatBRShortDate(ind.startDate)}–${endText})`);
    sectorBuckets.set(ind.sector, list);
  }

  const individualBySector = Array.from(sectorBuckets.entries())
    .map(([sec, employees]) => {
      const sectorLabel = getCalendarScopeLabel(sec);
      const count = employees.length;
      const summaryText =
        count === 1
          ? `1 colaborador de ${sectorLabel} em férias/afastamento neste período`
          : `${count} colaboradores de ${sectorLabel} em férias/afastamento neste período`;
      return {
        sector: sec,
        sectorLabel,
        count,
        employees,
        summaryText,
      };
    })
    .sort((a, b) => b.count - a.count || a.sectorLabel.localeCompare(b.sectorLabel));

  const reducedCapacityHeadline =
    individualBySector.length === 1
      ? individualBySector[0].summaryText
      : individualBySector.length > 1
        ? `${individualCount} colaboradores em férias/afastamento (${individualBySector
            .map((b) => `${b.count} ${b.sectorLabel}`)
            .join(', ')})`
        : '';

  return {
    overlapping,
    totalCount: overlapping.length,
    individualCount,
    collectiveOrSectorCount,
    individualBySector,
    reducedCapacityHeadline,
  };
}

export function getDayWorkWeight(
  iso: string,
  weightMap: Map<string, CalendarWeightInfo>,
): CalendarWeightInfo {
  const override = weightMap.get(iso);
  if (override) return override;
  const dt = parseISODate(iso);
  if (!dt) return { weight: 0, reason: '', type: 'fim_de_semana' };
  const dow = dt.getDay();
  if (dow === 0 || dow === 6) {
    return { weight: 0, reason: 'Fim de semana', type: 'fim_de_semana' };
  }
  return { weight: 1, reason: 'Dia útil regular', type: 'normal' };
}

export function getNominalDayHours5x2(dow: number, baseWeeklyHours = 42): number {
  if (dow === 0 || dow === 6) return 0;
  // Escala 5x2 oficial (42h semanais): Seg-Qui 07:00-17:30 (1h intervalo = 9,5h/dia), Sex 07:00-11:00 (4,0h/dia)
  const scale = (baseWeeklyHours || 42) / 42;
  return (dow === 5 ? 4.0 : 9.5) * scale;
}

export function getDayEffectiveHours5x2(
  iso: string,
  weightMap: Map<string, CalendarWeightInfo>,
  baseWeeklyHours = 42,
): { weight: number; hours: number; info: CalendarWeightInfo } {
  const info = getDayWorkWeight(iso, weightMap);
  const dt = parseISODate(iso);
  if (!dt || info.weight <= 0) {
    return { weight: 0, hours: 0, info };
  }
  const dow = dt.getDay();
  const nominal =
    dow === 0 || dow === 6
      ? (baseWeeklyHours || 42) / 5
      : getNominalDayHours5x2(dow, baseWeeklyHours);
  return {
    weight: info.weight,
    hours: Math.round(nominal * info.weight * 100) / 100,
    info,
  };
}

export function getWeekWorkdays(
  mondayISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
  baseWeeklyHours = 42,
): {
  workdays: number;
  exactHours: number;
  exceptions: Array<{ date: string; info: CalendarWeightInfo }>;
} {
  let workdays = 0;
  let exactHours = 0;
  const weekExceptions: Array<{ date: string; info: CalendarWeightInfo }> = [];
  for (let i = 0; i < 7; i++) {
    const dayISO = addDaysISO(mondayISO, i);
    const { weight, hours, info } = getDayEffectiveHours5x2(dayISO, weightMap, baseWeeklyHours);
    workdays += weight;
    exactHours += hours;
    if (info.type !== 'normal' && info.type !== 'fim_de_semana') {
      weekExceptions.push({ date: dayISO, info });
    }
  }
  return {
    workdays: Math.round(workdays * 10) / 10,
    exactHours: Math.round(exactHours * 10) / 10,
    exceptions: weekExceptions,
  };
}

const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export interface FactoryDeadlineComputation {
  shippingWeekMonday: string;
  nominalDeadlineDate: string;
  factoryDeadlineDate: string;
  productionWeekMonday: string;
  adjustedForException: boolean;
  adjustmentReason: string;
  cutoffTime: string; // '11:00' on Friday, '17:30' on Mon-Thu
}

/**
 * Computes the factory completion deadline: 1 week (5 business days) before the truck loading week
 * (nominally Friday of the preceding week), automatically skipping collective vacations
 * (e.g. Mafra-SC 18/12/2026–10/01/2027), holidays, and weekends.
 * Example: shipping on 11/01/2027 -> nominal Friday 08/01/2027 (vacation) -> steps back to 17/12/2026.
 */
export function computeFactoryDeadline(
  effectiveShipDate: string,
  weightMap: Map<string, CalendarWeightInfo>,
): FactoryDeadlineComputation {
  const shippingWeekMonday = getMondayOfWeek(effectiveShipDate);
  if (!shippingWeekMonday) {
    return {
      shippingWeekMonday: '',
      nominalDeadlineDate: '',
      factoryDeadlineDate: '',
      productionWeekMonday: '',
      adjustedForException: false,
      adjustmentReason: '',
      cutoffTime: '11:00',
    };
  }

  // Nominal target: Friday of the week before shipping (shippingWeekMonday - 3 days)
  const nominalDeadlineDate = addDaysISO(shippingWeekMonday, -3);
  const nominalInfo = getDayWorkWeight(nominalDeadlineDate, weightMap);

  let cursor = nominalDeadlineDate;
  let guard = 0;
  let firstSkippedReason = nominalInfo.weight <= 0 ? nominalInfo.reason : '';

  while (cursor && getDayWorkWeight(cursor, weightMap).weight <= 0 && guard < 120) {
    const info = getDayWorkWeight(cursor, weightMap);
    if (!firstSkippedReason && info.reason) {
      firstSkippedReason = info.reason;
    }
    cursor = addDaysISO(cursor, -1);
    guard++;
  }

  const factoryDeadlineDate = cursor || nominalDeadlineDate;
  const productionWeekMonday = getMondayOfWeek(factoryDeadlineDate);
  const adjustedForException = factoryDeadlineDate !== nominalDeadlineDate;
  const dt = parseISODate(factoryDeadlineDate);
  const dow = dt ? dt.getDay() : 5;
  const cutoffTime = dow === 5 ? '11:00' : '17:30';

  return {
    shippingWeekMonday,
    nominalDeadlineDate,
    factoryDeadlineDate,
    productionWeekMonday,
    adjustedForException,
    adjustmentReason: adjustedForException
      ? firstSkippedReason || 'Férias coletivas / feriado'
      : '',
    cutoffTime,
  };
}

export function getLastWorkdayInWeek(
  mondayISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
): {
  dateISO: string;
  weekdayShort: string;
  isFriday: boolean;
  isFullWeekOff: boolean;
  reason: string;
  cutoffTime: string;
} {
  const fridayISO = addDaysISO(mondayISO, 4);
  const fridayInfo = getDayWorkWeight(fridayISO, weightMap);

  for (let offset = 4; offset >= 0; offset--) {
    const candidate = addDaysISO(mondayISO, offset);
    const info = getDayWorkWeight(candidate, weightMap);
    if (info.weight > 0) {
      const dt = parseISODate(candidate);
      const dow = dt ? dt.getDay() : 5;
      return {
        dateISO: candidate,
        weekdayShort: WEEKDAY_SHORT_PT[dow] || 'Sex',
        isFriday: offset === 4,
        isFullWeekOff: false,
        reason: offset < 4 && fridayInfo.weight <= 0 ? fridayInfo.reason : '',
        cutoffTime: dow === 5 ? '11:00' : '17:30',
      };
    }
  }

  const mondayInfo = getDayWorkWeight(mondayISO, weightMap);
  return {
    dateISO: fridayISO,
    weekdayShort: 'Sex',
    isFriday: false,
    isFullWeekOff: true,
    reason: mondayInfo.reason || fridayInfo.reason || 'Sem expediente fabril',
    cutoffTime: '11:00',
  };
}

export function getNextWorkingWeekMonday(
  mondayISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
): string {
  if (!mondayISO) return '';
  let cursor = addDaysISO(mondayISO, 7);
  let guard = 0;
  while (cursor && getWeekWorkdays(cursor, weightMap).workdays <= 0 && guard < 12) {
    cursor = addDaysISO(cursor, 7);
    guard++;
  }
  return cursor || addDaysISO(mondayISO, 7);
}

export function calculateRealWorkdays(
  startISO: string,
  endISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
  fallbackVacationCalendarDays = 0,
  baseWeeklyHours = 42,
): {
  workdays: number;
  exactHours: number;
  calendarVacationDaysFound: number;
  usedFallbackVacation: boolean;
} {
  if (!parseISODate(startISO) || !parseISODate(endISO) || endISO < startISO) {
    return {
      workdays: 0,
      exactHours: 0,
      calendarVacationDaysFound: 0,
      usedFallbackVacation: false,
    };
  }

  let totalWorkdays = 0;
  let totalHours = 0;
  let vacationHits = 0;
  let cursor = addDaysISO(startISO, 1);
  let guard = 0;
  while (cursor && cursor <= endISO && guard < 450) {
    const { weight, hours, info } = getDayEffectiveHours5x2(cursor, weightMap, baseWeeklyHours);
    totalWorkdays += weight;
    totalHours += hours;
    if (info.type === 'ferias_coletivas') {
      vacationHits++;
    }
    cursor = addDaysISO(cursor, 1);
    guard++;
  }

  // Zero double-counting: only apply fallback vacation deduction when NO ferias_coletivas
  // entries in factory_calendar overlap the window.
  let usedFallbackVacation = false;
  if (fallbackVacationCalendarDays > 0 && vacationHits === 0) {
    const approxBusinessVacationDays = Math.round((fallbackVacationCalendarDays * 5) / 7);
    const avgHoursPerDay = (baseWeeklyHours || 42) / 5;
    totalWorkdays = Math.max(0, totalWorkdays - approxBusinessVacationDays);
    totalHours = Math.max(0, totalHours - approxBusinessVacationDays * avgHoursPerDay);
    usedFallbackVacation = true;
  }

  return {
    workdays: Math.round(totalWorkdays * 10) / 10,
    exactHours: Math.round(totalHours * 10) / 10,
    calendarVacationDaysFound: vacationHits,
    usedFallbackVacation,
  };
}

export function calculateSalesDuration(
  startISO: string,
  endISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
): { calendarDays: number; workdays: number } {
  if (!parseISODate(startISO) || !parseISODate(endISO) || endISO < startISO) {
    return { calendarDays: 0, workdays: 0 };
  }
  const calendarDays = diffCalendarDays(startISO, endISO) + 1;
  let workdays = 0;
  let cursor = startISO;
  let guard = 0;
  while (cursor && cursor <= endISO && guard < 400) {
    workdays += getDayWorkWeight(cursor, weightMap).weight;
    cursor = addDaysISO(cursor, 1);
    guard++;
  }
  return {
    calendarDays,
    workdays: Math.round(workdays * 10) / 10,
  };
}

export function suggestLineWindows(
  pcpScheduleDate: string,
  line1LeadDays = 62,
  line2ExtraDays = 7,
): {
  line1ExpStart: string;
  line1ExpEnd: string;
  line2ExpStart: string;
  line2ExpEnd: string;
} {
  if (!parseISODate(pcpScheduleDate)) {
    return { line1ExpStart: '', line1ExpEnd: '', line2ExpStart: '', line2ExpEnd: '' };
  }
  const target1 = addDaysISO(pcpScheduleDate, line1LeadDays);
  const target2 = addDaysISO(pcpScheduleDate, line1LeadDays + line2ExtraDays);
  return {
    line1ExpStart: getMondayOfWeek(target1),
    line1ExpEnd: getFridayOfWeek(target1),
    line2ExpStart: getMondayOfWeek(target2),
    line2ExpEnd: getFridayOfWeek(target2),
  };
}

// ---------------------------------------------------------------------------
// Batch Classification (by Last Digit: 1, 3, 4, 6, 9) & Lead-Time Engine
// ---------------------------------------------------------------------------
export interface BatchClassificationInfo {
  category: BatchCategory;
  lastDigit: string;
  label: string;
  shortLabel: string;
  noGoalLabel: string;
  summary: string;
  appliesGoal: boolean;
  splitsByLine: boolean;
  canLinkToMainBatch: boolean;
  isMainBatch: boolean;
  isAssistance: boolean;
  preferThursdayWave: boolean;
}

export function classifyBatchByCode(batchCode: string | null | undefined): BatchClassificationInfo {
  const cleaned = String(batchCode ?? '').trim();
  const digitMatch = cleaned.match(/(\d)\s*$/);
  const lastDigit = digitMatch ? digitMatch[1] : cleaned.slice(-1);

  if (lastDigit === '3') {
    return {
      category: 'estoque',
      lastDigit: '3',
      label: 'Estoque Produtos Acabados',
      shortLabel: 'Estoque',
      noGoalLabel: 'Sem meta / Estoque',
      summary: 'Estoque de produtos acabados / franquias · Sem meta · Janela única de expedição',
      appliesGoal: false,
      splitsByLine: false,
      canLinkToMainBatch: false,
      isMainBatch: false,
      isAssistance: false,
      preferThursdayWave: false,
    };
  }

  if (lastDigit === '4') {
    return {
      category: 'especial',
      lastDigit: '4',
      label: 'Lote Especial',
      shortLabel: 'Especial',
      noGoalLabel: '',
      summary:
        'Complemento do Final 1 / shopping · Meta Peças × UPs × Linha · Agrupável ao Lote Principal (Final 1)',
      appliesGoal: true,
      splitsByLine: true,
      canLinkToMainBatch: true,
      isMainBatch: false,
      isAssistance: false,
      preferThursdayWave: false,
    };
  }

  if (lastDigit === '6') {
    return {
      category: 'terceirizados_zeall',
      lastDigit: '6',
      label: 'Terceirizados Zeall',
      shortLabel: 'Terc. Zeall',
      noGoalLabel: '',
      summary:
        'Itens terceirizados Zeall (programados na Quinta quando necessário) · Meta Peças × UPs × Linha · Agrupável ao Lote Principal (Final 1)',
      appliesGoal: true,
      splitsByLine: true,
      canLinkToMainBatch: true,
      isMainBatch: false,
      isAssistance: false,
      preferThursdayWave: true,
    };
  }

  if (lastDigit === '9') {
    return {
      category: 'assistencia',
      lastDigit: '9',
      label: 'Assistência Técnica',
      shortLabel: 'Assistência',
      noGoalLabel: 'Sem meta / Assistência',
      summary: 'Assistência Técnica · Sem meta · Janela única de expedição',
      appliesGoal: false,
      splitsByLine: false,
      canLinkToMainBatch: false,
      isMainBatch: false,
      isAssistance: true,
      preferThursdayWave: false,
    };
  }

  if (lastDigit === '1') {
    return {
      category: 'regular',
      lastDigit: '1',
      label: 'Lote Regular',
      shortLabel: 'Regular',
      noGoalLabel: '',
      summary: 'Venda comercial / produção puxada · Meta Peças × UPs · Separa Linha 1 e Linha 2',
      appliesGoal: true,
      splitsByLine: true,
      canLinkToMainBatch: false,
      isMainBatch: true,
      isAssistance: false,
      preferThursdayWave: false,
    };
  }

  return {
    category: 'regular',
    lastDigit,
    label: 'Lote Regular',
    shortLabel: 'Regular',
    noGoalLabel: '',
    summary: 'Produção comercial · Meta Peças × UPs · Separa Linha 1 e Linha 2',
    appliesGoal: true,
    splitsByLine: true,
    canLinkToMainBatch: false,
    isMainBatch: false,
    isAssistance: false,
    preferThursdayWave: false,
  };
}

export function isTechnicalAssistanceBatch(batchCode: string | null | undefined): boolean {
  return classifyBatchByCode(batchCode).category === 'assistencia';
}

export interface ComputedBatchMetrics {
  batchCategory: BatchCategory;
  batchCategoryLabel: string;
  batchCategoryShortLabel: string;
  noGoalLabel: string;
  appliesGoal: boolean;
  splitsByLine: boolean;
  canLinkToMainBatch: boolean;
  isMainBatch: boolean;
  isAssistance: boolean;
  expeditionDateLine1: string;
  expeditionWeekLine1Start: string;
  expeditionWeekLine1End: string;
  expeditionWeekLine1Num: number;
  expeditionDateLine2: string;
  expeditionWeekLine2Start: string;
  expeditionWeekLine2End: string;
  expeditionWeekLine2Num: number;
  salesCalendarDays: number;
  salesWorkdays: number;
  contaComL1: number; // Dias corridos da venda (fim venda) até expedição L1
  contaComStartL1: number; // Dias corridos do início da venda até expedição L1
  contaComL2: number;
  contaComStartL2: number;
  contaFabL1: number; // Dias corridos da programação PCP até expedição L1
  contaFabL2: number; // Dias corridos da programação PCP até expedição L2
  realWorkdaysL1: number;
  realWorkdaysL2: number;
  realHoursL1: number; // Escala 5x2 42h exata (Seg-Qui 9,5h, Sex 4,0h)
  realHoursL2: number;
  calendarVacationDaysL1: number;
  usedFallbackVacationL1: boolean;
  line1PieceGoal: number;
  line2PieceGoal: number;
  line1UpGoal: number;
  line2UpGoal: number;
  pcpWeekMonday: string;
  pcpWeekFriday: string;
  pcpWeekNum: number;
  pcpWeekWorkdays: number;
  effectiveHoursInPcpWeek: number;
}

export function computeBatchMetrics(
  batch: ProductionBatch,
  weightMap: Map<string, CalendarWeightInfo>,
): ComputedBatchMetrics {
  const cls = classifyBatchByCode(batch.batchCode);
  const unifiedWindow = !cls.splitsByLine;
  const lead1 = batch.line1LeadDays || 62;
  const extra2 = unifiedWindow ? 0 : (batch.line2ExtraDays ?? 7);

  const autoTarget1 = addDaysISO(batch.pcpScheduleDate, lead1);
  const autoTarget2 = addDaysISO(batch.pcpScheduleDate, lead1 + extra2);

  const hasCustomL1 = Boolean(batch.line1ExpStart && parseISODate(batch.line1ExpStart));
  const hasCustomL2 = !unifiedWindow && Boolean(batch.line2ExpStart && parseISODate(batch.line2ExpStart));

  const expeditionWeekLine1Start = hasCustomL1
    ? batch.line1ExpStart!
    : getMondayOfWeek(autoTarget1);
  const expeditionWeekLine1End =
    batch.line1ExpEnd && parseISODate(batch.line1ExpEnd)
      ? batch.line1ExpEnd
      : hasCustomL1
        ? getFridayOfWeek(batch.line1ExpStart!)
        : getFridayOfWeek(autoTarget1);
  const expeditionDateLine1 = hasCustomL1 ? expeditionWeekLine1Start : autoTarget1;
  const expeditionWeekLine1Num = getISOWeekNumber(expeditionWeekLine1Start);

  const expeditionWeekLine2Start = unifiedWindow
    ? expeditionWeekLine1Start
    : hasCustomL2
      ? batch.line2ExpStart!
      : getMondayOfWeek(autoTarget2);
  const expeditionWeekLine2End = unifiedWindow
    ? expeditionWeekLine1End
    : batch.line2ExpEnd && parseISODate(batch.line2ExpEnd)
      ? batch.line2ExpEnd
      : hasCustomL2
        ? getFridayOfWeek(batch.line2ExpStart!)
        : getFridayOfWeek(autoTarget2);
  const expeditionDateLine2 = unifiedWindow
    ? expeditionDateLine1
    : hasCustomL2
      ? expeditionWeekLine2Start
      : autoTarget2;
  const expeditionWeekLine2Num = unifiedWindow
    ? expeditionWeekLine1Num
    : getISOWeekNumber(expeditionWeekLine2Start);

  const salesDur = calculateSalesDuration(batch.salesStartDate, batch.salesEndDate, weightMap);

  const contaComL1 = diffCalendarDays(batch.salesEndDate, expeditionDateLine1);
  const contaComStartL1 = diffCalendarDays(batch.salesStartDate, expeditionDateLine1);
  const contaComL2 = unifiedWindow ? contaComL1 : diffCalendarDays(batch.salesEndDate, expeditionDateLine2);
  const contaComStartL2 = unifiedWindow
    ? contaComStartL1
    : diffCalendarDays(batch.salesStartDate, expeditionDateLine2);
  const contaFabL1 = diffCalendarDays(batch.pcpScheduleDate, expeditionDateLine1);
  const contaFabL2 = unifiedWindow ? contaFabL1 : diffCalendarDays(batch.pcpScheduleDate, expeditionDateLine2);

  const baseHours = batch.baseWeeklyHours || 42;
  const wd1 = calculateRealWorkdays(
    batch.pcpScheduleDate,
    expeditionDateLine1,
    weightMap,
    batch.collectiveVacationDays,
    baseHours,
  );
  const wd2 = unifiedWindow
    ? wd1
    : calculateRealWorkdays(
        batch.pcpScheduleDate,
        expeditionDateLine2,
        weightMap,
        batch.collectiveVacationDays,
        baseHours,
      );

  const realHoursL1 = wd1.exactHours;
  const realHoursL2 = wd2.exactHours;

  const line1PieceGoal = !cls.appliesGoal
    ? 0
    : unifiedWindow
      ? batch.weeklyPieceGoal
      : typeof batch.line1PieceGoal === 'number'
        ? batch.line1PieceGoal
        : Math.round(batch.weeklyPieceGoal * 0.75);
  const line2PieceGoal = !cls.appliesGoal || unifiedWindow
    ? 0
    : typeof batch.line2PieceGoal === 'number'
      ? batch.line2PieceGoal
      : Math.max(0, batch.weeklyPieceGoal - line1PieceGoal);

  const line1UpGoal = !cls.appliesGoal
    ? 0
    : unifiedWindow
      ? batch.weeklyUpGoal
      : typeof batch.line1UpGoal === 'number'
        ? batch.line1UpGoal
        : Math.round(batch.weeklyUpGoal * 0.75 * 10) / 10;
  const line2UpGoal = !cls.appliesGoal || unifiedWindow
    ? 0
    : typeof batch.line2UpGoal === 'number'
      ? batch.line2UpGoal
      : Math.max(0, Math.round((batch.weeklyUpGoal - line1UpGoal) * 10) / 10);

  const pcpWeekMonday = getMondayOfWeek(batch.pcpScheduleDate);
  const pcpWeekFriday = getFridayOfWeek(batch.pcpScheduleDate);
  const pcpWeekNum = getISOWeekNumber(batch.pcpScheduleDate);
  const { workdays: pcpWeekWorkdays, exactHours: effectiveHoursInPcpWeek } = getWeekWorkdays(
    pcpWeekMonday,
    weightMap,
    baseHours,
  );

  return {
    batchCategory: cls.category,
    batchCategoryLabel: cls.label,
    batchCategoryShortLabel: cls.shortLabel,
    noGoalLabel: cls.noGoalLabel,
    appliesGoal: cls.appliesGoal,
    splitsByLine: cls.splitsByLine,
    canLinkToMainBatch: cls.canLinkToMainBatch,
    isMainBatch: cls.isMainBatch,
    isAssistance: cls.isAssistance,
    expeditionDateLine1,
    expeditionWeekLine1Start,
    expeditionWeekLine1End,
    expeditionWeekLine1Num,
    expeditionDateLine2,
    expeditionWeekLine2Start,
    expeditionWeekLine2End,
    expeditionWeekLine2Num,
    salesCalendarDays: salesDur.calendarDays,
    salesWorkdays: salesDur.workdays,
    contaComL1,
    contaComStartL1,
    contaComL2,
    contaComStartL2,
    contaFabL1,
    contaFabL2,
    realWorkdaysL1: wd1.workdays,
    realWorkdaysL2: wd2.workdays,
    realHoursL1,
    realHoursL2,
    calendarVacationDaysL1: wd1.calendarVacationDaysFound,
    usedFallbackVacationL1: wd1.usedFallbackVacation,
    line1PieceGoal,
    line2PieceGoal,
    line1UpGoal,
    line2UpGoal,
    pcpWeekMonday,
    pcpWeekFriday,
    pcpWeekNum,
    pcpWeekWorkdays,
    effectiveHoursInPcpWeek,
  };
}

// ---------------------------------------------------------------------------
// Product Line Identification & Delivery Window Validation
// ---------------------------------------------------------------------------
export function detectProductLine(
  grupoProdutos: string,
  tipoProduto: string,
  descricao: string,
  produto: string,
  tipoLote: string,
): ProductLine {
  const combined = `${grupoProdutos} ${tipoProduto} ${descricao} ${produto} ${tipoLote}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  if (/\b(ZEALL|ENJOY)\b/.test(combined)) {
    return 'LINHA_2';
  }
  return 'LINHA_1';
}

export function getProductLineLabel(line: ProductLine): string {
  return line === 'LINHA_2'
    ? 'Linha 2 · ZEALL / ENJOY (+7d)'
    : "Linha 1 · CLASSIC / TRENDS / L'AVENIR / URBAN";
}

export function getProductLineShort(line: ProductLine): string {
  return line === 'LINHA_2' ? 'ZEALL / ENJOY' : "CLASSIC / TRENDS / L'AVENIR / URBAN";
}

export interface WindowValidationResult {
  status: 'conforme' | 'adiantado' | 'atrasado' | 'lote_nao_cadastrado' | 'sem_data';
  label: string;
  expectedStart: string;
  expectedEnd: string;
  expectedTargetDate: string;
  diffDays: number;
}

export function validateDeliveryWindow(
  item: Pick<BatchItem, 'lote' | 'dataEntrega' | 'productLine'>,
  batchByCode: Map<string, { batch: ProductionBatch; metrics: ComputedBatchMetrics }>,
): WindowValidationResult {
  const normalizedLote = item.lote.trim().toUpperCase();
  const entry = batchByCode.get(normalizedLote);
  if (!entry) {
    return {
      status: 'lote_nao_cadastrado',
      label: 'Lote não cadastrado',
      expectedStart: '',
      expectedEnd: '',
      expectedTargetDate: '',
      diffDays: 0,
    };
  }

  const expectedStart =
    item.productLine === 'LINHA_2'
      ? entry.metrics.expeditionWeekLine2Start
      : entry.metrics.expeditionWeekLine1Start;
  const expectedEnd =
    item.productLine === 'LINHA_2'
      ? entry.metrics.expeditionWeekLine2End
      : entry.metrics.expeditionWeekLine1End;
  const expectedTargetDate =
    item.productLine === 'LINHA_2'
      ? entry.metrics.expeditionDateLine2
      : entry.metrics.expeditionDateLine1;

  if (!item.dataEntrega || !parseISODate(item.dataEntrega)) {
    return {
      status: 'sem_data',
      label: 'Sem data de entrega',
      expectedStart,
      expectedEnd,
      expectedTargetDate,
      diffDays: 0,
    };
  }

  if (item.dataEntrega >= expectedStart && item.dataEntrega <= expectedEnd) {
    return {
      status: 'conforme',
      label: 'Na janela do lote',
      expectedStart,
      expectedEnd,
      expectedTargetDate,
      diffDays: 0,
    };
  }

  if (item.dataEntrega < expectedStart) {
    const diff = diffCalendarDays(item.dataEntrega, expectedStart);
    return {
      status: 'adiantado',
      label: `Adiantado (${diff}d antes)`,
      expectedStart,
      expectedEnd,
      expectedTargetDate,
      diffDays: -diff,
    };
  }

  const diff = diffCalendarDays(expectedEnd, item.dataEntrega);
  return {
    status: 'atrasado',
    label: `Fora da janela (+${diff}d)`,
    expectedStart,
    expectedEnd,
    expectedTargetDate,
    diffDays: diff,
  };
}

// ---------------------------------------------------------------------------
// Automatic Badge, Nº PES & Order Movement Detection (Anticipation, Substitution, Cancellation)
// ---------------------------------------------------------------------------
export interface OrderMovementMetadata {
  isAnticipated: boolean;
  isCancelled: boolean;
  isSubstitution: boolean;
  replacesOrder: string;
}

export type OrderMovementStatus = OrderMovementMetadata;

export function detectOrderMovementFromText(
  observacoes: string,
  statusPlanilha = '',
): OrderMovementMetadata {
  const obsRaw = String(observacoes || '').trim();
  const statusRaw = String(statusPlanilha || '').trim();
  const obsNorm = obsRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const statusNorm = statusRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  // 1) Detect Substitution + extract replaced order number X (e.g. "substitui o pedido 88102 que foi cancelado")
  let replacesOrder = '';
  const substMatch =
    obsRaw.match(
      /(?:EM\s+)?SUBSTITU(?:I|IR|INDO|I[ÇC][ÃA]O)\s+(?:O\s+|A\s+|AO\s+|DO\s+|DA\s+|DE\s+)?(?:PED(?:IDO)?\.?\s*(?:N[º°.]?\s*)?)([A-Z0-9./-]*\d[A-Z0-9./-]*)/i,
    ) ||
    obsRaw.match(/SUBST\.?\s*PED(?:IDO)?\.?\s*(?:N[º°.]?\s*)?([A-Z0-9./-]*\d[A-Z0-9./-]*)/i) ||
    obsRaw.match(/EX[\s-]*PED(?:IDO)?\.?\s*(?:N[º°.]?\s*)?([A-Z0-9./-]*\d[A-Z0-9./-]*)/i) ||
    obsRaw.match(
      /(?:EM\s+)?SUBSTITU(?:I|I[ÇC][ÃA]O)\s+(?:O\s+|A\s+|AO\s+|DO\s+|DA\s+|DE\s+)?([A-Z0-9./-]*\d{3,}[A-Z0-9./-]*)/i,
    );

  if (substMatch && substMatch[1]) {
    replacesOrder = substMatch[1].replace(/[.,;:)(\]]+$/g, '').trim().slice(0, 48);
  }

  const isSubstitution =
    Boolean(replacesOrder) ||
    /(?:EM\s+)?SUBSTITU(?:I|ICAO|INDO)\s+(?:O\s+|A\s+|AO\s+|DO\s+|DA\s+|DE\s+)?PED(?:IDO)?\b|SUBST\.?\s*PED\b|\bSUBSTITUICAO\b/.test(
      obsNorm,
    ) ||
    /\bSUBSTITUI/.test(statusNorm);

  // 2) Detect Cancelled — carefully avoid false positives when a NEW replacement order mentions
  //    "substitui o pedido 88102 que foi cancelado"
  const statusIndicatesCancelled =
    /\bCANCELAD[OA]S?\b|\bCANCELAMENTO\b|\bESTORNAD[OA]\b/.test(statusNorm);

  const obsStrippedSubst = obsNorm
    .replace(
      /(?:EM\s+)?SUBSTITU(?:I|IR|INDO|ICAO)\s+(?:O\s+|A\s+|AO\s+|DO\s+|DA\s+|DE\s+)?(?:PED(?:IDO)?\.?\s*(?:N[º°.]?\s*)?)?[A-Z0-9./-]*\s*(?:[(]\s*CANCELAD[OA]S?\s*[)]|(?:QUE\s+FOI\s+|FOI\s+|JA\s+|ANTERIOR\s+)?CANCELAD[OA]S?)/g,
      ' ',
    )
    .replace(
      /SUBST\.?\s*PED(?:IDO)?\.?\s*(?:N[º°.]?\s*)?[A-Z0-9./-]*\s*(?:[(]?\s*CANCELAD[OA]S?\s*[)]?)?/g,
      ' ',
    )
    .replace(/DE\s+PED(?:IDO)?\s+CANCELAD[OA]/g, ' ');

  const obsIndicatesCancelled =
    /\b(?:PEDIDO|ITEM|LOTE)\s+CANCELAD[OA]\b|\bCANCELAD[OA]\s+(?:PELO\s+CLIENTE|COMERCIAL|PCP|NAO\s+PRODUZIR)\b|^\s*CANCELAD[OA]\b|\bNAO\s+PRODUZIR\b/.test(
      obsStrippedSubst,
    ) ||
    (!isSubstitution && /\bCANCELAD[OA]S?\b/.test(obsStrippedSubst));

  const isCancelled = statusIndicatesCancelled || obsIndicatesCancelled;

  // 3) Detect Anticipated / Turbo
  const isAnticipated =
    /\bANTECIPAD[OA]S?\b|\bANTECIPACAO\b|\bEMBARQUE\s+ANTECIPAD[OA]\b|\bENTREGA\s+ANTECIPAD[OA]\b|\bADIANTAD[OA]S?\b|\bENTREGA\s+TURBO\b|\bTURBO\b/.test(
      `${statusNorm} ${obsNorm}`,
    );

  return {
    isAnticipated,
    isCancelled,
    isSubstitution,
    replacesOrder,
  };
}

export function getItemMovementStatus(
  item: Pick<
    BatchItem,
    'observacoes' | 'statusPlanilha' | 'isAnticipated' | 'isCancelled' | 'replacesOrder'
  >,
): OrderMovementMetadata {
  const auto = detectOrderMovementFromText(item.observacoes || '', item.statusPlanilha || '');
  const isCancelled =
    typeof item.isCancelled === 'boolean' ? item.isCancelled : auto.isCancelled;
  const isAnticipated =
    typeof item.isAnticipated === 'boolean' ? item.isAnticipated : auto.isAnticipated;
  const replacesOrder =
    typeof item.replacesOrder === 'string'
      ? item.replacesOrder.trim()
      : auto.replacesOrder;
  const isSubstitution = Boolean(replacesOrder) || (item.replacesOrder === undefined && auto.isSubstitution);

  return {
    isAnticipated,
    isCancelled,
    isSubstitution,
    replacesOrder,
  };
}

export function extractObservationsMetadata(
  observacoes: string,
  especiais: string,
  tipoFabricacao: string,
  statusPlanilha = '',
): {
  pesCode: string;
  badges: string[];
  isSpecial: boolean;
  isAnticipated: boolean;
  isCancelled: boolean;
  isSubstitution: boolean;
  replacesOrder: string;
} {
  const obsRaw = String(observacoes || '').trim();
  const espRaw = String(especiais || '').trim();
  const obsNorm = obsRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const espNorm = espRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const combinedNorm = `${obsNorm} ${espNorm}`.trim();

  const movement = detectOrderMovementFromText(obsRaw, statusPlanilha);

  const badges: string[] = [];
  let pesCode = '';

  // Strict Nº PES detection — prevents false positives like "PESSOAL" or "PESO":
  const obsPesMatch = obsRaw.match(/(?:^|[^A-ZÀ-ÿ])N[º°]?\s*PES[:\s]*(\d+(?:[/\-]\d+)?)/i);
  const espPesNumMatch = espRaw.match(/(?:N[º°]?\s*)?\bPES[:\s.\-#]*(\d+(?:[/\-]\d+)?)/i);
  const espHasPesKeyword = /(?:N[º°]?\s*)?\bPES\b/i.test(espNorm);

  if (obsPesMatch) {
    pesCode = `PES ${obsPesMatch[1].trim()}`.slice(0, 64);
    badges.push(`Nº ${pesCode}`);
  } else if (espPesNumMatch) {
    pesCode = `PES ${espPesNumMatch[1].trim()}`.slice(0, 64);
    badges.push(`Nº ${pesCode}`);
  } else if (espHasPesKeyword) {
    pesCode = 'PES';
    badges.push('Nº PES');
  }

  if (movement.isCancelled) {
    badges.push('CANCELADO');
  }

  if (/ENTREGA\s+TURBO|\bTURBO\b/.test(combinedNorm)) {
    badges.push('ENTREGA TURBO');
  } else if (movement.isAnticipated) {
    badges.push('ANTECIPADO');
  }

  if (movement.isSubstitution) {
    badges.push(
      movement.replacesOrder
        ? `SUBSTITUIÇÃO (ex-pedido ${movement.replacesOrder})`
        : 'SUBSTITUIÇÃO',
    );
  }

  if (/CAIXA\s+DE\s+PAPELAO|CX\.?\s*(?:DE\s*)?PAPELAO|EMBALAGEM\s+PAPELAO/.test(combinedNorm)) {
    badges.push('CAIXA DE PAPELÃO');
  }

  if (
    /PENDENC|PENDENTE\s+DE\s+CADASTRO|CADASTRO\s+PENDENTE|AGUARDANDO\s+CADASTRO|TROCA\s+DE\s+|PENDENCIA\s+TROCA|DEFINIR\s+/.test(
      combinedNorm,
    )
  ) {
    badges.push('PENDÊNCIA CADASTRO/TROCA');
  }

  const hasEspeciaisFlag =
    espNorm.length > 0 &&
    !['NAO', 'N', 'NO', '0', '-', 'PADRAO', 'NORMAL', 'N/A', 'SEM', 'NENHUM'].includes(espNorm);

  const isOutsourcedOrMixed = tipoFabricacao === 'TERCEIRIZADA' || tipoFabricacao === 'MISTA';
  const isSpecial = Boolean(pesCode) || hasEspeciaisFlag || isOutsourcedOrMixed;

  return {
    pesCode,
    badges: badges.slice(0, 10),
    isSpecial,
    isAnticipated: movement.isAnticipated,
    isCancelled: movement.isCancelled,
    isSubstitution: movement.isSubstitution,
    replacesOrder: movement.replacesOrder,
  };
}

// ---------------------------------------------------------------------------
// Regressive Deadlines for Specials (Nº PES) & Purchasing
// ---------------------------------------------------------------------------
export interface SpecialDeadlineInfo {
  expeditionTargetDate: string;
  stageDeadlineISO: string;
  stageLeadDays: number;
  daysRemaining: number | null;
  urgency: 'concluido' | 'vencido' | 'critico' | 'atencao' | 'no_prazo' | 'sem_data';
  urgencyLabel: string;
}

const STAGE_REGRESSIVE_DAYS: Record<SpecialStatus, number> = {
  nao_aplicavel: 10,
  aguardando_projeto: 35,
  aguardando_compra: 25,
  em_terceiros: 12,
  liberado_producao: 10,
};

export function computeSpecialDeadline(
  item: BatchItem,
  batchByCode: Map<string, { batch: ProductionBatch; metrics: ComputedBatchMetrics }>,
): SpecialDeadlineInfo {
  const entry = batchByCode.get(item.lote.trim().toUpperCase());
  const expeditionTargetDate = entry
    ? item.productLine === 'LINHA_2'
      ? entry.metrics.expeditionDateLine2
      : entry.metrics.expeditionDateLine1
    : item.dataEntrega;

  const stageLeadDays = STAGE_REGRESSIVE_DAYS[item.specialStatus] ?? 15;

  if (item.specialStatus === 'liberado_producao') {
    return {
      expeditionTargetDate,
      stageDeadlineISO: expeditionTargetDate ? addDaysISO(expeditionTargetDate, -10) : '',
      stageLeadDays: 10,
      daysRemaining: null,
      urgency: 'concluido',
      urgencyLabel: 'Liberado',
    };
  }

  if (!expeditionTargetDate || !parseISODate(expeditionTargetDate)) {
    return {
      expeditionTargetDate: '',
      stageDeadlineISO: '',
      stageLeadDays,
      daysRemaining: null,
      urgency: 'sem_data',
      urgencyLabel: 'Sem data base',
    };
  }

  const stageDeadlineISO = addDaysISO(expeditionTargetDate, -stageLeadDays);
  const daysRemaining = diffCalendarDays(todayISO(), stageDeadlineISO);

  if (daysRemaining < 0) {
    return {
      expeditionTargetDate,
      stageDeadlineISO,
      stageLeadDays,
      daysRemaining,
      urgency: 'vencido',
      urgencyLabel: `Atrasado ${Math.abs(daysRemaining)}d`,
    };
  }
  if (daysRemaining <= 5) {
    return {
      expeditionTargetDate,
      stageDeadlineISO,
      stageLeadDays,
      daysRemaining,
      urgency: 'critico',
      urgencyLabel: `Crítico (${daysRemaining}d)`,
    };
  }
  if (daysRemaining <= 12) {
    return {
      expeditionTargetDate,
      stageDeadlineISO,
      stageLeadDays,
      daysRemaining,
      urgency: 'atencao',
      urgencyLabel: `Atenção (${daysRemaining}d)`,
    };
  }
  return {
    expeditionTargetDate,
    stageDeadlineISO,
    stageLeadDays,
    daysRemaining,
    urgency: 'no_prazo',
    urgencyLabel: `No prazo (${daysRemaining}d)`,
  };
}

// ---------------------------------------------------------------------------
// Logistics UF -> Shipping Weekday Matrix
// ---------------------------------------------------------------------------
const STATE_NAME_TO_UF: Record<string, string> = {
  ACRE: 'AC',
  ALAGOAS: 'AL',
  AMAPA: 'AP',
  AMAZONAS: 'AM',
  BAHIA: 'BA',
  CEARA: 'CE',
  'DISTRITO FEDERAL': 'DF',
  'ESPIRITO SANTO': 'ES',
  GOIAS: 'GO',
  MARANHAO: 'MA',
  'MATO GROSSO': 'MT',
  'MATO GROSSO DO SUL': 'MS',
  'MINAS GERAIS': 'MG',
  PARA: 'PA',
  PARAIBA: 'PB',
  PARANA: 'PR',
  PERNAMBUCO: 'PE',
  PIAUI: 'PI',
  'RIO DE JANEIRO': 'RJ',
  'RIO GRANDE DO NORTE': 'RN',
  'RIO GRANDE DO SUL': 'RS',
  RONDONIA: 'RO',
  RORAIMA: 'RR',
  'SANTA CATARINA': 'SC',
  'SAO PAULO': 'SP',
  SERGIPE: 'SE',
  TOCANTINS: 'TO',
};

export const VALID_UFS = new Set(Object.values(STATE_NAME_TO_UF));

export const SEGUNDA_UFS = new Set(['SP', 'AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO']);
export const TERCA_UFS = new Set(['PR', 'RS', 'SC']);
export const QUINTA_UFS = new Set([
  'ES',
  'MG',
  'RJ',
  'DF',
  'GO',
  'MT',
  'MS',
  'AL',
  'BA',
  'CE',
  'MA',
  'PB',
  'PE',
  'PI',
  'RN',
  'SE',
]);
export const REDESPACHO_UFS = new Set(['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO']);

export function normalizeUF(rawState: string): string {
  if (!rawState) return '';
  const cleaned = String(rawState)
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  if (!cleaned) return '';
  if (VALID_UFS.has(cleaned)) return cleaned;
  if (STATE_NAME_TO_UF[cleaned]) return STATE_NAME_TO_UF[cleaned];

  // Try matching suffix/prefix like "SP - SAO PAULO", "SAO PAULO / SP", or "(RS)"
  const tokenMatches = cleaned.match(/\b([A-Z]{2})\b/g);
  if (tokenMatches) {
    for (const tok of tokenMatches) {
      if (VALID_UFS.has(tok)) return tok;
    }
  }
  for (const [name, uf] of Object.entries(STATE_NAME_TO_UF)) {
    if (cleaned.includes(name)) return uf;
  }
  return '';
}

export function classifyUfLogistics(rawStateOrUf: string): {
  uf: string;
  shippingDay: ShippingDay;
  isRedespacho: boolean;
} {
  const uf = normalizeUF(rawStateOrUf);
  if (!uf) {
    return { uf: '', shippingDay: 'SEM_UF', isRedespacho: false };
  }
  const isRedespacho = REDESPACHO_UFS.has(uf);
  if (SEGUNDA_UFS.has(uf)) {
    return { uf, shippingDay: 'SEGUNDA', isRedespacho };
  }
  if (TERCA_UFS.has(uf)) {
    return { uf, shippingDay: 'TERCA', isRedespacho };
  }
  if (QUINTA_UFS.has(uf)) {
    return { uf, shippingDay: 'QUINTA', isRedespacho };
  }
  return { uf: '', shippingDay: 'SEM_UF', isRedespacho: false };
}

// ---------------------------------------------------------------------------
// Number & Currency Formatting Helpers (pt-BR)
// ---------------------------------------------------------------------------
export function formatInt(n: number): string {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(Math.round(n || 0));
}

export function formatDecimal(n: number, digits = 1): string {
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number.isFinite(n) ? n : 0);
}

export function formatCurrencyBRL(n: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number.isFinite(n) ? n : 0);
}

// ---------------------------------------------------------------------------
// Monthly Weeks Generator (for Module 2: Calendário Fabril)
// ---------------------------------------------------------------------------
export interface MonthWeekBucket {
  mondayISO: string;
  fridayISO: string;
  isoWeek: number;
  monthIndex: number; // 0..11
  workdays: number;
  exceptions: Array<{ date: string; info: CalendarWeightInfo }>;
}

export function getWeeksForYear(
  year: number,
  weightMap: Map<string, CalendarWeightInfo>,
): MonthWeekBucket[] {
  const jan1 = `${year}-01-01`;
  let monday = getMondayOfWeek(jan1);
  const dec31 = `${year}-12-31`;
  const buckets: MonthWeekBucket[] = [];
  let guard = 0;

  while (monday <= dec31 && guard < 60) {
    const friday = addDaysISO(monday, 4);
    // Assign week to the month of its Tuesday/Wednesday (PCP schedule day / mid-week)
    const wednesday = parseISODate(addDaysISO(monday, 2));
    if (wednesday && wednesday.getFullYear() === year) {
      const { workdays, exceptions } = getWeekWorkdays(monday, weightMap);
      buckets.push({
        mondayISO: monday,
        fridayISO: friday,
        isoWeek: getISOWeekNumber(monday),
        monthIndex: wednesday.getMonth(),
        workdays,
        exceptions,
      });
    }
    monday = addDaysISO(monday, 7);
    guard++;
  }

  return buckets;
}

// ---------------------------------------------------------------------------
// 5x2 Daily Schedule (42h/week: Mon-Thu 07:00-17:30 = 9.5h, Fri 07:00-11:00 = 4.0h)
// ---------------------------------------------------------------------------
export interface WeekDay5x2Slot {
  dayIndex: number; // 0=Seg .. 4=Sex
  dateISO: string;
  shortLabel: string;
  fullLabel: string;
  shiftRange: string;
  nominalHours: number;
  effectiveHours: number;
  weight: number;
  sharePct: number; // % of week effective hours (~22.6% Mon-Thu, ~9.5% Fri on full week)
  targetUps: number;
  exceptionReason: string;
  exceptionType: CalendarWeightInfo['type'];
}

const WEEKDAY_META_5X2 = [
  { shortLabel: 'Seg', fullLabel: 'Segunda-feira', shiftRange: '07:00–17:30', nominalHours: 9.5 },
  { shortLabel: 'Ter', fullLabel: 'Terça-feira', shiftRange: '07:00–17:30', nominalHours: 9.5 },
  { shortLabel: 'Qua', fullLabel: 'Quarta-feira', shiftRange: '07:00–17:30', nominalHours: 9.5 },
  { shortLabel: 'Qui', fullLabel: 'Quinta-feira', shiftRange: '07:00–17:30', nominalHours: 9.5 },
  { shortLabel: 'Sex', fullLabel: 'Sexta-feira', shiftRange: '07:00–11:00', nominalHours: 4.0 },
];

export function getWeekDailySchedule5x2(
  mondayISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
  weeklyUpGoal: number,
  baseWeeklyHours = 42,
): {
  slots: WeekDay5x2Slot[];
  totalEffectiveHours: number;
  totalWorkdays: number;
  capacityFactor: number;
  adjustedWeeklyUpGoal: number;
} {
  const rawSlots = WEEKDAY_META_5X2.map((meta, idx) => {
    const dateISO = addDaysISO(mondayISO, idx);
    const { weight, hours, info } = getDayEffectiveHours5x2(dateISO, weightMap, baseWeeklyHours);
    const nominal = Math.round(meta.nominalHours * ((baseWeeklyHours || 42) / 42) * 10) / 10;
    return {
      dayIndex: idx,
      dateISO,
      shortLabel: meta.shortLabel,
      fullLabel: meta.fullLabel,
      shiftRange:
        weight === 0
          ? 'Sem expediente'
          : weight === 0.5
            ? 'Meio turno (0,5d)'
            : meta.shiftRange,
      nominalHours: nominal,
      effectiveHours: Math.round(hours * 10) / 10,
      weight,
      exceptionReason: info.type !== 'normal' && info.type !== 'fim_de_semana' ? info.reason : '',
      exceptionType: info.type,
    };
  });

  const totalEffectiveHours =
    Math.round(rawSlots.reduce((acc, s) => acc + s.effectiveHours, 0) * 10) / 10;
  const totalWorkdays = Math.round(rawSlots.reduce((acc, s) => acc + s.weight, 0) * 10) / 10;
  const capacityFactor = baseWeeklyHours > 0 ? totalEffectiveHours / baseWeeklyHours : 0;
  const adjustedWeeklyUpGoal = Math.round(weeklyUpGoal * capacityFactor * 10) / 10;

  const slots: WeekDay5x2Slot[] = rawSlots.map((s) => {
    const share = totalEffectiveHours > 0 ? s.effectiveHours / totalEffectiveHours : 0;
    return {
      ...s,
      sharePct: Math.round(share * 1000) / 10, // e.g. 22.6% or 9.5%
      targetUps: Math.round(adjustedWeeklyUpGoal * share * 10) / 10,
    };
  });

  return {
    slots,
    totalEffectiveHours,
    totalWorkdays,
    capacityFactor,
    adjustedWeeklyUpGoal,
  };
}

export function getDateRangeSchedule5x2(
  startISO: string,
  endISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
  weeklyUpGoal: number,
  baseWeeklyHours = 42,
): {
  slots: WeekDay5x2Slot[];
  totalCalendarDays: number;
  totalEffectiveHours: number;
  totalWorkdays: number;
  capacityFactor: number;
  adjustedPeriodUpGoal: number;
} {
  if (!parseISODate(startISO) || !parseISODate(endISO)) {
    return {
      slots: [],
      totalCalendarDays: 0,
      totalEffectiveHours: 0,
      totalWorkdays: 0,
      capacityFactor: 0,
      adjustedPeriodUpGoal: 0,
    };
  }

  const rangeStart = startISO <= endISO ? startISO : endISO;
  const rangeEnd = startISO <= endISO ? endISO : startISO;

  const rawSlots: Array<Omit<WeekDay5x2Slot, 'sharePct' | 'targetUps'>> = [];
  let totalCalendarDays = 0;
  let totalEffectiveHours = 0;
  let totalWorkdays = 0;

  let cursor = rangeStart;
  let guard = 0;
  while (cursor && cursor <= rangeEnd && guard < 366) {
    totalCalendarDays++;
    const dt = parseISODate(cursor);
    const dow = dt ? dt.getDay() : 0;
    const { weight, hours, info } = getDayEffectiveHours5x2(cursor, weightMap, baseWeeklyHours);
    totalEffectiveHours += hours;
    totalWorkdays += weight;

    if (dow >= 1 && dow <= 5) {
      const meta = WEEKDAY_META_5X2[dow - 1];
      const nominal = Math.round(meta.nominalHours * ((baseWeeklyHours || 42) / 42) * 10) / 10;
      rawSlots.push({
        dayIndex: dow - 1,
        dateISO: cursor,
        shortLabel: meta.shortLabel,
        fullLabel: meta.fullLabel,
        shiftRange:
          weight === 0
            ? 'Sem expediente'
            : weight === 0.5
              ? 'Meio turno (0,5d)'
              : meta.shiftRange,
        nominalHours: nominal,
        effectiveHours: Math.round(hours * 10) / 10,
        weight,
        exceptionReason:
          info.type !== 'normal' && info.type !== 'fim_de_semana' ? info.reason : '',
        exceptionType: info.type,
      });
    }

    cursor = addDaysISO(cursor, 1);
    guard++;
  }

  const roundedHours = Math.round(totalEffectiveHours * 10) / 10;
  const roundedWorkdays = Math.round(totalWorkdays * 10) / 10;
  const capacityFactor = baseWeeklyHours > 0 ? roundedHours / baseWeeklyHours : 0;
  const adjustedPeriodUpGoal = Math.round(weeklyUpGoal * capacityFactor * 10) / 10;

  const slots: WeekDay5x2Slot[] = rawSlots.map((s) => {
    const share = roundedHours > 0 ? s.effectiveHours / roundedHours : 0;
    return {
      ...s,
      sharePct: Math.round(share * 1000) / 10,
      targetUps: Math.round(adjustedPeriodUpGoal * share * 10) / 10,
    };
  });

  return {
    slots,
    totalCalendarDays,
    totalEffectiveHours: roundedHours,
    totalWorkdays: roundedWorkdays,
    capacityFactor,
    adjustedPeriodUpGoal,
  };
}

// ---------------------------------------------------------------------------
// 3 Priority Waves for Weekly Production & Shipping Queue (5x2 Schedule)
// ---------------------------------------------------------------------------
export type PriorityWave = 1 | 2 | 3 | 0;

export interface WaveMeta {
  wave: PriorityWave;
  code: string;
  title: string;
  priorityLabel: string;
  shippingDayLabel: string;
  factoryDeadline: string;
  regionsSummary: string;
}

export const PRIORITY_WAVES: Record<PriorityWave, WaveMeta> = {
  1: {
    wave: 1,
    code: 'ONDA 1',
    title: 'Prioridade Crítica — Embarque SEGUNDA',
    priorityLabel: 'Crítica',
    shippingDayLabel: 'Segunda-feira',
    factoryDeadline: 'Concluir fábrica até Sexta-feira 11:00 (1 sem. antes do caminhão)',
    regionsSummary: 'SP + Norte/Redespacho (AC, AM, AP, PA, RO, RR, TO) + Turbo / Antecipados',
  },
  2: {
    wave: 2,
    code: 'ONDA 2',
    title: 'Prioridade Alta — Embarque TERÇA',
    priorityLabel: 'Alta',
    shippingDayLabel: 'Terça-feira',
    factoryDeadline: 'Concluir fábrica até Sexta-feira 11:00 (1 sem. antes do caminhão)',
    regionsSummary: 'Sul (PR, RS, SC)',
  },
  3: {
    wave: 3,
    code: 'ONDA 3',
    title: 'Prioridade Padrão — Embarque QUINTA',
    priorityLabel: 'Padrão',
    shippingDayLabel: 'Quinta-feira',
    factoryDeadline: 'Concluir fábrica até Sexta-feira 11:00 (1 sem. antes do caminhão)',
    regionsSummary:
      'Sudeste (ES, MG, RJ), Centro-Oeste (DF, GO, MT, MS) e Nordeste (AL, BA, CE, MA, PB, PE, PI, RN, SE)',
  },
  0: {
    wave: 0,
    code: 'SEM UF',
    title: 'Destino Não Identificado — Aguardando UF',
    priorityLabel: 'Pendência',
    shippingDayLabel: 'Definir UF',
    factoryDeadline: 'Confirmar UF com Comercial / Expedição',
    regionsSummary: 'Pedidos sem estado/UF preenchido',
  },
};

export function classifyPriorityWave(
  ufOrState: string,
  isTurboOrEarly = false,
  batchCode?: string,
): { wave: PriorityWave; uf: string; isRedespacho: boolean; shippingDay: ShippingDay } {
  const { uf, shippingDay, isRedespacho } = classifyUfLogistics(ufOrState);
  if (isTurboOrEarly) {
    return { wave: 1, uf, isRedespacho, shippingDay: 'SEGUNDA' };
  }
  // Lote Final 6 (Terceirizados Zeall): programados na Quinta (Onda 3) quando não antecipado/turbo
  if (batchCode && classifyBatchByCode(batchCode).preferThursdayWave) {
    return { wave: 3, uf, isRedespacho, shippingDay: 'QUINTA' };
  }
  if (shippingDay === 'SEGUNDA') return { wave: 1, uf, isRedespacho, shippingDay };
  if (shippingDay === 'TERCA') return { wave: 2, uf, isRedespacho, shippingDay };
  if (shippingDay === 'QUINTA') return { wave: 3, uf, isRedespacho, shippingDay };
  return { wave: 0, uf: '', isRedespacho: false, shippingDay: 'SEM_UF' };
}

export function formatSpecialWeekLabel(isoDate: string): string {
  const monday = getMondayOfWeek(isoDate);
  if (!monday) return '';
  return `Semana ${formatBRShortDate(monday)}`;
}

export function detectSpecialDeadlineCandidate(
  item: BatchItem,
  batchByCode: Map<string, { batch: ProductionBatch; metrics: ComputedBatchMetrics }>,
): { isCandidate: boolean; suggestedCategory: string; suggestedDate: string } {
  const movement = getItemMovementStatus(item);
  if (movement.isCancelled) {
    return { isCandidate: false, suggestedCategory: '', suggestedDate: '' };
  }

  const obsNorm = `${item.observacoes || ''} ${(item.badges || []).join(' ')}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  const isTurbo = /ENTREGA\s+TURBO|\bTURBO\b/.test(obsNorm);
  const isSubstitui = movement.isSubstitution;
  const validation = validateDeliveryWindow(item, batchByCode);
  const isEarly = validation.status === 'adiantado' || movement.isAnticipated;

  if (!isTurbo && !isSubstitui && !isEarly) {
    return { isCandidate: false, suggestedCategory: '', suggestedDate: '' };
  }

  let suggestedCategory = 'EMBARQUE ANTECIPADO';
  if (isTurbo) {
    suggestedCategory =
      item.productLine === 'LINHA_2'
        ? 'LINHA TURBO – ZEALL'
        : 'LINHA TURBO – NOVO CONCEITO';
  } else if (isSubstitui) {
    suggestedCategory = movement.replacesOrder
      ? `SUBSTITUIÇÃO (EX-PEDIDO ${movement.replacesOrder})`
      : 'SUBSTITUIÇÃO DE PEDIDO CANCELADO';
  }

  const suggestedDate =
    item.dataEntrega && parseISODate(item.dataEntrega)
      ? item.dataEntrega
      : validation.expectedStart || todayISO();

  return {
    isCandidate: true,
    suggestedCategory,
    suggestedDate,
  };
}

// ---------------------------------------------------------------------------
// Primary Order Identifier (PEDIDO CLIENTE/REPRE priority over internal PEDIDO)
// ---------------------------------------------------------------------------
function cleanOrderCandidate(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const norm = s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  if (['-', '—', '–', 'N/A', 'NA', 'NAO', 'SEM', 'NULL', 'UNDEFINED'].includes(norm)) {
    return '';
  }
  return s;
}

export function getPrimaryOrderNumber(
  item: Pick<BatchItem, 'pedidoClienteRep' | 'pedido' | 'isnItemLote'>,
): string {
  const rep = cleanOrderCandidate(item.pedidoClienteRep);
  if (rep) return rep;
  const internal = cleanOrderCandidate(item.pedido);
  if (internal) return internal;
  return cleanOrderCandidate(item.isnItemLote);
}

export function getSecondaryInternalOrder(
  item: Pick<BatchItem, 'pedidoClienteRep' | 'pedido'>,
): string {
  const rep = cleanOrderCandidate(item.pedidoClienteRep);
  const internal = cleanOrderCandidate(item.pedido);
  if (!rep || !internal) return '';
  return rep.toUpperCase() === internal.toUpperCase() ? '' : internal;
}

// ---------------------------------------------------------------------------
// Fabrication Type Normalization (ERP "PROD PROPRIA" / "TERC TOTAL" / "TERC PARCIAL")
// ---------------------------------------------------------------------------
export const FABRICATION_LABELS: Record<FabricationType, string> = {
  INTERNA: 'Interna (Prod. Própria)',
  TERCEIRIZADA: 'Terceirizada (Terc. Total)',
  MISTA: 'Mista (Terc. Parcial)',
};

export const FABRICATION_SHORT_LABELS: Record<FabricationType, string> = {
  INTERNA: 'Interna',
  TERCEIRIZADA: 'Terceirizada',
  MISTA: 'Mista',
};

export function normalizeFabricationType(raw: unknown): FabricationType {
  const s = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[._\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  if (!s) return 'INTERNA';

  // Must check PARCIAL / MISTA before TERC so "TERC PARCIAL" maps to MISTA, not TERCEIRIZADA
  if (s.includes('PARCIAL') || s.includes('MIST') || s.includes('HIBR')) {
    return 'MISTA';
  }

  // "TERC TOTAL", "TERCEIRIZADA", "EXTERNA" -> TERCEIRIZADA
  if (s.includes('TERC') || s.includes('EXTER') || s.includes('FORNEC')) {
    return 'TERCEIRIZADA';
  }

  // "PROD PROPRIA", "PROPRIA", "INTERNA" -> INTERNA
  if (s.includes('PROPR') || s.includes('INTERN')) {
    return 'INTERNA';
  }

  return 'INTERNA';
}

export function getFabricationShortLabel(value: FabricationType | string | undefined): string {
  if (!value || value === '—') return '—';
  const norm = normalizeFabricationType(value);
  return FABRICATION_SHORT_LABELS[norm];
}

/**
 * Returns true strictly when an item is classified as "Terceirizado Total"
 * (e.g. TERC TOTAL, TERCEIRIZADA, Compra Pronta, Serviço Externo Integral).
 * Items with partial outsourcing (MISTA / Terc. Parcial) or internal stages
 * return false so sectors like Usinagem continue receiving them normally.
 */
export function isTotallyOutsourcedItem(
  item: Pick<
    BatchItem,
    'tipoFabricacao' | 'observacoes' | 'statusPlanilha' | 'especiais' | 'badges'
  >,
): boolean {
  const fabNorm = normalizeFabricationType(item.tipoFabricacao);
  if (fabNorm === 'TERCEIRIZADA') return true;

  const combined = [
    item.tipoFabricacao,
    item.observacoes,
    item.statusPlanilha,
    item.especiais,
    ...(item.badges ?? []),
  ]
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[._\-/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  if (!combined) return false;

  if (
    /\bTERC(?:EIRIZAD[OA]|EIRIZACAO)?\s+TOTAL\b/.test(combined) ||
    /\bCOMPRA\s+PRONTA\b/.test(combined) ||
    /\bSERVICO\s+EXTERNO\s+INTEGRAL\b/.test(combined)
  ) {
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Production Routing Engine (ETAPA A, B, C, D -> Standardized Sectors)
// ---------------------------------------------------------------------------
export function normalizeProductRoutingKey(productCode: string): string {
  const clean = String(productCode || '')
    .trim()
    .toUpperCase();
  if (!clean) return '';
  return sanitizeDocId(`PROD_${clean}`);
}

function toTitleCasePt(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  const lowerWords = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'com', 'para', 'p/']);
  return cleaned
    .toLowerCase()
    .split(' ')
    .map((word, idx) => {
      if (idx > 0 && lowerWords.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

export function normalizeSectorToken(
  rawToken: string,
): { sector: ProductionSector; subAssembly: string } | null {
  const original = String(rawToken || '').replace(/\s+/g, ' ').trim();
  if (!original || original === '-' || original === '—' || original.toUpperCase() === 'NAO') {
    return null;
  }

  const norm = original
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  let sector: ProductionSector | null = null;
  if (/TAMPOS?/.test(norm)) {
    sector = 'tampos';
  } else if (/MARCENAR|USINAG|MADEIR/.test(norm)) {
    sector = 'marcenaria';
  } else if (/TAPECAR|ESTOFAR|ESTOFAD|COSTUR/.test(norm)) {
    sector = 'tapecaria';
  } else if (/PINTUR|VERNIZ|LAQUEA|ACABAMENT/.test(norm)) {
    sector = 'pintura';
  } else if (/EXPEDIC|EMBALAG|EMBARQU/.test(norm)) {
    sector = 'expedicao';
  } else if (/ALMOX|TERCEIR|ESTOQU/.test(norm)) {
    sector = 'almoxarifado';
  } else if (/MONTAG|ESTRUTUR|\bBASE\b/.test(norm)) {
    sector = 'montagem';
  }

  if (!sector) return null;

  // Format clean sub-assembly / instruction text for the shop-floor leader sheet
  // e.g. "tampo" -> "Tampo", "base montagem" -> "Base", "caixa marcenaria" -> "Caixa", "pinturA" -> "Pintura"
  const sectorRedundantRegex: Record<ProductionSector, RegExp> = {
    marcenaria: /\bmarcenaria\b/gi,
    tampos: /\btampos?\b/gi,
    montagem: /\bmontagem\b/gi,
    pintura: /\bpintura\b/gi,
    tapecaria: /\btape[cç]aria\b/gi,
    expedicao: /\bexpedi[cç][aã]o\b/gi,
    almoxarifado: /\balmoxarifado\b/gi,
  };

  const stripped = original
    .replace(sectorRedundantRegex[sector], ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const strippedNorm = stripped
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  let cleanSub: string;
  if (sector === 'tampos' && !stripped) {
    cleanSub = toTitleCasePt(original); // "Tampo" or "Tampos"
  } else if (
    stripped &&
    strippedNorm !== 'FINAL' &&
    strippedNorm !== 'GERAL' &&
    strippedNorm !== 'DE' &&
    strippedNorm !== 'DA' &&
    strippedNorm !== 'DO'
  ) {
    cleanSub = toTitleCasePt(stripped);
  } else {
    cleanSub = toTitleCasePt(original);
  }

  const subAssembly = cleanSub.slice(0, 120) || PRODUCTION_SECTOR_LABELS[sector];
  return { sector, subAssembly };
}

export function parseRoutingStages(
  etapaA?: string,
  etapaB?: string,
  etapaC?: string,
  etapaD?: string,
  etapaE?: string,
): RoutingStage[] {
  const inputs: Array<{ etapa: RoutingStepCode; raw: string }> = [
    { etapa: 'A', raw: String(etapaA || '').trim() },
    { etapa: 'B', raw: String(etapaB || '').trim() },
    { etapa: 'C', raw: String(etapaC || '').trim() },
    { etapa: 'D', raw: String(etapaD || '').trim() },
    { etapa: 'E', raw: String(etapaE || '').trim() },
  ];

  const stages: RoutingStage[] = [];
  const usedKeys = new Set<string>();

  for (const { etapa, raw } of inputs) {
    if (!raw) continue;
    const rawParts = raw
      .split(/\s*\+\s*/)
      .map((p) => p.trim())
      .filter(Boolean);

    const parsedParts: Array<{ sector: ProductionSector; subAssembly: string }> = [];
    for (const part of rawParts) {
      const normalized = normalizeSectorToken(part);
      if (normalized) {
        parsedParts.push(normalized);
      }
    }

    const isParallel = parsedParts.length > 1;
    for (const part of parsedParts) {
      if (stages.length >= 16) break;
      let key = `${etapa}_${part.sector}`;
      let suffix = 2;
      while (usedKeys.has(key)) {
        key = `${etapa}_${part.sector}_${suffix}`;
        suffix++;
      }
      usedKeys.add(key);
      stages.push({
        key,
        etapa,
        sector: part.sector,
        subAssembly: part.subAssembly,
        parallel: isParallel,
      });
    }
  }

  return stages;
}

export function hasTapecariaInRouting(
  stages: RoutingStage[],
  rawEtapas?: Array<string | undefined>,
): boolean {
  if (stages.some((st) => st.sector === 'tapecaria')) {
    return true;
  }
  if (rawEtapas && rawEtapas.length > 0) {
    return rawEtapas.some((raw) => {
      if (!raw) return false;
      const norm = String(raw)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();
      return /TAPECAR|ESTOFAR|ESTOFAD|COSTUR/.test(norm);
    });
  }
  return false;
}

const ETAPA_RANK: Record<RoutingStepCode, number> = { A: 1, B: 2, C: 3, D: 4, E: 5 };

export function getNextStageLabel(stages: RoutingStage[], currentStage: RoutingStage): string {
  const currentRank = ETAPA_RANK[currentStage.etapa];
  const laterStages = stages.filter((s) => ETAPA_RANK[s.etapa] > currentRank);
  if (laterStages.length === 0) {
    return currentStage.sector === 'expedicao' ? 'Embarque Final' : 'Expedição / Embarque';
  }
  const nextRank = Math.min(...laterStages.map((s) => ETAPA_RANK[s.etapa]));
  const nextGroup = laterStages.filter((s) => ETAPA_RANK[s.etapa] === nextRank);
  const uniqueNames = Array.from(new Set(nextGroup.map((s) => PRODUCTION_SECTOR_LABELS[s.sector])));
  return uniqueNames.join(' + ');
}

export function computeRoutingCompletion(
  stages: RoutingStage[],
  stageProgress?: Record<string, StageStatus>,
): { total: number; done: number; inProgress: number; pct: number } {
  const total = stages.length;
  if (total === 0) {
    return { total: 0, done: 0, inProgress: 0, pct: 0 };
  }
  let done = 0;
  let inProgress = 0;
  for (const st of stages) {
    const status = stageProgress?.[st.key] ?? 'pendente';
    if (status === 'concluido') done++;
    else if (status === 'em_andamento') inProgress++;
  }
  return {
    total,
    done,
    inProgress,
    pct: Math.round((done / total) * 100),
  };
}

export function nextStageStatus(current: StageStatus): StageStatus {
  if (current === 'pendente') return 'em_andamento';
  if (current === 'em_andamento') return 'concluido';
  return 'pendente';
}

// ---------------------------------------------------------------------------
// Completion & Overdue Tracking (Baixa de Concluídos & Transporte de Atrasados)
// ---------------------------------------------------------------------------
export function isBatchItemCompleted(
  item: Pick<BatchItem, 'queueStatus' | 'shippingStatus' | 'productionStatus' | 'stageProgress'>,
  routingStages: RoutingStage[],
): boolean {
  if (
    item.queueStatus === 'embarcado' ||
    item.shippingStatus === 'embarcado' ||
    item.productionStatus === 'concluido'
  ) {
    return true;
  }
  if (routingStages.length > 0) {
    return routingStages.every((st) => (item.stageProgress?.[st.key] ?? 'pendente') === 'concluido');
  }
  return false;
}

export function computeOverdueInfo(
  factoryDeadlineDate: string,
  isCompleted: boolean,
  referenceTodayISO: string = todayISO(),
): { isOverdue: boolean; overdueDays: number; label: string } {
  if (isCompleted || !factoryDeadlineDate || !parseISODate(factoryDeadlineDate)) {
    return { isOverdue: false, overdueDays: 0, label: '' };
  }
  if (factoryDeadlineDate < referenceTodayISO) {
    const days = Math.max(1, diffCalendarDays(factoryDeadlineDate, referenceTodayISO));
    return {
      isOverdue: true,
      overdueDays: days,
      label: days === 1 ? 'ATRASADO (1 dia)' : `ATRASADO (${days} dias)`,
    };
  }
  return { isOverdue: false, overdueDays: 0, label: '' };
}

// ---------------------------------------------------------------------------
// BI Dashboard Helpers (Região IBGE, Tipo de Lote, Grupo de Produtos)
// ---------------------------------------------------------------------------
export type BrazilRegion =
  | 'Sul'
  | 'Sudeste'
  | 'Norte'
  | 'Nordeste'
  | 'Centro-Oeste'
  | 'Sem UF';

export const BRAZIL_REGIONS: Exclude<BrazilRegion, 'Sem UF'>[] = [
  'Sul',
  'Sudeste',
  'Norte',
  'Nordeste',
  'Centro-Oeste',
];

const UF_TO_REGION: Record<string, Exclude<BrazilRegion, 'Sem UF'>> = {
  // Sul
  PR: 'Sul',
  RS: 'Sul',
  SC: 'Sul',
  // Sudeste
  ES: 'Sudeste',
  MG: 'Sudeste',
  RJ: 'Sudeste',
  SP: 'Sudeste',
  // Norte
  AC: 'Norte',
  AM: 'Norte',
  AP: 'Norte',
  PA: 'Norte',
  RO: 'Norte',
  RR: 'Norte',
  TO: 'Norte',
  // Nordeste
  AL: 'Nordeste',
  BA: 'Nordeste',
  CE: 'Nordeste',
  MA: 'Nordeste',
  PB: 'Nordeste',
  PE: 'Nordeste',
  PI: 'Nordeste',
  RN: 'Nordeste',
  SE: 'Nordeste',
  // Centro-Oeste
  DF: 'Centro-Oeste',
  GO: 'Centro-Oeste',
  MS: 'Centro-Oeste',
  MT: 'Centro-Oeste',
};

export function getBrazilRegion(ufOrState: string): BrazilRegion {
  const uf = normalizeUF(ufOrState);
  if (!uf) return 'Sem UF';
  return UF_TO_REGION[uf] ?? 'Sem UF';
}

export const CANONICAL_LOT_TYPES = [
  'Regular',
  'Assistência',
  'Est. Mercado',
  'Especiais',
  'Estoque Franquias',
  'Protótipo',
  'Zeall',
] as const;

export function normalizeTipoLoteLabel(raw: string | undefined): string {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '-' || cleaned === '—') return 'Regular';

  const norm = cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();

  if (norm === 'REGULAR' || norm.includes('REGULAR')) return 'Regular';
  if (norm.includes('ASSIST')) return 'Assistência';
  if (norm.includes('MERCAD')) return 'Est. Mercado';
  if (norm.includes('FRANQU')) return 'Estoque Franquias';
  if (norm.includes('ESPECIA')) return 'Especiais';
  if (norm.includes('PROTOT')) return 'Protótipo';
  if (norm.includes('ZEALL')) return 'Zeall';

  return toTitleCasePt(cleaned);
}

export function normalizeProductGroupLabel(
  grupoProdutos: string | undefined,
  tipoProduto?: string | undefined,
): string {
  const primary = String(grupoProdutos || '').replace(/\s+/g, ' ').trim();
  const fallback = String(tipoProduto || '').replace(/\s+/g, ' ').trim();
  const chosen =
    primary && primary !== '-' && primary !== '—'
      ? primary
      : fallback && fallback !== '-' && fallback !== '—'
        ? fallback
        : '';
  if (!chosen) return 'Não informado';
  return toTitleCasePt(chosen);
}

export function resolveItemExercise(
  item: Pick<BatchItem, 'exercicio' | 'lote' | 'dataEntrega'>,
  batchExercise?: number,
): string {
  const ex = String(item.exercicio || '').trim();
  if (/^\d{4}$/.test(ex)) return ex;
  if (/^\d{2}$/.test(ex)) return `20${ex}`;
  if (batchExercise && batchExercise >= 2000) return String(batchExercise);
  const lotePrefix = String(item.lote || '').trim().match(/^(\d{2})\//);
  if (lotePrefix) return `20${lotePrefix[1]}`;
  const dateYear = String(item.dataEntrega || '').trim().match(/^(\d{4})-/);
  if (dateYear) return dateYear[1];
  return 'Sem Exercício';
}






