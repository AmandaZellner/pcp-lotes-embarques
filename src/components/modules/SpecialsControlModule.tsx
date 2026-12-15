import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  MessageSquare,
  Search,
  Wrench,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  FactoryCalendarException,
  ProductionBatch,
  SpecialStatus,
  UserRole,
} from '../../types/pcp';
import { SPECIAL_STATUS_LABELS } from '../../types/pcp';
import {
  buildCalendarWeightMap,
  computeBatchMetrics,
  computeSpecialDeadline,
  FABRICATION_LABELS,
  formatBRDate,
  formatDecimal,
  formatInt,
  getFabricationShortLabel,
  getPrimaryOrderNumber,
  getSecondaryInternalOrder,
  type ComputedBatchMetrics,
} from '../../utils/pcpEngine';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  calendarExceptions: FactoryCalendarException[];
  effectiveRole: UserRole;
  canEditEngenharia: boolean;
  canEditCompras: boolean;
  canEditProduction: boolean;
  loading: boolean;
  onUpdateSpecial: (
    itemId: string,
    payload: {
      specialStatus?: SpecialStatus;
      engineeringNotes?: string;
      purchaseNotes?: string;
    },
  ) => Promise<void>;
}

const WORKFLOW_STEPS: Array<{ value: SpecialStatus; shortLabel: string }> = [
  { value: 'aguardando_projeto', shortLabel: '1. Projeto / Eng.' },
  { value: 'aguardando_compra', shortLabel: '2. Compra Insumo' },
  { value: 'em_terceiros', shortLabel: '3. Em Terceiros' },
  { value: 'liberado_producao', shortLabel: '4. Liberado Prod.' },
];

export function SpecialsControlModule({
  batches,
  batchItems,
  calendarExceptions,
  effectiveRole,
  canEditEngenharia,
  canEditCompras,
  canEditProduction,
  loading,
  onUpdateSpecial,
}: Props) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [fabFilter, setFabFilter] = useState<string>('ALL');
  const [urgencyFilter, setUrgencyFilter] = useState<string>('ALL');
  const [editingNoteItem, setEditingNoteItem] = useState<BatchItem | null>(null);
  const [engDraft, setEngDraft] = useState('');
  const [compDraft, setCompDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const canChangeStatus = canEditEngenharia || canEditCompras || canEditProduction;

  const weightMap = useMemo(
    () => buildCalendarWeightMap(calendarExceptions),
    [calendarExceptions],
  );

  const batchByCode = useMemo(() => {
    const map = new Map<string, { batch: ProductionBatch; metrics: ComputedBatchMetrics }>();
    for (const b of batches) {
      map.set(b.batchCode.trim().toUpperCase(), {
        batch: b,
        metrics: computeBatchMetrics(b, weightMap),
      });
    }
    return map;
  }, [batches, weightMap]);

  const specialItems = useMemo(() => {
    return batchItems
      .filter(
        (it) =>
          it.isSpecial ||
          Boolean(it.pesCode) ||
          it.tipoFabricacao === 'TERCEIRIZADA' ||
          it.tipoFabricacao === 'MISTA',
      )
      .map((item) => ({
        item,
        deadline: computeSpecialDeadline(item, batchByCode),
      }))
      .sort((a, b) => {
        // Urgent & overdue first, concluded last
        const rank = (u: string) =>
          u === 'vencido' ? 0 : u === 'critico' ? 1 : u === 'atencao' ? 2 : u === 'no_prazo' ? 3 : 4;
        const diff = rank(a.deadline.urgency) - rank(b.deadline.urgency);
        if (diff !== 0) return diff;
        return (a.deadline.stageDeadlineISO || '9999').localeCompare(
          b.deadline.stageDeadlineISO || '9999',
        );
      });
  }, [batchItems, batchByCode]);

  const counts = useMemo(() => {
    let projeto = 0;
    let compra = 0;
    let terceiros = 0;
    let liberado = 0;
    let urgent = 0;
    for (const row of specialItems) {
      if (row.item.specialStatus === 'aguardando_projeto') projeto++;
      else if (row.item.specialStatus === 'aguardando_compra') compra++;
      else if (row.item.specialStatus === 'em_terceiros') terceiros++;
      else if (row.item.specialStatus === 'liberado_producao') liberado++;
      if (row.deadline.urgency === 'vencido' || row.deadline.urgency === 'critico') urgent++;
    }
    return { projeto, compra, terceiros, liberado, urgent };
  }, [specialItems]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return specialItems.filter(({ item, deadline }) => {
      if (statusFilter !== 'ALL' && item.specialStatus !== statusFilter) return false;
      if (fabFilter === 'PES' && !item.pesCode) return false;
      if (fabFilter === 'TERCEIRIZADA' && item.tipoFabricacao !== 'TERCEIRIZADA') return false;
      if (fabFilter === 'MISTA' && item.tipoFabricacao !== 'MISTA') return false;
      if (urgencyFilter === 'URGENTE') {
        if (deadline.urgency !== 'vencido' && deadline.urgency !== 'critico') return false;
      }
      if (q) {
        const hay = `${item.pesCode} ${item.lote} ${item.pedido} ${item.produto} ${item.descricao} ${item.pedidoClienteRep} ${item.observacoes} ${item.engineeringNotes} ${item.purchaseNotes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [specialItems, search, statusFilter, fabFilter, urgencyFilter]);

  const handleStatusChange = async (item: BatchItem, nextStatus: SpecialStatus) => {
    if (!canChangeStatus || item.shippingStatus === 'embarcado') return;
    setSavingId(item.id);
    try {
      await onUpdateSpecial(item.id, { specialStatus: nextStatus });
    } finally {
      setSavingId(null);
    }
  };

  const openNotesModal = (item: BatchItem) => {
    setEditingNoteItem(item);
    setEngDraft(item.engineeringNotes);
    setCompDraft(item.purchaseNotes);
  };

  const handleSaveNotes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingNoteItem) return;
    setSavingId(editingNoteItem.id);
    try {
      const payload: { engineeringNotes?: string; purchaseNotes?: string } = {};
      if (canEditEngenharia) payload.engineeringNotes = engDraft;
      if (canEditCompras) payload.purchaseNotes = compDraft;
      await onUpdateSpecial(editingNoteItem.id, payload);
      setEditingNoteItem(null);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Pipeline Strip */}
      <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">1. Aguardando Projeto / Eng.</div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {formatInt(counts.projeto)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Prazo regressivo: D-35 da expedição</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">2. Aguardando Compra Insumo</div>
          <div className="mt-1.5 text-2xl font-semibold text-amber-700 font-mono tabular-nums">
            {formatInt(counts.compra)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Prazo regressivo: D-25 da expedição</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">3. Em Terceiros</div>
          <div className="mt-1.5 text-2xl font-semibold text-blue-700 font-mono tabular-nums">
            {formatInt(counts.terceiros)}
          </div>
          <div className="mt-1 text-xs text-slate-500">Prazo regressivo: D-12 da expedição</div>
        </div>
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">4. Liberado / Alertas Críticos</div>
          <div className="mt-1.5 flex items-baseline gap-3 font-mono tabular-nums">
            <span className="text-2xl font-semibold text-emerald-700">
              {formatInt(counts.liberado)}
            </span>
            {counts.urgent > 0 && (
              <span className="text-xs font-semibold text-red-700">
                · {counts.urgent} vencido(s)/crítico(s)
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Total monitorado: {formatInt(specialItems.length)} itens especiais/terceiros
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar Nº PES, pedido cliente/rep, lote, produto..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar status do checklist"
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">Status: Todos</option>
            {WORKFLOW_STEPS.map((st) => (
              <option key={st.value} value={st.value}>
                {SPECIAL_STATUS_LABELS[st.value]}
              </option>
            ))}
          </select>

          <select
            value={fabFilter}
            onChange={(e) => setFabFilter(e.target.value)}
            aria-label="Filtrar tipo de item especial"
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">Categoria: Todas</option>
            <option value="PES">Com Nº PES</option>
            <option value="TERCEIRIZADA">{FABRICATION_LABELS.TERCEIRIZADA}</option>
            <option value="MISTA">{FABRICATION_LABELS.MISTA}</option>
          </select>

          <button
            type="button"
            onClick={() => setUrgencyFilter(urgencyFilter === 'URGENTE' ? 'ALL' : 'URGENTE')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              urgencyFilter === 'URGENTE'
                ? 'bg-red-700 text-white border-red-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            Somente Vencidos / Críticos ({counts.urgent})
          </button>
        </div>

        <div className="text-xs text-slate-500">
          {canChangeStatus
            ? `Perfil ativo (${effectiveRole.replace('_', ' ')}): edição de checklist habilitada`
            : 'Modo somente leitura para seu perfil atual'}
        </div>
      </div>

      {/* Specials Checklist Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Wrench className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm font-semibold text-slate-900">
              {specialItems.length === 0
                ? 'Nenhum item especial (Nº PES) ou terceirizado importado'
                : 'Nenhum item encontrado com os filtros selecionados'}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Itens com Nº PES, campo ESPECIAIS preenchido ou fabricação TERCEIRIZADA/MISTA importados no módulo 3 aparecem automaticamente neste painel.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-3 px-4 whitespace-nowrap">Nº PES / Lote / Fabr.</th>
                  <th className="py-3 px-3">Pedido / Produto / Especificações</th>
                  <th className="py-3 px-3 text-right whitespace-nowrap">Qtd / UPs</th>
                  <th className="py-3 px-3 whitespace-nowrap">Prazo Regressivo</th>
                  <th className="py-3 px-3 whitespace-nowrap">Checklist de Liberação</th>
                  <th className="py-3 px-4 whitespace-nowrap">Notas Eng. / Compras</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map(({ item, deadline }) => {
                  const lockedByShipped = item.shippingStatus === 'embarcado' && effectiveRole !== 'admin_pcp';
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 align-top whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">
                          {item.pesCode || item.especiais || 'ESPECIAL'}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-600">
                          Lote {item.lote} · {getFabricationShortLabel(item.tipoFabricacao)}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono">
                          ISN {item.isnItemLote}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top max-w-[270px]">
                        <div className="font-medium text-slate-900">
                          <span className="font-mono font-semibold text-slate-900 mr-1.5">
                            Ped. {getPrimaryOrderNumber(item) || '—'}
                          </span>
                          {getSecondaryInternalOrder(item) && (
                            <span className="font-mono text-[10px] text-slate-400 mr-1.5">
                              (Int. {getSecondaryInternalOrder(item)})
                            </span>
                          )}
                          {item.descricao}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {[item.produto, item.descricaoPintura, item.opcionais]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                        {item.observacoes && (
                          <div className="text-[11px] text-slate-600 mt-1 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                            {item.observacoes}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">
                          {formatInt(item.quantidade)} pçs
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatDecimal(item.upTotal, 1)} UP
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        <div
                          className={`inline-flex items-center gap-1 font-semibold ${
                            deadline.urgency === 'vencido'
                              ? 'text-red-700'
                              : deadline.urgency === 'critico'
                                ? 'text-red-600'
                                : deadline.urgency === 'atencao'
                                  ? 'text-amber-700'
                                  : deadline.urgency === 'concluido'
                                    ? 'text-emerald-700'
                                    : 'text-slate-700'
                          }`}
                        >
                          {deadline.urgency === 'concluido' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : deadline.urgency === 'vencido' || deadline.urgency === 'critico' ? (
                            <AlertTriangle className="w-3.5 h-3.5" />
                          ) : (
                            <ClipboardCheck className="w-3.5 h-3.5" />
                          )}
                          <span>{deadline.urgencyLabel}</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                          Limite etapa: {formatBRDate(deadline.stageDeadlineISO)} (D-
                          {deadline.stageLeadDays})
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-400">
                          Expedição lote: {formatBRDate(deadline.expeditionTargetDate)}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="grid grid-cols-2 gap-1 min-w-[270px]">
                          {WORKFLOW_STEPS.map((step) => {
                            const active = item.specialStatus === step.value;
                            return (
                              <button
                                key={step.value}
                                type="button"
                                disabled={!canChangeStatus || lockedByShipped || savingId === item.id}
                                onClick={() => handleStatusChange(item, step.value)}
                                className={`px-2 py-1.5 text-[11px] font-medium rounded border text-left transition-colors whitespace-nowrap ${
                                  active
                                    ? step.value === 'liberado_producao'
                                      ? 'bg-emerald-700 text-white border-emerald-700'
                                      : 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                } ${
                                  !canChangeStatus || lockedByShipped
                                    ? 'cursor-default opacity-80'
                                    : 'cursor-pointer'
                                }`}
                              >
                                {step.shortLabel}
                              </button>
                            );
                          })}
                        </div>
                      </td>

                      <td className="py-3 px-4 align-top max-w-[220px]">
                        <div className="space-y-1 text-[11px]">
                          {item.engineeringNotes && (
                            <div className="text-slate-700">
                              <span className="font-semibold text-slate-500">Eng:</span>{' '}
                              {item.engineeringNotes}
                            </div>
                          )}
                          {item.purchaseNotes && (
                            <div className="text-slate-700">
                              <span className="font-semibold text-slate-500">Comp:</span>{' '}
                              {item.purchaseNotes}
                            </div>
                          )}
                          {!item.engineeringNotes && !item.purchaseNotes && (
                            <div className="text-slate-400">Sem apontamentos</div>
                          )}
                        </div>
                        {(canEditEngenharia || canEditCompras) && !lockedByShipped && (
                          <button
                            type="button"
                            onClick={() => openNotesModal(item)}
                            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                          >
                            <MessageSquare className="w-3 h-3" />
                            Editar notas
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Sectoral Notes Modal */}
      {editingNoteItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-lg overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Apontamentos Técnicos — {editingNoteItem.pesCode || editingNoteItem.produto}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  Lote {editingNoteItem.lote} · Ped. {getPrimaryOrderNumber(editingNoteItem)}
                  {getSecondaryInternalOrder(editingNoteItem)
                    ? ` (Int. ${getSecondaryInternalOrder(editingNoteItem)})`
                    : ''}{' '}
                  · ISN {editingNoteItem.isnItemLote}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingNoteItem(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveNotes} className="p-6 space-y-4">
              {canEditEngenharia && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Notas de Engenharia / Projeto (PES)
                  </label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={engDraft}
                    onChange={(e) => setEngDraft(e.target.value)}
                    placeholder="Ex: Desenho técnico aprovado, estrutura metálica revisada..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}

              {canEditCompras && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Notas de Compras / Insumos / Terceiros
                  </label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    value={compDraft}
                    onChange={(e) => setCompDraft(e.target.value)}
                    placeholder="Ex: OC 1492 emitida, previsão entrega fornecedor dia 28/02..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingNoteItem(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingId === editingNoteItem.id}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                >
                  Salvar Apontamentos
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
