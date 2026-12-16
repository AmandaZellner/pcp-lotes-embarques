import React, { useEffect, useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';

interface Props {
  value: string;
  canEdit?: boolean;
  allowEmptyAdd?: boolean;
  onSave?: (nextValue: string) => Promise<void>;
  className?: string;
}

export function RevestimentoTag({
  value,
  canEdit = false,
  allowEmptyAdd = false,
  onSave,
  className = '',
}: Props) {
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

  const editable = Boolean(canEdit && onSave);
  if (!value && !(editable && allowEmptyAdd)) return null;

  const startEditing = () => {
    if (!editable || saving) return;
    setDraft(value || '');
    setEditing(true);
  };

  const handleCancel = () => {
    setEditing(false);
    setDraft('');
  };

  const handleCommit = async () => {
    if (!onSave || saving) return;
    const trimmed = draft.trim();
    if (trimmed === value) {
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
        className={`flex items-center gap-1 flex-wrap ${className}`}
      >
        <span className="text-[10px] font-mono font-semibold text-teal-800 whitespace-nowrap">
          Rev.:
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
          maxLength={240}
          placeholder="Ex: 0004.002.1011 - COURVIN PEVECRON TAUPE"
          aria-label="Código e descrição do Revestimento"
          className="h-6 min-w-[200px] flex-1 max-w-[320px] px-1.5 text-[11px] font-mono text-slate-900 bg-white border border-teal-500 rounded focus:outline-none focus:ring-1 focus:ring-teal-600 disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={saving}
          title="Salvar Revestimento (Enter)"
          aria-label="Salvar Revestimento"
          className="h-6 w-6 inline-flex items-center justify-center rounded bg-teal-700 hover:bg-teal-800 text-white disabled:opacity-50 cursor-pointer shrink-0"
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

  if (!value && editable && allowEmptyAdd) {
    return (
      <button
        type="button"
        onClick={startEditing}
        title="Informar revestimento / tecido (exclusivo PCP)"
        className={`group inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] font-medium bg-teal-50/70 border border-dashed border-teal-400 text-teal-800 hover:bg-teal-100 hover:border-teal-500 transition-colors cursor-pointer ${className}`}
      >
        <span>+ Rev.</span>
        <Pencil className="w-2.5 h-2.5 text-teal-600 group-hover:text-teal-900 shrink-0" />
      </button>
    );
  }

  if (!editable) {
    return (
      <span
        className={`inline-flex items-start px-1.5 py-0.5 rounded bg-teal-50 border border-teal-300 text-teal-950 font-mono text-[10px] font-semibold leading-snug break-words ${className}`}
      >
        Rev.: {value}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      title="Editar Revestimento (exclusivo PCP)"
      className={`group inline-flex items-start gap-1.5 px-1.5 py-0.5 rounded bg-teal-50 border border-teal-300 text-teal-950 hover:bg-teal-100 hover:border-teal-500 font-mono text-[10px] font-semibold leading-snug text-left break-words transition-colors cursor-pointer ${className}`}
    >
      <span className="break-words">Rev.: {value}</span>
      <Pencil className="w-2.5 h-2.5 mt-0.5 text-teal-600 group-hover:text-teal-900 shrink-0" />
    </button>
  );
}
