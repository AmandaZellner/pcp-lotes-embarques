import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  FactoryCalendarException,
  ProductionBatch,
} from '../../types/pcp';
import {
  buildCalendarWeightMap,
  computeBatchMetrics,
  formatBRDate,
  formatBRShortDate,
  formatCurrencyBRL,
  formatDecimal,
  formatInt,
  getProductLineShort,
  validateDeliveryWindow,
  type ComputedBatchMetrics,
} from '../../utils/pcpEngine';
import {
  downloadSampleScheduleWorkbook,
  exportItemsToExcel,
  parseGeneralScheduleFile,
  type ParsedSpreadsheetRow,
} from '../../utils/spreadsheet';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  calendarExceptions: FactoryCalendarException[];
  canImport: boolean;
  loading: boolean;
  onImportRows: (
    rows: ParsedSpreadsheetRow[],
    onProgress?: (done: number, total: number) => void,
  ) => Promise<{ created: number; updated: number }>;
  onDeleteItem: (id: string) => Promise<void>;
}

export function ImportScheduleModule({
  batches,
  batchItems,
  calendarExceptions,
  canImport,
  loading,
  onImportRows,
  onDeleteItem,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<{
    fileName: string;
    rows: ParsedSpreadsheetRow[];
    skippedRows: number;
    detectedColumns: string[];
    missingKeyColumns: string[];
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const [importSummary, setImportSummary] = useState<{ created: number; updated: number } | null>(
    null,
  );

  // Table filters
  const [search, setSearch] = useState('');
  const [batchFilter, setBatchFilter] = useState('ALL');
  const [lineFilter, setLineFilter] = useState('ALL');
  const [windowFilter, setWindowFilter] = useState('ALL');
  const [badgeFilter, setBadgeFilter] = useState('ALL');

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

  const existingIds = useMemo(() => new Set(batchItems.map((it) => it.id)), [batchItems]);

  const previewStats = useMemo(() => {
    if (!previewData) return null;
    let newCount = 0;
    let updateCount = 0;
    let windowDivergenceCount = 0;
    let missingUfCount = 0;
    let line2Count = 0;
    let badgesTotal = 0;

    for (const r of previewData.rows) {
      if (existingIds.has(r.docId)) updateCount++;
      else newCount++;
      if (!r.uf) missingUfCount++;
      if (r.productLine === 'LINHA_2') line2Count++;
      if (r.badges.length > 0) badgesTotal++;
      const w = validateDeliveryWindow(r, batchByCode);
      if (w.status === 'adiantado' || w.status === 'atrasado') {
        windowDivergenceCount++;
      }
    }
    return {
      newCount,
      updateCount,
      windowDivergenceCount,
      missingUfCount,
      line2Count,
      badgesTotal,
    };
  }, [previewData, existingIds, batchByCode]);

  const handleFile = async (file: File) => {
    setParseError(null);
    setImportSummary(null);
    try {
      const parsed = await parseGeneralScheduleFile(file);
      if (parsed.missingKeyColumns.length > 0) {
        setParseError(
          `Colunas obrigatórias não localizadas na planilha: ${parsed.missingKeyColumns.join(', ')}.`,
        );
        setPreviewData(null);
        return;
      }
      if (parsed.rows.length === 0) {
        setParseError('Nenhuma linha válida com ISN Item Lote e LOTE foi encontrada.');
        setPreviewData(null);
        return;
      }
      setPreviewData({ fileName: file.name, ...parsed });
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Falha ao ler o arquivo enviado.');
      setPreviewData(null);
    }
  };

  const handleConfirmImport = async () => {
    if (!previewData) return;
    setImporting(true);
    setImportProgress({ done: 0, total: previewData.rows.length });
    try {
      const result = await onImportRows(previewData.rows, (done, total) => {
        setImportProgress({ done, total });
      });
      setImportSummary(result);
      setPreviewData(null);
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const uniqueLotes = useMemo(() => {
    const s = new Set(batchItems.map((it) => it.lote));
    return Array.from(s).sort();
  }, [batchItems]);

  const enrichedItems = useMemo(() => {
    return batchItems.map((item) => ({
      item,
      windowCheck: validateDeliveryWindow(item, batchByCode),
    }));
  }, [batchItems, batchByCode]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedItems.filter(({ item, windowCheck }) => {
      if (batchFilter !== 'ALL' && item.lote !== batchFilter) return false;
      if (lineFilter !== 'ALL' && item.productLine !== lineFilter) return false;
      if (windowFilter === 'DIVERGENTE') {
        if (windowCheck.status !== 'adiantado' && windowCheck.status !== 'atrasado') return false;
      } else if (windowFilter === 'CONFORME' && windowCheck.status !== 'conforme') {
        return false;
      } else if (windowFilter === 'SEM_LOTE' && windowCheck.status !== 'lote_nao_cadastrado') {
        return false;
      }
      if (badgeFilter !== 'ALL') {
        const hasMatch = item.badges.some((b) => b.includes(badgeFilter));
        if (!hasMatch) return false;
      }
      if (q) {
        const hay = `${item.isnItemLote} ${item.pedido} ${item.pedidoClienteRep} ${item.lote} ${item.produto} ${item.descricao} ${item.observacoes} ${item.pesCode} ${item.uf}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedItems, search, batchFilter, lineFilter, windowFilter, badgeFilter]);

  const summary = useMemo(() => {
    let pieces = 0;
    let ups = 0;
    let value = 0;
    let divergences = 0;
    for (const row of filteredItems) {
      pieces += row.item.quantidade;
      ups += row.item.upTotal;
      value += row.item.valorTotalItem;
      if (row.windowCheck.status === 'adiantado' || row.windowCheck.status === 'atrasado') {
        divergences++;
      }
    }
    return { count: filteredItems.length, pieces, ups, value, divergences };
  }, [filteredItems]);

  return (
    <div className="space-y-6">
      {/* Upload Zone (Admin PCP) */}
      {canImport ? (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Upload da Planilha &ldquo;PROGRAMAÇÃO GERAL&rdquo; (.xlsx / .csv)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Mapeamento automático das 23 colunas oficiais com upsert pela chave única{' '}
                <span className="font-mono text-slate-700">ISN Item Lote</span> (atualiza sem duplicar e preserva status setoriais).
              </p>
            </div>
            <button
              type="button"
              onClick={downloadSampleScheduleWorkbook}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Baixar Planilha Modelo (.xlsx)
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFile(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border border-dashed rounded-lg p-7 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-blue-600 bg-blue-50/50'
                : 'border-slate-300 bg-slate-50/60 hover:border-slate-400 hover:bg-slate-50'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFile(file);
                e.target.value = '';
              }}
            />
            <Upload className="w-6 h-6 text-slate-500 mx-auto" />
            <div className="mt-2 text-sm font-medium text-slate-800">
              Arraste o arquivo Excel (.xlsx) ou CSV aqui, ou clique para selecionar
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Identifica automaticamente Linha 1 vs. ZEALL/ENJOY, valida DATA ENTREGA e extrai Nº PES, ENTREGA TURBO, SUBSTITUI O PEDIDO, CAIXA DE PAPELÃO e pendências.
            </div>
          </div>

          {parseError && (
            <div className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
              <span>{parseError}</span>
            </div>
          )}

          {importSummary && (
            <div className="flex items-center justify-between gap-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  Importação concluída no Firestore:{' '}
                  <strong className="font-mono">{importSummary.created}</strong> novos itens gravados ·{' '}
                  <strong className="font-mono">{importSummary.updated}</strong> itens existentes atualizados via ISN Item Lote.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setImportSummary(null)}
                className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Staging Preview before commit */}
          {previewData && previewStats && (
            <div className="border border-blue-200 bg-blue-50/40 rounded-lg p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-blue-700" />
                  <span className="text-sm font-semibold text-slate-900">
                    Pré-visualização: {previewData.fileName}
                  </span>
                  <span className="text-xs text-slate-500 font-mono">
                    · {previewData.rows.length} itens válidos
                    {previewData.skippedRows > 0 ? ` · ${previewData.skippedRows} ignorados` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => setPreviewData(null)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                  >
                    Descartar
                  </button>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleConfirmImport}
                    className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {importing && importProgress
                      ? `Gravando ${importProgress.done}/${importProgress.total}...`
                      : `Confirmar Importação (${previewData.rows.length} itens)`}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs bg-white border border-slate-200 rounded-md p-3 font-mono tabular-nums">
                <div>
                  <div className="font-sans text-slate-500">Novos (Insert)</div>
                  <div className="text-sm font-semibold text-emerald-700 mt-0.5">
                    {previewStats.newCount}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-slate-500">Atualizações (Upsert)</div>
                  <div className="text-sm font-semibold text-blue-700 mt-0.5">
                    {previewStats.updateCount}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-slate-500">Linha 2 (ZEALL/ENJOY)</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">
                    {previewStats.line2Count}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-slate-500">Fora da Janela</div>
                  <div
                    className={`text-sm font-semibold mt-0.5 ${
                      previewStats.windowDivergenceCount > 0 ? 'text-amber-700' : 'text-slate-900'
                    }`}
                  >
                    {previewStats.windowDivergenceCount}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-slate-500">Com Sinalizadores</div>
                  <div className="text-sm font-semibold text-slate-900 mt-0.5">
                    {previewStats.badgesTotal}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-slate-500">Sem UF</div>
                  <div
                    className={`text-sm font-semibold mt-0.5 ${
                      previewStats.missingUfCount > 0 ? 'text-red-700' : 'text-slate-900'
                    }`}
                  >
                    {previewStats.missingUfCount}
                  </div>
                </div>
              </div>

              {importing && importProgress && (
                <div className="space-y-1">
                  <div className="h-2 bg-slate-200 rounded overflow-hidden">
                    <div
                      className="h-full bg-blue-700 transition-all"
                      style={{
                        width: `${Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-600 font-mono">
                    Sincronizando lote no Firestore: {importProgress.done} de {importProgress.total} itens...
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-600">
          Visualização da Programação Geral importada pelo PCP. Somente perfis <strong>Admin PCP</strong> podem realizar novos uploads de planilhas.
        </div>
      )}

      {/* Summary & Filters of Imported Items */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[220px] max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar ISN, pedido, produto, PES, obs..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <select
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
              aria-label="Filtrar por lote"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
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
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="ALL">Todas as linhas</option>
              <option value="LINHA_1">Linha 1 (Classic/Trends/L&apos;Avenir/Urban)</option>
              <option value="LINHA_2">Linha 2 (ZEALL / ENJOY)</option>
            </select>

            <select
              value={windowFilter}
              onChange={(e) => setWindowFilter(e.target.value)}
              aria-label="Filtrar por validação de janela"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="ALL">Janela: Todas</option>
              <option value="CONFORME">Na janela do lote</option>
              <option value="DIVERGENTE">Divergente da janela</option>
              <option value="SEM_LOTE">Lote não cadastrado</option>
            </select>

            <select
              value={badgeFilter}
              onChange={(e) => setBadgeFilter(e.target.value)}
              aria-label="Filtrar por sinalizador"
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              <option value="ALL">Sinalizadores: Todos</option>
              <option value="PES">Nº PES</option>
              <option value="ENTREGA TURBO">ENTREGA TURBO</option>
              <option value="SUBSTITUI O PEDIDO">SUBSTITUI O PEDIDO</option>
              <option value="CAIXA DE PAPELÃO">CAIXA DE PAPELÃO</option>
              <option value="PENDÊNCIA">PENDÊNCIA CADASTRO/TROCA</option>
            </select>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-600 shrink-0">
            <span>
              {formatInt(summary.count)} itens · {formatInt(summary.pieces)} pçs ·{' '}
              {formatDecimal(summary.ups, 1)} UPs
            </span>
            {filteredItems.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  exportItemsToExcel(
                    filteredItems.map((r) => r.item),
                    'PROGRAMACAO_GERAL_EXPORT.xlsx',
                  )
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 font-sans font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Exportar
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="p-6 space-y-2">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="text-sm font-semibold text-slate-900">
              {batchItems.length === 0
                ? 'Nenhum item importado na Programação Geral'
                : 'Nenhum item encontrado com os filtros aplicados'}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {batchItems.length === 0
                ? 'Faça o upload da planilha PROGRAMAÇÃO GERAL (.xlsx ou .csv) ou baixe a planilha modelo acima para testar o mapeamento completo.'
                : 'Ajuste os filtros de lote, linha ou busca para localizar os registros.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <th className="py-2.5 px-4 whitespace-nowrap">ISN / Lote / Linha</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Pedido / Cliente</th>
                  <th className="py-2.5 px-3">Produto / Descrição / Acabamento</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Fabricação</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">Qtd / UPs / Valor</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Entrega vs. Janela</th>
                  <th className="py-2.5 px-3">Sinalizadores (Obs.)</th>
                  <th className="py-2.5 px-3 text-center whitespace-nowrap">UF</th>
                  {canImport && <th className="py-2.5 px-3 text-right whitespace-nowrap">Ação</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredItems.map(({ item, windowCheck }) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2.5 px-4 align-top whitespace-nowrap">
                      <div className="font-mono font-semibold text-slate-900">{item.lote}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        ISN {item.isnItemLote}
                      </div>
                      <div
                        className={`text-[11px] mt-0.5 font-medium ${
                          item.productLine === 'LINHA_2' ? 'text-blue-700' : 'text-slate-600'
                        }`}
                      >
                        {getProductLineShort(item.productLine)}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-top">
                      <div className="font-mono font-medium text-slate-900">
                        Ped. {item.pedido || '—'}
                      </div>
                      <div
                        className="text-[11px] text-slate-600 max-w-[180px] truncate"
                        title={item.pedidoClienteRep}
                      >
                        {item.pedidoClienteRep || item.codCliente || '—'}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-top max-w-[260px]">
                      <div className="font-medium text-slate-900 truncate" title={item.descricao}>
                        <span className="font-mono text-slate-600 mr-1.5">{item.produto}</span>
                        {item.descricao}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {[item.grupoProdutos, item.descricaoPintura, item.opcionais]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-top whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          item.tipoFabricacao === 'TERCEIRIZADA'
                            ? 'text-amber-700'
                            : item.tipoFabricacao === 'MISTA'
                              ? 'text-teal-700'
                              : 'text-slate-700'
                        }`}
                      >
                        {item.tipoFabricacao}
                      </span>
                    </td>

                    <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {formatInt(item.quantidade)} pçs
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {formatDecimal(item.upTotal, 1)} UP ({formatDecimal(item.upUnitaria, 2)}/un)
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatCurrencyBRL(item.valorTotalItem)}
                      </div>
                    </td>

                    <td className="py-2.5 px-3 align-top whitespace-nowrap">
                      <div className="font-mono tabular-nums text-slate-900">
                        {formatBRDate(item.dataEntrega)}
                      </div>
                      <div
                        className={`text-[11px] font-medium mt-0.5 ${
                          windowCheck.status === 'conforme'
                            ? 'text-emerald-700'
                            : windowCheck.status === 'adiantado' ||
                                windowCheck.status === 'atrasado'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {windowCheck.label}
                      </div>
                      {windowCheck.expectedStart && (
                        <div className="text-[10px] font-mono text-slate-400">
                          Prev: {formatBRShortDate(windowCheck.expectedStart)}–
                          {formatBRShortDate(windowCheck.expectedEnd)}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-3 align-top max-w-[230px]">
                      {item.badges.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {item.badges.map((b) => (
                            <span
                              key={b}
                              className={`inline-block px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-medium border ${
                                b.includes('TURBO')
                                  ? 'bg-red-50 text-red-800 border-red-200'
                                  : b.includes('PES')
                                    ? 'bg-blue-50 text-blue-800 border-blue-200'
                                    : b.includes('PENDÊNCIA')
                                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                                      : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {b}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                      {item.observacoes && (
                        <div
                          className="text-[11px] text-slate-500 truncate mt-1"
                          title={item.observacoes}
                        >
                          {item.observacoes}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-3 align-top text-center font-mono whitespace-nowrap">
                      {item.uf ? (
                        <span className="font-semibold text-slate-800">{item.uf}</span>
                      ) : (
                        <span className="text-red-700 font-semibold">SEM UF</span>
                      )}
                    </td>

                    {canImport && (
                      <td className="py-2.5 px-3 align-top text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onDeleteItem(item.id)}
                          title="Excluir item"
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
