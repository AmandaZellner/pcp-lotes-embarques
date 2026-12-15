import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  addDaysISO,
  computeFactoryDeadline,
  formatBRDate,
  formatBRShortDate,
  formatISODate,
  getDayWorkWeight,
  getISOWeekNumber,
  getMondayOfWeek,
  parseISODate,
  type CalendarWeightInfo,
  type FactoryDeadlineComputation,
} from '../utils/pcpEngine';

const MONTH_NAMES_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

const CALENDAR_WEEKDAY_HEADERS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const WEEKDAY_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function getWeekdayShortPT(iso: string): string {
  const dt = parseISODate(iso);
  if (!dt) return 'Sex';
  return WEEKDAY_SHORT_PT[dt.getDay()] || 'Sex';
}

export interface ShippingWeekMeta {
  shipMonday: string;
  shipFriday: string;
  shipIsoWeek: number;
  deadline: FactoryDeadlineComputation;
  deadlineWeekdayShort: string;
  deadlineShortLabel: string;
  prodMonday: string;
  prodFriday: string;
  prodIsoWeek: number;
}

export function getShippingWeekMeta(
  shipMondayISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
): ShippingWeekMeta {
  const shipMonday = getMondayOfWeek(shipMondayISO) || shipMondayISO;
  const shipFriday = addDaysISO(shipMonday, 4);
  const shipIsoWeek = getISOWeekNumber(shipMonday);
  const deadline = computeFactoryDeadline(shipMonday, weightMap);
  const deadlineWeekdayShort = getWeekdayShortPT(deadline.factoryDeadlineDate);
  const deadlineShortLabel = `${deadlineWeekdayShort} ${formatBRShortDate(
    deadline.factoryDeadlineDate,
  )} ${deadline.cutoffTime}`;
  const prodMonday = deadline.productionWeekMonday || addDaysISO(shipMonday, -7);
  const prodFriday = addDaysISO(prodMonday, 4);
  const prodIsoWeek = getISOWeekNumber(prodMonday);

  return {
    shipMonday,
    shipFriday,
    shipIsoWeek,
    deadline,
    deadlineWeekdayShort,
    deadlineShortLabel,
    prodMonday,
    prodFriday,
    prodIsoWeek,
  };
}

export function formatShippingWeekOptionLabel(
  shipMondayISO: string,
  weightMap: Map<string, CalendarWeightInfo>,
  itemCount?: number,
  extraTag?: string,
): string {
  const meta = getShippingWeekMeta(shipMondayISO, weightMap);
  const base = `Embarque S${String(meta.shipIsoWeek).padStart(2, '0')} (${formatBRShortDate(
    meta.shipMonday,
  )} a ${formatBRShortDate(meta.shipFriday)}) · Prod. Fábrica até ${meta.deadlineShortLabel}`;
  const withTag = extraTag ? `${base} · ${extraTag}` : base;
  return typeof itemCount === 'number' ? `${withTag} (${itemCount})` : withTag;
}

function buildMonthCalendarCells(year: number, month: number): Array<{
  dateISO: string;
  dayNum: number;
  inCurrentMonth: boolean;
}> {
  const firstDay = new Date(year, month, 1, 12, 0, 0, 0);
  const startDow = firstDay.getDay(); // 0=Sun..6=Sat
  const offsetToMonday = startDow === 0 ? -6 : 1 - startDow;
  const gridStart = new Date(year, month, 1 + offsetToMonday, 12, 0, 0, 0);

  const cells: Array<{ dateISO: string; dayNum: number; inCurrentMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i,
      12,
      0,
      0,
      0,
    );
    cells.push({
      dateISO: formatISODate(dt),
      dayNum: dt.getDate(),
      inCurrentMonth: dt.getMonth() === month,
    });
  }
  return cells;
}

interface ShippingWeekCalendarButtonProps {
  selectedShipMonday: string; // 'ALL' or Monday ISO YYYY-MM-DD
  onSelectShipMonday: (shipMondayISO: string) => void;
  weightMap: Map<string, CalendarWeightInfo>;
  shipDatesWithOrders: Set<string>;
  today: string;
  buttonLabel?: string;
  align?: 'left' | 'right';
}

export function ShippingWeekCalendarButton({
  selectedShipMonday,
  onSelectShipMonday,
  weightMap,
  shipDatesWithOrders,
  today,
  buttonLabel = 'Calendário de Embarque',
  align = 'right',
}: ShippingWeekCalendarButtonProps) {
  const [open, setOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const dt = parseISODate(selectedShipMonday !== 'ALL' ? selectedShipMonday : today) ?? new Date();
    return { year: dt.getFullYear(), month: dt.getMonth() };
  });
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const calendarCells = useMemo(
    () => buildMonthCalendarCells(calendarMonth.year, calendarMonth.month),
    [calendarMonth.year, calendarMonth.month],
  );

  const selectedShipFriday =
    selectedShipMonday !== 'ALL' ? addDaysISO(selectedShipMonday, 4) : '';

  const handleToggle = () => {
    if (!open) {
      let anchorISO = selectedShipMonday !== 'ALL' ? selectedShipMonday : today;
      if (selectedShipMonday === 'ALL' && shipDatesWithOrders.size > 0) {
        const sortedDates = Array.from(shipDatesWithOrders).sort();
        anchorISO = sortedDates[0] || today;
      }
      const dt = parseISODate(anchorISO) ?? new Date();
      setCalendarMonth({ year: dt.getFullYear(), month: dt.getMonth() });
    }
    setOpen((prev) => !prev);
  };

  const handleShiftMonth = (delta: number) => {
    setCalendarMonth((prev) => {
      const dt = new Date(prev.year, prev.month + delta, 1, 12, 0, 0, 0);
      return { year: dt.getFullYear(), month: dt.getMonth() };
    });
  };

  const handlePickDay = (dateISO: string) => {
    const mon = getMondayOfWeek(dateISO);
    if (mon) {
      onSelectShipMonday(mon);
    }
    setOpen(false);
  };

  return (
    <div className="relative shrink-0" ref={popoverRef}>
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        title="Escolher Semana de Embarque no Calendário"
        className={`h-8 inline-flex items-center gap-1.5 px-2.5 text-xs font-medium border rounded-md transition-colors cursor-pointer whitespace-nowrap ${
          open
            ? 'bg-blue-700 text-white border-blue-700'
            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
        }`}
      >
        <Calendar className="w-3.5 h-3.5 shrink-0" />
        <span>{buttonLabel}</span>
      </button>

      {open && (
        <div
          className={`absolute ${
            align === 'left' ? 'left-0' : 'right-0'
          } mt-1.5 z-40 w-[312px] bg-white border border-slate-200 rounded-lg shadow-xl p-3 space-y-2.5`}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => handleShiftMonth(-1)}
              className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
              aria-label="Mês anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="text-xs font-semibold text-slate-900">
              {MONTH_NAMES_PT[calendarMonth.month]} {calendarMonth.year}
            </div>
            <button
              type="button"
              onClick={() => handleShiftMonth(1)}
              className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded cursor-pointer"
              aria-label="Próximo mês"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="text-[11px] text-slate-500 text-center">
            Clique em qualquer dia para selecionar a Semana de Embarque (Seg a Sex)
          </div>

          <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] font-semibold text-slate-400">
            {CALENDAR_WEEKDAY_HEADERS.map((h) => (
              <div key={h} className="py-0.5">
                {h}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {calendarCells.map((cell) => {
              const isInSelectedWeek =
                selectedShipMonday !== 'ALL' &&
                cell.dateISO >= selectedShipMonday &&
                cell.dateISO <= selectedShipFriday;
              const isToday = cell.dateISO === today;
              const hasOrders = shipDatesWithOrders.has(cell.dateISO);
              const dayInfo = getDayWorkWeight(cell.dateISO, weightMap);
              const isVacationOrHoliday =
                dayInfo.type === 'ferias_coletivas' || dayInfo.type === 'feriado';
              const weekMon = getMondayOfWeek(cell.dateISO);
              const weekFri = addDaysISO(weekMon, 4);
              const isoWeek = getISOWeekNumber(weekMon);

              return (
                <button
                  key={cell.dateISO}
                  type="button"
                  onClick={() => handlePickDay(cell.dateISO)}
                  title={`Selecionar Embarque S${String(isoWeek).padStart(2, '0')} (${formatBRShortDate(
                    weekMon,
                  )} a ${formatBRShortDate(weekFri)}) · ${formatBRDate(cell.dateISO)}${
                    isVacationOrHoliday && dayInfo.reason ? ` · ${dayInfo.reason}` : ''
                  }`}
                  className={`relative h-8 rounded text-xs font-mono tabular-nums flex flex-col items-center justify-center transition-colors cursor-pointer ${
                    isInSelectedWeek
                      ? 'bg-blue-700 text-white font-semibold hover:bg-blue-800'
                      : isVacationOrHoliday
                        ? 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : cell.inCurrentMonth
                          ? 'text-slate-800 hover:bg-slate-100'
                          : 'text-slate-300 hover:bg-slate-50'
                  } ${isToday && !isInSelectedWeek ? 'ring-1 ring-blue-600' : ''}`}
                >
                  <span>{cell.dayNum}</span>
                  {hasOrders && (
                    <span
                      className={`w-1 h-1 rounded-full mt-0.5 ${
                        isInSelectedWeek ? 'bg-white' : 'bg-blue-600'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => {
                onSelectShipMonday('ALL');
                setOpen(false);
              }}
              className={`font-medium cursor-pointer whitespace-nowrap ${
                selectedShipMonday === 'ALL'
                  ? 'text-blue-800 underline'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todas as Semanas
            </button>
            <button
              type="button"
              onClick={() => handlePickDay(today)}
              className="font-medium text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap"
            >
              Semana Atual
            </button>
          </div>

          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600 inline-block" />
              Embarque programado
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-amber-100 border border-amber-300 inline-block" />
              Férias / Feriado
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
