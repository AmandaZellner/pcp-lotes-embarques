import React, { useEffect, useState } from 'react';
import {
  CALENDAR_SCOPE_LABELS,
  CALENDAR_SCOPE_OPTIONS,
  CUSTOM_SECTOR_OPTION_LABEL,
  CUSTOM_SECTOR_SENTINEL,
  INDIVIDUAL_VACATION_SECTORS,
  isStandardCalendarScope,
  type CalendarScope,
} from '../types/pcp';

interface CalendarSectorSelectProps {
  value: CalendarScope;
  onChange: (nextSector: CalendarScope) => void;
  includeFactoryWide?: boolean;
  savedCustomSectors?: string[];
  size?: 'xs' | 'sm';
  ariaLabel?: string;
}

export function CalendarSectorSelect({
  value,
  onChange,
  includeFactoryWide = false,
  savedCustomSectors = [],
  size = 'xs',
  ariaLabel,
}: CalendarSectorSelectProps) {
  const [customOpen, setCustomOpen] = useState<boolean>(() => {
    const trimmed = String(value || '').trim();
    if (!trimmed) return false;
    return !isStandardCalendarScope(trimmed) && !savedCustomSectors.includes(trimmed);
  });

  // Automatically close custom input when parent resets form back to a standard sector
  useEffect(() => {
    const trimmed = String(value || '').trim();
    if (trimmed && isStandardCalendarScope(trimmed)) {
      setCustomOpen(false);
    }
  }, [value]);

  const standardOptions = includeFactoryWide
    ? CALENDAR_SCOPE_OPTIONS
    : INDIVIDUAL_VACATION_SECTORS;

  const trimmedVal = String(value || '').trim();
  const isUnknownCustom =
    Boolean(trimmedVal) &&
    !isStandardCalendarScope(trimmedVal) &&
    !savedCustomSectors.includes(trimmedVal);

  const showCustomInput = customOpen || isUnknownCustom;
  const selectValue = showCustomInput
    ? CUSTOM_SECTOR_SENTINEL
    : trimmedVal || (includeFactoryWide ? 'fabrica_geral' : 'tampos');

  const inputSizeClass =
    size === 'sm' ? 'px-3 py-2 text-sm' : 'px-2.5 py-1.5 text-xs';

  return (
    <div className={showCustomInput ? 'flex flex-col sm:flex-row gap-2' : ''}>
      <select
        aria-label={ariaLabel}
        value={selectValue}
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === CUSTOM_SECTOR_SENTINEL) {
            setCustomOpen(true);
            onChange('');
          } else {
            setCustomOpen(false);
            onChange(picked as CalendarScope);
          }
        }}
        className={`${
          showCustomInput ? 'sm:w-[48%] shrink-0' : 'w-full'
        } ${inputSizeClass} bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600`}
      >
        {standardOptions.map((sc) => (
          <option key={sc} value={sc}>
            {CALENDAR_SCOPE_LABELS[sc]}
          </option>
        ))}

        {savedCustomSectors.length > 0 && (
          <optgroup label="Setores personalizados">
            {savedCustomSectors.map((custom) => (
              <option key={custom} value={custom}>
                {custom}
              </option>
            ))}
          </optgroup>
        )}

        <option value={CUSTOM_SECTOR_SENTINEL}>{CUSTOM_SECTOR_OPTION_LABEL}</option>
      </select>

      {showCustomInput && (
        <input
          type="text"
          required
          autoFocus
          maxLength={64}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Digite o nome do setor..."
          className={`flex-1 min-w-0 ${inputSizeClass} bg-white border border-blue-400 rounded-md focus:outline-none focus:border-blue-600`}
        />
      )}
    </div>
  );
}
