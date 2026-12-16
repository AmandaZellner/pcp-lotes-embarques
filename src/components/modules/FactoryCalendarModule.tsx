import React, { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  CalendarExceptionType,
  CalendarScope,
  FactoryCalendarException,
  ProductionBatch,
  SectorEmployee,
  SectorHeadcountMap,
  TeamVacationKind,
  TeamVacationRecord,
} from '../../types/pcp';
import {
  getCalendarScopeLabel,
  isAbsenceActiveOnDate,
  isCollectiveVacationKind,
  isIndividualAbsenceKind,
  isStandardCalendarScope,
  PRODUCTION_SECTORS,
  TEAM_ABSENCE_KIND_LABELS,
  TEAM_ABSENCE_SHORT_LABELS,
} from '../../types/pcp';
import { CalendarSectorSelect } from '../CalendarSectorSelect';
import type {
  CalendarExceptionInput,
  SectorEmployeeInput,
  TeamVacationInput,
} from '../../hooks/usePcpData';
import {
  buildCalendarWeightMap,
  computeWorkdaysInRange,
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  formatInt,
  getActiveVacationsInRange,
  getMondayOfWeek,
  getMonthDateBounds,
  getWeeksForYear,
  todayISO,
} from '../../utils/pcpEngine';

function normalizeEmployeeKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  calendarExceptions: FactoryCalendarException[];
  teamVacations: TeamVacationRecord[];
  sectorEmployees?: SectorEmployee[];
  sectorHeadcounts?: SectorHeadcountMap;
  canManage: boolean;
  loading: boolean;
  onSaveException: (input: CalendarExceptionInput) => Promise<void>;
  onDeleteException: (id: string) => Promise<void>;
  onSaveTeamVacation: (input: TeamVacationInput) => Promise<void>;
  onDeleteTeamVacation: (id: string) => Promise<void>;
  onSaveSectorEmployee?: (input: SectorEmployeeInput) => Promise<void>;
  onDeleteSectorEmployee?: (employeeId: string) => Promise<void>;
  onSaveSectorHeadcounts?: (next: SectorHeadcountMap) => Promise<void>;
  onSeedExceptions: (year: number) => Promise<void>;
}

const MONTH_NAMES = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
];

const EXCEPTION_TYPE_LABELS: Record<CalendarExceptionType, string> = {
  feriado: 'Feriado (0 dia útil)',
  ponte: 'Ponte / Emenda (0 dia útil)',
  ferias_coletivas: 'Férias Coletivas (0 dia útil)',
  troca_feriado: 'Troca de Feriado',
  meio_turno: 'Meio-Turno / Jornada Reduzida (0,5 dia)',
};

const EMPTY_EXCEPTION: CalendarExceptionInput = {
  date: '2027-04-30',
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

const EMPTY_EMPLOYEE: SectorEmployeeInput = {
  name: '',
  sector: 'tampos',
  roleTitle: '',
};

export function FactoryCalendarModule({
  batches,
  batchItems,
  calendarExceptions,
  teamVacations,
  sectorEmployees = [],
  sectorHeadcounts = {},
  canManage,
  loading,
  onSaveException,
  onDeleteException,
  onSaveTeamVacation,
  onDeleteTeamVacation,
  onSaveSectorEmployee,
  onDeleteSectorEmployee,
  onSeedExceptions,
}: Props) {
  const [selectedYear, setSelectedYear] = useState<number>(2027);
  const [selectedMonth, setSelectedMonth] = useState<number | 'ALL'>('ALL');
  const [nominalWeeklyUpCap, setNominalWeeklyUpCap] = useState<number>(4200);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<CalendarExceptionInput>(EMPTY_EXCEPTION);
  const [vacModalOpen, setVacModalOpen] = useState(false);
  const [vacCategory, setVacCategory] = useState<
    'coletiva_setor' | 'individual' | 'atestado' | 'afastamento' | 'falta_justificada'
  >('individual');
  const [vacIndeterminate, setVacIndeterminate] = useState(false);
  const [vacForm, setVacForm] = useState<TeamVacationInput>(EMPTY_VACATION);
  const [empForm, setEmpForm] = useState<SectorEmployeeInput>(EMPTY_EMPLOYEE);
  const [rosterSectorFilter, setRosterSectorFilter] = useState<string>('ALL');
  const [expandedSectors, setExpandedSectors] = useState<Record<string, boolean>>({});
  const [savingEmployee, setSavingEmployee] = useState(false);
  const [empSavedMsg, setEmpSavedMsg] = useState<string | null>(null);
  const [empErrorMsg, setEmpErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const rosterSortedForVacation = useMemo(() => {
    const selectedSec = vacForm.sector === 'fabrica_geral' ? '' : vacForm.sector;
    return [...sectorEmployees].sort((a, b) => {
      const aMatch = selectedSec && a.sector === selectedSec ? 0 : 1;
      const bMatch = selectedSec && b.sector === selectedSec ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      const secCmp = getCalendarScopeLabel(a.sector).localeCompare(
        getCalendarScopeLabel(b.sector),
        'pt-BR',
      );
      if (secCmp !== 0) return secCmp;
      return a.name.localeCompare(b.name, 'pt-BR');
    });
  }, [sectorEmployees, vacForm.sector]);

  const knownEmployeeNames = useMemo(() => {
    const set = new Set<string>();
    for (const emp of sectorEmployees) {
      if (emp.name.trim()) set.add(emp.name.trim());
    }
    for (const v of teamVacations) {
      if (isIndividualAbsenceKind(v.kind) && v.employeeName.trim()) {
        set.add(v.employeeName.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [sectorEmployees, teamVacations]);

  const savedCustomSectors = useMemo(() => {
    const set = new Set<string>();
    const addIfCustom = (raw?: string | null) => {
      const sc = String(raw || '').trim();
      if (sc && sc !== 'retoque_acabamento' && !isStandardCalendarScope(sc)) set.add(sc);
    };
    for (const ex of calendarExceptions) addIfCustom(ex.scope);
    for (const v of teamVacations) addIfCustom(v.sector);
    for (const emp of sectorEmployees) addIfCustom(emp.sector);
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [calendarExceptions, teamVacations, sectorEmployees]);

  const weightMap = useMemo(
    () => buildCalendarWeightMap(calendarExceptions, { teamVacations }),
    [calendarExceptions, teamVacations],
  );

  const today = useMemo(() => todayISO(), []);
  const monthIndicator = useMemo(() => {
    const [currYStr, currMStr] = today.split('-');
    const targetYear = selectedMonth === 'ALL' ? Number(currYStr) || selectedYear : selectedYear;
    const targetMonthIdx =
      selectedMonth === 'ALL' ? (Number(currMStr) || 1) - 1 : selectedMonth;
    const bounds = getMonthDateBounds(targetYear, targetMonthIdx);
    const wd = computeWorkdaysInRange(bounds.startISO, bounds.endISO, weightMap, today, 42);
    const vacs = getActiveVacationsInRange(
      bounds.startISO,
      bounds.endISO,
      teamVacations,
      calendarExceptions,
    );
    return {
      label: `${String(targetMonthIdx + 1).padStart(2, '0')}/${targetYear}`,
      ...wd,
      vacSummary: vacs,
    };
  }, [today, selectedYear, selectedMonth, weightMap, teamVacations, calendarExceptions]);

  // Map batch items by batch code
  const itemsByBatchCode = useMemo(() => {
    const map = new Map<
      string,
      { pieces: number; upsInterna: number; upsTerceirizada: number; upsMista: number; upsTotal: number }
    >();
    for (const item of batchItems) {
      const code = item.lote.trim().toUpperCase();
      const curr = map.get(code) ?? {
        pieces: 0,
        upsInterna: 0,
        upsTerceirizada: 0,
        upsMista: 0,
        upsTotal: 0,
      };
      curr.pieces += item.quantidade;
      curr.upsTotal += item.upTotal;
      if (item.tipoFabricacao === 'TERCEIRIZADA') curr.upsTerceirizada += item.upTotal;
      else if (item.tipoFabricacao === 'MISTA') curr.upsMista += item.upTotal;
      else curr.upsInterna += item.upTotal;
      map.set(code, curr);
    }
    return map;
  }, [batchItems]);

  // Group batches by PCP schedule week Monday
  const batchesByWeekMonday = useMemo(() => {
    const map = new Map<string, ProductionBatch[]>();
    for (const b of batches) {
      const mon = getMondayOfWeek(b.pcpScheduleDate);
      if (!mon) continue;
      const list = map.get(mon) ?? [];
      list.push(b);
      map.set(mon, list);
    }
    return map;
  }, [batches]);

  const yearWeeks = useMemo(() => {
    const buckets = getWeeksForYear(selectedYear, weightMap);
    return buckets.map((wk) => {
      const weekBatches = batchesByWeekMonday.get(wk.mondayISO) ?? [];
      const batchCodes = weekBatches.map((b) => b.batchCode);
      const pieceGoal = weekBatches.reduce((acc, b) => acc + b.weeklyPieceGoal, 0);
      const batchUpGoal = weekBatches.reduce((acc, b) => acc + b.weeklyUpGoal, 0);

      let programmedPieces = 0;
      let upsInterna = 0;
      let upsTerceirizada = 0;
      let upsMista = 0;
      let upsTotal = 0;

      for (const b of weekBatches) {
        const agg = itemsByBatchCode.get(b.batchCode.trim().toUpperCase());
        if (agg) {
          programmedPieces += agg.pieces;
          upsInterna += agg.upsInterna;
          upsTerceirizada += agg.upsTerceirizada;
          upsMista += agg.upsMista;
          upsTotal += agg.upsTotal;
        }
      }

      // Adjusted 42h/week capacity scaled by effective workdays (5 days = 42h)
      const capacityUps42h =
        batchUpGoal > 0
          ? batchUpGoal
          : Math.round((nominalWeeklyUpCap * wk.workdays) / 5);

      const dailyGoalAvg = wk.workdays > 0 ? pieceGoal / wk.workdays : 0;
      const dailyProgAvg = wk.workdays > 0 ? programmedPieces / wk.workdays : 0;
      const occupancyPct =
        pieceGoal > 0
          ? (programmedPieces / pieceGoal) * 100
          : capacityUps42h > 0
            ? (upsTotal / capacityUps42h) * 100
            : 0;

      let statusLabel = 'Sem lote';
      let statusTone = 'text-slate-400';
      if (wk.workdays === 0) {
        statusLabel = 'Férias / Parada';
        statusTone = 'text-amber-700 font-medium';
      } else if (weekBatches.length === 0) {
        statusLabel = 'Livre / Sem lote';
        statusTone = 'text-slate-400';
      } else if (occupancyPct > 105) {
        statusLabel = 'Sobrecarga';
        statusTone = 'text-red-700 font-semibold';
      } else if (occupancyPct >= 90) {
        statusLabel = 'Capacidade cheia';
        statusTone = 'text-emerald-700 font-medium';
      } else if (occupancyPct >= 50) {
        statusLabel = 'Em ocupação';
        statusTone = 'text-blue-700 font-medium';
      } else {
        statusLabel = 'Abaixo da meta';
        statusTone = 'text-amber-700';
      }

      return {
        ...wk,
        weekLabel: `S${String(wk.isoWeek).padStart(2, '0')}`,
        batchCodes,
        pieceGoal,
        programmedPieces,
        dailyGoalAvg,
        dailyProgAvg,
        upsInterna: Math.round(upsInterna * 10) / 10,
        upsTerceirizada: Math.round(upsTerceirizada * 10) / 10,
        upsMista: Math.round(upsMista * 10) / 10,
        upsTotal: Math.round(upsTotal * 10) / 10,
        capacityUps42h,
        occupancyPct,
        statusLabel,
        statusTone,
      };
    });
  }, [selectedYear, weightMap, batchesByWeekMonday, itemsByBatchCode, nominalWeeklyUpCap]);

  const visibleWeeks = useMemo(() => {
    if (selectedMonth === 'ALL') return yearWeeks;
    return yearWeeks.filter((w) => w.monthIndex === selectedMonth);
  }, [yearWeeks, selectedMonth]);

  // Chart focuses on weeks that have batches or selected month (for clean readability)
  const chartWeeks = useMemo(() => {
    if (selectedMonth !== 'ALL') return visibleWeeks;
    const withActivity = visibleWeeks.filter(
      (w) => w.batchCodes.length > 0 || w.upsTotal > 0 || w.exceptions.length > 0,
    );
    return withActivity.length >= 4 ? withActivity.slice(0, 20) : visibleWeeks.slice(0, 16);
  }, [visibleWeeks, selectedMonth]);

  const totals = useMemo(() => {
    return visibleWeeks.reduce(
      (acc, w) => {
        acc.workdays += w.workdays;
        acc.interna += w.upsInterna;
        acc.terceirizada += w.upsTerceirizada;
        acc.mista += w.upsMista;
        acc.capacity += w.capacityUps42h;
        return acc;
      },
      { workdays: 0, interna: 0, terceirizada: 0, mista: 0, capacity: 0 },
    );
  }, [visibleWeeks]);

  const openCreateException = () => {
    setForm({ ...EMPTY_EXCEPTION, date: `${selectedYear}-04-30`, scope: 'fabrica_geral' });
    setModalOpen(true);
  };

  const openEditException = (ex: FactoryCalendarException) => {
    setForm({
      id: ex.id,
      date: ex.date,
      endDate: ex.endDate,
      type: ex.type,
      workdayWeight: ex.workdayWeight,
      title: ex.title,
      scope: ex.scope || 'fabrica_geral',
      swappedWithDate: ex.swappedWithDate,
      notes: ex.notes,
    });
    setModalOpen(true);
  };

  const handleSaveException = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanScope = String(form.scope || '').trim();
    if (!form.title.trim() || !form.date || !cleanScope) return;
    setSaving(true);
    try {
      await onSaveException({ ...form, scope: cleanScope as CalendarScope });
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const openCreateVacation = () => {
    setVacCategory('individual');
    setVacIndeterminate(false);
    setVacForm({ ...EMPTY_VACATION, startDate: today, endDate: today });
    setVacModalOpen(true);
  };

  const openEditVacation = (vac: TeamVacationRecord) => {
    setVacCategory(
      isCollectiveVacationKind(vac.kind)
        ? 'coletiva_setor'
        : (vac.kind as 'individual' | 'atestado' | 'afastamento' | 'falta_justificada'),
    );
    setVacIndeterminate(isIndividualAbsenceKind(vac.kind) && !vac.endDate);
    setVacForm({
      id: vac.id,
      kind: vac.kind,
      employeeName: vac.employeeName,
      sector: vac.sector,
      startDate: vac.startDate,
      endDate: vac.endDate,
      notes: vac.notes,
    });
    setVacModalOpen(true);
  };

  const handleSaveVacation = async (e: React.FormEvent) => {
    e.preventDefault();
    const isIndividual = vacCategory !== 'coletiva_setor';
    const isIndeterminate = isIndividual && vacIndeterminate;

    if (!vacForm.startDate) return;
    if (!isIndeterminate && (!vacForm.endDate || vacForm.endDate < vacForm.startDate)) return;

    const cleanSector = String(vacForm.sector || '').trim();
    if (!cleanSector) return;

    const effectiveKind: TeamVacationKind =
      vacCategory === 'coletiva_setor'
        ? cleanSector === 'fabrica_geral'
          ? 'coletiva'
          : 'setor'
        : vacCategory;

    const effectiveSector: CalendarScope =
      isIndividual && cleanSector === 'fabrica_geral'
        ? 'tampos'
        : (cleanSector as CalendarScope);

    const effectiveName =
      vacForm.employeeName.trim() ||
      (effectiveKind === 'coletiva'
        ? 'Férias Coletivas — Fábrica Geral'
        : effectiveKind === 'setor'
          ? `Férias do Setor — ${getCalendarScopeLabel(effectiveSector)}`
          : '');

    if (!effectiveName) return;

    setSaving(true);
    try {
      await onSaveTeamVacation({
        ...vacForm,
        kind: effectiveKind,
        sector: effectiveSector,
        employeeName: effectiveName,
        endDate: isIndeterminate ? '' : vacForm.endDate,
      });
      setVacModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const rosterSectorGroups = useMemo(() => {
    const sectorOrder: string[] = [...PRODUCTION_SECTORS];
    const extraSectors = new Set<string>();
    for (const emp of sectorEmployees) {
      if (emp.sector && !sectorOrder.includes(emp.sector)) {
        extraSectors.add(emp.sector);
      }
    }
    const allSectorKeys = [
      ...sectorOrder,
      ...Array.from(extraSectors).sort((a, b) =>
        getCalendarScopeLabel(a).localeCompare(getCalendarScopeLabel(b), 'pt-BR'),
      ),
    ];

    return allSectorKeys.map((secKey) => {
      const employees = sectorEmployees
        .filter((e) => e.sector === secKey)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

      const collectiveStop =
        calendarExceptions.some(
          (ex) =>
            ex.type === 'ferias_coletivas' &&
            (!ex.scope || ex.scope === 'fabrica_geral' || ex.scope === secKey) &&
            ex.date <= today &&
            (ex.endDate || ex.date) >= today,
        ) ||
        teamVacations.some(
          (v) =>
            isCollectiveVacationKind(v.kind) &&
            (v.sector === 'fabrica_geral' || v.sector === secKey) &&
            isAbsenceActiveOnDate(v, today),
        );

      const vacTodayByNormName = new Map<string, TeamVacationRecord>();
      for (const v of teamVacations) {
        if (
          isIndividualAbsenceKind(v.kind) &&
          v.sector === secKey &&
          isAbsenceActiveOnDate(v, today)
        ) {
          const normKey = normalizeEmployeeKey(v.employeeName) || v.id;
          if (!vacTodayByNormName.has(normKey)) {
            vacTodayByNormName.set(normKey, v);
          }
        }
      }

      const matchedVacKeys = new Set<string>();
      const employeeRows = employees.map((emp) => {
        const norm = normalizeEmployeeKey(emp.name);
        const activeVac = vacTodayByNormName.get(norm) ?? null;
        if (activeVac) matchedVacKeys.add(norm);
        return {
          employee: emp,
          activeVac,
          isOnVacation: collectiveStop || Boolean(activeVac),
        };
      });

      const adHocOnVacCount = Array.from(vacTodayByNormName.keys()).filter(
        (k) => !matchedVacKeys.has(k),
      ).length;

      const legacyHeadcount = Math.max(0, Math.round(Number(sectorHeadcounts?.[secKey]) || 0));
      const totalCount = employees.length > 0 ? employees.length : legacyHeadcount;
      const isLegacyFallback = employees.length === 0 && legacyHeadcount > 0;
      const onVacCount = collectiveStop
        ? totalCount
        : employeeRows.filter((r) => r.isOnVacation).length + adHocOnVacCount;
      const activeCount = totalCount > 0 ? Math.max(0, totalCount - onVacCount) : 0;

      return {
        sectorKey: secKey,
        sectorLabel: getCalendarScopeLabel(secKey),
        employees,
        employeeRows,
        totalCount,
        isLegacyFallback,
        collectiveStop,
        onVacCount,
        activeCount,
      };
    });
  }, [sectorEmployees, calendarExceptions, teamVacations, sectorHeadcounts, today]);

  const filteredRosterGroups = useMemo(() => {
    if (rosterSectorFilter === 'ALL') return rosterSectorGroups;
    return rosterSectorGroups.filter((g) => g.sectorKey === rosterSectorFilter);
  }, [rosterSectorGroups, rosterSectorFilter]);

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !onSaveSectorEmployee) return;
    setEmpErrorMsg(null);
    setEmpSavedMsg(null);
    const cleanName = empForm.name.trim();
    const cleanSector = String(empForm.sector || '').trim();
    if (!cleanName || !cleanSector) {
      setEmpErrorMsg('Informe o nome e o setor do funcionário.');
      return;
    }
    setSavingEmployee(true);
    try {
      const wasEdit = Boolean(empForm.id);
      await onSaveSectorEmployee({
        id: empForm.id,
        name: cleanName,
        sector: cleanSector as CalendarScope,
        roleTitle: (empForm.roleTitle ?? '').trim(),
      });
      setExpandedSectors((prev) => ({ ...prev, [cleanSector]: true }));
      setEmpForm({
        name: '',
        sector: cleanSector as CalendarScope,
        roleTitle: '',
      });
      setEmpSavedMsg(
        wasEdit
          ? `Cadastro de ${cleanName} atualizado.`
          : `${cleanName} adicionado ao setor ${getCalendarScopeLabel(cleanSector)}.`,
      );
    } catch (err) {
      setEmpErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar funcionário.');
    } finally {
      setSavingEmployee(false);
    }
  };

  const handleDeleteEmployee = async (emp: SectorEmployee) => {
    if (!canManage || !onDeleteSectorEmployee) return;
    setEmpErrorMsg(null);
    setEmpSavedMsg(null);
    try {
      await onDeleteSectorEmployee(emp.id);
      if (empForm.id === emp.id) {
        setEmpForm({ ...EMPTY_EMPLOYEE, sector: emp.sector });
      }
      setEmpSavedMsg(`${emp.name} removido do setor ${getCalendarScopeLabel(emp.sector)}.`);
    } catch (err) {
      setEmpErrorMsg(err instanceof Error ? err.message : 'Erro ao remover funcionário.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Remaining Workdays & Active Vacations Indicator Strip */}
      <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <div className="flex items-center gap-1.5">
            <CalendarDays className="w-4 h-4 text-blue-700 shrink-0" />
            <span className="text-slate-600">
              Dias úteis restantes em{' '}
              <span className="font-mono font-semibold text-slate-800">{monthIndicator.label}</span>:
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900">
              {formatDecimal(monthIndicator.remainingWorkdays, 1)} DU
            </span>
            <span className="font-mono tabular-nums text-slate-400">
              ({formatDecimal(monthIndicator.remainingHours, 1)}h de{' '}
              {formatDecimal(monthIndicator.totalWorkdays, 1)} DU · escala 5×2 / 42h)
            </span>
          </div>

          <div className="flex items-center gap-1.5 border-l border-slate-200 pl-4">
            {monthIndicator.vacSummary.individualCount > 0 ? (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-medium text-amber-900">
                  Capacidade reduzida: {monthIndicator.vacSummary.reducedCapacityHeadline}
                </span>
              </>
            ) : (
              <>
                <Users className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="text-slate-600">Férias ativas no mês:</span>
                {monthIndicator.vacSummary.totalCount === 0 ? (
                  <span className="font-medium text-emerald-700">Equipe completa (0 registros)</span>
                ) : (
                  <span className="font-medium text-amber-800">
                    <span className="font-mono tabular-nums font-semibold">
                      {monthIndicator.vacSummary.totalCount}
                    </span>{' '}
                    ({monthIndicator.vacSummary.overlapping
                      .slice(0, 2)
                      .map((v) => `${v.employeeName} (${getCalendarScopeLabel(v.sector)})`)
                      .join(', ')}
                    {monthIndicator.vacSummary.overlapping.length > 2
                      ? ` +${monthIndicator.vacSummary.overlapping.length - 2}`
                      : ''}
                    )
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        <span className="text-[11px] text-slate-500">
          {canManage
            ? 'Edição de calendário e férias habilitada (Admin PCP)'
            : 'Modo visualização (edição restrita ao PCP)'}
        </span>
      </div>

      {/* Year & Month Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            aria-label="Selecionar ano do calendário fabril"
            className="px-3 py-1.5 text-sm font-mono font-semibold bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
          >
            <option value={2026}>2026</option>
            <option value={2027}>2027</option>
            <option value={2028}>2028</option>
          </select>

          <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-md">
            <button
              type="button"
              onClick={() => setSelectedMonth('ALL')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                selectedMonth === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Anual
            </button>
            {MONTH_NAMES.map((m, idx) => (
              <button
                key={m}
                type="button"
                onClick={() => setSelectedMonth(idx)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  selectedMonth === idx
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600">
          <label htmlFor="up-cap-ref" className="whitespace-nowrap">
            Ref. Capacidade 42h (UPs/sem):
          </label>
          <input
            id="up-cap-ref"
            type="number"
            min={100}
            max={50000}
            step={100}
            value={nominalWeeklyUpCap}
            onChange={(e) => setNominalWeeklyUpCap(Number(e.target.value) || 4200)}
            className="w-24 px-2.5 py-1.5 font-mono text-right border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
          />
        </div>
      </div>

      {/* Section 1: Capacidade em UPs (42h/sem) vs UPs Programadas por Tipo de Fabricação */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Capacidade em UPs (Jornada 42h/semana) vs. UPs Programadas
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Quebra semanal por Tipo de Fabricação (Interna, Terceirizada e Mista) comparada à capacidade útil ajustada.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums">
            <div>
              <span className="text-slate-500 font-sans">Interna: </span>
              <span className="font-semibold text-blue-700">{formatDecimal(totals.interna, 1)} UP</span>
            </div>
            <div>
              <span className="text-slate-500 font-sans">Terceirizada: </span>
              <span className="font-semibold text-amber-700">
                {formatDecimal(totals.terceirizada, 1)} UP
              </span>
            </div>
            <div>
              <span className="text-slate-500 font-sans">Mista: </span>
              <span className="font-semibold text-teal-700">{formatDecimal(totals.mista, 1)} UP</span>
            </div>
            <div>
              <span className="text-slate-500 font-sans">Dias Úteis Período: </span>
              <span className="font-semibold text-slate-900">{formatDecimal(totals.workdays, 1)} DU</span>
            </div>
          </div>
        </div>

        <div className="h-72 mt-4">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartWeeks} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="weekLabel"
                tick={{ fontSize: 11, fill: '#475569', fontFamily: 'IBM Plex Mono' }}
                axisLine={{ stroke: '#cbd5e1' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#475569', fontFamily: 'IBM Plex Mono' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#cbd5e1',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontFamily: 'IBM Plex Mono',
                }}
                formatter={(value: unknown, name: unknown) => [
                  `${formatDecimal(Number(value) || 0, 1)} UPs`,
                  String(name),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Bar dataKey="upsInterna" name="Interna" stackId="ups" fill="#1d4ed8" radius={[0, 0, 0, 0]} />
              <Bar dataKey="upsMista" name="Mista" stackId="ups" fill="#0d9488" radius={[0, 0, 0, 0]} />
              <Bar
                dataKey="upsTerceirizada"
                name="Terceirizada"
                stackId="ups"
                fill="#d97706"
                radius={[3, 3, 0, 0]}
              />
              <Line
                type="monotone"
                dataKey="capacityUps42h"
                name="Capacidade 42h (UPs)"
                stroke="#0f172a"
                strokeWidth={2}
                strokeDasharray="5 4"
                dot={{ r: 3, fill: '#0f172a' }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Section 2: Visão Semanal de Metas, Programado e Média Diária */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Calendário Semanal de Produção —{' '}
              {selectedMonth === 'ALL' ? `Janeiro a Dezembro ${selectedYear}` : `${MONTH_NAMES[selectedMonth]} ${selectedYear}`}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Meta vs. Programado (somado dos itens importados), médias diárias por dias úteis reais e status de ocupação.
            </p>
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums">
            {visibleWeeks.length} semanas exibidas
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-9 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4 whitespace-nowrap">Semana / Período</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Dias Úteis</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Lote(s)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Meta Peças</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Programado</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Média Diária (Meta)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Média Diária (Prog.)</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">UPs (Int / Mista / Terc)</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Ocupação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {visibleWeeks.map((wk) => (
                  <tr
                    key={wk.mondayISO}
                    className={`hover:bg-slate-50/80 transition-colors ${
                      wk.workdays === 0 ? 'bg-amber-50/40' : ''
                    }`}
                  >
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-slate-900">{wk.weekLabel}</span>{' '}
                      <span className="text-slate-500">
                        · {formatBRShortDate(wk.mondayISO)}–{formatBRShortDate(wk.fridayISO)}
                      </span>
                      {wk.exceptions.length > 0 && (
                        <div className="font-sans text-[11px] text-amber-700 mt-0.5 max-w-[260px] truncate" title={wk.exceptions.map((e) => `${formatBRShortDate(e.date)}: ${e.info.reason}`).join(' | ')}>
                          {wk.exceptions
                            .map((e) => `${formatBRShortDate(e.date)} (${e.info.weight === 0.5 ? '0,5d' : e.info.weight === 0 ? '0d' : '1d'}) ${e.info.reason}`)
                            .join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatDecimal(wk.workdays, 1)}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-800 whitespace-nowrap">
                      {wk.batchCodes.length > 0 ? wk.batchCodes.join(', ') : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {wk.pieceGoal > 0 ? formatInt(wk.pieceGoal) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                      {wk.programmedPieces > 0 ? formatInt(wk.programmedPieces) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {wk.dailyGoalAvg > 0 ? `${formatDecimal(wk.dailyGoalAvg, 1)}/d` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                      {wk.dailyProgAvg > 0 ? `${formatDecimal(wk.dailyProgAvg, 1)}/d` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {wk.upsTotal > 0 ? (
                        <span>
                          <span className="text-blue-700">{formatDecimal(wk.upsInterna, 0)}</span> /{' '}
                          <span className="text-teal-700">{formatDecimal(wk.upsMista, 0)}</span> /{' '}
                          <span className="text-amber-700">{formatDecimal(wk.upsTerceirizada, 0)}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className={wk.statusTone}>{wk.statusLabel}</span>
                      {wk.pieceGoal > 0 && (
                        <span className="ml-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                          ({formatDecimal(wk.occupancyPct, 0)}%)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 3: Exceções no Calendário Fabril (factory_calendar) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Exceções do Calendário Fabril (Feriados, Férias, Trocas e Meios-Turnos)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Todas as exceções cadastradas recalculam automaticamente os Dias Úteis Reais dos lotes e a capacidade semanal.
            </p>
          </div>
          {canManage && (
            <div className="flex items-center gap-2">
              {calendarExceptions.length === 0 && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={async () => {
                    setSeeding(true);
                    try {
                      await onSeedExceptions(selectedYear);
                    } finally {
                      setSeeding(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5" />
                  {seeding ? 'Carregando...' : `Pré-cadastrar Exemplos (${selectedYear})`}
                </button>
              )}
              <button
                type="button"
                onClick={openCreateException}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Nova Exceção
              </button>
            </div>
          )}
        </div>

        {calendarExceptions.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <CalendarDays className="w-7 h-7 text-slate-400 mx-auto" />
            <div className="text-sm font-medium text-slate-800">
              Nenhuma exceção cadastrada no calendário fabril
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Cadastre feriados, períodos de férias coletivas, trocas de feriado (ex: 21/04 trocado pelo dia 19/04) e jornadas reduzidas (0,5 dia útil).
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4 whitespace-nowrap">Data / Período</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Tipo</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Abrangência</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Peso Dia Útil</th>
                  <th className="py-2.5 px-3">Descrição</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Troca / Compensação</th>
                  {canManage && <th className="py-2.5 px-4 text-right whitespace-nowrap">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {calendarExceptions.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                      {formatBRDate(ex.date)}
                      {ex.endDate ? ` até ${formatBRDate(ex.endDate)}` : ''}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap font-medium text-slate-700">
                      {EXCEPTION_TYPE_LABELS[ex.type] ?? ex.type}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                      {getCalendarScopeLabel(ex.scope)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      <span
                        className={
                          ex.workdayWeight === 0
                            ? 'text-red-700'
                            : ex.workdayWeight === 0.5
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                        }
                      >
                        {formatDecimal(ex.workdayWeight, 1)} DU
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-slate-800">
                      <div className="font-medium">{ex.title}</div>
                      {ex.notes && <div className="text-[11px] text-slate-500">{ex.notes}</div>}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {ex.swappedWithDate ? formatBRDate(ex.swappedWithDate) : '—'}
                    </td>
                    {canManage && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditException(ex)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                          title="Editar exceção"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteException(ex.id)}
                          className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer ml-1"
                          title="Excluir exceção"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 4: Férias Coletivas, Atestados & Afastamentos da Equipe (team_vacations) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Férias Coletivas, Atestados &amp; Afastamentos da Equipe
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Férias coletivas/setoriais descontam dias úteis no motor PCP; férias individuais, atestados e afastamentos descontam automaticamente da Mão de Obra Ativa no Dashboard do Setor.
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={openCreateVacation}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Registrar Férias / Afastamento
            </button>
          )}
        </div>

        {teamVacations.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Users className="w-7 h-7 text-slate-400 mx-auto" />
            <div className="text-sm font-medium text-slate-800">
              Nenhum registro de férias ou afastamento cadastrado
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Cadastre férias coletivas, férias individuais, atestados médicos ou afastamentos INSS/licenças para atualização em tempo real no Dashboard do Setor.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4 whitespace-nowrap">Período</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Tipo</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Setor</th>
                  <th className="py-2.5 px-3">Colaborador / Equipe</th>
                  {canManage && <th className="py-2.5 px-4 text-right whitespace-nowrap">Ações</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {teamVacations.map((vac) => {
                  const kindTone =
                    vac.kind === 'atestado' || vac.kind === 'afastamento'
                      ? 'text-rose-700'
                      : vac.kind === 'falta_justificada'
                        ? 'text-orange-700'
                        : 'text-slate-700';
                  return (
                    <tr key={vac.id} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                        {formatBRDate(vac.startDate)} até{' '}
                        {vac.endDate ? (
                          formatBRDate(vac.endDate)
                        ) : (
                          <span className="font-sans font-semibold text-rose-700">
                            Indeterminado
                          </span>
                        )}
                      </td>
                      <td className={`py-2.5 px-3 whitespace-nowrap font-medium ${kindTone}`}>
                        {TEAM_ABSENCE_KIND_LABELS[vac.kind] ?? vac.kind}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                        {getCalendarScopeLabel(vac.sector)}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800">
                        <div className="font-medium">{vac.employeeName}</div>
                        {vac.notes && <div className="text-[11px] text-slate-500">{vac.notes}</div>}
                      </td>
                      {canManage && (
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditVacation(vac)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
                            title="Editar registro"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteTeamVacation(vac.id)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer ml-1"
                            title="Excluir registro"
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

      {/* Section 5: Quadro por Setor — Cadastro Nominal de Funcionários (PCP-ONLY edit) */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Quadro por Setor — Cadastro Nominal de Funcionários ({sectorEmployees.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Cadastre os colaboradores por setor (com função opcional). O total do setor, a mão de obra ativa e os alertas de férias no Dashboard são atualizados automaticamente.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="cal-roster-filter" className="text-slate-500">
              Setor:
            </label>
            <select
              id="cal-roster-filter"
              value={rosterSectorFilter}
              onChange={(e) => setRosterSectorFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">Todos os setores</option>
              {rosterSectorGroups.map((g) => (
                <option key={g.sectorKey} value={g.sectorKey}>
                  {g.sectorLabel} ({g.employees.length})
                </option>
              ))}
            </select>
          </div>
        </div>

        {canManage && onSaveSectorEmployee && (
          <form
            onSubmit={handleSaveEmployee}
            className="px-5 py-4 bg-slate-50/70 border-b border-slate-200 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                {empForm.id ? 'Editando Funcionário' : 'Adicionar Funcionário ao Setor'}
              </span>
              {empForm.id && (
                <button
                  type="button"
                  onClick={() =>
                    setEmpForm({ ...EMPTY_EMPLOYEE, sector: empForm.sector || 'tampos' })
                  }
                  className="text-xs text-blue-700 hover:underline cursor-pointer"
                >
                  Cancelar edição
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Nome do Funcionário *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={empForm.name}
                  onChange={(e) => {
                    setEmpForm({ ...empForm, name: e.target.value });
                    setEmpSavedMsg(null);
                  }}
                  placeholder="Ex: Carlos Eduardo Silva"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Setor *
                </label>
                <CalendarSectorSelect
                  value={empForm.sector === 'fabrica_geral' ? 'tampos' : empForm.sector}
                  onChange={(nextSector) => {
                    setEmpForm({ ...empForm, sector: nextSector });
                    setEmpSavedMsg(null);
                  }}
                  includeFactoryWide={false}
                  savedCustomSectors={savedCustomSectors}
                  ariaLabel="Setor do funcionário"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Função / Cargo (opcional)
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={empForm.roleTitle ?? ''}
                  onChange={(e) => {
                    setEmpForm({ ...empForm, roleTitle: e.target.value });
                    setEmpSavedMsg(null);
                  }}
                  placeholder="Ex: Operador de Coladeira, Montador"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="md:col-span-2">
                <button
                  type="submit"
                  disabled={savingEmployee}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  {savingEmployee ? 'Salvando...' : empForm.id ? 'Atualizar' : 'Adicionar'}
                </button>
              </div>
            </div>
          </form>
        )}

        {empErrorMsg && (
          <div className="px-5 py-2.5 bg-red-50 border-b border-red-200 text-xs text-red-800">
            {empErrorMsg}
          </div>
        )}

        {empSavedMsg && (
          <div className="px-5 py-2.5 bg-emerald-50 border-b border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>{empSavedMsg}</span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                <th className="py-2.5 px-4">Setor</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Quadro Total</th>
                <th className="py-2.5 px-3 text-right whitespace-nowrap">Férias / Afast. Hoje</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">Mão de Obra Ativa Hoje</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRosterGroups.map((group) => {
                const hasEmployees = group.employees.length > 0;
                const isExpanded =
                  expandedSectors[group.sectorKey] ??
                  (hasEmployees || rosterSectorFilter !== 'ALL');

                return (
                  <React.Fragment key={group.sectorKey}>
                    <tr
                      onClick={() =>
                        setExpandedSectors((prev) => ({
                          ...prev,
                          [group.sectorKey]: !isExpanded,
                        }))
                      }
                      className="hover:bg-slate-50/70 cursor-pointer"
                    >
                      <td className="py-2.5 px-4 font-medium text-slate-900">
                        <div className="flex items-center gap-2">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span>{group.sectorLabel}</span>
                          {group.isLegacyFallback && (
                            <span className="text-[10px] font-normal text-slate-400">
                              (legado)
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {group.totalCount > 0 ? group.totalCount : '0'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {group.collectiveStop ? (
                          <span className="text-amber-800 font-semibold">Férias coletivas</span>
                        ) : group.onVacCount > 0 ? (
                          <span className="text-amber-800 font-semibold">
                            {group.onVacCount} ausente{group.onVacCount > 1 ? 's' : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">
                        {group.totalCount > 0 ? (
                          <span
                            className={group.onVacCount > 0 ? 'text-amber-900' : 'text-emerald-700'}
                          >
                            {group.activeCount} / {group.totalCount} ativos
                          </span>
                        ) : (
                          <span className="text-slate-400 font-normal">Não cadastrado</span>
                        )}
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-50/50">
                        <td colSpan={4} className="px-5 py-2.5">
                          {group.employeeRows.length === 0 ? (
                            <div className="text-[11px] text-slate-500 pl-4">
                              Nenhum colaborador cadastrado nominalmente em {group.sectorLabel}.
                            </div>
                          ) : (
                            <div className="pl-4 border-l-2 border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-1.5">
                              {group.employeeRows.map(({ employee, activeVac, isOnVacation }) => (
                                <div
                                  key={employee.id}
                                  className="flex items-center justify-between gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="font-medium text-slate-900">
                                      {employee.name}
                                    </span>
                                    {employee.roleTitle && (
                                      <span className="text-[11px] text-slate-500 ml-1.5">
                                        · {employee.roleTitle}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {isOnVacation ? (
                                      <span
                                        className={`text-[11px] font-semibold ${
                                          activeVac &&
                                          (activeVac.kind === 'atestado' ||
                                            activeVac.kind === 'afastamento')
                                            ? 'text-rose-700'
                                            : activeVac?.kind === 'falta_justificada'
                                              ? 'text-orange-700'
                                              : 'text-amber-800'
                                        }`}
                                      >
                                        {group.collectiveStop
                                          ? 'Férias coletivas'
                                          : activeVac
                                            ? `${TEAM_ABSENCE_SHORT_LABELS[activeVac.kind]} ${
                                                activeVac.endDate
                                                  ? `até ${formatBRShortDate(activeVac.endDate)}`
                                                  : '(Indeterminado)'
                                              }`
                                            : 'Ausente'}
                                      </span>
                                    ) : (
                                      <span className="text-[11px] font-medium text-emerald-700">
                                        Ativo
                                      </span>
                                    )}
                                    {canManage && onSaveSectorEmployee && (
                                      <div className="flex items-center gap-0.5">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setEmpForm({
                                              id: employee.id,
                                              name: employee.name,
                                              sector: employee.sector,
                                              roleTitle: employee.roleTitle,
                                            })
                                          }
                                          className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                                          title="Editar funcionário"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                        {onDeleteSectorEmployee && (
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteEmployee(employee)}
                                            className="p-1 text-slate-500 hover:text-red-700 rounded cursor-pointer"
                                            title="Remover funcionário"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit Exception Modal */}
      {modalOpen && canManage && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {form.id ? 'Editar Exceção de Calendário' : 'Cadastrar Exceção no Calendário Fabril'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveException} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tipo de Exceção *
                </label>
                <select
                  value={form.type}
                  onChange={(e) => {
                    const nextType = e.target.value as CalendarExceptionType;
                    const defaultWeight =
                      nextType === 'meio_turno'
                        ? 0.5
                        : nextType === 'troca_feriado'
                          ? 1
                          : 0;
                    setForm({ ...form, type: nextType, workdayWeight: defaultWeight });
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                >
                  {(Object.keys(EXCEPTION_TYPE_LABELS) as CalendarExceptionType[]).map((t) => (
                    <option key={t} value={t}>
                      {EXCEPTION_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Abrangência *
                </label>
                <CalendarSectorSelect
                  value={form.scope ?? 'fabrica_geral'}
                  onChange={(nextScope) => setForm({ ...form, scope: nextScope })}
                  includeFactoryWide
                  savedCustomSectors={savedCustomSectors}
                  size="sm"
                  ariaLabel="Abrangência da exceção de calendário"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {form.type === 'ferias_coletivas' ||
                    form.type === 'feriado' ||
                    form.type === 'ponte'
                      ? 'Data Início *'
                      : form.type === 'troca_feriado'
                        ? 'Data do Feriado Original *'
                        : 'Data *'}
                  </label>
                  <input
                    type="date"
                    required
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>

                {(form.type === 'ferias_coletivas' ||
                  form.type === 'feriado' ||
                  form.type === 'ponte') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {form.type === 'ferias_coletivas'
                        ? 'Data Fim das Férias *'
                        : 'Data Fim (opcional · período)'}
                    </label>
                    <input
                      type="date"
                      required={form.type === 'ferias_coletivas'}
                      min={form.date}
                      value={form.endDate}
                      onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                )}

                {form.type === 'troca_feriado' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Data Compensada / Folga *
                    </label>
                    <input
                      type="date"
                      required
                      value={form.swappedWithDate}
                      onChange={(e) => setForm({ ...form, swappedWithDate: e.target.value })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                )}

                {form.type === 'meio_turno' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Peso Dia Útil
                    </label>
                    <input
                      type="text"
                      readOnly
                      value="0,5 dia útil"
                      className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-600"
                    />
                  </div>
                )}
              </div>

              {form.type === 'troca_feriado' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Regime na Data Original do Feriado
                  </label>
                  <select
                    value={form.workdayWeight}
                    onChange={(e) => setForm({ ...form, workdayWeight: Number(e.target.value) })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  >
                    <option value={1}>
                      Data original trabalhada (1,0 DU) · Data compensada folga (0,0 DU)
                    </option>
                    <option value={0}>
                      Data original folga (0,0 DU) · Data compensada trabalhada (1,0 DU)
                    </option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Título / Descrição *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Ex: 30/04 — Jornada reduzida até às 11:30"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Observações
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Detalhes adicionais sobre o expediente..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                />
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
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Salvando...' : 'Salvar Exceção'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create/Edit Team Vacation & Absence Modal (PCP Only) */}
      {vacModalOpen && canManage && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="text-base font-semibold text-slate-900">
                {vacForm.id
                  ? 'Editar Férias / Afastamento'
                  : 'Registrar Férias, Atestado ou Afastamento'}
              </h3>
              <button
                type="button"
                onClick={() => setVacModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveVacation} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Tipo de Registro *
                </label>
                <select
                  value={vacCategory}
                  onChange={(e) => {
                    const nextCat = e.target.value as
                      | 'coletiva_setor'
                      | 'individual'
                      | 'atestado'
                      | 'afastamento'
                      | 'falta_justificada';
                    setVacCategory(nextCat);
                    if (nextCat === 'coletiva_setor') {
                      setVacIndeterminate(false);
                      setVacForm((prev) => ({
                        ...prev,
                        kind: prev.sector === 'fabrica_geral' ? 'coletiva' : 'setor',
                        endDate: prev.endDate || prev.startDate || today,
                      }));
                    } else {
                      setVacForm((prev) => ({
                        ...prev,
                        kind: nextCat,
                        sector: prev.sector === 'fabrica_geral' ? 'tampos' : prev.sector,
                      }));
                    }
                  }}
                  aria-label="Tipo de registro de férias ou afastamento"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                >
                  <option value="coletiva_setor">Férias Coletivas (Fábrica ou Setor)</option>
                  <option value="individual">Férias Individuais</option>
                  <option value="atestado">Atestado Médico</option>
                  <option value="afastamento">Afastamento (INSS / Licença)</option>
                  <option value="falta_justificada">Falta Justificada / Outra Ocorrência</option>
                </select>
              </div>

              {vacCategory !== 'coletiva_setor' ? (
                <>
                  {rosterSortedForVacation.length > 0 && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Selecionar do Quadro por Setor (opcional)
                      </label>
                      <select
                        value={
                          sectorEmployees.find(
                            (emp) =>
                              normalizeEmployeeKey(emp.name) ===
                                normalizeEmployeeKey(vacForm.employeeName) &&
                              emp.sector === vacForm.sector,
                          )?.id ?? ''
                        }
                        onChange={(e) => {
                          const emp = sectorEmployees.find((x) => x.id === e.target.value);
                          if (!emp) return;
                          setVacForm((prev) => ({
                            ...prev,
                            kind: vacCategory,
                            employeeName: emp.name,
                            sector: emp.sector,
                          }));
                        }}
                        aria-label="Selecionar colaborador cadastrado no quadro"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      >
                        <option value="">
                          — Selecionar colaborador cadastrado ou digitar abaixo —
                        </option>
                        {rosterSortedForVacation.map((emp) => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name}
                            {emp.roleTitle ? ` (${emp.roleTitle})` : ''} —{' '}
                            {getCalendarScopeLabel(emp.sector)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Nome do Funcionário *
                    </label>
                    <input
                      type="text"
                      required
                      list="pcp-known-employees-cal"
                      maxLength={120}
                      value={vacForm.employeeName}
                      onChange={(e) => setVacForm({ ...vacForm, employeeName: e.target.value })}
                      placeholder="Digite ou selecione o nome do funcionário"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                    <datalist id="pcp-known-employees-cal">
                      {knownEmployeeNames.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Setor do Funcionário *
                    </label>
                    <CalendarSectorSelect
                      value={vacForm.sector === 'fabrica_geral' ? 'tampos' : vacForm.sector}
                      onChange={(nextSector) =>
                        setVacForm({
                          ...vacForm,
                          kind: vacCategory,
                          sector: nextSector,
                        })
                      }
                      includeFactoryWide={false}
                      savedCustomSectors={savedCustomSectors}
                      size="sm"
                      ariaLabel="Setor do funcionário"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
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
                      size="sm"
                      ariaLabel="Abrangência das férias"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Descrição / Identificação
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={vacForm.employeeName}
                      onChange={(e) => setVacForm({ ...vacForm, employeeName: e.target.value })}
                      placeholder={
                        vacForm.sector === 'fabrica_geral'
                          ? 'Ex: Férias Coletivas Dez/Jan'
                          : vacForm.sector.trim()
                            ? `Ex: Férias Setor ${getCalendarScopeLabel(vacForm.sector)}`
                            : 'Ex: Férias do Setor'
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Data Início *
                  </label>
                  <input
                    type="date"
                    required
                    value={vacForm.startDate}
                    onChange={(e) => setVacForm({ ...vacForm, startDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-xs font-medium text-slate-700">
                      {vacCategory !== 'coletiva_setor' && vacIndeterminate
                        ? 'Data Fim (Indet.)'
                        : 'Data Fim *'}
                    </label>
                    {vacCategory !== 'coletiva_setor' && (
                      <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={vacIndeterminate}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setVacIndeterminate(checked);
                            setVacForm((prev) => ({
                              ...prev,
                              endDate: checked ? '' : prev.startDate || today,
                            }));
                          }}
                          className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                        />
                        Indeterminado
                      </label>
                    )}
                  </div>
                  <input
                    type="date"
                    required={!(vacCategory !== 'coletiva_setor' && vacIndeterminate)}
                    disabled={vacCategory !== 'coletiva_setor' && vacIndeterminate}
                    min={vacForm.startDate}
                    value={vacIndeterminate ? '' : vacForm.endDate}
                    onChange={(e) => setVacForm({ ...vacForm, endDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Observações
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={vacForm.notes}
                  onChange={(e) => setVacForm({ ...vacForm, notes: e.target.value })}
                  placeholder="Detalhes sobre atestado, perícia INSS, substituição ou retorno..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setVacModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Salvando...' : 'Salvar Registro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
