import * as XLSX from 'xlsx';
import type { BatchItem, FabricationType, SpecialStatus } from '../types/pcp';
import { sanitizeDocId, truncateStr } from '../types/pcp';
import {
  detectProductLine,
  extractObservationsMetadata,
  formatISODate,
  normalizeUF,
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
}

export const EXPECTED_HEADERS = [
  'EXERCÍCIO',
  'TIPO DE LOTE',
  'TIPO DE PRODUTO',
  'GRUPO DE PRODUTOS',
  'TIPO DE FABRICAÇÃO',
  'QUANTIDADE',
  'PEDIDO CLIENTE/REP',
  'PEDIDO',
  'DATA ENTREGA',
  'COD CLIENTE',
  'LOTE',
  'PRODUTO',
  'DESCRIÇÃO',
  'OBSERVAÇÕES',
  'DESCRIÇÃO PINTURA',
  'OPCIONAIS',
  'VALOR TOTAL ITEM',
  'ISN Item Lote',
  'ISN Item Pedido',
  'UP UNITARIA',
  'UP TOTAL',
  'ESPECIAIS',
  'NOME ESTADO',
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
  grupoProdutos: ['GRUPODEPRODUTOS', 'GRUPOPRODUTOS', 'LINHA', 'COLECAO'],
  tipoFabricacao: ['TIPODEFABRICACAO', 'TIPOFABRICACAO', 'FABRICACAO'],
  quantidade: ['QUANTIDADE', 'QTD', 'QTDE', 'PECAS'],
  pedidoClienteRep: ['PEDIDOCLIENTEREP', 'PEDIDOCLIENTE', 'CLIENTEREP'],
  pedido: ['PEDIDO', 'NUMPEDIDO', 'NRPEDIDO'],
  dataEntrega: ['DATAENTREGA', 'DTENTREGA', 'DATAEXPEDICAO'],
  codCliente: ['CODCLIENTE', 'CODIGOCLIENTE'],
  lote: ['LOTE', 'CODLOTE', 'NRLOTE'],
  produto: ['PRODUTO', 'CODPRODUTO', 'SKU', 'REFERENCIA'],
  descricao: ['DESCRICAO', 'DESCRICAOPRODUTO'],
  observacoes: ['OBSERVACOES', 'OBS', 'OBSERVACAO'],
  descricaoPintura: ['DESCRICAOPINTURA', 'PINTURA', 'ACABAMENTO'],
  opcionais: ['OPCIONAIS', 'OPCIONAL'],
  valorTotalItem: ['VALORTOTALITEM', 'VALORTOTAL', 'VLRTOTALITEM'],
  isnItemLote: ['ISNITEMLOTE', 'ISNLOTE'],
  isnItemPedido: ['ISNITEMPEDIDO', 'ISNPEDIDO'],
  upUnitaria: ['UPUNITARIA', 'UPUNIT', 'UPUN'],
  upTotal: ['UPTOTAL', 'TOTALUP', 'UPS'],
  especiais: ['ESPECIAIS', 'ESPECIAL', 'PRODUTOESPECIAL'],
  nomeEstado: ['NOMEESTADO', 'ESTADO', 'UF', 'UFCLIENTE'],
};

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

function parseExcelDate(raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return formatISODate(raw);
  }
  if (typeof raw === 'number' && raw > 25000 && raw < 80000) {
    // Excel serial date
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  const str = String(raw).trim();
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const br = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (br) {
    const day = br[1].padStart(2, '0');
    const month = br[2].padStart(2, '0');
    let year = br[3];
    if (year.length === 2) {
      year = `20${year}`;
    }
    return `${year}-${month}-${day}`;
  }
  return '';
}

function normalizeFabricationType(raw: unknown): FabricationType {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (s.includes('TERC') || s.includes('EXTER')) return 'TERCEIRIZADA';
  if (s.includes('MIST') || s.includes('HIBR')) return 'MISTA';
  return 'INTERNA';
}

export async function parseGeneralScheduleFile(file: File): Promise<{
  rows: ParsedSpreadsheetRow[];
  skippedRows: number;
  detectedColumns: string[];
  missingKeyColumns: string[];
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('Planilha vazia: nenhuma aba encontrada.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawObjects = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: '',
    raw: true,
  });

  if (rawObjects.length === 0) {
    throw new Error('A planilha não contém registros abaixo do cabeçalho.');
  }

  // Build column map from normalized headers
  const firstRowKeys = Object.keys(rawObjects[0]);
  const headerMap = new Map<string, string>();
  for (const originalKey of firstRowKeys) {
    const norm = normalizeHeader(originalKey);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (aliases.includes(norm) && !headerMap.has(field)) {
        headerMap.set(field, originalKey);
      }
    }
  }

  const missingKeyColumns: string[] = [];
  if (!headerMap.has('isnItemLote')) missingKeyColumns.push('ISN Item Lote');
  if (!headerMap.has('lote')) missingKeyColumns.push('LOTE');

  const getVal = (row: Record<string, unknown>, field: string): unknown => {
    const col = headerMap.get(field);
    return col ? row[col] : '';
  };

  const rows: ParsedSpreadsheetRow[] = [];
  let skippedRows = 0;

  rawObjects.forEach((rawRow, idx) => {
    const isnItemLote = truncateStr(getVal(rawRow, 'isnItemLote'), 64);
    const lote = truncateStr(getVal(rawRow, 'lote'), 32);

    if (!isnItemLote || !lote) {
      skippedRows++;
      return;
    }

    const grupoProdutos = truncateStr(getVal(rawRow, 'grupoProdutos'), 100);
    const tipoProduto = truncateStr(getVal(rawRow, 'tipoProduto'), 80);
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

    const nomeEstado = truncateStr(getVal(rawRow, 'nomeEstado'), 64);
    const uf = normalizeUF(nomeEstado);
    const productLine = detectProductLine(grupoProdutos, tipoProduto, descricao, produto, tipoLote);
    const { pesCode, badges, isSpecial } = extractObservationsMetadata(
      observacoes,
      especiais,
      tipoFabricacao,
    );

    const defaultSpecialStatus: SpecialStatus = !isSpecial
      ? 'nao_aplicavel'
      : pesCode
        ? 'aguardando_projeto'
        : tipoFabricacao === 'TERCEIRIZADA'
          ? 'em_terceiros'
          : 'aguardando_compra';

    rows.push({
      rowIndex: idx + 2,
      docId: sanitizeDocId(isnItemLote),
      isnItemLote,
      isnItemPedido: truncateStr(getVal(rawRow, 'isnItemPedido'), 64),
      exercicio: truncateStr(getVal(rawRow, 'exercicio'), 16),
      tipoLote,
      tipoProduto,
      grupoProdutos,
      tipoFabricacao,
      quantidade,
      pedidoClienteRep: truncateStr(getVal(rawRow, 'pedidoClienteRep'), 120),
      pedido: truncateStr(getVal(rawRow, 'pedido'), 64),
      dataEntrega: parseExcelDate(getVal(rawRow, 'dataEntrega')),
      codCliente: truncateStr(getVal(rawRow, 'codCliente'), 64),
      lote,
      produto,
      descricao,
      observacoes,
      descricaoPintura: truncateStr(getVal(rawRow, 'descricaoPintura'), 200),
      opcionais: truncateStr(getVal(rawRow, 'opcionais'), 300),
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
    });
  });

  return {
    rows,
    skippedRows,
    detectedColumns: Array.from(headerMap.values()),
    missingKeyColumns,
  };
}

export function downloadSampleScheduleWorkbook(): void {
  const sampleRows = [
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'CADEIRA',
      'GRUPO DE PRODUTOS': 'CLASSIC',
      'TIPO DE FABRICAÇÃO': 'INTERNA',
      'QUANTIDADE': 120,
      'PEDIDO CLIENTE/REP': 'RESTAURANTE ALVORADA / REP SUL',
      'PEDIDO': '88410',
      'DATA ENTREGA': '2027-03-16',
      'COD CLIENTE': 'CLI-4012',
      'LOTE': '27/0001',
      'PRODUTO': 'CL-401',
      'DESCRIÇÃO': 'Cadeira Classic Madeira Maciça Estofada',
      'OBSERVAÇÕES': 'CAIXA DE PAPELÃO reforçada para transporte',
      'DESCRIÇÃO PINTURA': 'Verniz Nogueira Fosco',
      'OPCIONAIS': 'Sapata feltro alta densidade',
      'VALOR TOTAL ITEM': 74400,
      'ISN Item Lote': 'ISN270001001',
      'ISN Item Pedido': 'PED8841001',
      'UP UNITARIA': 1.45,
      'UP TOTAL': 174,
      'ESPECIAIS': 'NAO',
      'NOME ESTADO': 'SP',
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'SOFA MODULAR',
      'GRUPO DE PRODUTOS': 'ZEALL',
      'TIPO DE FABRICAÇÃO': 'MISTA',
      'QUANTIDADE': 24,
      'PEDIDO CLIENTE/REP': 'HOTEL HORIZONTE / REP NORTE',
      'PEDIDO': '88415',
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
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'BANQUETA',
      'GRUPO DE PRODUTOS': 'TRENDS',
      'TIPO DE FABRICAÇÃO': 'INTERNA',
      'QUANTIDADE': 180,
      'PEDIDO CLIENTE/REP': 'REDE BISTRO / REP PR',
      'PEDIDO': '88432',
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
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'POLTRONA',
      'GRUPO DE PRODUTOS': 'ENJOY',
      'TIPO DE FABRICAÇÃO': 'TERCEIRIZADA',
      'QUANTIDADE': 45,
      'PEDIDO CLIENTE/REP': 'LOUNGE BAHIA / REP NE',
      'PEDIDO': '88450',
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
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'MESA',
      'GRUPO DE PRODUTOS': "L'AVENIR",
      'TIPO DE FABRICAÇÃO': 'INTERNA',
      'QUANTIDADE': 95,
      'PEDIDO CLIENTE/REP': 'CAFE CENTRAL / REP MG',
      'PEDIDO': '88510',
      'DATA ENTREGA': '2027-03-30',
      'COD CLIENTE': 'CLI-3309',
      'LOTE': '27/0021',
      'PRODUTO': 'LA-610',
      'DESCRIÇÃO': "Mesa L'Avenir Tampo Laminado 80x80",
      'OBSERVAÇÕES': 'ENTREGA TURBO - Inauguração loja',
      'DESCRIÇÃO PINTURA': 'Imbuia Mel',
      'OPCIONAIS': 'Base niveladora',
      'VALOR TOTAL ITEM': 64600,
      'ISN Item Lote': 'ISN270021001',
      'ISN Item Pedido': 'PED8851001',
      'UP UNITARIA': 2.1,
      'UP TOTAL': 199.5,
      'ESPECIAIS': 'NAO',
      'NOME ESTADO': 'MG',
    },
    {
      'EXERCÍCIO': '2027',
      'TIPO DE LOTE': 'REGULAR',
      'TIPO DE PRODUTO': 'CADEIRA',
      'GRUPO DE PRODUTOS': 'URBAN',
      'TIPO DE FABRICAÇÃO': 'MISTA',
      'QUANTIDADE': 60,
      'PEDIDO CLIENTE/REP': 'ESPACO WORK / REP SP',
      'PEDIDO': '88590',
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
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sampleRows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'PROGRAMACAO GERAL');
  XLSX.writeFile(wb, 'PROGRAMACAO_GERAL_MODELO.xlsx');
}

export function exportItemsToExcel(items: BatchItem[], filename: string): void {
  const rows = items.map((item) => ({
    'ISN Item Lote': item.isnItemLote,
    'ISN Item Pedido': item.isnItemPedido,
    'EXERCÍCIO': item.exercicio,
    'LOTE': item.lote,
    'LINHA': item.productLine === 'LINHA_2' ? 'ZEALL - ENJOY' : "CLASSIC/TRENDS/L'AVENIR/URBAN",
    'GRUPO DE PRODUTOS': item.grupoProdutos,
    'TIPO DE FABRICAÇÃO': item.tipoFabricacao,
    'PEDIDO': item.pedido,
    'PEDIDO CLIENTE/REP': item.pedidoClienteRep,
    'DATA ENTREGA': item.dataEntrega,
    'PRODUTO': item.produto,
    'DESCRIÇÃO': item.descricao,
    'QUANTIDADE': item.quantidade,
    'UP TOTAL': item.upTotal,
    'VALOR TOTAL ITEM': item.valorTotalItem,
    'UF': item.uf || 'SEM UF',
    'Nº PES': item.pesCode,
    'STATUS ESPECIAL': item.specialStatus,
    'STATUS EMBARQUE': item.shippingStatus,
    'OBSERVAÇÕES': item.observacoes,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Exportacao PCP');
  XLSX.writeFile(wb, filename);
}
