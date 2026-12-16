import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  PackageCheck,
  PackageX,
  Wrench,
  X,
} from 'lucide-react';
import type { InterSectorRequest } from '../types/pcp';
import { formatBRShortDate, formatInt } from '../utils/pcpEngine';

function formatShortDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface FulfillInterSectorModalProps {
  open: boolean;
  request: InterSectorRequest | null;
  userName: string;
  onClose: () => void;
  onSubmit: (
    request: InterSectorRequest,
    input: { qtyNow: number; note?: string; userName: string },
  ) => Promise<{ completed: boolean; fulfilledTotal: number }>;
}

export function FulfillInterSectorModal({
  open,
  request,
  userName,
  onClose,
  onSubmit,
}: FulfillInterSectorModalProps) {
  const [qtyNow, setQtyNow] = useState<string>('1');
  const [note, setNote] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestedQty = Math.max(1, Number(request?.requestedQty) || 1);
  const fulfilledQty = Math.max(0, Number(request?.fulfilledQty) || 0);
  const remainingQty = Math.max(0, requestedQty - fulfilledQty);

  useEffect(() => {
    if (open && request) {
      const rem = Math.max(1, request.requestedQty - request.fulfilledQty);
      setQtyNow(String(rem));
      setNote('');
      setError(null);
      setSaving(false);
    }
  }, [open, request?.id, request?.requestedQty, request?.fulfilledQty]);

  if (!open || !request) return null;

  const pct = Math.min(100, Math.round((fulfilledQty / requestedQty) * 100));
  const parsedQty = Math.max(0, Math.round(Number(qtyNow) || 0));
  const willComplete = fulfilledQty + parsedQty >= requestedQty;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(parsedQty) || parsedQty < 1) {
      setError('Informe uma quantidade produzida / entregue válida (mínimo 1 peça).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(request, {
        qtyNow: parsedQty,
        note: note.trim(),
        userName,
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Não foi possível salvar o apontamento da pendência.',
      );
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fulfill-intersector-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
              <PackageCheck className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <h3 id="fulfill-intersector-title" className="text-sm font-bold truncate">
                Apontar Produção / Concluir Pendência
              </h3>
              <p className="text-[11px] text-slate-300 font-mono truncate">
                {request.fromSectorLabel} → {request.toSectorLabel} · Pedido {request.pedido} ·
                Lote {request.lote}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {/* Traceable Item Summary */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-slate-900">
                  {request.produto}
                  {request.descricao ? ` — ${request.descricao}` : ''}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Solicitado por <strong>{request.fromSectorLabel}</strong> ({request.requestedByName}{' '}
                  em {formatShortDateTime(request.requestedAt)})
                </div>
              </div>
              <div className="text-right font-mono text-[11px] text-slate-600 shrink-0 tabular-nums">
                {request.productionDeadlineISO && (
                  <div>
                    Prazo Prod.:{' '}
                    <strong className="text-slate-900">
                      {formatBRShortDate(request.productionDeadlineISO)}
                    </strong>
                  </div>
                )}
                {request.shippingDeadlineISO && (
                  <div>
                    Embarque: {formatBRShortDate(request.shippingDeadlineISO)}
                    {request.uf ? ` · ${request.uf}` : ''}
                  </div>
                )}
              </div>
            </div>

            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-amber-950">
              <span className="text-[10.5px] font-bold uppercase tracking-wide text-amber-800 block">
                Item / Matéria-Prima Solicitada
              </span>
              <span className="text-xs font-medium">{request.missingDescription}</span>
            </div>

            {/* Progress bar */}
            <div className="pt-1">
              <div className="flex items-center justify-between text-[11px] font-mono tabular-nums mb-1">
                <span className="text-slate-600">
                  Atendido:{' '}
                  <strong className="text-emerald-700">{formatInt(fulfilledQty)}</strong> /{' '}
                  <strong>{formatInt(requestedQty)} pçs</strong> ({pct}%)
                </span>
                <span className="font-semibold text-amber-800">
                  Saldo: {formatInt(remainingQty)} pçs
                </span>
              </div>
              <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-600 transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Quantity Input */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label
                htmlFor="fulfill-qty-input"
                className="block text-xs font-semibold text-slate-800 mb-1"
              >
                Quantidade produzida / entregue agora (pçs) *
              </label>
              <input
                id="fulfill-qty-input"
                type="number"
                min={1}
                max={Math.max(1, remainingQty)}
                value={qtyNow}
                onChange={(e) => {
                  setQtyNow(e.target.value);
                  setError(null);
                }}
                className="w-full h-9 px-3 text-sm font-mono font-bold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-600 tabular-nums"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setQtyNow(String(Math.max(1, remainingQty)));
                setError(null);
              }}
              className="h-9 px-3 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-md cursor-pointer transition-colors whitespace-nowrap"
            >
              Concluir saldo total ({formatInt(remainingQty)} pçs)
            </button>
          </div>

          <div>
            <label
              htmlFor="fulfill-note-input"
              className="block text-xs font-semibold text-slate-800 mb-1"
            >
              Observação da entrega / produção (opcional)
            </label>
            <input
              id="fulfill-note-input"
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex.: Peças usinadas e entregues na bancada do setor Tampos..."
              className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-emerald-600"
            />
          </div>

          {willComplete ? (
            <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-start gap-2 leading-snug">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                Este apontamento conclui <strong>100% da pendência</strong> e libera automaticamente
                o pedido em <strong>{request.fromSectorLabel}</strong> com o selo{' '}
                <strong>“Matéria-Prima Entregue / Liberada”</strong>.
              </span>
            </div>
          ) : (
            <div className="px-3 py-2 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900 leading-snug">
              Entrega parcial: restarão{' '}
              <strong className="font-mono">
                {formatInt(Math.max(0, remainingQty - parsedQty))} pçs
              </strong>{' '}
              pendentes até a liberação automática do item em{' '}
              <strong>{request.fromSectorLabel}</strong>.
            </div>
          )}

          {Array.isArray(request.logs) && request.logs.length > 0 && (
            <div className="border-t border-slate-200 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                Histórico de entregas ({request.logs.length})
              </div>
              <div className="space-y-1 max-h-28 overflow-y-auto">
                {request.logs.map((lg) => (
                  <div
                    key={lg.id}
                    className="flex items-center justify-between gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5"
                  >
                    <div className="min-w-0 truncate text-slate-700">
                      <strong className="font-mono text-emerald-700">
                        +{formatInt(lg.qty)} pçs
                      </strong>{' '}
                      · {lg.userName}
                      {lg.note ? ` — ${lg.note}` : ''}
                    </div>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">
                      {formatShortDateTime(lg.at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-md text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="h-9 px-3.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-9 px-4 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {saving
                ? 'Salvando...'
                : willComplete
                  ? 'Concluir e Liberar Item'
                  : 'Registrar Entrega Parcial'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface InterSectorPendenciesPanelProps {
  requests: InterSectorRequest[];
  title: string;
  subtitle?: string;
  canFulfill: boolean;
  userName: string;
  onFulfill: (
    request: InterSectorRequest,
    input: { qtyNow: number; note?: string; userName: string },
  ) => Promise<{ completed: boolean; fulfilledTotal: number }>;
  onFeedback?: (msg: string) => void;
  showCompletedToggle?: boolean;
  compact?: boolean;
}

export function InterSectorPendenciesPanel({
  requests,
  title,
  subtitle,
  canFulfill,
  userName,
  onFulfill,
  onFeedback,
  showCompletedToggle = true,
  compact = false,
}: InterSectorPendenciesPanelProps) {
  const [showCompleted, setShowCompleted] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [activeTarget, setActiveTarget] = useState<InterSectorRequest | null>(null);

  const openRequests = useMemo(
    () => requests.filter((r) => r.status !== 'concluido'),
    [requests],
  );
  const completedRequests = useMemo(
    () => requests.filter((r) => r.status === 'concluido').slice(0, 12),
    [requests],
  );

  if (openRequests.length === 0 && completedRequests.length === 0) {
    return null;
  }

  const displayedList = showCompleted ? [...openRequests, ...completedRequests] : openRequests;

  // If there are only completed requests and toggle is off, show a slim one-line toggle bar
  if (openRequests.length === 0 && !showCompleted) {
    return (
      <section className="no-print bg-emerald-50/60 border border-emerald-200 rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-emerald-900">
          <PackageCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-semibold">{title}</span>
          <span className="text-emerald-700">
            · Nenhuma pendência aberta ({completedRequests.length}{' '}
            {completedRequests.length === 1 ? 'concluída recentemente' : 'concluídas recentemente'})
          </span>
        </div>
        {showCompletedToggle && (
          <button
            type="button"
            onClick={() => setShowCompleted(true)}
            className="text-[11px] font-semibold text-emerald-800 hover:underline cursor-pointer"
          >
            Ver histórico concluído
          </button>
        )}
      </section>
    );
  }

  return (
    <>
      <section
        aria-label={title}
        className="no-print bg-amber-50/65 border border-amber-300 border-l-4 border-l-amber-600 rounded-lg overflow-hidden shadow-2xs"
      >
        <div className="px-4 py-2.5 bg-amber-100/70 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wrench className="w-4 h-4 text-amber-800 shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wide text-amber-950">
                  {title}
                </h2>
                <span className="px-2 py-0.5 text-[10.5px] font-mono font-bold bg-amber-700 text-white rounded-sm tabular-nums">
                  {openRequests.length}{' '}
                  {openRequests.length === 1 ? 'pendência ativa' : 'pendências ativas'}
                </span>
              </div>
              {subtitle && <p className="text-[11px] text-amber-900/90 mt-0.5">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {showCompletedToggle && completedRequests.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCompleted((v) => !v)}
                className="text-[11px] font-semibold text-amber-900 hover:underline cursor-pointer whitespace-nowrap"
              >
                {showCompleted
                  ? 'Ocultar concluídas'
                  : `Ver concluídas (${completedRequests.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="p-1 text-amber-900 hover:bg-amber-200/70 rounded cursor-pointer"
              aria-label={collapsed ? 'Expandir pendências' : 'Recolher pendências'}
            >
              {collapsed ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronUp className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        {!collapsed && (
          <div
            className={`p-3 grid grid-cols-1 ${
              compact ? 'lg:grid-cols-2' : 'lg:grid-cols-2 2xl:grid-cols-3'
            } gap-2.5`}
          >
            {displayedList.map((req) => {
              const isDone = req.status === 'concluido';
              const isPartial = req.status === 'parcial';
              const remQty = Math.max(0, req.requestedQty - req.fulfilledQty);
              const pct =
                req.requestedQty > 0
                  ? Math.min(100, Math.round((req.fulfilledQty / req.requestedQty) * 100))
                  : 0;

              return (
                <div
                  key={req.id}
                  className={`rounded-lg border p-3 flex flex-col justify-between gap-2.5 transition-colors ${
                    isDone
                      ? 'bg-emerald-50/70 border-emerald-200'
                      : 'bg-white border-amber-200 hover:border-amber-400'
                  }`}
                >
                  <div className="space-y-1.5">
                    {/* Top Row: Sector Flow + Status */}
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-900">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-800">
                          {req.fromSectorLabel}
                        </span>
                        <ArrowRight className="w-3 h-3 text-amber-700 shrink-0" />
                        <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-950">
                          {req.toSectorLabel}
                        </span>
                      </div>

                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${
                          isDone
                            ? 'bg-emerald-600 text-white'
                            : isPartial
                              ? 'bg-blue-600 text-white'
                              : 'bg-amber-600 text-white'
                        }`}
                      >
                        {isDone ? 'Concluído' : isPartial ? 'Entrega Parcial' : 'Pendente'}
                      </span>
                    </div>

                    {/* Order + Batch + Product */}
                    <div className="text-xs">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <strong className="text-slate-950">Pedido {req.pedido}</strong>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-700 font-semibold">Lote {req.lote}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-800">{req.produto}</span>
                      </div>
                      {req.descricao && (
                        <div className="text-[11px] text-slate-600 leading-snug mt-0.5 line-clamp-2">
                          {req.descricao}
                        </div>
                      )}
                    </div>

                    {/* Missing Material Description */}
                    <div
                      className={`rounded-md px-2.5 py-1.5 text-xs leading-snug border ${
                        isDone
                          ? 'bg-emerald-100/60 border-emerald-200 text-emerald-950'
                          : 'bg-amber-50 border-amber-200 text-amber-950'
                      }`}
                    >
                      <div className="flex items-start gap-1.5">
                        {isDone ? (
                          <PackageCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                        ) : (
                          <PackageX className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <span className="font-bold">Falta: </span>
                          <span>{req.missingDescription}</span>
                        </div>
                      </div>
                    </div>

                    {/* Deadlines & Metadata */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500 font-mono tabular-nums pt-0.5">
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock className="w-3 h-3 text-slate-400" />
                        {req.productionDeadlineISO
                          ? `Prod. ${formatBRShortDate(req.productionDeadlineISO)}`
                          : 'Sem prazo prod.'}
                        {req.shippingDeadlineISO && (
                          <>
                            {' · '}Emb. {formatBRShortDate(req.shippingDeadlineISO)}
                            {req.uf ? ` (${req.uf})` : ''}
                          </>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        {formatShortDateTime(req.requestedAt)}
                      </span>
                    </div>
                  </div>

                  {/* Footer: Quantity Progress + Action Button */}
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex-1 min-w-[120px]">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span className="font-semibold text-slate-800">
                          {formatInt(req.fulfilledQty)} / {formatInt(req.requestedQty)} pçs
                        </span>
                        {!isDone && (
                          <span className="text-amber-800 font-semibold">
                            Faltam {formatInt(remQty)}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            isDone ? 'bg-emerald-600' : 'bg-blue-600'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    {isDone ? (
                      <div className="text-[10.5px] text-emerald-800 font-medium text-right">
                        Entregue por <strong>{req.completedByName || 'Setor'}</strong>
                        {req.completedAt ? ` · ${formatShortDateTime(req.completedAt)}` : ''}
                      </div>
                    ) : canFulfill ? (
                      <button
                        type="button"
                        onClick={() => setActiveTarget(req)}
                        className="h-8 px-3 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        Apontar Produção / Concluir Pendência
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-amber-800">
                        <AlertTriangle className="w-3 h-3" />
                        Aguardando {req.toSectorLabel}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <FulfillInterSectorModal
        open={Boolean(activeTarget)}
        request={activeTarget}
        userName={userName}
        onClose={() => setActiveTarget(null)}
        onSubmit={async (req, input) => {
          const res = await onFulfill(req, input);
          if (onFeedback) {
            if (res.completed) {
              onFeedback(
                `Pendência do pedido ${req.pedido} concluída (${formatInt(res.fulfilledTotal)}/${formatInt(req.requestedQty)} pçs) — item liberado automaticamente em ${req.fromSectorLabel}!`,
              );
            } else {
              onFeedback(
                `Entrega parcial registrada no pedido ${req.pedido} (${formatInt(res.fulfilledTotal)}/${formatInt(req.requestedQty)} pçs).`,
              );
            }
          }
          return res;
        }}
      />
    </>
  );
}
