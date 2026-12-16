import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Filter,
  Inbox,
  PackageCheck,
  PackageX,
  Search,
  Send,
  X,
} from 'lucide-react';
import {
  canonicalizeSectorKey,
  getActiveMissingMaterialAlerts,
  getSectorDisplayName,
  SECTOR_LEADER_OPTIONS,
  SUPPLY_RESPONSIBLE_SECTORS,
  type BatchItem,
  type InterSectorRequest,
  type OperationalSectorKey,
} from '../../types/pcp';
import {
  formatBRShortDate,
  formatInt,
  getItemMovementStatus,
  getPrimaryOrderNumber,
} from '../../utils/pcpEngine';
import { FulfillInterSectorModal } from '../InterSectorPendenciesPanel';

type PcpStatusFilter = 'open' | 'pendente' | 'parcial' | 'concluido' | 'all';

interface LegacyMissingRow {
  id: string;
  itemId: string;
  pedido: string;
  lote: string;
  produto: string;
  descricao: string;
  uf: string;
  fromSector: string;
  fromSectorLabel: string;
  toSector: string;
  toSectorLabel: string;
  missingDescription: string;
  requestedQty: number;
  fulfilledQty: number;
  reportedAt: string;
  reportedBy: string;
}

interface InterSectorOccurrencesModuleProps {
  mode: 'sector' | 'pcp';
  sector?: OperationalSectorKey | null;
  interSectorRequests: InterSectorRequest[];
  batchItems: BatchItem[];
  canFulfill: boolean;
  userName: string;
  loading: boolean;
  onFulfillRequest: (
    request: InterSectorRequest,
    input: { qtyNow: number; note?: string; userName: string },
  ) => Promise<{ completed: boolean; fulfilledTotal: number }>;
  onGoToSectorOperations?: () => void;
}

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

function sortRequestsByUrgency(list: InterSectorRequest[]): InterSectorRequest[] {
  return [...list].sort((a, b) => {
    const aDone = a.status === 'concluido' ? 1 : 0;
    const bDone = b.status === 'concluido' ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    if (!aDone) {
      const aDl = a.productionDeadlineISO || a.shippingDeadlineISO || '9999-12-31';
      const bDl = b.productionDeadlineISO || b.shippingDeadlineISO || '9999-12-31';
      if (aDl !== bDl) return aDl.localeCompare(bDl);
    }
    return (b.requestedAt || '').localeCompare(a.requestedAt || '');
  });
}

function matchesSearchQuery(
  q: string,
  fields: Array<string | undefined | null>,
): boolean {
  if (!q) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q);
}

export function InterSectorOccurrencesModule({
  mode,
  sector = null,
  interSectorRequests,
  batchItems,
  canFulfill,
  userName,
  loading,
  onFulfillRequest,
  onGoToSectorOperations,
}: InterSectorOccurrencesModuleProps) {
  const [search, setSearch] = useState('');
  const [showIncomingCompleted, setShowIncomingCompleted] = useState(false);
  const [showOutgoingCompleted, setShowOutgoingCompleted] = useState(false);

  // PCP Consolidated Mode filters
  const [pcpFromFilter, setPcpFromFilter] = useState<string>('ALL');
  const [pcpToFilter, setPcpToFilter] = useState<string>('ALL');
  const [pcpStatusFilter, setPcpStatusFilter] = useState<PcpStatusFilter>('open');

  const [activeTarget, setActiveTarget] = useState<InterSectorRequest | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const sectorCanon = useMemo(
    () => (sector ? canonicalizeSectorKey(sector) || String(sector).trim() : ''),
    [sector],
  );
  const sectorLabel = sector ? getSectorDisplayName(sector) : 'Setor';

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 5000);
  };

  // Legacy aguardando_mp flags on batchItems that don't have a linked open interSectorRequest
  const legacyMissingRows = useMemo<LegacyMissingRow[]>(() => {
    const covered = new Set<string>();
    for (const r of interSectorRequests) {
      if (r.status !== 'concluido') {
        covered.add(`${r.itemId}__${canonicalizeSectorKey(r.fromSector) || r.fromSector}`);
      }
    }

    const rows: LegacyMissingRow[] = [];
    for (const item of batchItems) {
      if (getItemMovementStatus(item).isCancelled) continue;
      const alerts = getActiveMissingMaterialAlerts(item);
      if (alerts.length === 0) continue;
      const pedido = getPrimaryOrderNumber(item) || item.pedido || '—';
      for (const al of alerts) {
        const fromCanon = canonicalizeSectorKey(al.sector) || al.sector;
        if (covered.has(`${item.id}__${fromCanon}`)) continue;
        rows.push({
          id: `legacy_${item.id}_${fromCanon}`,
          itemId: item.id,
          pedido,
          lote: item.lote,
          produto: item.produto,
          descricao: item.descricao,
          uf: item.uf || '',
          fromSector: fromCanon,
          fromSectorLabel: getSectorDisplayName(al.sector),
          toSector: al.responsibleSector ? canonicalizeSectorKey(al.responsibleSector) || al.responsibleSector : '',
          toSectorLabel: al.responsibleSectorLabel || 'Não definido',
          missingDescription: al.note || 'Matéria-prima pendente',
          requestedQty: Math.max(0, Number(al.missingQty) || Number(item.quantidade) || 0),
          fulfilledQty: 0,
          reportedAt: al.reportedAt || '',
          reportedBy: al.reportedBy || '',
        });
      }
    }
    return rows;
  }, [interSectorRequests, batchItems]);

  const cleanQuery = search.trim().toLowerCase();

  // ======================== SECTOR MODE DATA ========================
  const sectorIncomingAll = useMemo(() => {
    if (mode !== 'sector' || !sectorCanon) return [];
    return sortRequestsByUrgency(
      interSectorRequests.filter((r) => {
        const toCanon = canonicalizeSectorKey(r.toSector) || r.toSector;
        if (toCanon !== sectorCanon) return false;
        return matchesSearchQuery(cleanQuery, [
          r.pedido,
          r.lote,
          r.produto,
          r.descricao,
          r.missingDescription,
          r.fromSectorLabel,
          r.requestedByName,
          r.uf,
        ]);
      }),
    );
  }, [mode, sectorCanon, interSectorRequests, cleanQuery]);

  const sectorIncomingOpen = useMemo(
    () => sectorIncomingAll.filter((r) => r.status !== 'concluido'),
    [sectorIncomingAll],
  );
  const sectorIncomingDone = useMemo(
    () => sectorIncomingAll.filter((r) => r.status === 'concluido'),
    [sectorIncomingAll],
  );

  const sectorOutgoingAll = useMemo(() => {
    if (mode !== 'sector' || !sectorCanon) return [];
    return sortRequestsByUrgency(
      interSectorRequests.filter((r) => {
        const fromCanon = canonicalizeSectorKey(r.fromSector) || r.fromSector;
        if (fromCanon !== sectorCanon) return false;
        return matchesSearchQuery(cleanQuery, [
          r.pedido,
          r.lote,
          r.produto,
          r.descricao,
          r.missingDescription,
          r.toSectorLabel,
          r.requestedByName,
          r.uf,
        ]);
      }),
    );
  }, [mode, sectorCanon, interSectorRequests, cleanQuery]);

  const sectorOutgoingOpen = useMemo(
    () => sectorOutgoingAll.filter((r) => r.status !== 'concluido'),
    [sectorOutgoingAll],
  );
  const sectorOutgoingDone = useMemo(
    () => sectorOutgoingAll.filter((r) => r.status === 'concluido'),
    [sectorOutgoingAll],
  );

  const sectorLegacyOutgoing = useMemo(() => {
    if (mode !== 'sector' || !sectorCanon) return [];
    return legacyMissingRows.filter((row) => {
      if (row.fromSector !== sectorCanon) return false;
      return matchesSearchQuery(cleanQuery, [
        row.pedido,
        row.lote,
        row.produto,
        row.descricao,
        row.missingDescription,
        row.toSectorLabel,
      ]);
    });
  }, [mode, sectorCanon, legacyMissingRows, cleanQuery]);

  // Totals (unfiltered by search) for top KPI strip in Sector Mode
  const sectorKpis = useMemo(() => {
    if (mode !== 'sector' || !sectorCanon) {
      return { incomingOpenCount: 0, incomingRemainingQty: 0, outgoingOpenCount: 0, completedCount: 0 };
    }
    let incomingOpenCount = 0;
    let incomingRemainingQty = 0;
    let outgoingOpenCount = 0;
    let completedCount = 0;

    for (const r of interSectorRequests) {
      const toC = canonicalizeSectorKey(r.toSector) || r.toSector;
      const fromC = canonicalizeSectorKey(r.fromSector) || r.fromSector;
      if (toC === sectorCanon) {
        if (r.status === 'concluido') completedCount++;
        else {
          incomingOpenCount++;
          incomingRemainingQty += Math.max(0, r.requestedQty - r.fulfilledQty);
        }
      }
      if (fromC === sectorCanon) {
        if (r.status === 'concluido') completedCount++;
        else outgoingOpenCount++;
      }
    }
    for (const row of legacyMissingRows) {
      if (row.fromSector === sectorCanon) outgoingOpenCount++;
    }

    return { incomingOpenCount, incomingRemainingQty, outgoingOpenCount, completedCount };
  }, [mode, sectorCanon, interSectorRequests, legacyMissingRows]);

  // ======================== PCP MODE DATA ========================
  const pcpFromSectorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of SECTOR_LEADER_OPTIONS) {
      map.set(opt.sector, opt.label);
    }
    for (const r of interSectorRequests) {
      const key = canonicalizeSectorKey(r.fromSector) || r.fromSector;
      if (key && !map.has(key)) map.set(key, r.fromSectorLabel || getSectorDisplayName(key));
    }
    for (const row of legacyMissingRows) {
      if (row.fromSector && !map.has(row.fromSector)) {
        map.set(row.fromSector, row.fromSectorLabel);
      }
    }
    return Array.from(map.entries())
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [interSectorRequests, legacyMissingRows]);

  const pcpToSectorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of SUPPLY_RESPONSIBLE_SECTORS) {
      map.set(opt.key, opt.label);
    }
    for (const r of interSectorRequests) {
      const key = canonicalizeSectorKey(r.toSector) || r.toSector;
      if (key && !map.has(key)) map.set(key, r.toSectorLabel || getSectorDisplayName(key));
    }
    return Array.from(map.entries())
      .map(([key, label]) => ({ key, label }))
      .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [interSectorRequests]);

  const pcpKpis = useMemo(() => {
    let pendingCount = 0;
    let partialCount = 0;
    let completedCount = 0;
    let openPieces = 0;

    for (const r of interSectorRequests) {
      if (r.status === 'concluido') {
        completedCount++;
      } else if (r.status === 'parcial') {
        partialCount++;
        openPieces += Math.max(0, r.requestedQty - r.fulfilledQty);
      } else {
        pendingCount++;
        openPieces += Math.max(0, r.requestedQty - r.fulfilledQty);
      }
    }
    pendingCount += legacyMissingRows.length;
    for (const row of legacyMissingRows) {
      openPieces += row.requestedQty;
    }

    return {
      openTotal: pendingCount + partialCount,
      pendingCount,
      partialCount,
      completedCount,
      openPieces,
    };
  }, [interSectorRequests, legacyMissingRows]);

  const pcpFilteredRequests = useMemo(() => {
    if (mode !== 'pcp') return [];
    return sortRequestsByUrgency(
      interSectorRequests.filter((r) => {
        if (pcpStatusFilter === 'open' && r.status === 'concluido') return false;
        if (pcpStatusFilter === 'pendente' && r.status !== 'pendente') return false;
        if (pcpStatusFilter === 'parcial' && r.status !== 'parcial') return false;
        if (pcpStatusFilter === 'concluido' && r.status !== 'concluido') return false;

        if (pcpFromFilter !== 'ALL') {
          const fromC = canonicalizeSectorKey(r.fromSector) || r.fromSector;
          if (fromC !== pcpFromFilter) return false;
        }
        if (pcpToFilter !== 'ALL') {
          const toC = canonicalizeSectorKey(r.toSector) || r.toSector;
          if (toC !== pcpToFilter) return false;
        }
        return matchesSearchQuery(cleanQuery, [
          r.pedido,
          r.lote,
          r.produto,
          r.descricao,
          r.missingDescription,
          r.fromSectorLabel,
          r.toSectorLabel,
          r.requestedByName,
          r.uf,
        ]);
      }),
    );
  }, [mode, interSectorRequests, pcpStatusFilter, pcpFromFilter, pcpToFilter, cleanQuery]);

  const pcpFilteredLegacy = useMemo(() => {
    if (mode !== 'pcp') return [];
    if (pcpStatusFilter === 'parcial' || pcpStatusFilter === 'concluido') return [];
    return legacyMissingRows.filter((row) => {
      if (pcpFromFilter !== 'ALL' && row.fromSector !== pcpFromFilter) return false;
      if (pcpToFilter !== 'ALL' && row.toSector !== pcpToFilter) return false;
      return matchesSearchQuery(cleanQuery, [
        row.pedido,
        row.lote,
        row.produto,
        row.descricao,
        row.missingDescription,
        row.fromSectorLabel,
        row.toSectorLabel,
      ]);
    });
  }, [mode, legacyMissingRows, pcpStatusFilter, pcpFromFilter, pcpToFilter, cleanQuery]);

  const handleFulfillSubmit = async (
    req: InterSectorRequest,
    input: { qtyNow: number; note?: string; userName: string },
  ) => {
    const res = await onFulfillRequest(req, input);
    if (res.completed) {
      showToast(
        `Pendência do pedido ${req.pedido} concluída (${formatInt(res.fulfilledTotal)}/${formatInt(
          req.requestedQty,
        )} pçs) — item liberado automaticamente em ${req.fromSectorLabel}.`,
      );
    } else {
      showToast(
        `Entrega parcial apontada no pedido ${req.pedido} (${formatInt(
          res.fulfilledTotal,
        )}/${formatInt(req.requestedQty)} pçs).`,
      );
    }
    return res;
  };

  const renderRequestRow = (
    req: InterSectorRequest,
    options: { allowFulfill: boolean; showBothSectors?: boolean; rolePerspective?: 'incoming' | 'outgoing' | 'pcp' },
  ) => {
    const isDone = req.status === 'concluido';
    const isPartial = req.status === 'parcial';
    const remQty = Math.max(0, req.requestedQty - req.fulfilledQty);
    const pct =
      req.requestedQty > 0
        ? Math.min(100, Math.round((req.fulfilledQty / req.requestedQty) * 100))
        : 0;

    return (
      <tr
        key={req.id}
        className={`transition-colors ${
          isDone
            ? 'bg-emerald-50/35 hover:bg-emerald-50/60'
            : isPartial
              ? 'bg-blue-50/25 hover:bg-blue-50/50'
              : 'bg-white hover:bg-amber-50/40'
        }`}
      >
        {/* Solicitante / Responsável */}
        <td className="py-3 px-3 align-top whitespace-nowrap">
          {options.showBothSectors ? (
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1 text-[11px] font-bold">
                <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-800">
                  {req.fromSectorLabel}
                </span>
                <ArrowRight className="w-3 h-3 text-amber-700 shrink-0" />
                <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-950">
                  {req.toSectorLabel}
                </span>
              </div>
              <div className="text-[10.5px] text-slate-500">
                Por {req.requestedByName} · {formatShortDateTime(req.requestedAt)}
              </div>
            </div>
          ) : options.rolePerspective === 'incoming' ? (
            <div className="space-y-0.5">
              <span className="inline-block px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-900 font-bold text-[11px]">
                {req.fromSectorLabel}
              </span>
              <div className="text-[10.5px] text-slate-500">
                {req.requestedByName} · {formatShortDateTime(req.requestedAt)}
              </div>
            </div>
          ) : (
            <div className="space-y-0.5">
              <span className="inline-block px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-950 font-bold text-[11px]">
                {req.toSectorLabel}
              </span>
              <div className="text-[10.5px] text-slate-500">
                Aberto em {formatShortDateTime(req.requestedAt)}
              </div>
            </div>
          )}
        </td>

        {/* Pedido & Lote */}
        <td className="py-3 px-3 align-top whitespace-nowrap font-mono">
          <div className="font-bold text-slate-950 text-xs">{req.pedido}</div>
          <div className="text-[11px] text-slate-600 mt-0.5">Lote {req.lote}</div>
        </td>

        {/* Produto & Descrição */}
        <td className="py-3 px-3 align-top max-w-[240px]">
          <div className="font-mono font-semibold text-slate-900 text-xs">{req.produto}</div>
          {req.descricao && (
            <div className="text-[11px] text-slate-600 leading-snug mt-0.5 line-clamp-2">
              {req.descricao}
            </div>
          )}
        </td>

        {/* O que está faltando */}
        <td className="py-3 px-3 align-top max-w-[260px]">
          <div
            className={`rounded-md px-2.5 py-1.5 text-xs leading-snug border ${
              isDone
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-1.5">
              {isDone ? (
                <PackageCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <PackageX className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
              )}
              <span className="font-medium break-words">{req.missingDescription}</span>
            </div>
          </div>
          {isDone && req.completedByName && (
            <div className="text-[10.5px] text-emerald-800 mt-1">
              Entregue por <strong>{req.completedByName}</strong>
              {req.completedAt ? ` em ${formatShortDateTime(req.completedAt)}` : ''}
            </div>
          )}
        </td>

        {/* Quantidade Faltante / Atendida */}
        <td className="py-3 px-3 align-top whitespace-nowrap min-w-[130px]">
          <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
            <span className="font-bold text-slate-900">
              {formatInt(req.fulfilledQty)} / {formatInt(req.requestedQty)} pçs
            </span>
            {!isDone && (
              <span className="font-semibold text-amber-800">-{formatInt(remQty)}</span>
            )}
          </div>
          <div className="mt-1 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all ${
                isDone ? 'bg-emerald-600' : isPartial ? 'bg-blue-600' : 'bg-amber-500'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-1 text-[10px] font-semibold">
            {isDone ? (
              <span className="text-emerald-700">
                {options.rolePerspective === 'outgoing'
                  ? 'Matéria-Prima Entregue / Liberada'
                  : 'Concluído (100%)'}
              </span>
            ) : isPartial ? (
              <span className="text-blue-700">Entrega Parcial ({pct}%)</span>
            ) : (
              <span className="text-amber-800">Pendente</span>
            )}
          </div>
        </td>

        {/* Prazo Produção & Embarque */}
        <td className="py-3 px-3 align-top whitespace-nowrap font-mono text-[11px] tabular-nums">
          <div className="text-slate-900 font-semibold">
            {req.productionDeadlineISO
              ? `Prod. ${formatBRShortDate(req.productionDeadlineISO)}`
              : 'Sem prazo prod.'}
          </div>
          <div className="text-slate-500 mt-0.5">
            {req.shippingDeadlineISO
              ? `Emb. ${formatBRShortDate(req.shippingDeadlineISO)}${req.uf ? ` · ${req.uf}` : ''}`
              : req.uf || '—'}
          </div>
        </td>

        {/* Ação */}
        <td className="py-3 px-3 align-top text-right whitespace-nowrap">
          {isDone ? (
            <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-100/80 border border-emerald-200 rounded">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
              Liberado
            </span>
          ) : options.allowFulfill ? (
            <button
              type="button"
              onClick={() => setActiveTarget(req)}
              className="h-8 px-3 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-md inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <PackageCheck className="w-3.5 h-3.5 shrink-0" />
              Apontar Produção / Concluir Pendência
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              Aguardando {req.toSectorLabel}
            </span>
          )}
        </td>
      </tr>
    );
  };

  const renderLegacyRow = (row: LegacyMissingRow, showBothSectors: boolean) => (
    <tr key={row.id} className="bg-amber-50/35 hover:bg-amber-50/60">
      <td className="py-3 px-3 align-top whitespace-nowrap">
        {showBothSectors ? (
          <div className="inline-flex items-center gap-1 text-[11px] font-bold">
            <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-800">
              {row.fromSectorLabel}
            </span>
            <ArrowRight className="w-3 h-3 text-amber-700 shrink-0" />
            <span className="px-1.5 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-950">
              {row.toSectorLabel}
            </span>
          </div>
        ) : (
          <span className="inline-block px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-950 font-bold text-[11px]">
            {row.toSectorLabel}
          </span>
        )}
      </td>
      <td className="py-3 px-3 align-top whitespace-nowrap font-mono">
        <div className="font-bold text-slate-950 text-xs">{row.pedido}</div>
        <div className="text-[11px] text-slate-600 mt-0.5">Lote {row.lote}</div>
      </td>
      <td className="py-3 px-3 align-top max-w-[240px]">
        <div className="font-mono font-semibold text-slate-900 text-xs">{row.produto}</div>
        {row.descricao && (
          <div className="text-[11px] text-slate-600 leading-snug mt-0.5 line-clamp-2">
            {row.descricao}
          </div>
        )}
      </td>
      <td className="py-3 px-3 align-top max-w-[260px]">
        <div className="rounded-md px-2.5 py-1.5 text-xs leading-snug border bg-amber-50 border-amber-200 text-amber-950 flex items-start gap-1.5">
          <PackageX className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
          <span className="font-medium break-words">{row.missingDescription}</span>
        </div>
      </td>
      <td className="py-3 px-3 align-top whitespace-nowrap font-mono text-[11px] tabular-nums">
        <div className="font-bold text-slate-900">
          0 / {formatInt(row.requestedQty)} pçs
        </div>
        <div className="text-[10px] font-semibold text-amber-800 mt-1">
          Aguardando MP (registro anterior)
        </div>
      </td>
      <td className="py-3 px-3 align-top whitespace-nowrap font-mono text-[11px] text-slate-500">
        {row.uf || '—'}
      </td>
      <td className="py-3 px-3 align-top text-right whitespace-nowrap">
        <span className="text-[11px] text-amber-800 font-medium">
          Aguardando {row.toSectorLabel}
        </span>
      </td>
    </tr>
  );

  // ======================== RENDER SECTOR LEADER MODE ========================
  if (mode === 'sector') {
    const incomingDisplayed = showIncomingCompleted
      ? [...sectorIncomingOpen, ...sectorIncomingDone]
      : sectorIncomingOpen;
    const outgoingDisplayed = showOutgoingCompleted
      ? [...sectorOutgoingOpen, ...sectorOutgoingDone]
      : sectorOutgoingOpen;

    return (
      <div className="space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              Ocorrências &amp; Pendências · Setor {sectorLabel}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Central intersetorial em tempo real — atenda solicitações direcionadas a{' '}
              <strong>{sectorLabel}</strong> e acompanhe pendências abertas pelo seu setor.
            </p>
          </div>
          {onGoToSectorOperations && (
            <button
              type="button"
              onClick={onGoToSectorOperations}
              className="h-8 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              Voltar para Operação {sectorLabel}
            </button>
          )}
        </div>

        {/* KPI Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div
            className={`rounded-lg px-4 py-3 border ${
              sectorKpis.incomingOpenCount > 0
                ? 'bg-orange-50/70 border-orange-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-semibold">Solicitações para meu Setor Atender</span>
              <Inbox
                className={`w-4 h-4 ${
                  sectorKpis.incomingOpenCount > 0 ? 'text-orange-600' : 'text-slate-400'
                }`}
              />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span
                className={`text-2xl font-mono font-bold tabular-nums ${
                  sectorKpis.incomingOpenCount > 0 ? 'text-orange-700' : 'text-slate-900'
                }`}
              >
                {formatInt(sectorKpis.incomingOpenCount)}
              </span>
              <span className="text-xs font-mono text-slate-600 tabular-nums">
                {formatInt(sectorKpis.incomingRemainingQty)} pçs pendentes
              </span>
            </div>
          </div>

          <div
            className={`rounded-lg px-4 py-3 border ${
              sectorKpis.outgoingOpenCount > 0
                ? 'bg-amber-50/70 border-amber-300'
                : 'bg-white border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-semibold">Pendências Abertas pelo meu Setor</span>
              <Send
                className={`w-4 h-4 ${
                  sectorKpis.outgoingOpenCount > 0 ? 'text-amber-600' : 'text-slate-400'
                }`}
              />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span
                className={`text-2xl font-mono font-bold tabular-nums ${
                  sectorKpis.outgoingOpenCount > 0 ? 'text-amber-800' : 'text-slate-900'
                }`}
              >
                {formatInt(sectorKpis.outgoingOpenCount)}
              </span>
              <span className="text-xs text-slate-500">aguardando matéria-prima</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
              <span className="font-semibold">Pendências Concluídas / Liberadas</span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-mono font-bold text-emerald-700 tabular-nums">
                {formatInt(sectorKpis.completedCount)}
              </span>
              <span className="text-xs text-slate-500">histórico atendido</span>
            </div>
          </div>
        </section>

        {/* Search Bar */}
        <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por Pedido, Lote, Produto, Matéria-Prima ou Setor..."
              className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {toast && (
          <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              {toast}
            </span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* SUB-SEÇÃO 1: Solicitações para meu Setor Atender */}
        <section
          aria-label="Solicitações para meu Setor Atender"
          className={`bg-white border rounded-lg overflow-hidden ${
            sectorIncomingOpen.length > 0
              ? 'border-orange-300 border-l-4 border-l-orange-600'
              : 'border-slate-200'
          }`}
        >
          <div
            className={`px-4 py-3 border-b flex flex-wrap items-center justify-between gap-2 ${
              sectorIncomingOpen.length > 0
                ? 'bg-orange-50/80 border-orange-200'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wide text-slate-950">
                  1. Solicitações para meu Setor Atender ({sectorLabel})
                </h2>
                <span
                  className={`px-2 py-0.5 text-[10.5px] font-mono font-bold rounded-sm tabular-nums ${
                    sectorIncomingOpen.length > 0
                      ? 'bg-orange-600 text-white'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {sectorIncomingOpen.length}{' '}
                  {sectorIncomingOpen.length === 1 ? 'pendente' : 'pendentes'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Pedidos de outros setores aguardando produção ou fornecimento de{' '}
                <strong>{sectorLabel}</strong>. Ao apontar 100%, o item é liberado automaticamente no setor solicitante.
              </p>
            </div>

            {sectorIncomingDone.length > 0 && (
              <button
                type="button"
                onClick={() => setShowIncomingCompleted((v) => !v)}
                className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
              >
                {showIncomingCompleted
                  ? 'Mostrar somente em aberto'
                  : `Ver concluídas (${sectorIncomingDone.length})`}
              </button>
            )}
          </div>

          {loading ? (
            <div className="p-5 space-y-2">
              {[1, 2].map((i) => (
                <div key={i} className="h-14 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : incomingDisplayed.length === 0 ? (
            <div className="p-8 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto" />
              <div className="text-sm font-semibold text-slate-900">
                Nenhuma solicitação pendente para {sectorLabel} atender
              </div>
              <p className="text-xs text-slate-500">
                Quando outro setor marcar um pedido em &ldquo;Aguardando Matéria-Prima&rdquo; direcionado a {sectorLabel}, ele aparecerá aqui em tempo real.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Setor Solicitante</th>
                    <th className="py-2.5 px-3">Pedido / Lote</th>
                    <th className="py-2.5 px-3">Código &amp; Descrição</th>
                    <th className="py-2.5 px-3">O que está faltando</th>
                    <th className="py-2.5 px-3">Qtd Atendida / Faltante</th>
                    <th className="py-2.5 px-3">Prazo Prod. / Embarque</th>
                    <th className="py-2.5 px-3 text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {incomingDisplayed.map((req) =>
                    renderRequestRow(req, {
                      allowFulfill: canFulfill,
                      showBothSectors: false,
                      rolePerspective: 'incoming',
                    }),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* SUB-SEÇÃO 2: Pendências Abertas pelo meu Setor */}
        <section
          aria-label="Pendências Abertas pelo meu Setor"
          className="bg-white border border-slate-200 rounded-lg overflow-hidden"
        >
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wide text-slate-900">
                  2. Pendências Abertas pelo meu Setor ({sectorLabel})
                </h2>
                <span className="px-2 py-0.5 text-[10.5px] font-mono font-semibold bg-slate-200 text-slate-800 rounded-sm tabular-nums">
                  {sectorOutgoingOpen.length + sectorLegacyOutgoing.length} em aberto
                </span>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Pedidos do seu setor bloqueados em &ldquo;Aguardando Matéria-Prima&rdquo; e status de atendimento pelo setor responsável.
              </p>
            </div>

            {sectorOutgoingDone.length > 0 && (
              <button
                type="button"
                onClick={() => setShowOutgoingCompleted((v) => !v)}
                className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
              >
                {showOutgoingCompleted
                  ? 'Ocultar já liberadas'
                  : `Ver histórico liberado (${sectorOutgoingDone.length})`}
              </button>
            )}
          </div>

          {loading ? (
            <div className="p-5 space-y-2">
              <div className="h-12 bg-slate-100 rounded animate-pulse" />
            </div>
          ) : outgoingDisplayed.length === 0 && sectorLegacyOutgoing.length === 0 ? (
            <div className="p-7 text-center text-xs text-slate-500">
              Nenhum item de {sectorLabel} bloqueado aguardando matéria-prima no momento.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Setor Responsável</th>
                    <th className="py-2.5 px-3">Pedido / Lote</th>
                    <th className="py-2.5 px-3">Código &amp; Descrição</th>
                    <th className="py-2.5 px-3">O que está faltando</th>
                    <th className="py-2.5 px-3">Progresso</th>
                    <th className="py-2.5 px-3">Prazo Prod. / Embarque</th>
                    <th className="py-2.5 px-3 text-right">Status Atual</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {outgoingDisplayed.map((req) =>
                    renderRequestRow(req, {
                      allowFulfill: false,
                      showBothSectors: false,
                      rolePerspective: 'outgoing',
                    }),
                  )}
                  {sectorLegacyOutgoing.map((row) => renderLegacyRow(row, false))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <FulfillInterSectorModal
          open={Boolean(activeTarget)}
          request={activeTarget}
          userName={userName}
          onClose={() => setActiveTarget(null)}
          onSubmit={handleFulfillSubmit}
        />
      </div>
    );
  }

  // ======================== RENDER PCP CONSOLIDATED MODE ========================
  const hasActivePcpFilters =
    pcpFromFilter !== 'ALL' ||
    pcpToFilter !== 'ALL' ||
    pcpStatusFilter !== 'open' ||
    Boolean(search.trim());

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Ocorrências &amp; Pendências Intersetoriais
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Visão consolidada de todas as solicitações de componentes e falta de matéria-prima entre setores da fábrica em tempo real.
          </p>
        </div>
        {!canFulfill && (
          <span className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 rounded-md">
            Modo somente leitura
          </span>
        )}
      </div>

      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          className={`rounded-lg px-4 py-3 border ${
            pcpKpis.openTotal > 0
              ? 'bg-orange-50/75 border-orange-300'
              : 'bg-white border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-semibold">Total em Aberto</span>
            <AlertTriangle
              className={`w-4 h-4 ${pcpKpis.openTotal > 0 ? 'text-orange-600' : 'text-slate-400'}`}
            />
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-2">
            <span
              className={`text-2xl font-mono font-bold tabular-nums ${
                pcpKpis.openTotal > 0 ? 'text-orange-700' : 'text-slate-900'
              }`}
            >
              {formatInt(pcpKpis.openTotal)}
            </span>
            <span className="text-xs font-mono text-slate-600 tabular-nums">
              {formatInt(pcpKpis.openPieces)} pçs
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-semibold">Pendentes (Sem Entrega)</span>
            <PackageX className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-2xl font-mono font-bold text-amber-800 tabular-nums">
            {formatInt(pcpKpis.pendingCount)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-semibold">Entrega Parcial</span>
            <CalendarClock className="w-4 h-4 text-blue-600" />
          </div>
          <div className="mt-1.5 text-2xl font-mono font-bold text-blue-700 tabular-nums">
            {formatInt(pcpKpis.partialCount)}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-semibold">Concluídas / Liberadas</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-mono font-bold text-emerald-700 tabular-nums">
            {formatInt(pcpKpis.completedCount)}
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[230px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por Pedido, Lote, Produto ou Matéria-Prima..."
              className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Limpar busca"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={pcpFromFilter}
              onChange={(e) => setPcpFromFilter(e.target.value)}
              aria-label="Filtrar por setor solicitante"
              className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">Solicitante: Todos os Setores</option>
              {pcpFromSectorOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  Solicitante: {opt.label}
                </option>
              ))}
            </select>
          </div>

          <select
            value={pcpToFilter}
            onChange={(e) => setPcpToFilter(e.target.value)}
            aria-label="Filtrar por setor responsável"
            className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
          >
            <option value="ALL">Responsável: Todos os Setores</option>
            {pcpToSectorOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>
                Resp.: {opt.label}
              </option>
            ))}
          </select>

          <select
            value={pcpStatusFilter}
            onChange={(e) => setPcpStatusFilter(e.target.value as PcpStatusFilter)}
            aria-label="Filtrar por status da pendência"
            className="h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 font-medium focus:outline-none focus:border-blue-600"
          >
            <option value="open">Status: Em Aberto ({pcpKpis.openTotal})</option>
            <option value="pendente">Status: Pendente ({pcpKpis.pendingCount})</option>
            <option value="parcial">Status: Entrega Parcial ({pcpKpis.partialCount})</option>
            <option value="concluido">Status: Concluídas ({pcpKpis.completedCount})</option>
            <option value="all">Status: Todas</option>
          </select>

          {hasActivePcpFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPcpFromFilter('ALL');
                setPcpToFilter('ALL');
                setPcpStatusFilter('open');
              }}
              className="h-8 px-2.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              Limpar filtros
            </button>
          )}
        </div>
      </section>

      {toast && (
        <div className="px-3.5 py-2.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Consolidated Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : pcpFilteredRequests.length === 0 && pcpFilteredLegacy.length === 0 ? (
          <div className="p-12 text-center space-y-1.5">
            <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto" />
            <h2 className="text-sm font-semibold text-slate-900">
              Nenhuma ocorrência encontrada neste filtro
            </h2>
            <p className="text-xs text-slate-500">
              {pcpStatusFilter === 'open'
                ? 'Todas as pendências intersetoriais da fábrica estão concluídas ou tente visualizar o histórico concluído.'
                : 'Ajuste os filtros de setor, status ou busca para exibir outros registros.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Solicitante → Responsável</th>
                  <th className="py-2.5 px-3">Pedido / Lote</th>
                  <th className="py-2.5 px-3">Código &amp; Descrição</th>
                  <th className="py-2.5 px-3">O que está faltando</th>
                  <th className="py-2.5 px-3">Qtd Atendida / Faltante</th>
                  <th className="py-2.5 px-3">Prazo Prod. / Embarque</th>
                  <th className="py-2.5 px-3 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {pcpFilteredRequests.map((req) =>
                  renderRequestRow(req, {
                    allowFulfill: canFulfill,
                    showBothSectors: true,
                    rolePerspective: 'pcp',
                  }),
                )}
                {pcpFilteredLegacy.map((row) => renderLegacyRow(row, true))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <FulfillInterSectorModal
        open={Boolean(activeTarget)}
        request={activeTarget}
        userName={userName}
        onClose={() => setActiveTarget(null)}
        onSubmit={handleFulfillSubmit}
      />
    </div>
  );
}
