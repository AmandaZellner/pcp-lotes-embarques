import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Filter,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  BatchItem,
  FactoryCalendarException,
  PcpGoalSettings,
  ProductionBatch,
} from '../../types/pcp';
import { DEFAULT_PCP_GOAL_SETTINGS, sanitizeDocId } from '../../types/pcp';
import type { BatchImportResult } from '../../hooks/usePcpData';
import {
  buildCalendarWeightMap,
  classifyBatchByCode,
  computeBatchMetrics,
  formatBRDate,
  formatBRShortDate,
  formatCurrencyBRL,
  formatDecimal,
  formatInt,
  getFabricationShortLabel,
  getItemMovementStatus,
  getMondayOfWeek,
  getPrimaryOrderNumber,
  getProductLineShort,
  getSecondaryInternalOrder,
  parseISODate,
  validateDeliveryWindow,
  type ComputedBatchMetrics,
} from '../../utils/pcpEngine';
import {
  downloadSampleScheduleWorkbook,
  exportItemsToExcel,
  parseGeneralScheduleFile,
  resolveItemLaminadoAp,
  resolveItemRevestimento,
  type ParsedSpreadsheetRow,
} from '../../utils/spreadsheet';

interface Props {
  batches: ProductionBatch[];
  batchItems: BatchItem[];
  calendarExceptions: FactoryCalendarException[];
  goalSettings?: PcpGoalSettings;
  canImport: boolean;
  loading: boolean;
  onImportRows: (
    rows: ParsedSpreadsheetRow[],
    onProgress?: (done: number, total: number, statusLabel?: string) => void,
  ) => Promise<BatchImportResult>;
  onDeleteItem: (id: string) => Promise<void>;
  onClearAllItems: () => Promise<void>;
  onImportSuccess?: (result: BatchImportResult) => void;
  onGoToWeeklyQueue?: () => void;
}

export function ImportScheduleModule({
  batches,
  batchItems,
  calendarExceptions,
  goalSettings = DEFAULT_PCP_GOAL_SETTINGS,
  canImport,
  loading,
  onImportRows,
  onDeleteItem,
  onClearAllItems,
  onImportSuccess,
  onGoToWeeklyQueue,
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
    mappedColumns: {
      pedidoClienteRepHeader: string;
      pedidoHeader: string;
      ufHeader: string;
      linhaHeader: string;
      opcionalDescricaoHeader: string;
    };
  } | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    done: number;
    total: number;
    statusLabel?: string;
  } | null>(null);
  const [importSummary, setImportSummary] = useState<BatchImportResult | null>(null);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  // Pre-upload & staging import scope selector (all batches vs. specific batches/exercise)
  const [importScope, setImportScope] = useState<'ALL' | 'FILTERED'>('ALL');
  const [preFilterExercise, setPreFilterExercise] = useState<string>('ALL');
  const [preFilterLotesText, setPreFilterLotesText] = useState<string>('');
  const [previewExerciseFilter, setPreviewExerciseFilter] = useState<string>('ALL');
  const [selectedPreviewLotes, setSelectedPreviewLotes] = useState<string[]>([]);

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

  const existingBatchIdSet = useMemo(() => new Set(batches.map((b) => b.id)), [batches]);
  const existingIds = useMemo(() => new Set(batchItems.map((it) => it.id)), [batchItems]);

  // Distinct exercises already in system for quick pre-upload filter suggestions
  const knownExercises = useMemo(() => {
    const set = new Set<string>();
    for (const b of batches) set.add(String(b.exercise));
    for (const it of batchItems) {
      const digits = String(it.exercicio || '').replace(/\D/g, '');
      if (digits.length === 4) set.add(digits);
    }
    return Array.from(set).sort();
  }, [batches, batchItems]);

  // Distinct batches & exercises detected in uploaded spreadsheet preview
  const previewBatchSummary = useMemo(() => {
    if (!previewData) return { batches: [], exercises: [] as string[] };
    const map = new Map<
      string,
      {
        normCode: string;
        displayCode: string;
        exercise: string;
        rowCount: number;
        newItemCount: number;
        updateItemCount: number;
        minDeliveryDate: string;
        isNewBatch: boolean;
      }
    >();
    const exercisesSet = new Set<string>();

    for (const r of previewData.rows) {
      const displayCode = r.lote.trim();
      const normCode = displayCode.toUpperCase();
      const exDigits = String(r.exercicio || '').replace(/\D/g, '');
      const exNorm =
        exDigits.length === 4
          ? exDigits
          : exDigits.length === 2
            ? `20${exDigits}`
            : r.exercicio.trim();
      if (exNorm) exercisesSet.add(exNorm);

      const isNewBatch =
        !batchByCode.has(normCode) && !existingBatchIdSet.has(sanitizeDocId(displayCode));

      const existing = map.get(normCode);
      const validDate = r.dataEntrega && parseISODate(r.dataEntrega) ? r.dataEntrega : '';

      if (existing) {
        existing.rowCount++;
        if (existingIds.has(r.docId)) existing.updateItemCount++;
        else existing.newItemCount++;
        if (!existing.exercise && exNorm) existing.exercise = exNorm;
        if (validDate && (!existing.minDeliveryDate || validDate < existing.minDeliveryDate)) {
          existing.minDeliveryDate = validDate;
        }
      } else {
        map.set(normCode, {
          normCode,
          displayCode,
          exercise: exNorm,
          rowCount: 1,
          newItemCount: existingIds.has(r.docId) ? 0 : 1,
          updateItemCount: existingIds.has(r.docId) ? 1 : 0,
          minDeliveryDate: validDate,
          isNewBatch,
        });
      }
    }

    return {
      batches: Array.from(map.values()).sort((a, b) => a.displayCode.localeCompare(b.displayCode)),
      exercises: Array.from(exercisesSet).sort(),
    };
  }, [previewData, batchByCode, existingBatchIdSet, existingIds]);

  // Rows actually selected to be imported based on scope & batch/exercise filter
  const rowsToImport = useMemo(() => {
    if (!previewData) return [];
    if (importScope === 'ALL') return previewData.rows;

    const selectedSet = new Set(selectedPreviewLotes.map((l) => l.toUpperCase()));
    return previewData.rows.filter((r) => {
      const normLote = r.lote.trim().toUpperCase();
      if (!selectedSet.has(normLote)) return false;
      if (previewExerciseFilter !== 'ALL') {
        const exDigits = String(r.exercicio || '').replace(/\D/g, '');
        const exNorm =
          exDigits.length === 4
            ? exDigits
            : exDigits.length === 2
              ? `20${exDigits}`
              : r.exercicio.trim();
        if (exNorm && exNorm !== previewExerciseFilter) return false;
      }
      return true;
    });
  }, [previewData, importScope, selectedPreviewLotes, previewExerciseFilter]);

  const previewStats = useMemo(() => {
    if (!previewData) return null;
    const deduped = new Map<string, ParsedSpreadsheetRow>();
    for (const r of rowsToImport) {
      deduped.set(r.docId, r);
    }
    const uniqueSelected = Array.from(deduped.values());

    let newCount = 0;
    let updateCount = 0;
    let windowDivergenceCount = 0;
    let missingUfCount = 0;
    let line2Count = 0;
    let anticipatedCount = 0;
    let substitutionCount = 0;
    let cancelledCount = 0;
    let revestimentoCount = 0;
    const newBatchCodesSet = new Set<string>();

    for (const r of uniqueSelected) {
      if (existingIds.has(r.docId)) updateCount++;
      else newCount++;
      if (!r.uf) missingUfCount++;
      if (r.productLine === 'LINHA_2') line2Count++;
      if (r.isAnticipated) anticipatedCount++;
      if (r.replacesOrder) substitutionCount++;
      if (r.isCancelled) cancelledCount++;
      if (r.revestimento) revestimentoCount++;

      const cleanCode = r.lote.trim();
      const normCode = cleanCode.toUpperCase();
      if (!batchByCode.has(normCode) && !existingBatchIdSet.has(sanitizeDocId(cleanCode))) {
        newBatchCodesSet.add(cleanCode);
      }

      const w = validateDeliveryWindow(r, batchByCode);
      if (w.status === 'adiantado' || w.status === 'atrasado') {
        windowDivergenceCount++;
      }
    }

    return {
      totalSelectedRows: uniqueSelected.length,
      newBatchesCount: newBatchCodesSet.size,
      newBatchCodes: Array.from(newBatchCodesSet).sort(),
      newCount,
      updateCount,
      windowDivergenceCount,
      missingUfCount,
      line2Count,
      anticipatedCount,
      substitutionCount,
      cancelledCount,
      revestimentoCount,
    };
  }, [previewData, rowsToImport, existingIds, batchByCode, existingBatchIdSet]);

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

      // Compute initial selected batches for FILTERED mode respecting optional pre-upload filters
      const allDetectedLotes = Array.from(
        new Set(parsed.rows.map((r) => r.lote.trim().toUpperCase()).filter(Boolean)),
      ).sort();

      const preTokens = preFilterLotesText
        .split(/[,;\s]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

      let initialSelected = allDetectedLotes;
      if (importScope === 'FILTERED') {
        if (preTokens.length > 0) {
          const matched = allDetectedLotes.filter((lote) =>
            preTokens.some((tok) => lote.includes(tok)),
          );
          initialSelected = matched;
        } else if (preFilterExercise !== 'ALL') {
          const matchedByEx = new Set<string>();
          for (const r of parsed.rows) {
            const exDigits = String(r.exercicio || '').replace(/\D/g, '');
            const exNorm =
              exDigits.length === 4
                ? exDigits
                : exDigits.length === 2
                  ? `20${exDigits}`
                  : r.exercicio.trim();
            if (exNorm === preFilterExercise) {
              matchedByEx.add(r.lote.trim().toUpperCase());
            }
          }
          initialSelected = Array.from(matchedByEx).sort();
        }
      }

      setPreviewExerciseFilter(importScope === 'FILTERED' ? preFilterExercise : 'ALL');
      setSelectedPreviewLotes(initialSelected);
      setPreviewData({ fileName: file.name, ...parsed });
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Falha ao ler o arquivo enviado.');
      setPreviewData(null);
    }
  };

  const togglePreviewLote = (normCode: string) => {
    setSelectedPreviewLotes((prev) =>
      prev.includes(normCode) ? prev.filter((c) => c !== normCode) : [...prev, normCode],
    );
  };

  const handleConfirmImport = async () => {
    if (!previewData || rowsToImport.length === 0) return;
    setParseError(null);
    setImportSummary(null);
    setImporting(true);
    setImportProgress({
      done: 0,
      total: rowsToImport.length,
      statusLabel: 'Iniciando gravação em lotes no Firestore...',
    });
    try {
      const result = await onImportRows(rowsToImport, (done, total, statusLabel) => {
        setImportProgress({ done, total, statusLabel });
      });
      setImportSummary(result);
      setPreviewData(null);
      onImportSuccess?.(result);
    } catch (err) {
      console.error('[ImportScheduleModule] Erro ao confirmar importação:', err);
      let friendlyMsg =
        err instanceof Error ? err.message : String(err || 'Erro desconhecido ao gravar dados no Firestore.');
      try {
        const parsedErr = JSON.parse(friendlyMsg) as { error?: string; path?: string };
        if (parsedErr.error) {
          friendlyMsg = `Falha ao gravar em ${parsedErr.path || 'Firestore'}: ${parsedErr.error}`;
        }
      } catch {
        // Plain text error — preserve exact err.message
      }
      setParseError(friendlyMsg);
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
      movement: getItemMovementStatus(item),
    }));
  }, [batchItems, batchByCode]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedItems.filter(({ item, windowCheck, movement }) => {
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
        if (badgeFilter === 'CANCELADO') {
          if (!movement.isCancelled) return false;
        } else if (badgeFilter === 'ANTECIPADO') {
          if (!movement.isAnticipated) return false;
        } else if (badgeFilter === 'SUBSTITUIÇÃO') {
          if (!movement.isSubstitution) return false;
        } else {
          const hasMatch = item.badges.some((b) => b.includes(badgeFilter));
          if (!hasMatch) return false;
        }
      }
      if (q) {
        const hay = `${item.isnItemLote} ${item.pedido} ${item.pedidoClienteRep} ${item.lote} ${item.produto} ${item.descricao} ${item.observacoes} ${item.statusPlanilha || ''} ${item.pesCode} ${item.uf}`.toLowerCase();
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
    let cancelled = 0;
    for (const row of filteredItems) {
      if (row.movement.isCancelled) {
        cancelled++;
        continue;
      }
      pieces += row.item.quantidade;
      ups += row.item.upTotal;
      value += row.item.valorTotalItem;
      if (row.windowCheck.status === 'adiantado' || row.windowCheck.status === 'atrasado') {
        divergences++;
      }
    }
    return { count: filteredItems.length, pieces, ups, value, divergences, cancelled };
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
                Suporta reenvio recorrente da planilha acumulada: cria automaticamente lotes novos
                detectados e faz upsert por{' '}
                <span className="font-mono text-slate-700">ISN Item Lote</span> sem duplicar,
                preservando status da Fila Semanal e Especiais (Nº PES).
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

          {/* Pre-upload Scope Selector (All Batches vs. Filter Specific Batches / Exercise) */}
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                <span>Escopo da Importação:</span>
              </div>
              <div className="inline-flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-md">
                <button
                  type="button"
                  onClick={() => setImportScope('ALL')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    importScope === 'ALL'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Importar todos os lotes da planilha
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportScope('FILTERED');
                    if (previewData && selectedPreviewLotes.length === 0) {
                      setSelectedPreviewLotes(previewBatchSummary.batches.map((b) => b.normCode));
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                    importScope === 'FILTERED'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Filtrar apenas lotes específicos
                </button>
              </div>
            </div>

            {importScope === 'FILTERED' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/80 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Pré-filtrar por Exercício (opcional)
                  </label>
                  <select
                    value={preFilterExercise}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPreFilterExercise(val);
                      if (previewData) {
                        setPreviewExerciseFilter(val);
                      }
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
                  >
                    <option value="ALL">Todos os exercícios da planilha</option>
                    {Array.from(
                      new Set([...knownExercises, '2026', '2027', '2028']),
                    )
                      .sort()
                      .map((ex) => (
                        <option key={ex} value={ex}>
                          Exercício {ex}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Códigos de Lote desejados (opcional — ou selecione após subir o arquivo)
                  </label>
                  <input
                    type="text"
                    value={preFilterLotesText}
                    onChange={(e) => setPreFilterLotesText(e.target.value)}
                    placeholder="Ex: 27/0031, 27/0041 (deixe vazio para escolher na prévia)"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>
            )}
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
              Auto-classifica lotes pelo dígito final (1 Regular {formatInt(goalSettings.regularPieceGoal)}{' '}
              pçs/{formatInt(goalSettings.regularUpGoal)} UPs · 3 Estoque e 9 Assistência sem meta ·
              4 Especial · 6 Terc. Zeall) e detecta Antecipados, Substituições, Cancelados e Nº PES.
            </div>
          </div>

          {parseError && (
            <div
              role="alert"
              className="flex items-start justify-between gap-2.5 p-4 bg-red-50 border-2 border-red-300 rounded-lg text-xs text-red-900"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                <div className="space-y-1 min-w-0">
                  <div className="font-semibold text-red-950">
                    Erro ao gravar importação no Firestore
                  </div>
                  <div className="font-mono text-[11px] break-words text-red-800">
                    {parseError}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setParseError(null)}
                className="p-1 text-red-700 hover:text-red-900 cursor-pointer shrink-0"
                aria-label="Fechar erro"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {importSummary && (
            <div
              role="status"
              className="flex flex-wrap items-start justify-between gap-3 p-4 bg-emerald-50 border-2 border-emerald-400 rounded-lg text-xs text-emerald-950"
            >
              <div className="flex items-start gap-2.5 flex-1 min-w-[260px]">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-emerald-950">
                    Importação gravada com sucesso:{' '}
                    <span className="font-mono">
                      {formatInt(importSummary.created + importSummary.updated)}
                    </span>{' '}
                    {importSummary.created + importSummary.updated === 1
                      ? 'item salvo'
                      : 'itens salvos'}{' '}
                    em{' '}
                    <span className="font-mono">{formatInt(importSummary.totalBatchesInFile)}</span>{' '}
                    {importSummary.totalBatchesInFile === 1 ? 'lote' : 'lotes'}!
                  </div>
                  <div className="text-xs text-emerald-900">
                    Detalhamento: <strong className="font-mono">{formatInt(importSummary.created)}</strong>{' '}
                    {importSummary.created === 1 ? 'item novo' : 'itens novos'} ·{' '}
                    <strong className="font-mono">{formatInt(importSummary.updated)}</strong>{' '}
                    {importSummary.updated === 1 ? 'atualizado' : 'atualizados'} ·{' '}
                    <strong className="font-mono">{formatInt(importSummary.batchesCreated)}</strong>{' '}
                    {importSummary.batchesCreated === 1
                      ? 'lote criado automaticamente'
                      : 'lotes criados automaticamente'}
                    {typeof importSummary.persistedTotalInDb === 'number' && (
                      <>
                        {' '}
                        · Total confirmado no banco:{' '}
                        <strong className="font-mono">
                          {formatInt(importSummary.persistedTotalInDb)}
                        </strong>{' '}
                        itens
                      </>
                    )}
                    .
                  </div>
                  {importSummary.failedCount > 0 && (
                    <div className="text-[11px] font-medium text-amber-900 bg-amber-100/80 border border-amber-300 rounded px-2 py-1 mt-1">
                      Atenção: {formatInt(importSummary.failedCount)}{' '}
                      {importSummary.failedCount === 1
                        ? 'linha não pôde ser gravada'
                        : 'linhas não puderam ser gravadas'}
                      {importSummary.firstError ? ` (${importSummary.firstError})` : ''}.
                    </div>
                  )}
                  {importSummary.createdBatchCodes.length > 0 && (
                    <div className="text-[11px] text-emerald-800">
                      Lotes novos:{' '}
                      <span className="font-mono font-semibold">
                        {importSummary.createdBatchCodes.join(', ')}
                      </span>
                    </div>
                  )}
                  {(importSummary.routingsLearned > 0 || importSummary.routingsInherited > 0) && (
                    <div className="text-[11px] text-emerald-800">
                      Roteiros (ETAPA A–E):{' '}
                      <strong className="font-mono">{formatInt(importSummary.routingsLearned)}</strong>{' '}
                      memorizados
                      {importSummary.routingsInherited > 0 && (
                        <>
                          {' '}
                          ·{' '}
                          <strong className="font-mono">
                            {formatInt(importSummary.routingsInherited)}
                          </strong>{' '}
                          herdados automaticamente
                        </>
                      )}
                      .
                    </div>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onGoToWeeklyQueue && (
                  <button
                    type="button"
                    onClick={onGoToWeeklyQueue}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Abrir Fila Semanal →
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setImportSummary(null)}
                  className="p-1 text-emerald-700 hover:text-emerald-900 cursor-pointer shrink-0"
                  aria-label="Fechar aviso"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Staging Preview before commit */}
          {previewData && previewStats && (
            <div className="border border-blue-200 bg-blue-50/40 rounded-lg p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-900 truncate">
                    Pré-visualização: {previewData.fileName}
                  </span>
                  <span className="text-xs text-slate-500 font-mono whitespace-nowrap">
                    · {previewStats.totalSelectedRows} de {previewData.rows.length} itens selecionados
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
                    disabled={importing || previewStats.totalSelectedRows === 0}
                    onClick={handleConfirmImport}
                    className="px-4 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {importing && importProgress
                      ? `Gravando ${importProgress.done}/${importProgress.total}...`
                      : `Confirmar Importação (${previewStats.totalSelectedRows} itens)`}
                  </button>
                </div>
              </div>

              {parseError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 p-3 bg-red-50 border border-red-300 rounded-md text-xs text-red-900"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                  <div className="min-w-0">
                    <span className="font-semibold">Falha na gravação: </span>
                    <span className="font-mono text-[11px] break-words">{parseError}</span>
                  </div>
                </div>
              )}

              {/* Detected Key Column Mapping (PEDIDO CLIENTE/REPRE verification) */}
              <div className="bg-white border border-slate-200 rounded-md px-3.5 py-2.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
                  <span>
                    Nº Pedido Principal:{' '}
                    {previewData.mappedColumns.pedidoClienteRepHeader ? (
                      <strong className="font-mono text-emerald-800">
                        {previewData.mappedColumns.pedidoClienteRepHeader}
                      </strong>
                    ) : (
                      <strong className="text-amber-700">
                        Coluna PEDIDO CLIENTE/REPRE não encontrada (usando PEDIDO interno)
                      </strong>
                    )}
                  </span>
                  {previewData.mappedColumns.pedidoHeader && (
                    <span>
                      Interno:{' '}
                      <span className="font-mono text-slate-700">
                        {previewData.mappedColumns.pedidoHeader}
                      </span>
                    </span>
                  )}
                  {previewData.mappedColumns.ufHeader && (
                    <span>
                      UF:{' '}
                      <span className="font-mono text-slate-700">
                        {previewData.mappedColumns.ufHeader}
                      </span>
                    </span>
                  )}
                  <span>
                    Linha:{' '}
                    {previewData.mappedColumns.linhaHeader ? (
                      <strong className="font-mono text-emerald-800">
                        {previewData.mappedColumns.linhaHeader}
                      </strong>
                    ) : (
                      <span className="text-amber-700">Coluna LINHA não encontrada</span>
                    )}
                  </span>
                  {previewData.mappedColumns.opcionalDescricaoHeader && (
                    <span>
                      Lam. AP / Rev.:{' '}
                      <strong className="font-mono text-indigo-800">
                        {previewData.mappedColumns.opcionalDescricaoHeader}
                      </strong>
                      {previewStats && previewStats.revestimentoCount > 0 && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-teal-50 border border-teal-300 text-teal-900 font-mono text-[10px] font-semibold">
                          {formatInt(previewStats.revestimentoCount)} rev. extraídos
                        </span>
                      )}
                    </span>
                  )}
                </div>
                {rowsToImport.length > 0 && (
                  <div className="font-mono text-[10px] text-slate-500 truncate max-w-full">
                    Amostra:{' '}
                    {rowsToImport
                      .slice(0, 3)
                      .map((r) => r.pedidoClienteRep || r.pedido)
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>

              {/* Detected Batches in File + Interactive Selection when Filtering */}
              <div className="bg-white border border-slate-200 rounded-md p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-800">
                    Lotes detectados na planilha ({previewBatchSummary.batches.length})
                    {previewStats.newBatchesCount > 0 && (
                      <span className="ml-2 inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-sm">
                        <Plus className="w-2.5 h-2.5" />
                        {previewStats.newBatchesCount}{' '}
                        {previewStats.newBatchesCount === 1
                          ? 'novo lote será auto-cadastrado'
                          : 'novos lotes serão auto-cadastrados'}
                      </span>
                    )}
                  </div>

                  {importScope === 'FILTERED' && (
                    <div className="flex flex-wrap items-center gap-2">
                      {previewBatchSummary.exercises.length > 1 && (
                        <select
                          value={previewExerciseFilter}
                          onChange={(e) => {
                            const val = e.target.value;
                            setPreviewExerciseFilter(val);
                            if (val === 'ALL') {
                              setSelectedPreviewLotes(
                                previewBatchSummary.batches.map((b) => b.normCode),
                              );
                            } else {
                              setSelectedPreviewLotes(
                                previewBatchSummary.batches
                                  .filter((b) => !b.exercise || b.exercise === val)
                                  .map((b) => b.normCode),
                              );
                            }
                          }}
                          aria-label="Filtrar exercício na prévia"
                          className="px-2 py-1 text-[11px] bg-white border border-slate-300 rounded text-slate-700"
                        >
                          <option value="ALL">Exercício: Todos</option>
                          {previewBatchSummary.exercises.map((ex) => (
                            <option key={ex} value={ex}>
                              Exercício {ex}
                            </option>
                          ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedPreviewLotes(
                            previewBatchSummary.batches
                              .filter((b) => b.isNewBatch)
                              .map((b) => b.normCode),
                          )
                        }
                        className="text-[11px] font-medium text-emerald-700 hover:text-emerald-900 cursor-pointer"
                      >
                        Somente lotes novos
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedPreviewLotes(
                            previewBatchSummary.batches.map((b) => b.normCode),
                          )
                        }
                        className="text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                      >
                        Todos
                      </button>
                      <span className="text-slate-300">·</span>
                      <button
                        type="button"
                        onClick={() => setSelectedPreviewLotes([])}
                        className="text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Limpar
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {previewBatchSummary.batches.map((b) => {
                    const isSelected =
                      importScope === 'ALL' || selectedPreviewLotes.includes(b.normCode);
                    const estL1Mon = b.minDeliveryDate ? getMondayOfWeek(b.minDeliveryDate) : '';
                    const cls = classifyBatchByCode(b.displayCode);
                    const catPillClass =
                      cls.category === 'assistencia'
                        ? 'bg-teal-50 text-teal-800 border-teal-200'
                        : cls.category === 'estoque'
                          ? 'bg-slate-100 text-slate-700 border-slate-300'
                          : cls.category === 'especial'
                            ? 'bg-violet-50 text-violet-800 border-violet-200'
                            : cls.category === 'terceirizados_zeall'
                              ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                              : '';
                    return (
                      <button
                        key={b.normCode}
                        type="button"
                        onClick={() => {
                          if (importScope === 'ALL') {
                            setImportScope('FILTERED');
                            setSelectedPreviewLotes([b.normCode]);
                          } else {
                            togglePreviewLote(b.normCode);
                          }
                        }}
                        title={
                          b.isNewBatch
                            ? !cls.appliesGoal
                              ? `Novo lote (${cls.label}) — será criado sem meta e em janela única${
                                  estL1Mon ? ` · Sem. ${formatBRShortDate(estL1Mon)}` : ''
                                }`
                              : `Novo lote (${cls.label}) — será criado com meta ${formatInt(goalSettings.regularPieceGoal)} pçs / ${formatInt(goalSettings.regularUpGoal)} UPs${
                                  estL1Mon ? ` · L1 aprox. Sem. ${formatBRShortDate(estL1Mon)}` : ''
                                }`
                            : `${cls.label} — lote já cadastrado no cronograma`
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] transition-colors cursor-pointer ${
                          isSelected
                            ? b.isNewBatch
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                              : 'bg-blue-50 border-blue-300 text-slate-900'
                            : 'bg-slate-50 border-slate-200 text-slate-400 line-through'
                        }`}
                      >
                        <span className="font-mono font-semibold">{b.displayCode}</span>
                        {cls.category !== 'regular' && (
                          <span
                            className={`px-1 py-0.5 text-[9px] font-semibold border rounded-sm ${catPillClass}`}
                          >
                            {cls.shortLabel}
                            {!cls.appliesGoal ? ' · Sem meta' : ''}
                          </span>
                        )}
                        <span className="font-mono text-[10px] opacity-75">
                          ({b.rowCount} {b.rowCount === 1 ? 'item' : 'itens'})
                        </span>
                        {b.isNewBatch && (
                          <span className="px-1 py-0.5 text-[9px] font-semibold uppercase bg-emerald-700 text-white rounded-sm">
                            NOVO
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs bg-white border border-slate-200 rounded-md p-3 font-mono tabular-nums">
                <div>
                  <div className="font-sans text-slate-500">Novos Lotes (Auto)</div>
                  <div
                    className={`text-sm font-semibold mt-0.5 ${
                      previewStats.newBatchesCount > 0 ? 'text-emerald-700' : 'text-slate-900'
                    }`}
                  >
                    {previewStats.newBatchesCount}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-slate-500">Itens Novos (Insert)</div>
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

              {(previewStats.anticipatedCount > 0 ||
                previewStats.substitutionCount > 0 ||
                previewStats.cancelledCount > 0) && (
                <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-md px-3 py-2 text-[11px]">
                  <span className="font-semibold text-slate-700">Movimentações detectadas:</span>
                  {previewStats.anticipatedCount > 0 && (
                    <span className="px-2 py-0.5 rounded bg-orange-50 border border-orange-200 text-orange-900 font-medium">
                      {previewStats.anticipatedCount}{' '}
                      {previewStats.anticipatedCount === 1 ? 'Antecipado' : 'Antecipados'}
                    </span>
                  )}
                  {previewStats.substitutionCount > 0 && (
                    <span className="px-2 py-0.5 rounded bg-purple-50 border border-purple-200 text-purple-900 font-medium">
                      {previewStats.substitutionCount}{' '}
                      {previewStats.substitutionCount === 1 ? 'Substituição' : 'Substituições'}
                    </span>
                  )}
                  {previewStats.cancelledCount > 0 && (
                    <span className="px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-800 font-medium">
                      {previewStats.cancelledCount}{' '}
                      {previewStats.cancelledCount === 1
                        ? 'Cancelado (não entra em produção)'
                        : 'Cancelados (não entram em produção)'}
                    </span>
                  )}
                </div>
              )}

              {importing && importProgress && (
                <div className="space-y-1.5 bg-white border border-blue-200 rounded-md p-3">
                  <div className="h-2 bg-slate-200 rounded overflow-hidden">
                    <div
                      className="h-full bg-blue-700 transition-all"
                      style={{
                        width: `${Math.max(4, Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100))}%`,
                      }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-700 font-mono">
                    {importProgress.statusLabel ||
                      `Sincronizando no Firestore: ${importProgress.done} de ${importProgress.total} itens...`}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-4 text-xs text-slate-600">
          Visualização da Programação Geral importada pelo PCP. Somente perfis{' '}
          <strong>Admin PCP</strong> podem realizar novos uploads de planilhas.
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
                placeholder="Buscar pedido cliente/rep, ISN, produto, PES..."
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
              <option value="ANTECIPADO">Antecipado</option>
              <option value="SUBSTITUIÇÃO">Substituição</option>
              <option value="CANCELADO">Cancelado</option>
              <option value="PES">Nº PES</option>
              <option value="ENTREGA TURBO">ENTREGA TURBO</option>
              <option value="CAIXA DE PAPELÃO">CAIXA DE PAPELÃO</option>
              <option value="PENDÊNCIA">PENDÊNCIA CADASTRO/TROCA</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono tabular-nums text-slate-600 shrink-0">
            <span>
              {formatInt(summary.count)} itens · {formatInt(summary.pieces)} pçs ·{' '}
              {formatDecimal(summary.ups, 1)} UPs
              {summary.cancelled > 0 ? ` · ${summary.cancelled} canc.` : ''}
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
            {canImport && batchItems.length > 0 && (
              <button
                type="button"
                onClick={() => setClearModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 font-sans font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpar Itens Importados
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
                  <th className="py-2.5 px-3 whitespace-nowrap">Pedido (Cliente/Rep)</th>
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
                {filteredItems.map(({ item, windowCheck, movement }) => (
                  <tr
                    key={item.id}
                    className={`transition-colors ${
                      movement.isCancelled
                        ? 'bg-red-50/30 opacity-65 hover:bg-red-50/50'
                        : 'hover:bg-slate-50/80'
                    }`}
                  >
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
                      <div
                        className={`font-mono font-semibold max-w-[180px] truncate ${
                          movement.isCancelled ? 'line-through text-slate-500' : 'text-slate-900'
                        }`}
                        title={getPrimaryOrderNumber(item)}
                      >
                        {getPrimaryOrderNumber(item) || '—'}
                      </div>
                      {(getSecondaryInternalOrder(item) || item.codCliente) && (
                        <div className="text-[10px] font-mono text-slate-400 max-w-[180px] truncate mt-0.5">
                          {[
                            getSecondaryInternalOrder(item)
                              ? `Int. ${getSecondaryInternalOrder(item)}`
                              : '',
                            item.codCliente ? `Cli. ${item.codCliente}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>

                    <td className="py-2.5 px-3 align-top max-w-[260px]">
                      <div
                        className={`font-medium truncate ${
                          movement.isCancelled ? 'line-through text-slate-500' : 'text-slate-900'
                        }`}
                        title={item.descricao}
                      >
                        <span className="font-mono text-slate-600 mr-1.5">{item.produto}</span>
                        {item.descricao}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {[item.grupoProdutos, item.descricaoPintura, item.opcionais]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </div>
                      {(() => {
                        const lamAp = resolveItemLaminadoAp(item);
                        const rev = resolveItemRevestimento(item);
                        if (!lamAp && !rev) return null;
                        return (
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {rev && (
                              <span className="inline-flex items-center px-1.5 py-0.2 rounded bg-teal-50 border border-teal-300 text-teal-950 font-mono text-[10px] font-semibold">
                                Rev.: {rev}
                              </span>
                            )}
                            {lamAp && (
                              <span className="inline-flex items-center px-1.5 py-0.2 rounded bg-indigo-50 border border-indigo-300 text-indigo-800 font-mono text-[10px] font-semibold">
                                Lam. AP: {lamAp}
                              </span>
                            )}
                          </div>
                        );
                      })()}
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
                        {getFabricationShortLabel(item.tipoFabricacao)}
                      </span>
                    </td>

                    <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums whitespace-nowrap">
                      <div
                        className={`font-semibold ${
                          movement.isCancelled ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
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
                      {movement.isCancelled ||
                      movement.isAnticipated ||
                      movement.isSubstitution ||
                      item.badges.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {movement.isCancelled && (
                            <span className="inline-block px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-bold bg-red-600 text-white">
                              CANCELADO
                            </span>
                          )}
                          {movement.isAnticipated && !movement.isCancelled && (
                            <span className="inline-block px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-semibold bg-orange-50 text-orange-900 border border-orange-300">
                              ANTECIPADO
                            </span>
                          )}
                          {movement.isSubstitution && !movement.isCancelled && (
                            <span className="inline-block px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-semibold bg-purple-50 text-purple-900 border border-purple-300">
                              {movement.replacesOrder
                                ? `SUBST. ex-${movement.replacesOrder}`
                                : 'SUBSTITUIÇÃO'}
                            </span>
                          )}
                          {item.badges
                            .filter(
                              (b) =>
                                b !== 'CANCELADO' &&
                                b !== 'ANTECIPADO' &&
                                !b.startsWith('SUBSTITUIÇÃO'),
                            )
                            .map((b) => (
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

      {/* Clear All Imported Items Confirmation Modal */}
      {clearModalOpen && canImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-md bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4 text-red-700" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Limpar Itens Importados
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Limpeza da base de itens antes de nova importação
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => setClearModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer disabled:opacity-40"
                aria-label="Fechar confirmação"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-3 text-xs">
              <p className="text-slate-700 leading-relaxed">
                Deseja remover todos os{' '}
                <strong className="font-mono text-slate-900">
                  {formatInt(batchItems.length)} itens importados
                </strong>{' '}
                da Programação Geral no Firestore para realizar uma reimportação limpa?
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5 text-[11px] text-slate-600 leading-relaxed">
                Os lotes cadastrados no cronograma, exceções do calendário fabril e prazos especiais
                manuais <strong>não serão apagados</strong>.
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => setClearModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={clearingAll}
                onClick={async () => {
                  setClearingAll(true);
                  try {
                    await onClearAllItems();
                    setImportSummary(null);
                    setClearModalOpen(false);
                  } finally {
                    setClearingAll(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {clearingAll
                  ? 'Limpando...'
                  : `Apagar ${formatInt(batchItems.length)} Itens`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
