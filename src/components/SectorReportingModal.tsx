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
  PRODUCTION_SECTOR_LABELS,
  SECTOR_OCCURRENCE_REASONS,
  SECTOR_OPERATION_STATUS_LABELS,
  SUPPLY_RESPONSIBLE_SECTORS,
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
// 1. Mandatory Missing Material -> Inter-Sector Pendency Modal
// ---------------------------------------------------------------------------
export interface MissingMaterialConfirmPayload {
  responsibleSector: string;
  missingQty: number;
  note: string;
}

interface MissingMaterialModalProps {
  open: boolean;
  item: BatchItem | null;
  sector: ProductionSector;
  initialNote?: string;
  initialResponsibleSector?: string;
  defaultMissingQty?: number;
  onCancel: () => void;
  onConfirm: (payload: MissingMaterialConfirmPayload) => Promise<void>;
}

export function MissingMaterialModal({
  open,
  item,
  sector,
  initialNote = '',
  initialResponsibleSector = '',
  defaultMissingQty,
  onCancel,
  onConfirm,
}: MissingMaterialModalProps) {
  const [responsibleSector, setResponsibleSector] = useState(initialResponsibleSector);
  const [missingQty, setMissingQty] = useState<string>('1');
  const [note, setNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const itemTotalQty = Math.max(1, Number(item?.quantidade) || 1);
  const alreadyProduced = Math.max(
    0,
    Number(item?.sectorOperations?.[sector]?.producedQty) || 0,
  );
  const computedDefaultQty = Math.max(
    1,
    Math.round(
      defaultMissingQty !== undefined && defaultMissingQty > 0
        ? defaultMissingQty
        : Math.max(1, itemTotalQty - alreadyProduced),
    ),
  );

  useEffect(() => {
    if (open && item) {
      setResponsibleSector(initialResponsibleSector || '');
      setMissingQty(String(computedDefaultQty));
      setNote(initialNote);
      setError(null);
      setSaving(false);
    }
  }, [open, item?.id, initialNote, initialResponsibleSector, computedDefaultQty]);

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
  const sectorLabel = PRODUCTION_SECTOR_LABELS[sector];
  const productionSectors = SUPPLY_RESPONSIBLE_SECTORS.filter(
    (s) => s.group === 'producao' && (s.key !== sector || s.key === responsibleSector),
  );
  const supportSectors = SUPPLY_RESPONSIBLE_SECTORS.filter(
    (s) => s.group === 'apoio' && (s.key !== sector || s.key === responsibleSector),
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSector = responsibleSector.trim();
    const cleanNote = note.trim();
    const parsedQty = Math.round(Number(missingQty));

    if (!cleanSector) {
      setError('Selecione o setor responsável pelo fornecimento ou produção do item faltante.');
      return;
    }
    if (!Number.isFinite(parsedQty) || parsedQty < 1) {
      setError('Informe uma quantidade faltante válida (mínimo 1 peça).');
      return;
    }
    if (!cleanNote) {
      setError('Informe qual componente, subconjunto ou matéria-prima está faltando.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onConfirm({
        responsibleSector: cleanSector,
        missingQty: parsedQty,
        note: cleanNote,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Não foi possível registrar a pendência de matéria-prima.',
      );
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="missing-mp-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <PackageX className="w-4 h-4 text-amber-700 shrink-0" />
            <div className="min-w-0">
              <h2 id="missing-mp-title" className="text-sm font-semibold text-amber-950 truncate">
                Aguardando Matéria-Prima — {sectorLabel}
              </h2>
              <p className="text-[11px] text-amber-800 font-mono truncate">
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
          <div className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs leading-relaxed">
            <div className="font-semibold text-slate-800">{item.descricao || item.produto}</div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Ao confirmar, o item ficará bloqueado em <strong>{sectorLabel}</strong> e uma{' '}
              <strong>pendência intersetorial em tempo real</strong> será aberta automaticamente
              para o setor responsável e para o PCP.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="missing-mp-sector"
                className="block text-xs font-semibold text-slate-800 mb-1"
              >
                Setor Responsável pelo Fornecimento / Produção{' '}
                <span className="text-red-600">*</span>
              </label>
              <select
                id="missing-mp-sector"
                required
                value={responsibleSector}
                onChange={(e) => {
                  setResponsibleSector(e.target.value);
                  setError(null);
                }}
                className="w-full h-9 px-2.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 font-medium focus:outline-none focus:border-amber-600"
              >
                <option value="">Selecione o setor responsável...</option>
                <optgroup label="Setores Produtivos">
                  {productionSectors.map((sec) => (
                    <option key={sec.key} value={sec.key}>
                      {sec.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Suprimentos &amp; Apoio">
                  {supportSectors.map((sec) => (
                    <option key={sec.key} value={sec.key}>
                      {sec.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label
                htmlFor="missing-mp-qty"
                className="block text-xs font-semibold text-slate-800 mb-1"
              >
                Quantidade Faltante (pçs)
              </label>
              <input
                id="missing-mp-qty"
                type="number"
                min={1}
                max={100000}
                value={missingQty}
                onChange={(e) => {
                  setMissingQty(e.target.value);
                  setError(null);
                }}
                className="w-full h-9 px-2.5 text-xs font-mono font-semibold text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-amber-600 tabular-nums"
              />
              <p className="text-[10.5px] text-slate-500 mt-0.5 font-mono tabular-nums">
                Saldo item: {formatInt(computedDefaultQty)} de {formatInt(itemTotalQty)} pçs
              </p>
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="missing-material-input"
              className="block text-xs font-semibold text-slate-800"
            >
              O que está faltando? <span className="text-red-600">*</span>
            </label>
            <textarea
              id="missing-material-input"
              required
              rows={3}
              maxLength={400}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setError(null);
              }}
              placeholder="Descreva o componente, subconjunto ou insumo faltante (ex.: Estrutura de madeira usinada, base de ferro, chapa laminado AP...)"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:border-amber-600"
            />
          </div>

          {error && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-md text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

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
              disabled={saving || !responsibleSector.trim() || !note.trim()}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Registrando...' : 'Confirmar Falta de MP'}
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

    // Suggest default destination upon 100% completion
    if (sector === 'tampos') {
      const normNext = nextSectorHint
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      setCompletionStatus(normNext.includes('montag') ? 'enviado_montagem' : 'concluido');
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

                {/* Destination status when reaching 100% in Tampos */}
                {willComplete && sector === 'tampos' && (
                  <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-md space-y-2">
                    <div className="text-xs font-semibold text-emerald-950">
                      Status ao concluir 100% no setor Tampos:
                    </div>
                    <div className="grid grid-cols-2 gap-2">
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
                      <button
                        type="button"
                        onClick={() => setCompletionStatus('concluido')}
                        className={`px-3 py-2 text-xs font-semibold rounded-md border text-center transition-colors cursor-pointer ${
                          completionStatus === 'concluido'
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-blue-50'
                        }`}
                      >
                        Concluído / Disponível
                      </button>
                    </div>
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
