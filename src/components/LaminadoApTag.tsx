import React, { useEffect, useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { LAMINADO_AP_ESPECIAL_FALLBACK } from '../utils/spreadsheet';

interface Props {
  value: string;
  canEdit?: boolean;
  onSave?: (nextValue: string) => Promise<void>;
  className?: string;
}

export function LaminadoApTag({ value, canEdit = false, onSave, className = '' }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  if (!value) return null;

  const isFallback = value === LAMINADO_AP_ESPECIAL_FALLBACK;
  const editable = Boolean(canEdit && onSave);

  const startEditing = () => {
    if (!editable || saving) return;
    setDraft(isFallback ? '' : value);
    setEditing(true);
  };

  const handleCancel = () => {
    setEditing(false);
    setDraft('');
  };

  const handleCommit = async () => {
    if (!onSave || saving) return;
    const trimmed = draft.trim();
    if (trimmed === value || (isFallback && trimmed === '')) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onSave(trimmed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleCommit();
        }}
        className={`inline-flex items-center gap-1 flex-wrap ${className}`}
      >
        <span className="text-[10px] font-mono font-semibold text-indigo-800 whitespace-nowrap">
          Lam. AP:
        </span>
        <input
          ref={inputRef}
          type="text"
          value={draft}
          disabled={saving}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              handleCancel();
            }
          }}
          maxLength={80}
          placeholder="Ex: PP 2151 ou Freijó"
          aria-label="Código ou nome do Laminado AP"
          className="h-6 w-36 px-1.5 text-[11px] font-mono text-slate-900 bg-white border border-indigo-400 rounded focus:outline-none focus:ring-1 focus:ring-indigo-600 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={saving}
          title="Salvar Laminado AP (Enter)"
          aria-label="Salvar Laminado AP"
          className="h-6 w-6 inline-flex items-center justify-center rounded bg-indigo-700 hover:bg-indigo-800 text-white disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Check className="w-3 h-3" />
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={handleCancel}
          title="Cancelar (Esc)"
          aria-label="Cancelar edição"
          className="h-6 w-6 inline-flex items-center justify-center rounded bg-slate-100 hover:bg-slate-200 text-slate-600 disabled:opacity-50 cursor-pointer shrink-0"
        >
          <X className="w-3 h-3" />
        </button>
      </form>
    );
  }

  if (!editable) {
    return (
      <span
        className={`inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-300 text-indigo-800 font-mono text-[10px] font-semibold ${className}`}
      >
        Lam. AP: {value}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      title={
        isFallback
          ? 'Clique para informar o código/nome exato do Laminado AP (ex: PP 2151 ou Freijó Pertech)'
          : 'Clique para editar o código/nome do Laminado AP'
      }
      className={`group inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold transition-colors cursor-pointer ${
        isFallback
          ? 'bg-indigo-50/90 border border-dashed border-indigo-400 text-indigo-800 hover:bg-indigo-100 hover:border-indigo-500'
          : 'bg-indigo-50 border border-indigo-300 text-indigo-800 hover:bg-indigo-100 hover:border-indigo-400'
      } ${className}`}
    >
      <span>Lam. AP: {value}</span>
      <Pencil className="w-2.5 h-2.5 text-indigo-500 group-hover:text-indigo-800 shrink-0" />
    </button>
  );
}
