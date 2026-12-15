import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Search, Truck } from 'lucide-react';
import type {
  BatchItem,
  FactoryCalendarException,
  ProductionBatch,
  ShippingDay,
  ShippingStatus,
  UserRole,
} from '../../types/pcp';
import { SHIPPING_STATUS_LABELS } from '../../types/pcp';
import {
  buildCalendarWeightMap,
  classifyUfLogistics,
  computeBatchMetrics,
  formatBRDate,
  formatBRShortDate,
  formatCurrencyBRL,
  formatDecimal,
  formatInt,
  getPrimaryOrderNumber,
  getProductLineShort,
  getSecondaryInternalOrder,
  VALID_UFS,
  type ComputedBatchMetrics,
} from '../../utils/pcpEngine';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  calendarExceptions: FactoryCalendarException[];
  effectiveRole: UserRole;
  canEditShipping: boolean;
  loading: boolean;
  onUpdateShipping: (
    itemId: string,
    payload: {
      shippingStatus?: ShippingStatus;
      shippingNotes?: string;
      nomeEstado?: string;
    },
  ) => Promise<void>;
}

const ALL_UF_LIST = Array.from(VALID_UFS).sort();

const DAY_CONFIG: Array<{
  day: Exclude<ShippingDay, 'SEM_UF'>;
  title: string;
  ufsText: string;
  redespachoNote: string;
}> = [
  {
    day: 'SEGUNDA',
    title: 'Segunda-feira',
    ufsText: 'SP · AC · AM · AP · PA · RO · RR · TO',
    redespachoNote: 'REDESPACHO: AC, AM, AP, PA, RO, RR, TO',
  },
  {
    day: 'TERCA',
    title: 'Terça-feira',
    ufsText: 'PR · RS · SC',
    redespachoNote: 'Transporte direto Região Sul',
  },
  {
    day: 'QUINTA',
    title: 'Quinta-feira',
    ufsText: 'ES · MG · RJ · DF · GO · MT · MS · AL · BA · CE · MA · PB · PE · PI · RN · SE',
    redespachoNote: 'Sudeste, Centro-Oeste e Nordeste',
  },
];

export function LogisticsMatrixModule({
  batches,
  batchItems,
  calendarExceptions,
  effectiveRole,
  canEditShipping,
  loading,
  onUpdateShipping,
}: Props) {
  const [selectedDay, setSelectedDay] = useState<ShippingDay | 'ALL'>('ALL');
  const [batchFilter, setBatchFilter] = useState('ALL');
  const [lineFilter, setLineFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [onlyRedespacho, setOnlyRedespacho] = useState(false);
  const [search, setSearch] = useState('');
  const [ufDrafts, setUfDrafts] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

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

  const uniqueLotes = useMemo(
    () => Array.from(new Set(batchItems.map((it) => it.lote))).sort(),
    [batchItems],
  );

  const classifiedItems = useMemo(() => {
    return batchItems.map((item) => {
      const logistics = classifyUfLogistics(item.uf || item.nomeEstado);
      const batchEntry = batchByCode.get(item.lote.trim().toUpperCase());
      const expStart = batchEntry
        ? item.productLine === 'LINHA_2'
          ? batchEntry.metrics.expeditionWeekLine2Start
          : batchEntry.metrics.expeditionWeekLine1Start
        : '';
      const expEnd = batchEntry
        ? item.productLine === 'LINHA_2'
          ? batchEntry.metrics.expeditionWeekLine2End
          : batchEntry.metrics.expeditionWeekLine1End
        : '';
      const expWeek = batchEntry
        ? item.productLine === 'LINHA_2'
          ? batchEntry.metrics.expeditionWeekLine2Num
          : batchEntry.metrics.expeditionWeekLine1Num
        : 0;
      return { item, logistics, expStart, expEnd, expWeek };
    });
  }, [batchItems, batchByCode]);

  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return classifiedItems.filter(({ item, logistics }) => {
      if (batchFilter !== 'ALL' && item.lote !== batchFilter) return false;
      if (lineFilter !== 'ALL' && item.productLine !== lineFilter) return false;
      if (statusFilter !== 'ALL' && item.shippingStatus !== statusFilter) return false;
      if (onlyRedespacho && !logistics.isRedespacho) return false;
      if (q) {
        const hay = `${item.pedido} ${item.pedidoClienteRep} ${item.lote} ${item.produto} ${item.descricao} ${logistics.uf} ${item.nomeEstado}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [classifiedItems, batchFilter, lineFilter, statusFilter, onlyRedespacho, search]);

  const missingUfItems = useMemo(
    () => baseFiltered.filter((r) => r.logistics.shippingDay === 'SEM_UF'),
    [baseFiltered],
  );

  const dayAggregates = useMemo(() => {
    const init = () => ({
      items: 0,
      pieces: 0,
      ups: 0,
      value: 0,
      redespachoCount: 0,
      ufsPresent: new Set<string>(),
    });
    const map: Record<ShippingDay, ReturnType<typeof init>> = {
      SEGUNDA: init(),
      TERCA: init(),
      QUINTA: init(),
      SEM_UF: init(),
    };
    for (const row of baseFiltered) {
      const bucket = map[row.logistics.shippingDay];
      bucket.items += 1;
      bucket.pieces += row.item.quantidade;
      bucket.ups += row.item.upTotal;
      bucket.value += row.item.valorTotalItem;
      if (row.logistics.isRedespacho) bucket.redespachoCount += 1;
      if (row.logistics.uf) bucket.ufsPresent.add(row.logistics.uf);
    }
    return map;
  }, [baseFiltered]);

  const tableRows = useMemo(() => {
    if (selectedDay === 'ALL') return baseFiltered;
    return baseFiltered.filter((r) => r.logistics.shippingDay === selectedDay);
  }, [baseFiltered, selectedDay]);

  const handleAssignUf = async (item: BatchItem) => {
    const chosenUf = ufDrafts[item.id];
    if (!chosenUf) return;
    setSavingId(item.id);
    try {
      await onUpdateShipping(item.id, { nomeEstado: chosenUf });
      setUfDrafts((prev) => {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleShippingStatus = async (item: BatchItem, next: ShippingStatus) => {
    if (!canEditShipping) return;
    if (item.shippingStatus === 'embarcado' && effectiveRole !== 'admin_pcp') return;
    setSavingId(item.id);
    try {
      await onUpdateShipping(item.id, { shippingStatus: next });
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Immediate Alert Panel for Orders Missing UF */}
      {missingUfItems.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-red-900">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
              <h3 className="text-sm font-semibold">
                Alerta Imediato: {missingUfItems.length} item(ns) sem UF (NOME ESTADO) preenchida
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDay(selectedDay === 'SEM_UF' ? 'ALL' : 'SEM_UF')}
              className="text-xs font-medium text-red-800 underline hover:text-red-950 cursor-pointer"
            >
              {selectedDay === 'SEM_UF' ? 'Mostrar todos os dias' : 'Filtrar somente sem UF'}
            </button>
          </div>
          <p className="text-xs text-red-800">
            Pedidos sem estado não entram automaticamente nas rotas de Segunda, Terça ou Quinta. Regularize a UF abaixo para classificação imediata.
          </p>

          <div className="bg-white border border-red-200 rounded-md divide-y divide-red-100">
            {missingUfItems.slice(0, 6).map(({ item }) => (
              <div
                key={item.id}
                className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-mono font-semibold text-slate-900">
                    Lote {item.lote} · Ped. {getPrimaryOrderNumber(item) || '—'}
                    {getSecondaryInternalOrder(item) && (
                      <span className="font-normal text-slate-400">
                        {' '}
                        (Int. {getSecondaryInternalOrder(item)})
                      </span>
                    )}{' '}
                    · ISN {item.isnItemLote}
                  </div>
                  <div className="text-slate-600">
                    {item.codCliente ? `${item.codCliente} — ` : ''}
                    {item.descricao} ({formatInt(item.quantidade)} pçs ·{' '}
                    {formatDecimal(item.upTotal, 1)} UP)
                  </div>
                </div>
                {canEditShipping ? (
                  <div className="flex items-center gap-2">
                    <select
                      value={ufDrafts[item.id] || ''}
                      onChange={(e) =>
                        setUfDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      aria-label={`Selecionar UF para pedido ${getPrimaryOrderNumber(item)}`}
                      className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">Selecionar UF...</option>
                      {ALL_UF_LIST.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!ufDrafts[item.id] || savingId === item.id}
                      onClick={() => handleAssignUf(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer disabled:opacity-40 whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Definir UF
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] font-medium text-red-700">
                    Aguardando Expedição / PCP
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3-Day Shipping Matrix Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {DAY_CONFIG.map((cfg) => {
          const agg = dayAggregates[cfg.day];
          const active = selectedDay === cfg.day;
          return (
            <button
              key={cfg.day}
              type="button"
              onClick={() => setSelectedDay(active ? 'ALL' : cfg.day)}
              className={`text-left bg-white rounded-lg p-5 border transition-colors cursor-pointer ${
                active
                  ? 'border-blue-700 ring-1 ring-blue-700'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900">{cfg.title}</span>
                <span className="text-xs font-mono text-slate-500">
                  {agg.items} {agg.items === 1 ? 'item' : 'itens'}
                </span>
              </div>
              <div className="mt-1 text-[11px] font-mono text-slate-500 leading-relaxed">
                {cfg.ufsText}
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-3 gap-2 font-mono tabular-nums">
                <div>
                  <div className="font-sans text-[11px] text-slate-500">Peças</div>
                  <div className="text-base font-semibold text-slate-900">
                    {formatInt(agg.pieces)}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-slate-500">UPs</div>
                  <div className="text-base font-semibold text-blue-700">
                    {formatDecimal(agg.ups, 1)}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[11px] text-slate-500">Redespacho</div>
                  <div className="text-base font-semibold text-amber-700">
                    {formatInt(agg.redespachoCount)}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex items-center justify-between text-[11px]">
                <span className="text-slate-500">{cfg.redespachoNote}</span>
                <span className="font-mono text-slate-700">{formatCurrencyBRL(agg.value)}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[210px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar pedido cliente/rep, UF, lote, produto..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
          </div>

          <select
            value={batchFilter}
            onChange={(e) => setBatchFilter(e.target.value)}
            aria-label="Filtrar por lote"
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">Todos os lotes</option>
            {uniqueLotes.map((l) => (
              <option key={l} value={l}>
                Lote {l}
              </option>
            ))}
          </select>

          <select
            value={lineFilter}
            onChange={(e) => setLineFilter(e.target.value)}
            aria-label="Filtrar por linha"
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">Todas as linhas</option>
            <option value="LINHA_1">Linha 1 (Classic/Trends/L&apos;Avenir/Urban)</option>
            <option value="LINHA_2">Linha 2 (ZEALL / ENJOY)</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar status de embarque"
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">Embarque: Todos</option>
            {(Object.keys(SHIPPING_STATUS_LABELS) as ShippingStatus[]).map((s) => (
              <option key={s} value={s}>
                {SHIPPING_STATUS_LABELS[s]}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setOnlyRedespacho((v) => !v)}
            className={`px-3 py-2 text-xs font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
              onlyRedespacho
                ? 'bg-amber-700 text-white border-amber-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            Somente REDESPACHO
          </button>
        </div>

        {selectedDay !== 'ALL' && (
          <button
            type="button"
            onClick={() => setSelectedDay('ALL')}
            className="text-xs font-medium text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap"
          >
            Limpar filtro de dia ({selectedDay})
          </button>
        )}
      </div>

      {/* Manifest Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : tableRows.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <Truck className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm font-semibold text-slate-900">
              Nenhum item de embarque para os filtros atuais
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Importe a Programação Geral no módulo 3 para classificar automaticamente cada pedido pela UF em Segunda, Terça ou Quinta-feira.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4 whitespace-nowrap">Dia Embarque / UF</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Lote / Semana Exp.</th>
                  <th className="py-2.5 px-3">Pedido / Cliente / Produto</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Peças</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">UPs</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Entrega / Sinalizadores</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Status Expedição</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {tableRows.map(({ item, logistics, expStart, expEnd, expWeek }) => {
                  const locked = item.shippingStatus === 'embarcado' && effectiveRole !== 'admin_pcp';
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 align-top whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-semibold ${
                              logistics.shippingDay === 'SEM_UF'
                                ? 'text-red-700'
                                : logistics.shippingDay === 'SEGUNDA'
                                  ? 'text-blue-800'
                                  : logistics.shippingDay === 'TERCA'
                                    ? 'text-teal-800'
                                    : 'text-slate-900'
                            }`}
                          >
                            {logistics.shippingDay === 'SEGUNDA'
                              ? 'SEGUNDA'
                              : logistics.shippingDay === 'TERCA'
                                ? 'TERÇA'
                                : logistics.shippingDay === 'QUINTA'
                                  ? 'QUINTA'
                                  : 'SEM UF'}
                          </span>
                          <span className="font-mono font-semibold text-slate-700">
                            {logistics.uf || '—'}
                          </span>
                        </div>
                        {logistics.isRedespacho && (
                          <div className="mt-1">
                            <span className="inline-block px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-50 text-amber-800 border border-amber-300 rounded-sm">
                              REDESPACHO
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 align-top font-mono tabular-nums whitespace-nowrap">
                        <div className="font-semibold text-slate-900">{item.lote}</div>
                        <div className="text-[11px] text-slate-500">
                          {expWeek > 0
                            ? `S${String(expWeek).padStart(2, '0')} · ${formatBRShortDate(expStart)}–${formatBRShortDate(expEnd)}`
                            : getProductLineShort(item.productLine)}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 align-top max-w-[280px]">
                        <div className="font-medium text-slate-900 flex items-baseline gap-1.5 flex-wrap">
                          <span className="font-mono font-semibold text-slate-900">
                            {getPrimaryOrderNumber(item) || '—'}
                          </span>
                          {getSecondaryInternalOrder(item) && (
                            <span className="font-mono text-[10px] text-slate-400">
                              Int. {getSecondaryInternalOrder(item)}
                            </span>
                          )}
                          {item.codCliente && (
                            <span className="text-[11px] text-slate-500">· {item.codCliente}</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate" title={item.descricao}>
                          {item.produto} · {item.descricao}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatInt(item.quantidade)}
                      </td>

                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-slate-700">
                        {formatDecimal(item.upTotal, 1)}
                      </td>

                      <td className="py-2.5 px-3 align-top whitespace-nowrap">
                        <div className="font-mono tabular-nums text-slate-800">
                          {formatBRDate(item.dataEntrega)}
                        </div>
                        {item.badges.length > 0 && (
                          <div className="mt-0.5 text-[10px] font-mono text-slate-600">
                            {item.badges.slice(0, 2).join(' · ')}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-4 align-top whitespace-nowrap">
                        {canEditShipping && !locked ? (
                          <select
                            value={item.shippingStatus}
                            disabled={savingId === item.id}
                            onChange={(e) =>
                              handleShippingStatus(item, e.target.value as ShippingStatus)
                            }
                            aria-label={`Status de embarque pedido ${getPrimaryOrderNumber(item)}`}
                            className={`px-2.5 py-1.5 text-xs font-medium rounded-md border focus:outline-none focus:border-blue-600 ${
                              item.shippingStatus === 'embarcado'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : item.shippingStatus === 'carregado'
                                  ? 'bg-blue-50 text-blue-800 border-blue-200'
                                  : item.shippingStatus === 'separado'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-white text-slate-700 border-slate-300'
                            }`}
                          >
                            {(Object.keys(SHIPPING_STATUS_LABELS) as ShippingStatus[]).map((st) => (
                              <option key={st} value={st}>
                                {SHIPPING_STATUS_LABELS[st]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span
                            className={`font-medium ${
                              item.shippingStatus === 'embarcado'
                                ? 'text-emerald-700'
                                : 'text-slate-600'
                            }`}
                          >
                            {SHIPPING_STATUS_LABELS[item.shippingStatus]}
                          </span>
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
    </div>
  );
}
