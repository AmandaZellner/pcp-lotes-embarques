import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Check,
  Flame,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import type { OrderMovementStatus } from '../utils/pcpEngine';

interface Props {
  itemId: string;
  pedido: string;
  movement: OrderMovementStatus;
  canEdit: boolean;
  /** Number of active (non-cancelled) items matching movement.replacesOrder in other rows */
  matchingReplacedOrderCount?: number;
  onUpdateMovement: (
    itemId: string,
    payload: {
      isAnticipated?: boolean;
      isCancelled?: boolean;
      replacesOrder?: string;
      cancellationNote?: string;
    },
  ) => Promise<void>;
  onCancelReplacedOrder?: (orderNumber: string, excludeItemId: string) => Promise<number>;
  compact?: boolean;
}

export function ItemMovementActions({
  itemId,
  pedido,
  movement,
  canEdit,
  matchingReplacedOrderCount = 0,
  onUpdateMovement,
  onCancelReplacedOrder,
  compact = false,
}: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replacesDraft, setReplacesDraft] = useState(movement.replacesOrder || '');
  const [feedback, setFeedback] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setReplacesDraft(movement.replacesOrder || '');
  }, [movement.replacesOrder, open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (!canEdit) return null;

  const handleToggleAnticipated = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateMovement(itemId, { isAnticipated: !movement.isAnticipated });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveReplaces = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateMovement(itemId, { replacesOrder: replacesDraft.trim() });
      setFeedback('Substituição salva.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCancel = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await onUpdateMovement(itemId, {
        isCancelled: !movement.isCancelled,
        cancellationNote: !movement.isCancelled ? 'Cancelado manualmente pelo PCP' : '',
      });
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelReplacedOrder = async () => {
    if (!onCancelReplacedOrder || !movement.replacesOrder) return;
    setBusy(true);
    setFeedback(null);
    try {
      const count = await onCancelReplacedOrder(movement.replacesOrder, itemId);
      setFeedback(
        count > 0
          ? `${count} ${count === 1 ? 'item' : 'itens'} do ex-pedido ${movement.replacesOrder} cancelado(s).`
          : `Nenhum item ativo encontrado para ${movement.replacesOrder}.`,
      );
    } finally {
      setBusy(false);
    }
  };

  if (movement.isCancelled) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={handleToggleCancel}
        title="Reativar item na fila de produção"
        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
      >
        <RotateCcw className="w-3 h-3" />
        {busy ? '...' : 'Reativar'}
      </button>
    );
  }

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setFeedback(null);
          setOpen((v) => !v);
        }}
        title="Movimentação do pedido: Antecipar, Substituição ou Cancelar"
        aria-label={`Movimentação do pedido ${pedido}`}
        className={`inline-flex items-center justify-center rounded border transition-colors cursor-pointer disabled:opacity-50 ${
          compact ? 'h-6 w-6' : 'h-7 w-7'
        } ${
          open || movement.isAnticipated || movement.isSubstitution
            ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
            : 'border-slate-200 bg-white text-slate-500 hover:text-slate-900 hover:bg-slate-50'
        }`}
      >
        <MoreHorizontal className="w-3.5 h-3.5" />
      </button>

      {open && (
        <div
          className="absolute right-0 top-full mt-1.5 z-40 w-72 bg-white border border-slate-200 rounded-lg shadow-xl p-3 text-left space-y-2.5 text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100">
            <div className="font-semibold text-slate-900 truncate">
              Pedido <span className="font-mono">{pedido}</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Fechar ações"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 1. Toggle Antecipado */}
          <button
            type="button"
            disabled={busy}
            onClick={handleToggleAnticipated}
            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
              movement.isAnticipated
                ? 'bg-orange-50 border-orange-300 text-orange-900 hover:bg-orange-100'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-orange-600" />
              {movement.isAnticipated ? 'Antecipado (Onda 1)' : 'Marcar como Antecipado'}
            </span>
            {movement.isAnticipated && <Check className="w-3.5 h-3.5 text-orange-700" />}
          </button>

          {/* 2. Substituição (ex-pedido X) */}
          <form onSubmit={handleSaveReplaces} className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-600">
              Substituição (ex-pedido cancelado):
            </label>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={replacesDraft}
                onChange={(e) => setReplacesDraft(e.target.value)}
                placeholder="Ex: 88102"
                className="flex-1 min-w-0 h-7 px-2 text-xs font-mono bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={busy}
                className="h-7 px-2.5 text-[11px] font-medium text-white bg-blue-700 hover:bg-blue-800 rounded cursor-pointer disabled:opacity-50"
              >
                Salvar
              </button>
            </div>
          </form>

          {movement.replacesOrder && matchingReplacedOrderCount > 0 && onCancelReplacedOrder && (
            <button
              type="button"
              disabled={busy}
              onClick={handleCancelReplacedOrder}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-purple-300 bg-purple-50 text-purple-900 hover:bg-purple-100 text-[11px] font-medium cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" />
              Cancelar ex-pedido {movement.replacesOrder} ({matchingReplacedOrderCount}{' '}
              {matchingReplacedOrderCount === 1 ? 'item' : 'itens'})
            </button>
          )}

          {feedback && (
            <div className="px-2 py-1 bg-emerald-50 border border-emerald-200 rounded text-[11px] text-emerald-800">
              {feedback}
            </div>
          )}

          {/* 3. Cancelar Item */}
          <div className="pt-1.5 border-t border-slate-100">
            <button
              type="button"
              disabled={busy}
              onClick={handleToggleCancel}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md border border-red-200 bg-red-50/70 text-red-800 hover:bg-red-100 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              <Ban className="w-3.5 h-3.5" />
              Cancelar item (remover da produção)
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
