import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  History,
  PackageX,
  X,
} from 'lucide-react';
import {
  MISSING_MATERIAL_SUGGESTIONS,
  PRODUCTION_SECTOR_LABELS,
  SECTOR_OCCURRENCE_REASONS,
  SECTOR_OPERATION_STATUS_LABELS,
  type BatchItem,
  type ProductionSector,
  type SectorOccurrenceReason,
  type SectorOperationState,
  type SectorOperationStatus,
} from '../types/pcp';
import { formatInt, getPrimaryOrderNumber } from '../utils/pcpEngine';

function formatLogDateTime(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ---------------------------------------------------------------------------
// 1. Mandatory "O que está faltando?" Modal (when selecting Aguardando MP)
// ---------------------------------------------------------------------------
interface MissingMaterialModalProps {
  open: boolean;
  item: BatchItem | null;
  sector: ProductionSector;
  initialNote?: string;
  onCancel: () => void;
  onConfirm: (note: string) => Promise<void>;
}

export function MissingMaterialModal({
  open,
  item,
  sector,
  initialNote = '',
  onCancel,
  onConfirm,
}: MissingMaterialModalProps) {
  const [note, setNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setNote(initialNote);
    }
  }, [open, initialNote]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onCancel]);

  if (!open || !item) return null;

  const pedido = getPrimaryOrderNumber(item);

  const handleAppendSuggestion = (chip: string) => {
    setNote((curr) => {
      const trimmed = curr.trim();
      if (!trimmed) return chip;
      if (trimmed.toLowerCase().includes(chip.toLowerCase())) return trimmed;
      return `${trimmed}, ${chip}`;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = note.trim();
    if (!clean) return;
    setSaving(true);
    try {
      await onConfirm(clean);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full shadow-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <PackageX className="w-4 h-4 text-amber-700 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-amber-950">
                Aguardando Matéria-Prima — {PRODUCTION_SECTOR_LABELS[sector]}
              </h2>
              <p className="text-[11px] text-amber-800 font-mono">
                Pedido {pedido} · Lote {item.lote} · {item.produto}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="p-1 text-amber-700 hover:text-amber-950 rounded cursor-pointer"
            aria-label="Cancelar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="missing-material-input"
              className="block text-xs font-semibold text-slate-800"
            >
              O que está faltando? <span className="text-red-600">*</span>
            </label>
            <p className="text-[11px] text-slate-500">
              Este alerta aparecerá em destaque na linha do item para o setor e em tempo real para o PCP.
            </p>
            <textarea
              id="missing-material-input"
              required
              autoFocus
              rows={3}
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex: Laminado AP PP 2151 (faltam 2 chapas), MDF 25mm ou Fita de Borda..."
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-amber-600"
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500">Atalhos rápidos:</div>
            <div className="flex flex-wrap gap-1.5">
              {MISSING_MATERIAL_SUGGESTIONS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => handleAppendSuggestion(chip)}
                  className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-amber-100 hover:text-amber-950 border border-slate-200 rounded transition-colors cursor-pointer whitespace-nowrap"
                >
                  + {chip}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onCancel}
              className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || !note.trim()}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Salvando...' : 'Confirmar Falta de MP'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Production Reporting (Partial/Total, Rework/Scrap) + Occurrence Modal
// ---------------------------------------------------------------------------
interface SectorReportingModalProps {
  open: boolean;
  item: BatchItem | null;
  sector: ProductionSector;
  nextSectorHint?: string;
  initialTab?: 'producao' | 'ocorrencia';
  userName: string;
  onClose: () => void;
  onLogProduction: (input: {
    producedNow: number;
    reworkQty: number;
    scrapQty: number;
    reason: string;
    completionStatus: SectorOperationStatus;
  }) => Promise<void>;
  onReportOccurrence: (input: {
    reason: SectorOccurrenceReason;
    notes: string;
  }) => Promise<void>;
  onResolveOccurrence: () => Promise<void>;
}

export function SectorReportingModal({
  open,
  item,
  sector,
  nextSectorHint = '',
  initialTab = 'producao',
  userName,
  onClose,
  onLogProduction,
  onReportOccurrence,
  onResolveOccurrence,
}: SectorReportingModalProps) {
  const [activeTab, setActiveTab] = useState<'producao' | 'ocorrencia'>(initialTab);
  const [producedNow, setProducedNow] = useState<string>('');
  const [reworkQty, setReworkQty] = useState<string>('0');
  const [scrapQty, setScrapQty] = useState<string>('0');
  const [reason, setReason] = useState<string>('');
  const [completionStatus, setCompletionStatus] = useState<SectorOperationStatus>('enviado_montagem');

  const [occReason, setOccReason] = useState<SectorOccurrenceReason>('falta_materia_prima');
  const [occNotes, setOccNotes] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const opState: SectorOperationState | undefined = item?.sectorOperations?.[sector];
  const totalQty = Math.max(0, Number(item?.quantidade) || 0);
  const alreadyProduced = Math.max(0, Number(opState?.producedQty) || 0);
  const remainingQty = Math.max(0, totalQty - alreadyProduced);
  const activeOccurrence = opState?.occurrence?.active ? opState.occurrence : null;

  useEffect(() => {
    if (!open || !item) return;
    setActiveTab(initialTab);
    setProducedNow(remainingQty > 0 ? String(remainingQty) : '0');
    setReworkQty('0');
    setScrapQty('0');
    setReason('');

    // Suggest default destination based on routing next sector
    const normNext = nextSectorHint
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (sector === 'tampos' || sector === 'marcenaria') {
      if (normNext.includes('pintur')) {
        setCompletionStatus('enviado_pintura');
      } else {
        setCompletionStatus('enviado_montagem');
      }
    } else {
      setCompletionStatus('concluido');
    }

    setOccReason(activeOccurrence?.reason ?? 'falta_materia_prima');
    setOccNotes(activeOccurrence?.notes ?? '');
  }, [open, item?.id, initialTab, sector, nextSectorHint, remainingQty, activeOccurrence?.reason, activeOccurrence?.notes]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  if (!open || !item) return null;

  const pedido = getPrimaryOrderNumber(item);
  const producedNowNum = Math.max(0, Math.round(Number(producedNow) || 0));
  const reworkNum = Math.max(0, Math.round(Number(reworkQty) || 0));
  const scrapNum = Math.max(0, Math.round(Number(scrapQty) || 0));
  const projectedProduced = Math.min(totalQty, alreadyProduced + producedNowNum);
  const willComplete = totalQty > 0 && projectedProduced >= totalQty;
  const pctNow = totalQty > 0 ? Math.min(100, Math.round((alreadyProduced / totalQty) * 100)) : 0;
  const logs = Array.isArray(opState?.logs) ? opState.logs : [];

  const handleSubmitProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (producedNowNum === 0 && reworkNum === 0 && scrapNum === 0) return;
    setSaving(true);
    try {
      await onLogProduction({
        producedNow: producedNowNum,
        reworkQty: reworkNum,
        scrapQty: scrapNum,
        reason: reason.trim(),
        completionStatus,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitOccurrence = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onReportOccurrence({
        reason: occReason,
        notes: occNotes.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleResolveOccurrence = async () => {
    setSaving(true);
    try {
      await onResolveOccurrence();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full shadow-xl overflow-hidden my-6">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-semibold text-blue-700">
                Setor {PRODUCTION_SECTOR_LABELS[sector]}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono font-semibold text-slate-800">Pedido {pedido}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">Lote {item.lote}</span>
            </div>
            <h2 className="text-sm font-semibold text-slate-900 mt-0.5 truncate">
              {item.produto} {item.descricao ? `— ${item.descricao}` : ''}
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
            aria-label="Fechar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switch Tabs */}
        <div className="px-5 pt-3 bg-slate-50 border-b border-slate-200">
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-md">
            <button
              type="button"
              onClick={() => setActiveTab('producao')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'producao'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5 text-blue-700" />
              Apontamento de Produção
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('ocorrencia')}
              className={`flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'ocorrencia'
                  ? 'bg-white text-red-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <AlertOctagon className="w-3.5 h-3.5 text-red-600" />
              Registrar Ocorrência
              {activeOccurrence && (
                <span className="ml-1 px-1.5 py-px text-[10px] font-bold bg-red-600 text-white rounded-sm">
                  Ativa
                </span>
              )}
            </button>
          </div>
          <div className="h-3" />
        </div>

        <div className="p-5 max-h-[72vh] overflow-y-auto space-y-5">
          {activeTab === 'producao' ? (
            <>
              {/* Live Quantities Strip */}
              <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-[11px] text-slate-500">Programado</div>
                    <div className="text-sm font-mono font-bold text-slate-900 tabular-nums">
                      {formatInt(totalQty)} pçs
                    </div>
                  </div>
                  <div className="border-x border-slate-200">
                    <div className="text-[11px] text-slate-500">Já produzido</div>
                    <div className="text-sm font-mono font-bold text-emerald-700 tabular-nums">
                      {formatInt(alreadyProduced)} pçs
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Saldo</div>
                    <div className="text-sm font-mono font-bold text-blue-800 tabular-nums">
                      {formatInt(remainingQty)} pçs
                    </div>
                  </div>
                </div>

                <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 transition-all"
                    style={{ width: `${pctNow}%` }}
                  />
                </div>

                {((opState?.reworkQty ?? 0) > 0 || (opState?.scrapQty ?? 0) > 0) && (
                  <div className="flex items-center justify-center gap-4 text-[11px] font-mono tabular-nums pt-0.5">
                    {(opState?.reworkQty ?? 0) > 0 && (
                      <span className="text-amber-800 font-medium">
                        Retrabalho acum.: {formatInt(opState?.reworkQty ?? 0)} pçs
                      </span>
                    )}
                    {(opState?.scrapQty ?? 0) > 0 && (
                      <span className="text-red-700 font-medium">
                        Refugo acum.: {formatInt(opState?.scrapQty ?? 0)} pçs
                      </span>
                    )}
                  </div>
                )}
              </div>

              <form onSubmit={handleSubmitProduction} className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="produced-now-input"
                      className="text-xs font-semibold text-slate-800"
                    >
                      Quantidade produzida agora (pçs)
                    </label>
                    {remainingQty > 0 && (
                      <button
                        type="button"
                        onClick={() => setProducedNow(String(remainingQty))}
                        className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
                      >
                        Preencher saldo ({formatInt(remainingQty)} pçs)
                      </button>
                    )}
                  </div>
                  <input
                    id="produced-now-input"
                    type="number"
                    min={0}
                    max={Math.max(remainingQty, totalQty, 100000)}
                    value={producedNow}
                    onChange={(e) => setProducedNow(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono font-bold tabular-nums bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                  <div className="text-[11px] text-slate-500">
                    Após salvar: acumulado será{' '}
                    <strong className="font-mono text-slate-800">
                      {formatInt(projectedProduced)} / {formatInt(totalQty)} pçs
                    </strong>{' '}
                    {willComplete
                      ? '— conclui 100% no setor.'
                      : projectedProduced > 0
                        ? '— apontamento parcial (mantém Em Produção).'
                        : ''}
                  </div>
                </div>

                {/* Destination status when reaching 100% */}
                {willComplete && (sector === 'tampos' || sector === 'marcenaria') && (
                  <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-md space-y-2">
                    <div className="text-xs font-semibold text-emerald-950">
                      Destino ao concluir 100% no setor:
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setCompletionStatus('enviado_pintura')}
                        className={`px-3 py-2 text-xs font-semibold rounded-md border text-center transition-colors cursor-pointer ${
                          completionStatus === 'enviado_pintura'
                            ? 'bg-indigo-700 text-white border-indigo-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50'
                        }`}
                      >
                        Enviado para Pintura
                      </button>
                      <button
                        type="button"
                        onClick={() => setCompletionStatus('enviado_montagem')}
                        className={`px-3 py-2 text-xs font-semibold rounded-md border text-center transition-colors cursor-pointer ${
                          completionStatus === 'enviado_montagem'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                        }`}
                      >
                        Enviado para Montagem
                      </button>
                    </div>
                    {nextSectorHint && (
                      <div className="text-[11px] text-emerald-800">
                        Roteiro previsto: <strong>{nextSectorHint}</strong>
                      </div>
                    )}
                  </div>
                )}

                {/* Optional Rework & Scrap */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="rework-qty-input"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Qtd. Retrabalho (opcional)
                    </label>
                    <input
                      id="rework-qty-input"
                      type="number"
                      min={0}
                      max={100000}
                      value={reworkQty}
                      onChange={(e) => setReworkQty(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:border-amber-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="scrap-qty-input"
                      className="block text-xs font-medium text-slate-700"
                    >
                      Qtd. Refugo (opcional)
                    </label>
                    <input
                      id="scrap-qty-input"
                      type="number"
                      min={0}
                      max={100000}
                      value={scrapQty}
                      onChange={(e) => setScrapQty(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:border-red-600"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="log-reason-input"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Motivo / Observação do apontamento{' '}
                    {reworkNum > 0 || scrapNum > 0 ? (
                      <span className="text-amber-700 font-semibold">(recomendado p/ retrabalho/refugo)</span>
                    ) : (
                      <span className="text-slate-400">(opcional)</span>
                    )}
                  </label>
                  <input
                    id="log-reason-input"
                    type="text"
                    maxLength={300}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex: 1º lote cortado, borda danificada na coladeira, risco no laminado..."
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    Registrado por: <strong className="text-slate-600">{userName}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={onClose}
                      className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={
                        saving || (producedNowNum === 0 && reworkNum === 0 && scrapNum === 0)
                      }
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                    >
                      {saving ? 'Gravando...' : 'Salvar Apontamento'}
                    </button>
                  </div>
                </div>
              </form>

              {/* Production Log History */}
              {logs.length > 0 && (
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <History className="w-3.5 h-3.5 text-slate-500" />
                    Histórico de Apontamentos ({logs.length})
                  </div>
                  <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-40 overflow-y-auto">
                    {logs.map((entry) => (
                      <div
                        key={entry.id}
                        className="px-3 py-2 text-[11px] flex flex-wrap items-start justify-between gap-2"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                            {entry.producedQty > 0 && (
                              <span className="font-semibold text-emerald-700">
                                +{formatInt(entry.producedQty)} pçs
                              </span>
                            )}
                            {entry.reworkQty > 0 && (
                              <span className="font-semibold text-amber-800">
                                Retrabalho: {formatInt(entry.reworkQty)}
                              </span>
                            )}
                            {entry.scrapQty > 0 && (
                              <span className="font-semibold text-red-700">
                                Refugo: {formatInt(entry.scrapQty)}
                              </span>
                            )}
                            <span className="font-sans text-slate-500">
                              → {SECTOR_OPERATION_STATUS_LABELS[entry.resultingStatus]}
                            </span>
                          </div>
                          {entry.reason && (
                            <div className="text-slate-600">{entry.reason}</div>
                          )}
                        </div>
                        <div className="text-right text-[10px] text-slate-400 whitespace-nowrap shrink-0">
                          <div className="font-medium text-slate-600">{entry.userName}</div>
                          <div className="font-mono tabular-nums">{formatLogDateTime(entry.at)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {activeOccurrence && (
                <div className="p-3.5 bg-red-50 border border-red-200 rounded-md space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-red-900">
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                      Ocorrência ativa registrada
                    </div>
                    <span className="text-[10px] font-mono text-red-700 tabular-nums">
                      {formatLogDateTime(activeOccurrence.reportedAt)}
                    </span>
                  </div>
                  <div className="text-xs text-red-900">
                    <strong>Motivo:</strong> {activeOccurrence.reasonLabel}
                  </div>
                  {activeOccurrence.notes && (
                    <div className="text-xs text-red-800">{activeOccurrence.notes}</div>
                  )}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-red-700">
                      Por {activeOccurrence.reportedByName}
                    </span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleResolveOccurrence}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-50 rounded cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      Resolver / Encerrar Ocorrência
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleSubmitOccurrence} className="space-y-4">
                <div className="text-xs text-slate-600 leading-relaxed">
                  Registre quando o setor <strong>{PRODUCTION_SECTOR_LABELS[sector]}</strong> não conseguir entregar este item no prazo do PCP. Um alerta vermelho será exibido imediatamente na Fila Semanal e no Dashboard BI do PCP.
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="occ-reason-select"
                    className="block text-xs font-semibold text-slate-800"
                  >
                    Motivo da não entrega no prazo <span className="text-red-600">*</span>
                  </label>
                  <select
                    id="occ-reason-select"
                    value={occReason}
                    onChange={(e) => setOccReason(e.target.value as SectorOccurrenceReason)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-red-600"
                  >
                    {SECTOR_OCCURRENCE_REASONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="occ-notes-textarea"
                    className="block text-xs font-semibold text-slate-800"
                  >
                    Observação / Detalhamento para o PCP
                  </label>
                  <textarea
                    id="occ-notes-textarea"
                    rows={3}
                    maxLength={400}
                    value={occNotes}
                    onChange={(e) => setOccNotes(e.target.value)}
                    placeholder="Descreva o impedimento, previsão de retomada ou material faltante..."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-red-600"
                  />
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <Clock className="w-3 h-3" />
                    Registrado por: <strong className="text-slate-600">{userName}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={onClose}
                      className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer disabled:opacity-50"
                    >
                      {saving
                        ? 'Registrando...'
                        : activeOccurrence
                          ? 'Atualizar Ocorrência'
                          : 'Registrar Ocorrência'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
