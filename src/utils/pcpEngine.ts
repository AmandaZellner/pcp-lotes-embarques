import type {
  BatchItem,
  FactoryCalendarException,
  ProductLine,
  ProductionBatch,
  ShippingDay,
  SpecialStatus,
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

export function buildCalendarWeightMap(
  exceptions: FactoryCalendarException[],
): Map<string, CalendarWeightInfo> {
  const map = new Map<string, CalendarWeightInfo>();

  for (const ex of exceptions) {
    if (!parseISODate(ex.date)) continue;

    if (ex.type === 'ferias_coletivas') {
      const endISO = ex.endDate && parseISODate(ex.endDate) ? ex.endDate : ex.date;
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
      // feriado
      map.set(ex.date, {
        weight: 0,
        reason: ex.title,
        type: 'feriado',
      });
    }
  }

  return map;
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

export function getWeekWorkdays(
  mondayISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
): { workdays: number; exceptions: Array<{ date: string; info: CalendarWeightInfo }> } {
  let workdays = 0;
  const weekExceptions: Array<{ date: string; info: CalendarWeightInfo }> = [];
  for (let i = 0; i < 7; i++) {
    const dayISO = addDaysISO(mondayISO, i);
    const info = getDayWorkWeight(dayISO, weightMap);
    workdays += info.weight;
    if (info.type !== 'normal' && info.type !== 'fim_de_semana') {
      weekExceptions.push({ date: dayISO, info });
    }
  }
  return { workdays: Math.round(workdays * 10) / 10, exceptions: weekExceptions };
}

export function calculateRealWorkdays(
  startISO: string,
  endISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
  fallbackVacationCalendarDays = 0,
): { workdays: number; calendarVacationDaysFound: number } {
  if (!parseISODate(startISO) || !parseISODate(endISO) || endISO < startISO) {
    return { workdays: 0, calendarVacationDaysFound: 0 };
  }

  let total = 0;
  let vacationHits = 0;
  let cursor = addDaysISO(startISO, 1);
  let guard = 0;
  while (cursor && cursor <= endISO && guard < 450) {
    const info = getDayWorkWeight(cursor, weightMap);
    total += info.weight;
    if (info.type === 'ferias_coletivas') {
      vacationHits++;
    }
    cursor = addDaysISO(cursor, 1);
    guard++;
  }

  // If the batch specifies collectiveVacationDays but no ferias_coletivas entries overlap this window,
  // deduct approximate weekdays (5/7) so Dias Úteis Reais immediately reflects the vacation impact.
  if (fallbackVacationCalendarDays > 0 && vacationHits === 0) {
    const approxBusinessVacationDays = Math.round((fallbackVacationCalendarDays * 5) / 7);
    total = Math.max(0, total - approxBusinessVacationDays);
  }

  return {
    workdays: Math.round(total * 10) / 10,
    calendarVacationDaysFound: vacationHits,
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
// Batch Lead-Time & Expedition Window Calculation
// ---------------------------------------------------------------------------
export interface ComputedBatchMetrics {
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
  realHoursL1: number; // realWorkdaysL1 * (baseWeeklyHours / 5) -> 8.4h/day
  realHoursL2: number; // realWorkdaysL2 * (baseWeeklyHours / 5) -> 8.4h/day
  line1PieceGoal: number;
  line2PieceGoal: number;
  line1UpGoal: number;
  line2UpGoal: number;
  pcpWeekMonday: string;
  pcpWeekFriday: string;
  pcpWeekNum: number;
  pcpWeekWorkdays: number;
  effectiveHoursInPcpWeek: number; // 42h * (workdays / 5)
}

export function computeBatchMetrics(
  batch: ProductionBatch,
  weightMap: Map<string, CalendarWeightInfo>,
): ComputedBatchMetrics {
  const lead1 = batch.line1LeadDays || 62;
  const extra2 = batch.line2ExtraDays ?? 7;

  const autoTarget1 = addDaysISO(batch.pcpScheduleDate, lead1);
  const autoTarget2 = addDaysISO(batch.pcpScheduleDate, lead1 + extra2);

  const hasCustomL1 = Boolean(batch.line1ExpStart && parseISODate(batch.line1ExpStart));
  const hasCustomL2 = Boolean(batch.line2ExpStart && parseISODate(batch.line2ExpStart));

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

  const expeditionWeekLine2Start = hasCustomL2
    ? batch.line2ExpStart!
    : getMondayOfWeek(autoTarget2);
  const expeditionWeekLine2End =
    batch.line2ExpEnd && parseISODate(batch.line2ExpEnd)
      ? batch.line2ExpEnd
      : hasCustomL2
        ? getFridayOfWeek(batch.line2ExpStart!)
        : getFridayOfWeek(autoTarget2);
  const expeditionDateLine2 = hasCustomL2 ? expeditionWeekLine2Start : autoTarget2;
  const expeditionWeekLine2Num = getISOWeekNumber(expeditionWeekLine2Start);

  const salesDur = calculateSalesDuration(batch.salesStartDate, batch.salesEndDate, weightMap);

  const contaComL1 = diffCalendarDays(batch.salesEndDate, expeditionDateLine1);
  const contaComStartL1 = diffCalendarDays(batch.salesStartDate, expeditionDateLine1);
  const contaComL2 = diffCalendarDays(batch.salesEndDate, expeditionDateLine2);
  const contaComStartL2 = diffCalendarDays(batch.salesStartDate, expeditionDateLine2);
  const contaFabL1 = diffCalendarDays(batch.pcpScheduleDate, expeditionDateLine1);
  const contaFabL2 = diffCalendarDays(batch.pcpScheduleDate, expeditionDateLine2);

  const wd1 = calculateRealWorkdays(
    batch.pcpScheduleDate,
    expeditionDateLine1,
    weightMap,
    batch.collectiveVacationDays,
  );
  const wd2 = calculateRealWorkdays(
    batch.pcpScheduleDate,
    expeditionDateLine2,
    weightMap,
    batch.collectiveVacationDays,
  );

  const baseHours = batch.baseWeeklyHours || 42;
  const hoursPerDay = baseHours / 5; // 8.4h/dia para jornada 5x2 de 42h
  const realHoursL1 = Math.round(wd1.workdays * hoursPerDay * 10) / 10;
  const realHoursL2 = Math.round(wd2.workdays * hoursPerDay * 10) / 10;

  const line1PieceGoal =
    typeof batch.line1PieceGoal === 'number'
      ? batch.line1PieceGoal
      : Math.round(batch.weeklyPieceGoal * 0.75);
  const line2PieceGoal =
    typeof batch.line2PieceGoal === 'number'
      ? batch.line2PieceGoal
      : Math.max(0, batch.weeklyPieceGoal - line1PieceGoal);

  const line1UpGoal =
    typeof batch.line1UpGoal === 'number'
      ? batch.line1UpGoal
      : Math.round(batch.weeklyUpGoal * 0.75 * 10) / 10;
  const line2UpGoal =
    typeof batch.line2UpGoal === 'number'
      ? batch.line2UpGoal
      : Math.max(0, Math.round((batch.weeklyUpGoal - line1UpGoal) * 10) / 10);

  const pcpWeekMonday = getMondayOfWeek(batch.pcpScheduleDate);
  const pcpWeekFriday = getFridayOfWeek(batch.pcpScheduleDate);
  const pcpWeekNum = getISOWeekNumber(batch.pcpScheduleDate);
  const { workdays: pcpWeekWorkdays } = getWeekWorkdays(pcpWeekMonday, weightMap);
  const effectiveHoursInPcpWeek = Math.round(((baseHours * pcpWeekWorkdays) / 5) * 10) / 10;

  return {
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
// Automatic Badge & Nº PES Extraction from OBSERVAÇÕES + ESPECIAIS
// ---------------------------------------------------------------------------
export function extractObservationsMetadata(
  observacoes: string,
  especiais: string,
  tipoFabricacao: string,
): {
  pesCode: string;
  badges: string[];
  isSpecial: boolean;
} {
  const raw = `${observacoes || ''} ${especiais || ''}`.trim();
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  const badges: string[] = [];
  let pesCode = '';

  // Extract Nº PES with code (e.g., "Nº PES 4521", "PES: 1098/26", "PES-332", "N° PES 2027-01")
  const pesMatch = raw.match(/(?:N[º°O.]?\s*)?PES[\s:.\-#]*([A-Z0-9][A-Z0-9/\-.]{1,24})/i);
  if (pesMatch) {
    pesCode = `PES ${pesMatch[1].trim().toUpperCase()}`.slice(0, 64);
    badges.push(`Nº ${pesCode}`);
  } else if (/\bPES\b/.test(normalized) || /PRODUTO\s+ESPECIAL/.test(normalized)) {
    pesCode = 'PES S/N';
    badges.push('Nº PES');
  }

  if (/ENTREGA\s+TURBO|\bTURBO\b/.test(normalized)) {
    badges.push('ENTREGA TURBO');
  }

  if (/SUBSTITUI\s+(?:O\s+)?PEDIDO|SUBSTITUICAO\s+DE\s+PEDIDO/.test(normalized)) {
    badges.push('SUBSTITUI O PEDIDO');
  }

  if (/CAIXA\s+DE\s+PAPELAO|CX\.?\s*(?:DE\s*)?PAPELAO|EMBALAGEM\s+PAPELAO/.test(normalized)) {
    badges.push('CAIXA DE PAPELÃO');
  }

  if (
    /PENDENC|PENDENTE\s+DE\s+CADASTRO|CADASTRO\s+PENDENTE|AGUARDANDO\s+CADASTRO|TROCA\s+DE\s+|PENDENCIA\s+TROCA|DEFINIR\s+/.test(
      normalized,
    )
  ) {
    badges.push('PENDÊNCIA CADASTRO/TROCA');
  }

  const especiaisNorm = (especiais || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();

  const hasEspeciaisFlag =
    especiaisNorm.length > 0 &&
    !['NAO', 'N', 'NO', '0', '-', 'PADRAO', 'NORMAL', 'N/A'].includes(especiaisNorm);

  const isOutsourcedOrMixed = tipoFabricacao === 'TERCEIRIZADA' || tipoFabricacao === 'MISTA';
  const isSpecial = Boolean(pesCode) || hasEspeciaisFlag || isOutsourcedOrMixed;

  return {
    pesCode,
    badges: badges.slice(0, 10),
    isSpecial,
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

export const SEGUNDA_UFS = new Set(['SP', 'AC', 'AM', 'AP', 'RO', 'RR', 'TO']);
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
  'PA',
]);
export const REDESPACHO_UFS = new Set(['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO']);

export function normalizeUF(rawState: string): string {
  if (!rawState) return '';
  const cleaned = rawState
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();

  if (VALID_UFS.has(cleaned)) return cleaned;
  if (STATE_NAME_TO_UF[cleaned]) return STATE_NAME_TO_UF[cleaned];

  // Try matching suffix/prefix like "SP - SAO PAULO" or "SAO PAULO / SP"
  const tokenMatch = cleaned.match(/\b([A-Z]{2})\b/);
  if (tokenMatch && VALID_UFS.has(tokenMatch[1])) {
    return tokenMatch[1];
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
