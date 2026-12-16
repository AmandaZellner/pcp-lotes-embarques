import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Trash2,
  UserPlus,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import type {
  CalendarExceptionType,
  CalendarScope,
  FactoryCalendarException,
  OperationalSectorKey,
  SectorEmployee,
  SectorHeadcountMap,
  TeamVacationKind,
  TeamVacationRecord,
} from '../types/pcp';
import {
  canonicalizeSectorKey,
  getCalendarScopeLabel,
  getSectorDisplayName,
  isAbsenceActiveOnDate,
  isCollectiveVacationKind,
  isIndividualAbsenceKind,
  isStandardCalendarScope,
  PRODUCTION_SECTORS,
  TEAM_ABSENCE_KIND_LABELS,
  TEAM_ABSENCE_SHORT_LABELS,
} from '../types/pcp';
import { CalendarSectorSelect } from './CalendarSectorSelect';
import type {
  CalendarExceptionInput,
  SectorEmployeeInput,
  TeamVacationInput,
} from '../hooks/usePcpData';
import {
  buildCalendarWeightMap,
  computeWorkdaysInRange,
  formatBRDate,
  formatBRShortDate,
  formatDecimal,
  getActiveVacationsInRange,
  getMonthDateBounds,
  todayISO,
} from '../utils/pcpEngine';

function normalizeEmployeeKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

interface CalendarVacationModalProps {
  open: boolean;
  onClose: () => void;
  canManage: boolean;
  scopedSector?: OperationalSectorKey | null;
  calendarExceptions: FactoryCalendarException[];
  teamVacations: TeamVacationRecord[];
  sectorEmployees?: SectorEmployee[];
  sectorHeadcounts?: SectorHeadcountMap;
  onSaveException: (input: CalendarExceptionInput) => Promise<void>;
  onDeleteException: (id: string) => Promise<void>;
  onSaveTeamVacation: (input: TeamVacationInput) => Promise<void>;
  onDeleteTeamVacation: (id: string) => Promise<void>;
  onSaveSectorEmployee?: (input: SectorEmployeeInput) => Promise<void>;
  onDeleteSectorEmployee?: (employeeId: string) => Promise<void>;
  onSaveSectorHeadcounts?: (next: SectorHeadcountMap) => Promise<void>;
  initialTab?: 'holidays' | 'vacations' | 'headcount';
}

type AbsenceFormCategory =
  | 'coletiva_setor'
  | 'individual'
  | 'atestado'
  | 'afastamento'
  | 'falta_justificada';

const ABSENCE_CATEGORY_OPTIONS: Array<{
  value: AbsenceFormCategory;
  label: string;
  hint: string;
}> = [
  {
    value: 'coletiva_setor',
    label: 'Férias Coletivas (Fábrica ou Setor)',
    hint: 'Desconta dias úteis da fábrica ou do setor inteiro no calendário e prazos PCP.',
  },
  {
    value: 'individual',
    label: 'Férias Individuais',
    hint: 'Mantém os dias úteis da fábrica e desconta o colaborador da Mão de Obra Ativa no setor.',
  },
  {
    value: 'atestado',
    label: 'Atestado Médico',
    hint: 'Ausência médica individual — desconta o colaborador da Mão de Obra Ativa durante o período.',
  },
  {
    value: 'afastamento',
    label: 'Afastamento (INSS / Licença)',
    hint: 'Afastamento prolongado — permite marcar prazo Indeterminado e desconta da Mão de Obra Ativa.',
  },
  {
    value: 'falta_justificada',
    label: 'Falta Justificada / Outra Ocorrência',
    hint: 'Registra falta justificada ou ocorrência pontual descontando da Mão de Obra Ativa.',
  },
];

const EXCEPTION_TYPE_LABELS: Record<CalendarExceptionType, string> = {
  feriado: 'Feriado (0 dia útil)',
  ponte: 'Ponte / Emenda (0 dia útil)',
  ferias_coletivas: 'Férias Coletivas (0 dia útil)',
  troca_feriado: 'Troca de Feriado',
  meio_turno: 'Meio-Turno / Jornada Reduzida (0,5 dia)',
};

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

const EMPTY_EMPLOYEE: SectorEmployeeInput = {
  name: '',
  sector: 'tampos',
  roleTitle: '',
};

export function CalendarVacationModal({
  open,
  onClose,
  canManage,
  scopedSector = null,
  calendarExceptions,
  teamVacations,
  sectorEmployees = [],
  sectorHeadcounts = {},
  onSaveException,
  onDeleteException,
  onSaveTeamVacation,
  onDeleteTeamVacation,
  onSaveSectorEmployee,
  onDeleteSectorEmployee,
  initialTab = 'holidays',
}: CalendarVacationModalProps) {
  const [activeSubTab, setActiveSubTab] = useState<'holidays' | 'vacations' | 'headcount'>(
    initialTab === 'headcount' && !canManage ? 'holidays' : initialTab,
  );
  const [exForm, setExForm] = useState<CalendarExceptionInput>(EMPTY_EXCEPTION);
  const [vacCategory, setVacCategory] = useState<AbsenceFormCategory>('individual');
  const [vacIndeterminate, setVacIndeterminate] = useState(false);
  const [vacForm, setVacForm] = useState<TeamVacationInput>(EMPTY_VACATION);
  const [empForm, setEmpForm] = useState<SectorEmployeeInput>(EMPTY_EMPLOYEE);
  const [rosterSectorFilter, setRosterSectorFilter] = useState<string>('ALL');
  const [expandedSectors, setExpandedSectors] = useState<Record<string, boolean>>({});
  const [empSavedMsg, setEmpSavedMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveSubTab(initialTab === 'headcount' && !canManage ? 'holidays' : initialTab);
      setErrorMsg(null);
      setEmpSavedMsg(null);
    }
  }, [open, initialTab, canManage]);

  const today = useMemo(() => todayISO(), []);

  // When a Sector Leader opens the calendar, show ONLY factory-wide + their own sector records
  const visibleCalendarExceptions = useMemo(() => {
    if (!scopedSector) return calendarExceptions;
    const scopedCanon = canonicalizeSectorKey(scopedSector) || scopedSector;
    return calendarExceptions.filter(
      (ex) =>
        !ex.scope ||
        ex.scope === 'fabrica_geral' ||
        ex.scope === scopedSector ||
        canonicalizeSectorKey(ex.scope) === scopedCanon,
    );
  }, [calendarExceptions, scopedSector]);

  const visibleTeamVacations = useMemo(() => {
    if (!scopedSector) return teamVacations;
    const scopedCanon = canonicalizeSectorKey(scopedSector) || scopedSector;
    return teamVacations.filter(
      (v) =>
        (v.kind === 'coletiva' && v.sector === 'fabrica_geral') ||
        v.sector === scopedSector ||
        canonicalizeSectorKey(v.sector) === scopedCanon,
    );
  }, [teamVacations, scopedSector]);

  // Registered employees sorted with currently selected vacation sector first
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

  // Previously registered employee names for quick autocomplete in "Férias por Funcionário"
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

  // Previously saved custom sectors across holidays, vacations & employee roster for 1-click reuse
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

  const monthSummary = useMemo(() => {
    const [yStr, mStr] = today.split('-');
    const y = Number(yStr) || 2026;
    const mIdx = (Number(mStr) || 1) - 1;
    const bounds = getMonthDateBounds(y, mIdx);
    const weightMap = buildCalendarWeightMap(visibleCalendarExceptions, {
      teamVacations: visibleTeamVacations,
      sector: scopedSector ?? undefined,
    });
    const wd = computeWorkdaysInRange(bounds.startISO, bounds.endISO, weightMap, today, 42);
    const vacs = getActiveVacationsInRange(
      bounds.startISO,
      bounds.endISO,
      visibleTeamVacations,
      visibleCalendarExceptions,
      scopedSector ?? undefined,
    );
    return {
      monthLabel: `${mStr}/${yStr}`,
      ...wd,
      vacSummary: vacs,
    };
  }, [today, visibleCalendarExceptions, visibleTeamVacations, scopedSector]);

  // Consolidated per-sector nominal roster + cross-referenced vacations today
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

  const rosterTotals = useMemo(() => {
    const sectorsWithEmployees = rosterSectorGroups.filter((g) => g.employees.length > 0).length;
    const totalRegistered = sectorEmployees.length;
    const totalOnVacToday = rosterSectorGroups.reduce((acc, g) => acc + g.onVacCount, 0);
    return { sectorsWithEmployees, totalRegistered, totalOnVacToday };
  }, [rosterSectorGroups, sectorEmployees.length]);

  if (!open) return null;

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || !onSaveSectorEmployee) return;
    setErrorMsg(null);
    setEmpSavedMsg(null);

    const cleanName = empForm.name.trim();
    const cleanSector = String(empForm.sector || '').trim();
    if (!cleanName) {
      setErrorMsg('Informe o nome do funcionário.');
      return;
    }
    if (!cleanSector) {
      setErrorMsg('Selecione ou informe o setor do funcionário.');
      return;
    }

    setSaving(true);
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
          ? `Cadastro de ${cleanName} atualizado com sucesso.`
          : `${cleanName} adicionado ao setor ${getCalendarScopeLabel(cleanSector)}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar funcionário.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteEmployee = async (emp: SectorEmployee) => {
    if (!canManage || !onDeleteSectorEmployee) return;
    setErrorMsg(null);
    setEmpSavedMsg(null);
    try {
      await onDeleteSectorEmployee(emp.id);
      if (empForm.id === emp.id) {
        setEmpForm({ ...EMPTY_EMPLOYEE, sector: emp.sector });
      }
      setEmpSavedMsg(`${emp.name} removido do quadro do setor ${getCalendarScopeLabel(emp.sector)}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao remover funcionário.');
    }
  };

  const resetVacationForm = (category: AbsenceFormCategory = 'individual') => {
    setVacCategory(category);
    setVacIndeterminate(false);
    if (category === 'coletiva_setor') {
      setVacForm({
        kind: 'coletiva',
        employeeName: '',
        sector: 'fabrica_geral',
        startDate: today,
        endDate: today,
        notes: '',
      });
    } else {
      setVacForm({
        kind: category,
        employeeName: '',
        sector: 'tampos',
        startDate: today,
        endDate: today,
        notes: '',
      });
    }
  };

  const handleSaveException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setErrorMsg(null);
    if (!exForm.date || !exForm.title.trim()) {
      setErrorMsg('Informe a data e a descrição do feriado ou ponte.');
      return;
    }
    const cleanScope = String(exForm.scope || '').trim();
    if (!cleanScope) {
      setErrorMsg('Informe o nome do setor personalizado para a abrangência.');
      return;
    }
    if (
      (exForm.type === 'ferias_coletivas' || exForm.type === 'feriado' || exForm.type === 'ponte') &&
      exForm.endDate &&
      exForm.endDate < exForm.date
    ) {
      setErrorMsg('A data final não pode ser anterior à data inicial.');
      return;
    }
    setSaving(true);
    try {
      await onSaveException({ ...exForm, scope: cleanScope as CalendarScope });
      setExForm({ ...EMPTY_EXCEPTION, date: today });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar exceção de calendário.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveVacation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    setErrorMsg(null);

    const isIndividual = vacCategory !== 'coletiva_setor';
    const isIndeterminate = isIndividual && vacIndeterminate;

    if (!vacForm.startDate) {
      setErrorMsg('Informe a data de início da ocorrência.');
      return;
    }
    if (!isIndeterminate && !vacForm.endDate) {
      setErrorMsg('Informe a data de fim ou marque a opção "Indeterminado".');
      return;
    }
    if (!isIndeterminate && vacForm.endDate < vacForm.startDate) {
      setErrorMsg('A data final deve ser igual ou posterior à data inicial.');
      return;
    }

    const cleanSector = String(vacForm.sector || '').trim();
    if (!cleanSector) {
      setErrorMsg('Informe o nome do setor personalizado.');
      return;
    }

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

    if (!effectiveName) {
      setErrorMsg('Informe o nome do funcionário para o registro individual.');
      return;
    }

    setSaving(true);
    try {
      await onSaveTeamVacation({
        ...vacForm,
        kind: effectiveKind,
        sector: effectiveSector,
        employeeName: effectiveName,
        endDate: isIndeterminate ? '' : vacForm.endDate,
      });
      resetVacationForm(vacCategory);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar registro da equipe.');
    } finally {
      setSaving(false);
    }
  };

  const supportsRange =
    exForm.type === 'feriado' || exForm.type === 'ponte' || exForm.type === 'ferias_coletivas';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Calendário Fabril &amp; Férias
              </h2>
              <span className="text-[11px] font-medium text-slate-500 border-l border-slate-200 pl-2">
                {canManage
                  ? 'Gestão PCP'
                  : scopedSector
                    ? `Somente leitura · Setor ${getSectorDisplayName(scopedSector)} e Fábrica Geral`
                    : 'Somente leitura'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {scopedSector
                ? `Exibindo apenas feriados gerais da fábrica e férias vinculadas ao setor ${getSectorDisplayName(scopedSector)}. Alterações somente via PCP.`
                : 'Regra Franco Bachot 5×2 (42h/sem · média 8,4h/dia útil). Feriados e férias coletivas/setoriais descontam dias úteis; férias individuais alertam capacidade reduzida.'}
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

        {/* Summary Strip & Tab Switcher */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-mono tabular-nums text-slate-700">
              <span className="font-sans text-slate-500">Mês atual ({monthSummary.monthLabel}): </span>
              <strong className="text-slate-900">
                {formatDecimal(monthSummary.remainingWorkdays, 1)} DU restantes
              </strong>{' '}
              <span className="text-slate-500">
                ({formatDecimal(monthSummary.remainingHours, 1)}h)
              </span>
            </span>

            {monthSummary.vacSummary.individualCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-amber-800 font-medium border-l border-slate-300 pl-4">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                {monthSummary.vacSummary.reducedCapacityHeadline}
              </span>
            ) : (
              <span className="text-slate-600 border-l border-slate-300 pl-4">
                Férias ativas no mês:{' '}
                <strong className="text-emerald-700 font-mono">
                  {monthSummary.vacSummary.totalCount}
                </strong>
              </span>
            )}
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
              Feriados &amp; Pontes ({visibleCalendarExceptions.length})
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
              Férias &amp; Afastamentos ({visibleTeamVacations.length})
            </button>
            {canManage && onSaveSectorEmployee && (
              <button
                type="button"
                onClick={() => {
                  setActiveSubTab('headcount');
                  setErrorMsg(null);
                  setEmpSavedMsg(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                  activeSubTab === 'headcount'
                    ? 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <UserRound className="w-3.5 h-3.5" />
                Quadro por Setor ({sectorEmployees.length})
              </button>
            )}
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
              {canManage && (
                <form
                  onSubmit={handleSaveException}
                  className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      {exForm.id
                        ? 'Editando Feriado / Ponte Fabril'
                        : 'Cadastrar Feriado ou Ponte Fabril'}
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

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Abrangência *
                      </label>
                      <CalendarSectorSelect
                        value={exForm.scope ?? 'fabrica_geral'}
                        onChange={(nextScope) => setExForm({ ...exForm, scope: nextScope })}
                        includeFactoryWide
                        savedCustomSectors={savedCustomSectors}
                        ariaLabel="Abrangência do feriado ou ponte"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Descrição do Feriado / Ponte *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={exForm.title}
                      onChange={(e) => setExForm({ ...exForm, title: e.target.value })}
                      placeholder="Ex: Corpus Christi / Ponte emenda"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        {supportsRange ? 'Data Início *' : 'Data *'}
                      </label>
                      <input
                        type="date"
                        required
                        value={exForm.date}
                        onChange={(e) => setExForm({ ...exForm, date: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>

                    {supportsRange && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          {exForm.type === 'ferias_coletivas'
                            ? 'Data Fim *'
                            : 'Data Fim (opcional · período)'}
                        </label>
                        <input
                          type="date"
                          required={exForm.type === 'ferias_coletivas'}
                          min={exForm.date}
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
                          onChange={(e) =>
                            setExForm({ ...exForm, swappedWithDate: e.target.value })
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Observação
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
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500">
                      Feriados e pontes gerais ou do setor são descontados automaticamente dos dias úteis no motor PCP e no Dashboard.
                    </span>
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {saving
                        ? 'Salvando...'
                        : exForm.id
                          ? 'Atualizar Feriado/Ponte'
                          : 'Adicionar ao Calendário'}
                    </button>
                  </div>
                </form>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3 whitespace-nowrap">Data / Período</th>
                      <th className="py-2 px-3 whitespace-nowrap">Tipo</th>
                      <th className="py-2 px-3 whitespace-nowrap">Abrangência</th>
                      <th className="py-2 px-3">Descrição</th>
                      {canManage && <th className="py-2 px-3 text-right whitespace-nowrap">Ações</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {visibleCalendarExceptions.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 5 : 4} className="py-6 text-center text-slate-500">
                          {scopedSector
                            ? `Nenhum feriado geral ou do setor ${getSectorDisplayName(scopedSector)} cadastrado.`
                            : 'Nenhum feriado ou ponte cadastrado ainda.'}
                        </td>
                      </tr>
                    ) : (
                      visibleCalendarExceptions.map((ex) => (
                        <tr key={ex.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-900">
                            {formatBRDate(ex.date)}
                            {ex.endDate ? ` até ${formatBRDate(ex.endDate)}` : ''}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-700">
                            {EXCEPTION_TYPE_LABELS[ex.type] ?? ex.type}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                            {getCalendarScopeLabel(ex.scope)}
                          </td>
                          <td className="py-2 px-3 text-slate-800">
                            <div className="font-medium">{ex.title}</div>
                            {ex.notes && <div className="text-[11px] text-slate-500">{ex.notes}</div>}
                          </td>
                          {canManage && (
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
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : activeSubTab === 'vacations' ? (
            <>
              {canManage && (
                <form
                  onSubmit={handleSaveVacation}
                  className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                      {vacForm.id
                        ? 'Editando Registro de Férias / Afastamento'
                        : 'Registrar Férias, Atestado ou Afastamento'}
                    </h3>
                    {vacForm.id && (
                      <button
                        type="button"
                        onClick={() => resetVacationForm(vacCategory)}
                        className="text-xs text-blue-700 hover:underline cursor-pointer"
                      >
                        Cancelar edição
                      </button>
                    )}
                  </div>

                  {/* Record Type Selector (5 Categories) */}
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Tipo de Registro *
                    </label>
                    <select
                      value={vacCategory}
                      onChange={(e) => {
                        const nextCat = e.target.value as AbsenceFormCategory;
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
                      aria-label="Tipo de registro de ausência ou férias"
                      className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                    >
                      {ABSENCE_CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500 mt-1">
                      {ABSENCE_CATEGORY_OPTIONS.find((o) => o.value === vacCategory)?.hint}
                    </p>
                  </div>

                  {/* Form Fields according to Category */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {vacCategory !== 'coletiva_setor' ? (
                      <>
                        {rosterSortedForVacation.length > 0 && (
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              Selecionar Colaborador Cadastrado (Quadro por Setor)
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
                              aria-label="Selecionar colaborador cadastrado no quadro por setor"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                            >
                              <option value="">
                                — Escolha um colaborador do quadro (preenche nome e setor automaticamente) ou digite abaixo —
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
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Nome do Funcionário *
                          </label>
                          <input
                            type="text"
                            required
                            list="pcp-known-employees-modal"
                            maxLength={120}
                            value={vacForm.employeeName}
                            onChange={(e) =>
                              setVacForm({ ...vacForm, employeeName: e.target.value })
                            }
                            placeholder="Digite ou selecione o nome do funcionário"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                          />
                          <datalist id="pcp-known-employees-modal">
                            {knownEmployeeNames.map((name) => (
                              <option key={name} value={name} />
                            ))}
                          </datalist>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Setor do Funcionário *
                          </label>
                          <CalendarSectorSelect
                            value={
                              vacForm.sector === 'fabrica_geral' ? 'tampos' : vacForm.sector
                            }
                            onChange={(nextSector) =>
                              setVacForm({
                                ...vacForm,
                                kind: vacCategory,
                                sector: nextSector,
                              })
                            }
                            includeFactoryWide={false}
                            savedCustomSectors={savedCustomSectors}
                            ariaLabel="Setor do funcionário"
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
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
                            ariaLabel="Abrangência das férias coletivas ou por setor"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Descrição / Identificação
                          </label>
                          <input
                            type="text"
                            maxLength={120}
                            value={vacForm.employeeName}
                            onChange={(e) =>
                              setVacForm({ ...vacForm, employeeName: e.target.value })
                            }
                            placeholder={
                              vacForm.sector === 'fabrica_geral'
                                ? 'Ex: Férias Coletivas Dez/Jan'
                                : vacForm.sector.trim()
                                  ? `Ex: Férias Setor ${getCalendarScopeLabel(vacForm.sector)}`
                                  : 'Ex: Férias do Setor'
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                          />
                        </div>
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Data de Início *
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
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="text-[11px] font-medium text-slate-600">
                          {vacCategory !== 'coletiva_setor' && vacIndeterminate
                            ? 'Data de Fim (Indeterminado)'
                            : 'Data de Fim *'}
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
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600 disabled:bg-slate-100 disabled:text-slate-400"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Observação
                      </label>
                      <input
                        type="text"
                        maxLength={250}
                        value={vacForm.notes}
                        onChange={(e) => setVacForm({ ...vacForm, notes: e.target.value })}
                        placeholder={
                          vacCategory === 'atestado'
                            ? 'Ex: Atestado 3 dias · retorno dia 19'
                            : vacCategory === 'afastamento'
                              ? 'Ex: Auxílio-doença INSS · perícia dia 28'
                              : vacCategory === 'falta_justificada'
                                ? 'Ex: Licença paternidade / consulta médica'
                                : 'Ex: Cobertura turno / Retorno dia 11'
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {saving
                        ? 'Salvando...'
                        : vacForm.id
                          ? 'Atualizar Registro'
                          : 'Salvar Registro'}
                    </button>
                  </div>
                </form>
              )}

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2 px-3 whitespace-nowrap">Período</th>
                      <th className="py-2 px-3 whitespace-nowrap">Tipo</th>
                      <th className="py-2 px-3 whitespace-nowrap">Setor</th>
                      <th className="py-2 px-3">Funcionário / Equipe</th>
                      {canManage && <th className="py-2 px-3 text-right whitespace-nowrap">Ações</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {visibleTeamVacations.length === 0 ? (
                      <tr>
                        <td colSpan={canManage ? 5 : 4} className="py-6 text-center text-slate-500">
                          {scopedSector
                            ? `Nenhum registro de férias ou afastamento no setor ${getSectorDisplayName(scopedSector)}.`
                            : 'Nenhum registro de férias, atestado ou afastamento cadastrado ainda.'}
                        </td>
                      </tr>
                    ) : (
                      visibleTeamVacations.map((vac) => {
                        const kindTone =
                          vac.kind === 'atestado' || vac.kind === 'afastamento'
                            ? 'text-rose-700'
                            : vac.kind === 'falta_justificada'
                              ? 'text-orange-700'
                              : 'text-slate-700';
                        return (
                          <tr key={vac.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-900">
                              {formatBRDate(vac.startDate)} até{' '}
                              {vac.endDate ? (
                                formatBRDate(vac.endDate)
                              ) : (
                                <span className="font-sans font-semibold text-rose-700">
                                  Indeterminado
                                </span>
                              )}
                            </td>
                            <td className={`py-2 px-3 whitespace-nowrap font-medium ${kindTone}`}>
                              {TEAM_ABSENCE_KIND_LABELS[vac.kind] ?? vac.kind}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                              {getCalendarScopeLabel(vac.sector)}
                            </td>
                            <td className="py-2 px-3 text-slate-800">
                              <div className="font-medium">{vac.employeeName}</div>
                              {vac.notes && (
                                <div className="text-[11px] text-slate-500">{vac.notes}</div>
                              )}
                            </td>
                            {canManage && (
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextCat: AbsenceFormCategory = isCollectiveVacationKind(
                                      vac.kind,
                                    )
                                      ? 'coletiva_setor'
                                      : (vac.kind as AbsenceFormCategory);
                                    setVacCategory(nextCat);
                                    setVacIndeterminate(
                                      isIndividualAbsenceKind(vac.kind) && !vac.endDate,
                                    );
                                    setVacForm({
                                      id: vac.id,
                                      kind: vac.kind,
                                      employeeName: vac.employeeName,
                                      sector: vac.sector,
                                      startDate: vac.startDate,
                                      endDate: vac.endDate,
                                      notes: vac.notes,
                                    });
                                  }}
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
                            )}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* PCP Nominal Employee Registration Form */}
              {canManage && onSaveSectorEmployee && (
                <form
                  onSubmit={handleSaveEmployee}
                  className="bg-slate-50/70 border border-slate-200 rounded-lg p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                        {empForm.id
                          ? 'Editando Colaborador no Quadro por Setor'
                          : 'Cadastrar Colaborador no Quadro por Setor'}
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Cadastre nominalmente os colaboradores de cada setor. O total do quadro, a contagem de ativos e o cruzamento com férias são calculados automaticamente.
                      </p>
                    </div>
                    {empForm.id && (
                      <button
                        type="button"
                        onClick={() =>
                          setEmpForm({
                            ...EMPTY_EMPLOYEE,
                            sector: empForm.sector || 'tampos',
                          })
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

                    <div>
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
                        ariaLabel="Setor do funcionário no quadro"
                      />
                    </div>

                    <div>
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
                        placeholder="Ex: Operador de Coladeira, Montador, Líder"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      {saving
                        ? 'Salvando...'
                        : empForm.id
                          ? 'Atualizar Colaborador'
                          : 'Adicionar ao Setor'}
                    </button>
                  </div>
                </form>
              )}

              {empSavedMsg && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{empSavedMsg}</span>
                </div>
              )}

              {/* Filter & Summary Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-slate-600">
                  <strong className="font-mono text-slate-900">{rosterTotals.totalRegistered}</strong>{' '}
                  {rosterTotals.totalRegistered === 1
                    ? 'colaborador cadastrado'
                    : 'colaboradores cadastrados'}{' '}
                  em{' '}
                  <strong className="font-mono text-slate-900">
                    {rosterTotals.sectorsWithEmployees}
                  </strong>{' '}
                  {rosterTotals.sectorsWithEmployees === 1 ? 'setor' : 'setores'}
                  {rosterTotals.totalOnVacToday > 0 && (
                    <span className="text-amber-800 font-medium">
                      {' '}
                      · {rosterTotals.totalOnVacToday} ausente{rosterTotals.totalOnVacToday > 1 ? 's' : ''}/férias hoje
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <label
                    htmlFor="modal-roster-sector-filter"
                    className="text-[11px] font-medium text-slate-500"
                  >
                    Filtrar setor:
                  </label>
                  <select
                    id="modal-roster-sector-filter"
                    value={rosterSectorFilter}
                    onChange={(e) => setRosterSectorFilter(e.target.value)}
                    className="px-2.5 py-1 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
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

              {/* Consolidated Per-Sector Table + Expandable Employee List */}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="py-2.5 px-3">Setor</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Quadro Total</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Férias / Afast. Hoje</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Ativos Hoje</th>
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
                            className={`cursor-pointer transition-colors ${
                              hasEmployees ? 'bg-white hover:bg-slate-50' : 'bg-slate-50/40 hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2.5 px-3 font-medium text-slate-900">
                              <div className="flex items-center gap-2">
                                {isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                )}
                                <span>{group.sectorLabel}</span>
                                {group.isLegacyFallback && (
                                  <span className="text-[10px] font-normal text-slate-400">
                                    (número legado · cadastre os nomes acima)
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {group.totalCount > 0 ? group.totalCount : '0'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {group.collectiveStop ? (
                                <span className="text-amber-800 font-semibold">Parada / Coletiva</span>
                              ) : group.onVacCount > 0 ? (
                                <span className="text-amber-800 font-semibold">
                                  {group.onVacCount} ausente{group.onVacCount > 1 ? 's' : ''}
                                </span>
                              ) : (
                                <span className="text-slate-400">0</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                              {group.totalCount > 0 ? (
                                <span
                                  className={
                                    group.onVacCount > 0 ? 'text-amber-900' : 'text-emerald-700'
                                  }
                                >
                                  {group.activeCount} / {group.totalCount} ativos
                                </span>
                              ) : (
                                <span className="text-slate-400 font-normal">Sem cadastro</span>
                              )}
                            </td>
                          </tr>

                          {isExpanded && (
                            <tr className="bg-slate-50/60">
                              <td colSpan={4} className="px-4 py-2.5">
                                {group.employeeRows.length === 0 ? (
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pl-4">
                                    <span>
                                      Nenhum funcionário cadastrado nominalmente em {group.sectorLabel}.
                                    </span>
                                    {canManage && onSaveSectorEmployee && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEmpForm({
                                            name: '',
                                            sector: group.sectorKey as CalendarScope,
                                            roleTitle: '',
                                          })
                                        }
                                        className="text-blue-700 font-medium hover:underline cursor-pointer whitespace-nowrap"
                                      >
                                        + Cadastrar neste setor
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <div className="pl-4 border-l-2 border-slate-200 space-y-1">
                                    {group.employeeRows.map(({ employee, activeVac, isOnVacation }) => (
                                      <div
                                        key={employee.id}
                                        className="flex flex-wrap items-center justify-between gap-2 py-1 px-2.5 bg-white border border-slate-200/80 rounded text-xs"
                                      >
                                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
                                          <span className="font-medium text-slate-900">
                                            {employee.name}
                                          </span>
                                          {employee.roleTitle && (
                                            <span className="text-[11px] text-slate-500">
                                              · {employee.roleTitle}
                                            </span>
                                          )}
                                        </div>

                                        <div className="flex items-center gap-3 shrink-0">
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
                                                ? 'Em férias coletivas'
                                                : activeVac
                                                  ? `${TEAM_ABSENCE_SHORT_LABELS[activeVac.kind]} ${
                                                      activeVac.endDate
                                                        ? `(até ${formatBRShortDate(activeVac.endDate)})`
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
          )}
        </div>
      </div>
    </div>
  );
}
