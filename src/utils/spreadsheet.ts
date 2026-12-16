import * as XLSX from 'xlsx';
import type { BatchItem, FabricationType, RoutingStage, SpecialStatus } from '../types/pcp';
import { sanitizeDocId, truncateStr } from '../types/pcp';
import {
  detectProductLine,
  extractObservationsMetadata,
  formatISODate,
  getItemMovementStatus,
  normalizeFabricationType,
  normalizeUF,
  parseRoutingStages,
} from './pcpEngine';

export interface ParsedSpreadsheetRow {
  rowIndex: number;
  docId: string;
  isnItemLote: string;
  isnItemPedido: string;
  exercicio: string;
  tipoLote: string;
  tipoProduto: string;
  grupoProdutos: string;
  linha: string;
  tipoFabricacao: FabricationType;
  quantidade: number;
  pedidoClienteRep: string;
  pedido: string;
  dataEntrega: string;
  codCliente: string;
  lote: string;
  produto: string;
  descricao: string;
  observacoes: string;
  descricaoPintura: string;
  opcionais: string;
  opcionalDescricao: string;
  laminadoAp: string;
  revestimento: string;
  statusPlanilha: string;
  isAnticipated: boolean;
  isCancelled: boolean;
  replacesOrder: string;
  valorTotalItem: number;
  upUnitaria: number;
  upTotal: number;
  especiais: string;
  nomeEstado: string;
  uf: string;
  productLine: 'LINHA_1' | 'LINHA_2';
  isSpecial: boolean;
  pesCode: string;
  badges: string[];
  defaultSpecialStatus: SpecialStatus;
  etapaA: string;
  etapaB: string;
  etapaC: string;
  etapaD: string;
  etapaE: string;
  routingStages: RoutingStage[];
}

export const EXPECTED_HEADERS = [
  'EXERCÍCIO',
  'TIPO DE LOTE',
  'TIPO DE PRODUTO',
  'GRUPO DE PRODUTOS',
  'LINHA',
  'TIPO DE FABRICAÇÃO',
  'QUANTIDADE',
  'PEDIDO CLIENTE/REPRE',
  'PEDIDO',
  'DATA ENTREGA',
  'COD CLIENTE',
  'LOTE',
  'PRODUTO',
  'DESCRIÇÃO',
  'OBSERVAÇÕES',
  'DESCRIÇÃO PINTURA',
  'OPCIONAIS',
  'OPCIONAL DESCRIÇÃO',
  'VALOR TOTAL ITEM',
  'ISN Item Lote',
  'ISN Item Pedido',
  'UP UNITARIA',
  'UP TOTAL',
  'ESPECIAIS',
  'NOME ESTADO',
  'ETAPA A',
  'ETAPA B',
  'ETAPA C',
  'ETAPA D',
  'ETAPA E',
] as const;

function normalizeHeader(h: string): string {
  return String(h || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
}

const HEADER_ALIASES: Record<string, string[]> = {
  exercicio: ['EXERCICIO', 'ANOEXERCICIO'],
  tipoLote: ['TIPODELOTE', 'TIPOLOTE'],
  tipoProduto: ['TIPODEPRODUTO', 'TIPOPRODUTO'],
  grupoProdutos: ['GRUPODEPRODUTOS', 'GRUPOPRODUTOS', 'GRUPO'],
  linha: ['LINHA', 'LINHADEPRODUTO', 'LINHAPRODUTO', 'LINHACOMERCIAL'],
  tipoFabricacao: ['TIPODEFABRICACAO', 'TIPOFABRICACAO', 'FABRICACAO', 'TIPODEFABR', 'TIPOFABR'],
  quantidade: ['QUANTIDADE', 'QTD', 'QTDE', 'PECAS'],
  pedidoClienteRep: [
    'PEDIDOCLIENTEREPRE',
    'PEDIDOCLIENTEREP',
    'PEDIDOCLIENTEREPR',
    'PEDIDOCLIENTEREPRES',
    'PEDIDOCLIENTEREPRESENTANTE',
    'PEDIDODOCLIENTEREPRE',
    'PEDIDODOCLIENTEREP',
    'PEDIDOCLIREPRE',
    'PEDIDOCLIREP',
    'PEDCLIENTEREPRE',
    'PEDCLIENTEREP',
    'NUMPEDIDOCLIENTEREPRE',
    'NRPEDIDOCLIENTEREPRE',
    'NPEDIDOCLIENTEREPRE',
    'NUMPEDIDOCLIENTEREP',
    'NRPEDIDOCLIENTEREP',
    'NPEDIDOCLIENTEREP',
    'PEDIDOREPRECLIENTE',
    'PEDIDOREPCLIENTE',
    'PEDIDOCLIENTE',
    'CLIENTEREPRE',
    'CLIENTEREP',
    'CLIREPRE',
    'CLIREP',
    'PEDIDOREPRE',
    'PEDIDOREP',
  ],
  pedido: ['PEDIDO', 'NUMPEDIDO', 'NRPEDIDO', 'PEDIDOINTERNO', 'NPEDIDO'],
  dataEntrega: ['DATAENTREGA', 'DTENTREGA', 'DATADEENTREGA', 'DATAEXPEDICAO'],
  codCliente: ['CODCLIENTE', 'CODIGOCLIENTE'],
  lote: ['LOTE', 'CODLOTE', 'NRLOTE'],
  produto: ['PRODUTO', 'CODPRODUTO', 'SKU', 'REFERENCIA'],
  descricao: ['DESCRICAO', 'DESCRICAOPRODUTO'],
  observacoes: ['OBSERVACOES', 'OBSERVACAO', 'OBS', 'OBSERVACOESITEM', 'OBSITEM'],
  descricaoPintura: ['DESCRICAOPINTURA', 'PINTURA', 'ACABAMENTO'],
  opcionais: ['OPCIONAIS', 'OPCIONAL'],
  opcionalDescricao: [
    'OPCIONALDESCRICAO',
    'DESCRICAOOPCIONAL',
    'DESCRICAOOPCIONAIS',
    'OPCIONAISDESCRICAO',
    'OPCIONALDESC',
    'DESCOPCIONAL',
    'OPCDESCRICAO',
    'DESCRICAODOOPCIONAL',
    'DESCRICAODOSOPCIONAIS',
    'OPCIONALDESCRI',
    'OPCIONAISDESC',
  ],
  complemento: [
    'COMPLEMENTO',
    'COMPLEMENTOPRODUTO',
    'COMPLEMENTOITEM',
    'DETALHE',
    'DETALHEITEM',
  ],
  obsItem: ['OBSITEM', 'OBSERVACAOITEM', 'OBSERVACOESITEM'],
  laminadoCol: ['LAMINADOAP', 'LAMINADO', 'CODLAMINADO', 'CORLAMINADO'],
  revestimentoCol: [
    'REVESTIMENTO',
    'REVESTIMENTODESCRICAO',
    'DESCREVESTIMENTO',
    'CORREVESTIMENTO',
    'TECIDO',
    'COURVIN',
  ],
  statusPlanilha: ['STATUS', 'SITUACAO', 'STATUSPEDIDO', 'STATUSITEM', 'SITUACAOPEDIDO', 'SITUACAOITEM'],
  valorTotalItem: ['VALORTOTALITEM', 'VALORTOTAL', 'VLRTOTALITEM'],
  isnItemLote: ['ISNITEMLOTE', 'ISNLOTE'],
  isnItemPedido: ['ISNITEMPEDIDO', 'ISNPEDIDO'],
  upUnitaria: ['UPUNITARIA', 'UPUNIT', 'UPUN'],
  upTotal: ['UPTOTAL', 'TOTALUP', 'UPS'],
  especiais: ['ESPECIAIS', 'ESPECIAL', 'PRODUTOESPECIAL'],
  // Priority order for state / UF lookup: 1. NOME ESTADO -> 2. UF -> 3. ESTADO
  nomeEstado: ['NOMEESTADO', 'NOMEDOESTADO', 'ESTADONOME'],
  ufCol: ['UF', 'UFCLIENTE', 'UFENTREGA', 'SIGLAUF'],
  estadoCol: ['ESTADO', 'ESTADOCLIENTE', 'ESTADOENTREGA'],
  // Production routing stages (ETAPA A..E)
  etapaA: ['ETAPAA', 'ETAPA1', 'ROTEIROA', 'SETORA'],
  etapaB: ['ETAPAB', 'ETAPA2', 'ROTEIROB', 'SETORB'],
  etapaC: ['ETAPAC', 'ETAPA3', 'ROTEIROC', 'SETORC'],
  etapaD: ['ETAPAD', 'ETAPA4', 'ROTEIROD', 'SETORD'],
  etapaE: ['ETAPAE', 'ETAPA5', 'ROTEIROE', 'SETORE'],
};

/**
 * Normalizes the ERP "LINHA" column by stripping ONLY the leading numeric prefix before the hyphen
 * (e.g. "1 - CLASSIC" -> "CLASSIC", "41 - ENJOY COLORS" -> "ENJOY COLORS", "48 - URBAN" -> "URBAN").
 * Never guesses from description or collapses distinct line variants.
 */
export function normalizeLinhaValue(raw: unknown): string {
  const cleaned = String(raw ?? '')
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '—') return '';
  return cleaned.replace(/^\d+\s*[-–—]+\s*/, '').trim().toUpperCase();
}

function normalizeAsciiUpper(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .toUpperCase();
}

/**
 * Splits ERP "OPCIONAL DESCRIÇÃO" strings into top-level balanced parenthesized blocks
 * (e.g. "((ESTRUTURA TUBULAR ...) ...) ((LAMINADO AP ...) ...)") and/or delimited segments.
 */
function splitOptionalBlocks(raw: string): string[] {
  const text = String(raw || '')
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .trim();
  if (!text) return [];

  const blocks: string[] = [];
  let depth = 0;
  let blockStart = -1;
  let plainStart = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') {
      if (depth === 0) {
        const plain = text.slice(plainStart, i).trim();
        if (plain) {
          for (const seg of plain.split(/[;\n|]+/)) {
            const s = seg.trim();
            if (s) blocks.push(s);
          }
        }
        blockStart = i;
      }
      depth++;
    } else if (ch === ')') {
      if (depth > 0) {
        depth--;
        if (depth === 0 && blockStart !== -1) {
          blocks.push(text.slice(blockStart, i + 1).trim());
          blockStart = -1;
          plainStart = i + 1;
        }
      }
    }
  }

  const tail =
    depth > 0 && blockStart !== -1 ? text.slice(blockStart).trim() : text.slice(plainStart).trim();
  if (tail) {
    for (const seg of tail.split(/[;\n|]+/)) {
      const s = seg.trim();
      if (s) blocks.push(s);
    }
  }

  if (blocks.length === 1 && blocks[0].startsWith('(') && blocks[0].endsWith(')')) {
    const inner = blocks[0].slice(1, -1).trim();
    if (inner.includes('((')) {
      const nested = splitOptionalBlocks(inner);
      if (nested.length > 1) return nested;
    }
  }

  return blocks.length > 0 ? blocks : [text];
}

export const LAMINADO_AP_ESPECIAL_FALLBACK = 'Especial (ver Obs.)';

const LAMINATE_FILLER_TOKENS = new Set([
  'LAMINADO',
  'LAMINADO AP',
  'GENERICO',
  'STD',
  'TX',
  'MT',
  'BR',
  'FOSCO',
  'BRILHO',
  'PERTECH',
  'FORMICA',
  'FORMILINE',
  'AP',
]);

function extractPpOrLCode(normText: string): string {
  const match = normText.match(/\b(?:(PP)[\s-]*(\d{1,5}[A-Z]?)|(L)[\s-]*(\d{2,5}[A-Z]?))\b/);
  if (!match) return '';
  if (match[1] && match[2]) return `${match[1]} ${match[2]}`;
  if (match[3] && match[4]) return `${match[3]} ${match[4]}`;
  return '';
}

function extractDottedCode(normText: string): string {
  // Match ERP dotted codes like "0002.005.0356" (at least 2 dots to avoid client order numbers like "304.000786")
  const match = normText.match(/\b(\d{2,6}(?:\.\d{2,6}){2,3})\b/);
  return match ? match[1] : '';
}

function extractTextAfterLaminadoSlash(rawText: string): string {
  // Look for explicit "LAMINADO AP / ..." or "LAMINADO AP - ..." descriptor when no PP/L/dotted code exists
  const cleanRaw = String(rawText || '')
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanRaw) return '';

  const match = cleanRaw.match(/LAMINADO\s*A\.?P\.?\s*[/:\-–—]\s*(.+)$/i);
  if (!match || !match[1]) return '';

  const rawTail = match[1].trim();
  const segments = rawTail
    .split(/[/;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const seg of segments) {
    const normSeg = normalizeAsciiUpper(seg);
    if (!normSeg || normSeg.length < 2) continue;
    if (LAMINATE_FILLER_TOKENS.has(normSeg)) continue;
    // Skip dimensions like 3080X1250MM or 80X80
    if (/^\d+\s*[X×]\s*\d+(?:\s*MM|\s*CM)?$/.test(normSeg)) continue;
    // Skip PES tags or purely numeric short specs
    if (/^(?:N[º°O]?\s*)?PES\b/.test(normSeg)) continue;
    return truncateStr(seg.replace(/\s+/g, ' ').trim(), 40);
  }

  return '';
}

function extractCodeFromLaminadoBlock(block: string): string {
  let content = block.trim();
  // Unwrap single outer balanced parenthesis wrapper
  if (content.startsWith('(') && content.endsWith(')')) {
    let depth = 0;
    let wrapsEntire = true;
    for (let i = 0; i < content.length; i++) {
      if (content[i] === '(') depth++;
      else if (content[i] === ')') depth--;
      if (depth === 0 && i < content.length - 1) {
        wrapsEntire = false;
        break;
      }
    }
    if (wrapsEntire) {
      content = content.slice(1, -1).trim();
    }
  }

  // Strip leading generic descriptor parenthetical like "(LAMINADO AP GENERICO / STD / TX / 3080X1250MM)"
  const concrete = content.replace(/^\([^)]*\)\s*/, '').trim() || content;
  const normConcrete = normalizeAsciiUpper(concrete);

  // Isolate segment after "LAMINADO AP" inside the concrete assignment to avoid unrelated prefixes
  const lamRegex = /\bLAMINADO\s*A\.?P\.?\b/;
  const lamMatch = normConcrete.match(lamRegex);
  const afterLam =
    lamMatch && lamMatch.index !== undefined
      ? normConcrete.slice(lamMatch.index + lamMatch[0].length)
      : normConcrete;

  // 1. Prefer PP or L laminate reference code after "LAMINADO AP" (e.g. "PP 2151", "PP 7949", "L 147", "PP 15")
  const afterCode = extractPpOrLCode(afterLam);
  if (afterCode) return afterCode;

  // 2. Fallback: dotted ERP code immediately following or preceding "LAMINADO AP" (e.g. "0002.005.0356")
  const dottedAfter = extractDottedCode(afterLam);
  if (dottedAfter) return dottedAfter;

  const precedingDotted = normConcrete.match(
    /\b(\d{2,6}(?:\.\d{2,6}){2,3})\s*[-–—:/]?\s*LAMINADO\s*A\.?P\.?\b/,
  );
  if (precedingDotted) return precedingDotted[1];

  // 3. If no unrelated block words exist in this block, allow PP/L or dotted code anywhere in concrete
  if (!/\b(ESTRUTURA|TUBULAR)\b/.test(normConcrete)) {
    const anyPpOrL = extractPpOrLCode(normConcrete);
    if (anyPpOrL) return anyPpOrL;
    const anyDotted = extractDottedCode(normConcrete);
    if (anyDotted) return anyDotted;
  }

  // 4. Fallback: descriptive text right after "LAMINADO AP /" (e.g. "LAMINADO AP / Freijó Pertech")
  const afterSlashText = extractTextAfterLaminadoSlash(concrete);
  if (afterSlashText) return afterSlashText;

  return '';
}

function extractLaminadoFromOptionalSource(source: string, hasLamInDesc: boolean): string {
  if (!source.trim()) return '';
  const lamRegex = /\bLAMINADO\s*A\.?P\.?\b/;
  const blocks = splitOptionalBlocks(source);
  const lamBlocks = blocks.filter((b) => lamRegex.test(normalizeAsciiUpper(b)));

  const candidateBlocks =
    lamBlocks.length > 0
      ? lamBlocks
      : hasLamInDesc
        ? blocks.filter((b) => {
            const u = normalizeAsciiUpper(b);
            if (
              /\b(ESTRUTURA|TUBULAR|TECIDO|ESPUMA|COURO|CORDA|SAPATA|RODIZIO|PINTURA|VERNIZ)\b/.test(
                u,
              ) &&
              !/\bLAMINADO\b/.test(u)
            ) {
              return false;
            }
            return /\bLAMINADO\b|\bPP[\s-]*\d{1,5}\b|\bL[\s-]*\d{2,5}\b|\b\d{2,6}(?:\.\d{2,6}){2,3}\b/.test(
              u,
            );
          })
        : [];

  const codes: string[] = [];
  for (const blk of candidateBlocks) {
    const code = extractCodeFromLaminadoBlock(blk);
    if (code && !codes.includes(code)) {
      codes.push(code);
    }
  }
  return truncateStr(codes.join(' / '), 80);
}

/**
 * Extracts a compact Laminado AP reference code in strict priority order:
 * 1) "OPCIONAL DESCRIÇÃO", "OPCIONAL"/"OPCIONAIS", and extra optional/complement/obs columns
 *    ("OBS ITEM", "COMPLEMENTO", "OBSERVAÇÃO ITEM", "OBSERVAÇÕES"): isolates "LAMINADO AP"
 *    and extracts "PP 2151", "PP 7949", "L 147", "0002.005.0356", or text after "LAMINADO AP /".
 * 2) "DESCRIÇÃO": if description contains "LAMINADO AP" with a code (e.g. "LAMINADO AP / PP 7987",
 *    "LAMINADO AP / L 147", "PP 15") or descriptive text after "LAMINADO AP /", extracts it.
 * 3) If "DESCRIÇÃO" contains "LAMINADO AP" without any standard code (e.g. PES items),
 *    returns "Especial (ver Obs.)".
 */
export function extractLaminadoAp(
  descricao: unknown,
  opcionalDescricao: unknown,
  opcionais?: unknown,
  extraSources?: unknown[],
): string {
  const descStr = String(descricao ?? '');
  const optDescStr = String(opcionalDescricao ?? '');
  const optShortStr = String(opcionais ?? '');
  const extraStrs = (extraSources || [])
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  const normDesc = normalizeAsciiUpper(descStr);
  const lamRegex = /\bLAMINADO\s*A\.?P\.?\b/;
  const hasLamInDesc = lamRegex.test(normDesc);
  const hasLamInAnySource =
    hasLamInDesc ||
    lamRegex.test(normalizeAsciiUpper(optDescStr)) ||
    lamRegex.test(normalizeAsciiUpper(optShortStr)) ||
    extraStrs.some((s) => lamRegex.test(normalizeAsciiUpper(s)));

  if (!hasLamInAnySource) {
    return '';
  }

  // 1st priority: OPCIONAL DESCRIÇÃO -> OPCIONAL/OPCIONAIS -> extra optional/complement/obs columns
  const orderedSources = [optDescStr, optShortStr, ...extraStrs].filter((s) => s.trim().length > 0);
  for (const src of orderedSources) {
    const found = extractLaminadoFromOptionalSource(src, hasLamInDesc);
    if (found) return found;
  }

  // 2nd priority: DESCRIÇÃO containing "LAMINADO AP" + code (e.g. "LAMINADO AP / PP 7987", "L 147", "PP 15")
  if (hasLamInDesc) {
    const descMatch = normDesc.match(lamRegex);
    const afterLamInDesc =
      descMatch && descMatch.index !== undefined
        ? normDesc.slice(descMatch.index + descMatch[0].length)
        : normDesc;

    const codeAfterDesc = extractPpOrLCode(afterLamInDesc) || extractDottedCode(afterLamInDesc);
    if (codeAfterDesc) return truncateStr(codeAfterDesc, 80);

    const codeAnywhereInDesc = extractPpOrLCode(normDesc) || extractDottedCode(normDesc);
    if (codeAnywhereInDesc) return truncateStr(codeAnywhereInDesc, 80);

    const textAfterSlashInDesc = extractTextAfterLaminadoSlash(descStr);
    if (textAfterSlashInDesc) return truncateStr(textAfterSlashInDesc, 80);

    // 3rd priority: DESCRIÇÃO has "LAMINADO AP" but no standard code (e.g. Nº PES custom laminate)
    return LAMINADO_AP_ESPECIAL_FALLBACK;
  }

  return '';
}

function unwrapOuterBalancedParens(text: string): string {
  let content = text.trim();
  while (content.startsWith('(') && content.endsWith(')')) {
    let depth = 0;
    let wrapsEntire = true;
    for (let i = 0; i < content.length; i++) {
      if (content[i] === '(') depth++;
      else if (content[i] === ')') depth--;
      if (depth === 0 && i < content.length - 1) {
        wrapsEntire = false;
        break;
      }
    }
    if (wrapsEntire && depth === 0) {
      content = content.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return content;
}

function balanceStrayEdgeParens(text: string): string {
  let out = text.trim();
  // Remove unmatched leading "(" or trailing ")" left over from malformed ERP strings
  while (out.endsWith(')')) {
    const opens = (out.match(/\(/g) || []).length;
    const closes = (out.match(/\)/g) || []).length;
    if (closes > opens) {
      out = out.slice(0, -1).trim();
    } else {
      break;
    }
  }
  while (out.startsWith('(')) {
    const opens = (out.match(/\(/g) || []).length;
    const closes = (out.match(/\)/g) || []).length;
    if (opens > closes) {
      out = out.slice(1).trim();
    } else {
      break;
    }
  }
  return out;
}

const REVESTIMENTO_GENERIC_PREFIX_RE =
  /^\(+\s*(?:REVESTIMENTO|TECIDO|COURVIN|CORINO|CORANO|ESTOFAMENTO|ESTOFADO)[^()]*\)+\s*/i;

const REVESTIMENTO_BLOCK_RE = /\bREVEST(?:IMENTO|\.?)\b/;
const FABRIC_FALLBACK_BLOCK_RE =
  /\b(?:COURVIN|CORINO|CORANO|PEVECRON|TECID[OA]|LINHO|VELUDO|SUEDE|BOUCLE|CHENILLE|ACQUABLOCK|FACT[OA]|FACTTO|COURO|SINTETICO|VINIL|TELA|NAPA|JACQUARD|SARJA|LONA|MICROFIBRA|CAMURCA|TRAMA|POLIESTER|ALGODAO|ESTOFAMENTO|ESTOFADO|CIPATEX|KARSTEN|DONATELLI|PARANATEX|QUAKER|FIAMA|KRONOS)\b/;
const NON_UPHOLSTERY_BLOCK_RE =
  /\b(?:LAMINADO\s*A\.?P\.?|ESTRUTURA\s+TUBULAR|SAPATA|RODIZIO|COMPENSADO|MDF|VIDRO|MARMORE|GRANITO|FITA\s+DE\s+BORDA)\b/;

function stripBalancedLeadingGenericGroup(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('(')) return trimmed;
  let depth = 0;
  let endIdx = -1;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '(') depth++;
    else if (trimmed[i] === ')') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  if (endIdx === -1) return trimmed;
  const leadingGroup = trimmed.slice(0, endIdx + 1);
  const rest = trimmed.slice(endIdx + 1).trim();
  if (!rest) return trimmed;
  const normLead = normalizeAsciiUpper(leadingGroup);
  if (
    /\b(?:REVESTIMENTO|TECIDO|COURVIN|CORINO|CORANO|ESTOFAMENTO|ESTOFADO)\b/.test(normLead) &&
    (/\b(?:GENERICO|GERAL|PADRAO|STD|ASSENTO|ENCOSTO|ESTOFAMENTO|ESTOFADO)\b/.test(normLead) ||
      normLead.replace(/[^A-Z0-9]/g, '') === 'REVESTIMENTO' ||
      normLead.replace(/[^A-Z0-9]/g, '') === 'TECIDO')
  ) {
    return rest;
  }
  return trimmed;
}

function isPureGenericRevestimentoHeader(block: string): boolean {
  const unwrapped = unwrapOuterBalancedParens(block);
  const norm = normalizeAsciiUpper(unwrapped)
    .replace(/[()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return false;
  if (!/\b(?:REVESTIMENTO|TECIDO|COURVIN|CORINO|CORANO|ESTOFAMENTO|ESTOFADO)\b/.test(norm)) {
    return false;
  }
  // If it already contains a dotted ERP code (e.g. 0004.002.1011) or concrete fabric separator after generic tag, it's NOT just a header
  if (/\d{2,6}\.\d{2,6}/.test(norm)) return false;
  // Pure generic label such as "REVESTIMENTO GENERICO / GERAL", "REVESTIMENTO", "REVESTIMENTO ASSENTO / ENCOSTO"
  return /^(?:REVESTIMENTO|TECIDO|COURVIN|CORINO|CORANO|ESTOFAMENTO|ESTOFADO)(?:\s*[/\-–—:]?\s*(?:GENERICO|GERAL|PADRAO|STD|ASSENTO|ENCOSTO|INTERNO|EXTERNO|CLIENTE|PROPRIO|ESPECIAL))*$/.test(
    norm,
  );
}

function cleanRevestimentoBlock(block: string): string {
  let content = String(block || '')
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!content) return '';

  content = unwrapOuterBalancedParens(content);

  // Strip one or more leading generic parenthetical prefixes such as:
  // "(REVESTIMENTO GENERICO / GERAL)" or "((REVESTIMENTO GENERICO / GERAL))" or nested "(REVESTIMENTO GENERICO (GERAL))"
  let safety = 0;
  while (safety < 5) {
    safety++;
    const strippedBalanced = stripBalancedLeadingGenericGroup(content);
    if (strippedBalanced !== content) {
      content = strippedBalanced.trim();
      continue;
    }
    const strippedDouble = content.replace(
      /^\(\(\s*(?:REVESTIMENTO|TECIDO|COURVIN|CORINO|CORANO|ESTOFAMENTO|ESTOFADO)[^()]*\)\)\s*/i,
      '',
    );
    if (strippedDouble !== content) {
      content = strippedDouble.trim();
      continue;
    }
    const strippedSingle = content.replace(REVESTIMENTO_GENERIC_PREFIX_RE, '');
    if (strippedSingle !== content) {
      content = strippedSingle.trim();
      continue;
    }
    break;
  }

  // Also strip plain leading "REVESTIMENTO GENERICO / GERAL - " if present without parentheses
  content = content
    .replace(
      /^(?:REVESTIMENTO|TECIDO)\s+GEN[EÉ]RICO(?:\s*[/\-–—:]\s*GERAL)?\s*[:\-–—/]?\s*/i,
      '',
    )
    .replace(/^REVESTIMENTO\s*[:\-–—]\s*/i, '')
    .trim();

  content = balanceStrayEdgeParens(content);
  content = unwrapOuterBalancedParens(content);
  content = content.replace(/^[-–—:/]+\s*/, '').replace(/\s+/g, ' ').trim();

  // Reject pure generic placeholder with no actual fabric/code info
  const normOut = normalizeAsciiUpper(content);
  if (
    !normOut ||
    normOut === 'GENERICO' ||
    normOut === 'GERAL' ||
    normOut === 'REVESTIMENTO' ||
    normOut === 'REVESTIMENTO GENERICO / GERAL' ||
    normOut === 'REVESTIMENTO GENERICO'
  ) {
    return '';
  }

  return truncateStr(content, 240);
}

function mergeGenericHeaderBlocks(blocks: string[]): string[] {
  const merged: string[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const cur = blocks[i];
    if (
      isPureGenericRevestimentoHeader(cur) &&
      i + 1 < blocks.length &&
      !NON_UPHOLSTERY_BLOCK_RE.test(normalizeAsciiUpper(blocks[i + 1]))
    ) {
      merged.push(`${cur} ${blocks[i + 1]}`);
      i++;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function extractRevestimentoFromSource(source: string): string {
  const trimmed = String(source || '').trim();
  if (!trimmed) return '';

  // Re-join adjacent generic header + value blocks (e.g. "((REVESTIMENTO GENERICO / GERAL)) 0004.002.1011 - COURVIN ...")
  const rawBlocks = splitOptionalBlocks(trimmed);
  const blocks = mergeGenericHeaderBlocks(rawBlocks);

  const explicitRevBlocks = blocks.filter((b) => REVESTIMENTO_BLOCK_RE.test(normalizeAsciiUpper(b)));
  const cleanedExplicit: string[] = [];
  for (const blk of explicitRevBlocks) {
    const val = cleanRevestimentoBlock(blk);
    if (val && !cleanedExplicit.some((c) => c.toUpperCase() === val.toUpperCase())) {
      cleanedExplicit.push(val);
    }
  }
  if (cleanedExplicit.length > 0) {
    return truncateStr(cleanedExplicit.join(' | '), 240);
  }

  // Fallback: fabric/upholstery keyword blocks (e.g., COURVIN, CORINO, TECIDO, LINHO, VELUDO, COURO, etc.)
  const fabricBlocks = blocks.filter((b) => {
    const u = normalizeAsciiUpper(b);
    const hasFabric = FABRIC_FALLBACK_BLOCK_RE.test(u);
    if (!hasFabric) return false;
    if (NON_UPHOLSTERY_BLOCK_RE.test(u) && !REVESTIMENTO_BLOCK_RE.test(u)) {
      return false;
    }
    return true;
  });

  const cleanedFabric: string[] = [];
  for (const blk of fabricBlocks) {
    const val = cleanRevestimentoBlock(blk);
    if (val && !cleanedFabric.some((c) => c.toUpperCase() === val.toUpperCase())) {
      cleanedFabric.push(val);
    }
  }
  if (cleanedFabric.length > 0) {
    return truncateStr(cleanedFabric.join(' | '), 240);
  }

  // Last-resort whole-string fallback when REVESTIMENTO appears in malformed/unbalanced ERP strings
  if (REVESTIMENTO_BLOCK_RE.test(normalizeAsciiUpper(trimmed))) {
    const whole = cleanRevestimentoBlock(trimmed);
    if (whole) return whole;
  }

  return '';
}

/**
 * Extracts and cleans upholstery Revestimento from column T ("OPCIONAL DESCRIÇÃO") and secondary
 * optional/revestimento columns, stripping redundant ERP prefixes like
 * "((REVESTIMENTO GENERICO / GERAL))".
 * Example:
 *   "((REVESTIMENTO GENERICO / GERAL) 0004.002.1011 - COURVIN PEVECRON AUTO NEW RIVERA TAUPE / 0101732719)"
 * -> "0004.002.1011 - COURVIN PEVECRON AUTO NEW RIVERA TAUPE / 0101732719"
 */
export function extractRevestimento(
  descricao: unknown,
  opcionalDescricao: unknown,
  opcionais?: unknown,
  extraSources?: unknown[],
): string {
  const optDescStr = String(opcionalDescricao ?? '');
  const optShortStr = String(opcionais ?? '');
  const extraStrs = (extraSources || [])
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);

  // 1st priority: Column T "OPCIONAL DESCRIÇÃO", then OPCIONAIS, then dedicated/extra columns
  const orderedSources = [optDescStr, optShortStr, ...extraStrs].filter((s) => s.trim().length > 0);
  for (const src of orderedSources) {
    const found = extractRevestimentoFromSource(src);
    if (found) return found;
  }

  // 2nd priority: explicit "REVESTIMENTO" marker inside DESCRIÇÃO if present
  const descStr = String(descricao ?? '');
  if (REVESTIMENTO_BLOCK_RE.test(normalizeAsciiUpper(descStr))) {
    const found = extractRevestimentoFromSource(descStr);
    if (found) return found;
  }

  return '';
}

/**
 * Resolves the clean Revestimento for an existing Firestore BatchItem:
 * uses saved `item.revestimento` (cleaned if raw ERP prefixes were ever stored),
 * or extracts automatically on-the-fly from `item.opcionalDescricao`, `item.opcionais`,
 * `item.descricao`, and `item.observacoes` so existing Firestore records populate immediately.
 */
export function resolveItemRevestimento(
  item: Pick<BatchItem, 'descricao' | 'opcionais' | 'observacoes'> & {
    revestimento?: string;
    opcionalDescricao?: string;
  },
): string {
  const rawSaved = String(item.revestimento ?? '').trim();
  if (rawSaved) {
    // If raw ERP prefix was ever persisted, clean it transparently
    if (rawSaved.startsWith('(') || /\bREVESTIMENTO\s+GEN[EÉ]RICO\b/i.test(rawSaved)) {
      const cleaned = cleanRevestimentoBlock(rawSaved);
      if (cleaned) return cleaned;
    }
    return rawSaved;
  }

  const rawMap = item as unknown as Record<string, unknown>;
  const rawOptDesc =
    item.opcionalDescricao ??
    rawMap['opcional_descricao'] ??
    rawMap['OPCIONAL DESCRIÇÃO'] ??
    rawMap['OPCIONAL DESCRICAO'] ??
    '';

  return extractRevestimento(item.descricao, rawOptDesc, item.opcionais, [item.observacoes]);
}

/**
 * Resolves Laminado AP for an existing Firestore BatchItem including `opcionalDescricao`.
 */
export function resolveItemLaminadoAp(
  item: Pick<BatchItem, 'descricao' | 'opcionais' | 'observacoes'> & {
    laminadoAp?: string;
    opcionalDescricao?: string;
  },
): string {
  if (item.laminadoAp) return item.laminadoAp;
  const rawMap = item as unknown as Record<string, unknown>;
  const rawOptDesc =
    item.opcionalDescricao ??
    rawMap['opcional_descricao'] ??
    rawMap['OPCIONAL DESCRIÇÃO'] ??
    rawMap['OPCIONAL DESCRICAO'] ??
    '';
  return extractLaminadoAp(item.descricao, rawOptDesc, item.opcionais, [item.observacoes]);
}

/**
 * Returns optional text safe for compact tables/PDFs: suppresses raw verbose ERP optional dumps
 * (such as "((LAMINADO AP GENERICO ...))" or "((REVESTIMENTO GENERICO / GERAL) ...)")
 * when clean Laminado AP or Revestimento values are already extracted.
 */
export function cleanOptionalDisplay(
  opcionais: string,
  laminadoAp?: string,
  revestimento?: string,
): string {
  const raw = String(opcionais || '').trim();
  if (!raw) return '';
  const norm = normalizeAsciiUpper(raw);
  if (
    (laminadoAp || revestimento) &&
    (raw.startsWith('((') ||
      /\bLAMINADO\s*A\.?P\.?\s*GENERICO\b/i.test(norm) ||
      /\bREVESTIMENTO\s+GENERICO\b/i.test(norm) ||
      (raw.includes('((') && raw.includes('))')))
  ) {
    return '';
  }
  return raw;
}

function parseBrazilianNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const str = String(raw || '').trim();
  if (!str) return 0;
  // Remove currency symbols and spaces
  const cleaned = str.replace(/[R$\s]/g, '');
  // If both "." and "," exist and "," comes after ".", Brazilian format "1.234,56"
  if (cleaned.includes(',') && cleaned.includes('.')) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      const num = Number(cleaned.replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(num) ? num : 0;
    }
    const num = Number(cleaned.replace(/,/g, ''));
    return Number.isFinite(num) ? num : 0;
  }
  if (cleaned.includes(',')) {
    const num = Number(cleaned.replace(',', '.'));
    return Number.isFinite(num) ? num : 0;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function buildValidatedISO(yearNum: number, monthNum: number, dayNum: number): string {
  if (
    !Number.isInteger(yearNum) ||
    !Number.isInteger(monthNum) ||
    !Number.isInteger(dayNum) ||
    yearNum < 2000 ||
    yearNum > 2100 ||
    monthNum < 1 ||
    monthNum > 12 ||
    dayNum < 1 ||
    dayNum > 31
  ) {
    return '';
  }
  return `${String(yearNum).padStart(4, '0')}-${String(monthNum).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
}

function parseExcelDate(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';

  // Pure Excel serial number (no timezone offset drift)
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 25000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return buildValidatedISO(parsed.y, parsed.m, parsed.d);
    }
  }

  // Fallback if Date object is passed (prefer UTC components if anchored to UTC midnight)
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    if (raw.getUTCHours() === 0 && raw.getUTCMinutes() === 0 && raw.getUTCSeconds() === 0) {
      return buildValidatedISO(raw.getUTCFullYear(), raw.getUTCMonth() + 1, raw.getUTCDate());
    }
    return formatISODate(raw);
  }

  const str = String(raw)
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .trim();
  if (!str) return '';

  // Numeric Excel serial passed as string (e.g. "46462" or "46462.5")
  if (/^\d{5}(?:[.,]\d+)?$/.test(str)) {
    const serial = Number(str.replace(',', '.'));
    if (serial > 25000 && serial < 80000) {
      const parsed = XLSX.SSF.parse_date_code(serial);
      if (parsed && parsed.y && parsed.d && parsed.m) {
        return buildValidatedISO(parsed.y, parsed.m, parsed.d);
      }
    }
  }

  // ISO format YYYY-MM-DD (or YYYY/MM/DD)
  const iso = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (iso) {
    return buildValidatedISO(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  // Brazilian format DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY (never invert day & month!)
  const br = str.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})/);
  if (br) {
    const dayNum = Number(br[1]);
    const monthNum = Number(br[2]);
    let yearNum = Number(br[3]);
    if (br[3].length === 2) {
      yearNum += 2000;
    }
    return buildValidatedISO(yearNum, monthNum, dayNum);
  }

  return '';
}

export async function parseGeneralScheduleFile(file: File): Promise<{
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
}> {
  const buffer = await file.arrayBuffer();
  // cellDates: false ensures Excel serial dates are decoded cleanly via XLSX.SSF.parse_date_code
  // without UTC/local timezone shifts, and Brazilian DD/MM/YYYY strings are never inverted.
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  if (workbook.SheetNames.length === 0) {
    throw new Error('Planilha vazia: nenhuma aba encontrada.');
  }

  const allAliasSet = new Set(Object.values(HEADER_ALIASES).flat());

  // Pick the best sheet and header row (supports title/filter rows above the actual header)
  let bestSheetName = workbook.SheetNames[0];
  let bestMatrix: unknown[][] = [];
  let headerRowIdx = 0;
  let bestScore = -1;

  for (const sheetName of workbook.SheetNames) {
    const candidateSheet = workbook.Sheets[sheetName];
    const candidateMatrix = XLSX.utils.sheet_to_json<unknown[]>(candidateSheet, {
      header: 1,
      defval: '',
      raw: true,
    });
    for (let r = 0; r < Math.min(25, candidateMatrix.length); r++) {
      const rowCells = candidateMatrix[r];
      if (!Array.isArray(rowCells)) continue;
      let score = 0;
      for (const cell of rowCells) {
        const norm = normalizeHeader(String(cell ?? ''));
        if (norm && allAliasSet.has(norm)) score++;
      }
      if (score > bestScore) {
        bestScore = score;
        bestSheetName = sheetName;
        bestMatrix = candidateMatrix;
        headerRowIdx = r;
      }
    }
    if (bestScore >= 5) break;
  }

  const sheet = workbook.Sheets[bestSheetName];
  const matrix = bestMatrix;
  if (matrix.length === 0) {
    throw new Error('A planilha não contém registros.');
  }

  // Also read formatted display strings (raw: false) so codes like "304.000780" or "171.000.411"
  // keep their exact Excel formatting without numeric truncation.
  const formattedMatrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: false,
  });

  const rawHeaderRow = (matrix[headerRowIdx] || []).map((c) => String(c ?? '').trim());
  const dataRows = matrix.slice(headerRowIdx + 1);
  const formattedDataRows = formattedMatrix.slice(headerRowIdx + 1);

  if (dataRows.length === 0) {
    throw new Error('A planilha não contém registros abaixo do cabeçalho.');
  }

  // Build column index map respecting alias priority order
  const colIndexMap = new Map<string, number>();
  const detectedColumns: string[] = [];

  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    for (const alias of aliases) {
      const foundIdx = rawHeaderRow.findIndex((h) => normalizeHeader(h) === alias);
      if (foundIdx !== -1) {
        colIndexMap.set(field, foundIdx);
        detectedColumns.push(rawHeaderRow[foundIdx]);
        break;
      }
    }
  }

  // Fallback fuzzy detection for "PEDIDO CLIENTE/REPRE" variations (e.g. "PED. CLIENTE / REPRE.")
  // Strictly exclude columns already matched to internal PEDIDO, COD CLIENTE, or ISN fields.
  if (!colIndexMap.has('pedidoClienteRep')) {
    const excludedCols = new Set<number>();
    for (const f of ['pedido', 'codCliente', 'isnItemPedido', 'isnItemLote']) {
      const idx = colIndexMap.get(f);
      if (idx !== undefined) excludedCols.add(idx);
    }
    const fuzzyIdx = rawHeaderRow.findIndex((h, i) => {
      if (excludedCols.has(i)) return false;
      const norm = normalizeHeader(h);
      if (!norm) return false;
      return (
        (norm.includes('PED') && (norm.includes('CLI') || norm.includes('REP'))) ||
        (norm.includes('CLI') && norm.includes('REP'))
      );
    });
    if (fuzzyIdx !== -1) {
      colIndexMap.set('pedidoClienteRep', fuzzyIdx);
      detectedColumns.push(rawHeaderRow[fuzzyIdx]);
    }
  }

  // Fallback fuzzy detection for Column T ("OPCIONAL DESCRIÇÃO") regardless of accents, spacing, or punctuation
  if (!colIndexMap.has('opcionalDescricao')) {
    const fuzzyOptDescIdx = rawHeaderRow.findIndex((h, i) => {
      if (i === colIndexMap.get('descricao') || i === colIndexMap.get('descricaoPintura')) {
        return false;
      }
      const norm = normalizeHeader(h);
      if (!norm) return false;
      return (
        (norm.includes('OPC') && norm.includes('DESC')) ||
        (norm.includes('OPCIONAL') && i !== colIndexMap.get('opcionais'))
      );
    });
    if (fuzzyOptDescIdx !== -1) {
      colIndexMap.set('opcionalDescricao', fuzzyOptDescIdx);
      detectedColumns.push(rawHeaderRow[fuzzyOptDescIdx]);
    } else {
      // Explicit Excel Column T (0-based index 19) fallback when header is blank/custom or contains optional/revestimento data
      const EXCEL_COL_T_INDEX = 19;
      const mappedCoreValues = new Set<number>();
      for (const [k, v] of colIndexMap.entries()) {
        if (k !== 'opcionalDescricao') mappedCoreValues.add(v);
      }
      const hasColTData = dataRows.slice(0, 60).some((r) => {
        if (!Array.isArray(r) || r.length <= EXCEL_COL_T_INDEX) return false;
        const cellNorm = normalizeAsciiUpper(String(r[EXCEL_COL_T_INDEX] ?? ''));
        return (
          cellNorm.includes('((') ||
          REVESTIMENTO_BLOCK_RE.test(cellNorm) ||
          FABRIC_FALLBACK_BLOCK_RE.test(cellNorm) ||
          /\bLAMINADO\s*A\.?P\.?\b/.test(cellNorm)
        );
      });
      if (
        (hasColTData && !mappedCoreValues.has(EXCEL_COL_T_INDEX)) ||
        (rawHeaderRow.length > EXCEL_COL_T_INDEX &&
          !mappedCoreValues.has(EXCEL_COL_T_INDEX) &&
          normalizeHeader(rawHeaderRow[EXCEL_COL_T_INDEX]).includes('OPC'))
      ) {
        colIndexMap.set('opcionalDescricao', EXCEL_COL_T_INDEX);
        detectedColumns.push(rawHeaderRow[EXCEL_COL_T_INDEX] || 'Coluna T (OPCIONAL DESCRIÇÃO)');
      }
    }
  }

  // Also collect ALL secondary optional / obs / complement / laminado / revestimento columns present in the sheet
  // so none are missed even when the sheet has multiple columns (e.g. "OPCIONAL DESCRIÇÃO" + "OPCIONAL" + "OBS ITEM" + "COMPLEMENTO").
  const extraLaminateColIndices: number[] = [];
  const primaryOptDescIdx = colIndexMap.get('opcionalDescricao');
  const primaryOpcIdx = colIndexMap.get('opcionais');
  const primaryDescIdx = colIndexMap.get('descricao');
  rawHeaderRow.forEach((h, i) => {
    if (i === primaryOptDescIdx || i === primaryOpcIdx || i === primaryDescIdx) return;
    const norm = normalizeHeader(h);
    if (!norm) return;
    if (
      norm.includes('LAMINADO') ||
      norm.includes('REVESTIMENTO') ||
      norm.includes('TECIDO') ||
      norm.includes('COURVIN') ||
      norm.includes('OPCIONAL') ||
      norm.includes('OPCIONAIS') ||
      norm.includes('COMPLEMENTO') ||
      norm.includes('OBSITEM') ||
      norm.includes('OBSERVACAO') ||
      norm.includes('OBSERVACOES') ||
      norm === 'OBS'
    ) {
      extraLaminateColIndices.push(i);
    }
  });

  const getCellTextByIdx = (rowIdx: number, rawRow: unknown[], colIdx: number): string => {
    const fmtRow = formattedDataRows[rowIdx];
    const fmtCell = Array.isArray(fmtRow) ? fmtRow[colIdx] : undefined;
    if (fmtCell !== undefined && fmtCell !== null && String(fmtCell).trim() !== '') {
      return String(fmtCell).trim();
    }
    const rawCell = rawRow[colIdx];
    return rawCell !== undefined && rawCell !== null ? String(rawCell).trim() : '';
  };

  const mappedColumns = {
    pedidoClienteRepHeader:
      colIndexMap.has('pedidoClienteRep') ? rawHeaderRow[colIndexMap.get('pedidoClienteRep')!] : '',
    pedidoHeader: colIndexMap.has('pedido') ? rawHeaderRow[colIndexMap.get('pedido')!] : '',
    ufHeader:
      colIndexMap.has('nomeEstado')
        ? rawHeaderRow[colIndexMap.get('nomeEstado')!]
        : colIndexMap.has('ufCol')
          ? rawHeaderRow[colIndexMap.get('ufCol')!]
          : colIndexMap.has('estadoCol')
            ? rawHeaderRow[colIndexMap.get('estadoCol')!]
            : '',
    linhaHeader: colIndexMap.has('linha') ? rawHeaderRow[colIndexMap.get('linha')!] : '',
    opcionalDescricaoHeader: colIndexMap.has('opcionalDescricao')
      ? rawHeaderRow[colIndexMap.get('opcionalDescricao')!] || 'Coluna T (OPCIONAL DESCRIÇÃO)'
      : colIndexMap.has('revestimentoCol')
        ? rawHeaderRow[colIndexMap.get('revestimentoCol')!]
        : colIndexMap.has('laminadoCol')
          ? rawHeaderRow[colIndexMap.get('laminadoCol')!]
          : colIndexMap.has('complemento')
            ? rawHeaderRow[colIndexMap.get('complemento')!]
            : '',
  };

  const missingKeyColumns: string[] = [];
  if (!colIndexMap.has('isnItemLote')) missingKeyColumns.push('ISN Item Lote');
  if (!colIndexMap.has('lote')) missingKeyColumns.push('LOTE');

  const getVal = (row: unknown[], field: string): unknown => {
    const colIdx = colIndexMap.get(field);
    return colIdx !== undefined ? row[colIdx] ?? '' : '';
  };

  const getTextVal = (rowIdx: number, rawRow: unknown[], field: string): string => {
    const colIdx = colIndexMap.get(field);
    if (colIdx === undefined) return '';
    const fmtRow = formattedDataRows[rowIdx];
    const fmtCell = Array.isArray(fmtRow) ? fmtRow[colIdx] : undefined;
    if (fmtCell !== undefined && fmtCell !== null && String(fmtCell).trim() !== '') {
      return String(fmtCell).trim();
    }
    const rawCell = rawRow[colIdx];
    return rawCell !== undefined && rawCell !== null ? String(rawCell).trim() : '';
  };

  const rows: ParsedSpreadsheetRow[] = [];
  let skippedRows = 0;

  dataRows.forEach((rawRow, idx) => {
    if (!Array.isArray(rawRow)) {
      skippedRows++;
      return;
    }

    const isnItemLote = truncateStr(getTextVal(idx, rawRow, 'isnItemLote'), 64);
    const lote = truncateStr(getTextVal(idx, rawRow, 'lote'), 32);

    if (!isnItemLote || !lote) {
      skippedRows++;
      return;
    }

    const grupoProdutos = truncateStr(getTextVal(idx, rawRow, 'grupoProdutos'), 100);
    const linha = truncateStr(normalizeLinhaValue(getTextVal(idx, rawRow, 'linha')), 100);
    const tipoProduto = truncateStr(getTextVal(idx, rawRow, 'tipoProduto'), 80);
    const tipoLote = truncateStr(getVal(rawRow, 'tipoLote'), 80);
    const produto = truncateStr(getVal(rawRow, 'produto'), 80);
    const descricao = truncateStr(getVal(rawRow, 'descricao'), 300);
    const observacoes = truncateStr(getVal(rawRow, 'observacoes'), 1000);
    const especiais = truncateStr(getVal(rawRow, 'especiais'), 120);
    const tipoFabricacao = normalizeFabricationType(getVal(rawRow, 'tipoFabricacao'));
    const quantidade = Math.max(0, Math.min(1000000, parseBrazilianNumber(getVal(rawRow, 'quantidade'))));
    const upUnitaria = Math.max(0, Math.min(100000, parseBrazilianNumber(getVal(rawRow, 'upUnitaria'))));
    const parsedUpTotal = parseBrazilianNumber(getVal(rawRow, 'upTotal'));
    const upTotal = Math.max(
      0,
      Math.min(1000000, parsedUpTotal > 0 ? parsedUpTotal : Math.round(upUnitaria * quantidade * 100) / 100),
    );
    const valorTotalItem = Math.max(
      0,
      Math.min(100000000, parseBrazilianNumber(getVal(rawRow, 'valorTotalItem'))),
    );

    // Priority lookup for State / UF: 1) NOME ESTADO -> 2) UF -> 3) ESTADO
    const rawNomeEstado = truncateStr(getVal(rawRow, 'nomeEstado'), 64);
    const rawUfCol = truncateStr(getVal(rawRow, 'ufCol'), 64);
    const rawEstadoCol = truncateStr(getVal(rawRow, 'estadoCol'), 64);

    const stateCandidates = [rawNomeEstado, rawUfCol, rawEstadoCol].filter(Boolean);
    let uf = '';
    let nomeEstado = stateCandidates[0] || '';
    for (const candidate of stateCandidates) {
      const resolved = normalizeUF(candidate);
      if (resolved) {
        uf = resolved;
        nomeEstado = candidate;
        break;
      }
    }

    const statusPlanilha = truncateStr(getTextVal(idx, rawRow, 'statusPlanilha'), 80);

    const productLine = detectProductLine(
      `${linha} ${grupoProdutos}`.trim(),
      tipoProduto,
      descricao,
      produto,
      tipoLote,
    );
    const {
      pesCode,
      badges,
      isSpecial,
      isAnticipated,
      isCancelled,
      replacesOrder,
    } = extractObservationsMetadata(
      observacoes,
      especiais,
      tipoFabricacao,
      statusPlanilha,
    );

    const defaultSpecialStatus: SpecialStatus = !isSpecial
      ? 'nao_aplicavel'
      : pesCode
        ? 'aguardando_projeto'
        : tipoFabricacao === 'TERCEIRIZADA'
          ? 'em_terceiros'
          : 'aguardando_compra';

    const etapaA = truncateStr(getVal(rawRow, 'etapaA'), 120);
    const etapaB = truncateStr(getVal(rawRow, 'etapaB'), 120);
    const etapaC = truncateStr(getVal(rawRow, 'etapaC'), 120);
    const etapaD = truncateStr(getVal(rawRow, 'etapaD'), 120);
    const etapaE = truncateStr(getVal(rawRow, 'etapaE'), 120);
    const routingStages = parseRoutingStages(etapaA, etapaB, etapaC, etapaD, etapaE);

    rows.push({
      rowIndex: headerRowIdx + idx + 2,
      docId: sanitizeDocId(isnItemLote),
      isnItemLote,
      isnItemPedido: truncateStr(getTextVal(idx, rawRow, 'isnItemPedido'), 64),
      exercicio: truncateStr(getTextVal(idx, rawRow, 'exercicio'), 16),
      tipoLote,
      tipoProduto,
      grupoProdutos,
      linha,
      tipoFabricacao,
      quantidade,
      pedidoClienteRep: truncateStr(getTextVal(idx, rawRow, 'pedidoClienteRep'), 120),
      pedido: truncateStr(getTextVal(idx, rawRow, 'pedido'), 64),
      dataEntrega: parseExcelDate(getVal(rawRow, 'dataEntrega')),
      codCliente: truncateStr(getTextVal(idx, rawRow, 'codCliente'), 64),
      lote,
      produto: truncateStr(getTextVal(idx, rawRow, 'produto'), 80),
      descricao,
      observacoes,
      descricaoPintura: truncateStr(getVal(rawRow, 'descricaoPintura'), 200),
      opcionais: truncateStr(getVal(rawRow, 'opcionais'), 300),
      opcionalDescricao: truncateStr(
        getTextVal(idx, rawRow, 'opcionalDescricao') || getVal(rawRow, 'opcionalDescricao'),
        600,
      ),
      laminadoAp: extractLaminadoAp(
        descricao,
        getTextVal(idx, rawRow, 'opcionalDescricao') || getVal(rawRow, 'opcionalDescricao'),
        getTextVal(idx, rawRow, 'opcionais') || getVal(rawRow, 'opcionais'),
        [
          getTextVal(idx, rawRow, 'laminadoCol'),
          getTextVal(idx, rawRow, 'complemento'),
          getTextVal(idx, rawRow, 'obsItem'),
          observacoes,
          ...extraLaminateColIndices.map((ci) => getCellTextByIdx(idx, rawRow, ci)),
        ],
      ),
      revestimento: extractRevestimento(
        descricao,
        getTextVal(idx, rawRow, 'opcionalDescricao') || getVal(rawRow, 'opcionalDescricao'),
        getTextVal(idx, rawRow, 'opcionais') || getVal(rawRow, 'opcionais'),
        [
          getTextVal(idx, rawRow, 'revestimentoCol'),
          getTextVal(idx, rawRow, 'complemento'),
          getTextVal(idx, rawRow, 'obsItem'),
          ...extraLaminateColIndices.map((ci) => getCellTextByIdx(idx, rawRow, ci)),
        ],
      ),
      statusPlanilha,
      isAnticipated,
      isCancelled,
      replacesOrder,
      valorTotalItem,
      upUnitaria,
      upTotal,
      especiais,
      nomeEstado,
      uf,
      productLine,
      isSpecial,
      pesCode,
      badges,
      defaultSpecialStatus,
      etapaA,
      etapaB,
      etapaC,
      etapaD,
      etapaE,
      routingStages,
    });
  });

  return {
    rows,
    skippedRows,
    detectedColumns,
    missingKeyColumns,
    mappedColumns,
  };
}

export function downloadSampleScheduleWorkbook(): void {
  const sampleRows = [
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'CADEIRA',
      'GRUPO DE PRODUTOS': 'CADEIRA',
      'LINHA': '1 - CLASSIC',
      'TIPO DE FABRICAÇÃO': 'PROD PROPRIA',
      'QUANTIDADE': 120,
      'PEDIDO CLIENTE/REPRE': '304.000786',
      'PEDIDO': '2026/0176',
      'DATA ENTREGA': '2027-03-16',
      'COD CLIENTE': 'CLI-4012',
      'LOTE': '27/0001',
      'PRODUTO': 'CL-401',
      'DESCRIÇÃO': 'Cadeira Classic Madeira Maciça Estofada',
      'OBSERVAÇÕES': 'CAIXA DE PAPELÃO reforçada para transporte',
      'DESCRIÇÃO PINTURA': 'Verniz Nogueira Fosco',
      'OPCIONAIS': 'Sapata feltro alta densidade',
      'OPCIONAL DESCRIÇÃO':
        '((REVESTIMENTO GENERICO / GERAL) 0004.002.1011 - COURVIN PEVECRON AUTO NEW RIVERA TAUPE / 0101732719)',
      'VALOR TOTAL ITEM': 74400,
      'ISN Item Lote': 'ISN270001001',
      'ISN Item Pedido': 'PED8841001',
      'UP UNITARIA': 1.45,
      'UP TOTAL': 174,
      'ESPECIAIS': 'NAO',
      'NOME ESTADO': 'SP',
      'ETAPA A': 'caixa marcenaria',
      'ETAPA B': 'pinturA',
      'ETAPA C': 'tapeçaria',
      'ETAPA D': 'EXPEDIÇÃO',
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'SOFA MODULAR',
      'GRUPO DE PRODUTOS': 'SOFA',
      'LINHA': '6 - ZEALL',
      'TIPO DE FABRICAÇÃO': 'TERC PARCIAL',
      'QUANTIDADE': 24,
      'PEDIDO CLIENTE/REPRE': '171.000.411',
      'PEDIDO': '2026/0182',
      'DATA ENTREGA': '2027-03-24',
      'COD CLIENTE': 'CLI-5120',
      'LOTE': '27/0001',
      'PRODUTO': 'ZL-902',
      'DESCRIÇÃO': 'Módulo Zeall 2 Lugares Base Aço Carbono',
      'OBSERVAÇÕES': 'Nº PES 4512 - Altura especial 46cm / ENTREGA TURBO',
      'DESCRIÇÃO PINTURA': 'Preto Microtextura',
      'OPCIONAIS': 'Tecido Acquablock cliente',
      'VALOR TOTAL ITEM': 69600,
      'ISN Item Lote': 'ISN270001002',
      'ISN Item Pedido': 'PED8841501',
      'UP UNITARIA': 4.8,
      'UP TOTAL': 115.2,
      'ESPECIAIS': 'PRODUTO ESPECIAL',
      'NOME ESTADO': 'AM',
      'ETAPA A': 'marcenaria + base montagem',
      'ETAPA B': 'tapeçaria',
      'ETAPA C': 'montagem final',
      'ETAPA D': 'EXPEDIÇÃO',
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'BANQUETA',
      'GRUPO DE PRODUTOS': 'BANQUETA',
      'LINHA': '2 - TRENDS',
      'TIPO DE FABRICAÇÃO': 'PROD PROPRIA',
      'QUANTIDADE': 180,
      'PEDIDO CLIENTE/REPRE': '208.001240',
      'PEDIDO': '2026/0195',
      'DATA ENTREGA': '2027-03-23',
      'COD CLIENTE': 'CLI-1190',
      'LOTE': '27/0011',
      'PRODUTO': 'TR-205',
      'DESCRIÇÃO': 'Banqueta Trends Encosto Curvo',
      'OBSERVAÇÕES': 'SUBSTITUI O PEDIDO 88102',
      'DESCRIÇÃO PINTURA': 'Carvalho Natural',
      'OPCIONAIS': 'Apoio pés inox escovado',
      'VALOR TOTAL ITEM': 102600,
      'ISN Item Lote': 'ISN270011001',
      'ISN Item Pedido': 'PED8843201',
      'UP UNITARIA': 1.25,
      'UP TOTAL': 225,
      'ESPECIAIS': 'NAO',
      'NOME ESTADO': 'PR',
      'ETAPA A': 'marcenaria',
      'ETAPA B': 'montagem',
      'ETAPA C': 'pintura',
      'ETAPA D': 'EXPEDIÇÃO',
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'POLTRONA',
      'GRUPO DE PRODUTOS': 'POLTRONA',
      'LINHA': 'ENJOY',
      'TIPO DE FABRICAÇÃO': 'TERC TOTAL',
      'QUANTIDADE': 45,
      'PEDIDO CLIENTE/REPRE': '412.000519',
      'PEDIDO': '2026/0201',
      'DATA ENTREGA': '2027-03-31',
      'COD CLIENTE': 'CLI-7741',
      'LOTE': '27/0011',
      'PRODUTO': 'EN-710',
      'DESCRIÇÃO': 'Poltrona Enjoy Corda Náutica',
      'OBSERVAÇÕES': 'Nº PES 4589 - Pendência cadastro de tecido externo',
      'DESCRIÇÃO PINTURA': 'Champagne Epóxi',
      'OPCIONAIS': 'Almofada solta impermeável',
      'VALOR TOTAL ITEM': 85500,
      'ISN Item Lote': 'ISN270011002',
      'ISN Item Pedido': 'PED8845001',
      'UP UNITARIA': 3.6,
      'UP TOTAL': 162,
      'ESPECIAIS': 'PRODUTO ESPECIAL',
      'NOME ESTADO': 'PA',
      'ETAPA A': 'almoxarifado',
      'ETAPA B': 'tapeçaria',
      'ETAPA C': 'EXPEDIÇÃO',
      'ETAPA D': '',
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'MESA',
      'GRUPO DE PRODUTOS': 'MESA',
      'LINHA': "4 - L'AVENIR",
      'TIPO DE FABRICAÇÃO': 'PROD PROPRIA',
      'QUANTIDADE': 95,
      'PEDIDO CLIENTE/REPRE': '119.000833',
      'PEDIDO': '2026/0214',
      'DATA ENTREGA': '2027-03-30',
      'COD CLIENTE': 'CLI-3309',
      'LOTE': '27/0021',
      'PRODUTO': 'LA-610',
      'DESCRIÇÃO': "Mesa L'Avenir Tampo Laminado AP 80x80",
      'OBSERVAÇÕES': 'ENTREGA TURBO - Inauguração loja',
      'DESCRIÇÃO PINTURA': 'Imbuia Mel',
      'OPCIONAIS': 'Base niveladora',
      'OPCIONAL DESCRIÇÃO':
        '((LAMINADO AP GENERICO / STD / TX / 3080X1250MM) 0002.005.0356 - LAMINADO AP / PERTECH / PP 2151 / LIGTH WOOD / STD / TX)',
      'VALOR TOTAL ITEM': 64600,
      'ISN Item Lote': 'ISN270021001',
      'ISN Item Pedido': 'PED8851001',
      'UP UNITARIA': 2.1,
      'UP TOTAL': 199.5,
      'ESPECIAIS': 'NAO',
      'NOME ESTADO': 'MG',
      'ETAPA A': 'tampo + base montagem',
      'ETAPA B': 'pintura',
      'ETAPA C': 'EXPEDIÇÃO',
      'ETAPA D': '',
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'CADEIRA',
      'GRUPO DE PRODUTOS': 'CADEIRA',
      'LINHA': '48 - URBAN',
      'TIPO DE FABRICAÇÃO': 'TERC PARCIAL',
      'QUANTIDADE': 60,
      'PEDIDO CLIENTE/REPRE': '505.000204',
      'PEDIDO': '2026/0229',
      'DATA ENTREGA': '2027-04-06',
      'COD CLIENTE': 'CLI-9082',
      'LOTE': '27/0031',
      'PRODUTO': 'UR-308',
      'DESCRIÇÃO': 'Cadeira Urban Empilhável Metálica',
      'OBSERVAÇÕES': 'Aguardando confirmação UF destino — CAIXA DE PAPELÃO',
      'DESCRIÇÃO PINTURA': 'Grafite Fosco',
      'OPCIONAIS': 'Braço poliuretano',
      'VALOR TOTAL ITEM': 34800,
      'ISN Item Lote': 'ISN270031001',
      'ISN Item Pedido': 'PED8859001',
      'UP UNITARIA': 1.8,
      'UP TOTAL': 108,
      'ESPECIAIS': 'NAO',
      'NOME ESTADO': '',
      'ETAPA A': 'montagem',
      'ETAPA B': 'pintura',
      'ETAPA C': 'EXPEDIÇÃO',
      'ETAPA D': '',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'PROGRAMACAO GERAL');
  XLSX.writeFile(wb, 'PROGRAMACAO_GERAL_MODELO.xlsx');
}

export function exportItemsToExcel(items: BatchItem[], filename: string): void {
  const rows = items.map((item) => {
    const mv = getItemMovementStatus(item);
    const movTags: string[] = [];
    if (mv.isCancelled) movTags.push('CANCELADO');
    if (mv.isAnticipated) movTags.push('ANTECIPADO');
    if (mv.isSubstitution) {
      movTags.push(mv.replacesOrder ? `SUBSTITUIÇÃO (ex-pedido ${mv.replacesOrder})` : 'SUBSTITUIÇÃO');
    }
    return {
      'ISN Item Lote': item.isnItemLote,
      'ISN Item Pedido': item.isnItemPedido,
      'EXERCÍCIO': item.exercicio,
      'LOTE': item.lote,
      'LINHA':
        item.linha ||
        (item.productLine === 'LINHA_2' ? 'ZEALL - ENJOY' : "CLASSIC/TRENDS/L'AVENIR/URBAN"),
      'GRUPO DE PRODUTOS': item.grupoProdutos,
      'TIPO DE FABRICAÇÃO': item.tipoFabricacao,
      'PEDIDO CLIENTE/REPRE': item.pedidoClienteRep || item.pedido,
      'PEDIDO (INTERNO)': item.pedido,
      'DATA ENTREGA': item.dataEntrega,
      'PRODUTO': item.produto,
      'DESCRIÇÃO': item.descricao,
      'DESCRIÇÃO PINTURA': item.descricaoPintura,
      'OPCIONAIS': item.opcionais,
      'OPCIONAL DESCRIÇÃO': item.opcionalDescricao || '',
      'LAMINADO AP': resolveItemLaminadoAp(item),
      'REVESTIMENTO': resolveItemRevestimento(item),
      'QUANTIDADE': item.quantidade,
      'UP TOTAL': item.upTotal,
      'VALOR TOTAL ITEM': item.valorTotalItem,
      'UF': item.uf || 'SEM UF',
      'ETAPA A': item.etapaA || '',
      'ETAPA B': item.etapaB || '',
      'ETAPA C': item.etapaC || '',
      'ETAPA D': item.etapaD || '',
      'ETAPA E': item.etapaE || '',
      'Nº PES': item.pesCode,
      'STATUS MOVIMENTAÇÃO': movTags.join(' · ') || 'ATIVO',
      'STATUS ESPECIAL': item.specialStatus,
      'STATUS EMBARQUE': item.shippingStatus,
      'OBSERVAÇÕES': item.observacoes,
    };
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Exportacao PCP');
  XLSX.writeFile(wb, filename);
}
