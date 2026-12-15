import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

// ---------------------------------------------------------------------------
// Shared HTML Escaping & Print Window Utility
// ---------------------------------------------------------------------------
function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFilenamePart(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

function openDedicatedPrintWindow(
  title: string,
  bodyHtml: string,
  orientation: 'portrait' | 'landscape' = 'portrait',
): { opened: boolean } {
  const isLandscape = orientation === 'landscape';
  const pageRule = isLandscape
    ? '@page { size: A4 landscape; margin: 10mm; }'
    : '@page { size: A4 portrait; margin: 12mm 11mm; }';
  const sheetMaxWidth = isLandscape ? '297mm' : '210mm';
  const sheetPadding = isLandscape ? '10mm' : '12mm 11mm';

  const fullHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(title)}</title>
  <style>
    ${pageRule}
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 0;
      background: #f1f5f9;
      color: #0f172a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: 10.5px;
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 50;
      background: #0f172a;
      color: #ffffff;
      padding: 10px 20px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 12px;
    }
    .toolbar-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .toolbar button {
      border: 1px solid #334155;
      background: #1e293b;
      color: #ffffff;
      padding: 6px 12px;
      border-radius: 5px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .toolbar button.primary {
      background: #1d4ed8;
      border-color: #1d4ed8;
    }
    .sheet {
      max-width: ${sheetMaxWidth};
      margin: 14px auto;
      background: #ffffff;
      padding: ${sheetPadding};
      box-shadow: 0 4px 20px rgba(15, 23, 42, 0.12);
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .brand-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
    }
    .brand-badge {
      width: 34px;
      height: 34px;
      border-radius: 4px;
      background: #0f172a;
      color: #ffffff;
      font-weight: 800;
      font-size: 13px;
      letter-spacing: 0.06em;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .brand-name {
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #0f172a;
    }
    .doc-title {
      font-size: 16px;
      font-weight: 800;
      margin: 2px 0 0;
      color: #0f172a;
    }
    .doc-subtitle {
      font-size: 10px;
      color: #475569;
      margin-top: 2px;
    }
    .meta-right {
      text-align: right;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10.5px;
      line-height: 1.5;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .meta-label {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #64748b;
    }
    .summary-box {
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      overflow: hidden;
      margin-bottom: 14px;
    }
    .filter-bar {
      background: #f1f5f9;
      border-bottom: 1px solid #cbd5e1;
      padding: 6px 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      font-size: 10.5px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      background: #ffffff;
    }
    .kpi-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      margin-bottom: 14px;
    }
    .kpi-grid-2 {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      margin-bottom: 12px;
    }
    .kpi-cell {
      padding: 7px 10px;
      border-right: 1px solid #e2e8f0;
    }
    .kpi-cell:last-child {
      border-right: none;
    }
    .kpi-label {
      font-size: 9px;
      text-transform: uppercase;
      font-weight: 700;
      color: #64748b;
      letter-spacing: 0.03em;
    }
    .kpi-val {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      font-weight: 700;
      color: #0f172a;
      margin-top: 2px;
    }
    .wave-block {
      margin-bottom: 14px;
    }
    .wave-header {
      background: #0f172a;
      color: #ffffff;
      padding: 6px 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 10px;
      border-radius: 3px 3px 0 0;
      page-break-after: avoid;
      break-after: avoid;
    }
    .wave-header-overdue {
      background: #991b1b;
    }
    .wave-title {
      font-weight: 700;
      font-size: 11px;
    }
    .wave-totals {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      white-space: nowrap;
    }
    .wave-regions {
      font-size: 9.5px;
      color: #64748b;
      margin-top: 3px;
    }
    .empty-wave {
      border: 1px solid #cbd5e1;
      border-top: none;
      padding: 8px 10px;
      font-style: italic;
      color: #64748b;
      font-size: 10px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      border: 1px solid #64748b;
      font-size: 10px;
    }
    thead {
      display: table-header-group;
    }
    tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }
    th {
      background: #f1f5f9;
      color: #0f172a;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 9px;
      padding: 5px 5px;
      border-bottom: 1px solid #64748b;
      border-right: 1px solid #cbd5e1;
      text-align: left;
    }
    td {
      padding: 5px 5px;
      border-bottom: 1px solid #cbd5e1;
      border-right: 1px solid #cbd5e1;
      vertical-align: top;
    }
    th:last-child, td:last-child {
      border-right: none;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    .center { text-align: center; }
    .right { text-align: right; }
    .nowrap { white-space: nowrap; }
    .bold { font-weight: 700; }
    .muted { color: #64748b; font-size: 9px; }
    .tag {
      display: inline-block;
      font-size: 8.5px;
      font-weight: 700;
      padding: 1px 4px;
      border-radius: 2px;
      margin-top: 2px;
      margin-right: 3px;
      background: #e2e8f0;
      color: #0f172a;
    }
    .tag-dark {
      background: #0f172a;
      color: #ffffff;
    }
    .tag-overdue {
      background: #dc2626;
      color: #ffffff;
    }
    .checkbox-box {
      display: inline-block;
      width: 13px;
      height: 13px;
      border: 1.5px solid #0f172a;
      border-radius: 2px;
      background: #ffffff;
      vertical-align: middle;
    }
    .section-title {
      font-size: 11px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: #0f172a;
      margin: 0 0 6px;
    }
    .notes-box {
      margin-top: 10px;
      padding-top: 8px;
      border-top: 1px solid #cbd5e1;
      font-size: 10.5px;
    }
    .footer-sign {
      margin-top: 18px;
      padding-top: 12px;
      border-top: 1px solid #94a3b8;
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 16px;
      font-size: 9.5px;
      color: #475569;
    }
    .sign-line {
      margin-top: 18px;
      border-bottom: 1px solid #64748b;
    }
    @media print {
      body {
        background: #ffffff;
      }
      .toolbar {
        display: none !important;
      }
      .sheet {
        max-width: none;
        margin: 0;
        padding: 0;
        box-shadow: none;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>${esc(title)}</strong></div>
    <div class="toolbar-actions">
      <button type="button" class="primary" onclick="window.print()">Imprimir / Salvar PDF</button>
      <button type="button" onclick="window.close()">Fechar</button>
    </div>
  </div>
  <div class="sheet">
    ${bodyHtml}
  </div>
  <script>
    window.addEventListener('load', function () {
      setTimeout(function () {
        try {
          window.focus();
          window.print();
        } catch (e) {}
      }, 220);
    });
  </script>
</body>
</html>`;

  try {
    const winFeatures = isLandscape ? 'width=1280,height=840' : 'width=1080,height=840';
    const printWin = window.open('', '_blank', winFeatures);
    if (!printWin) {
      return { opened: false };
    }
    printWin.document.open();
    printWin.document.write(fullHtml);
    printWin.document.close();
    try {
      printWin.focus();
    } catch {
      // Ignore cross-context focus restrictions
    }
    return { opened: true };
  } catch {
    return { opened: false };
  }
}

// ---------------------------------------------------------------------------
// 1. Weekly Production Schedule for Sector Leaders (Fila Semanal & Escala 5x2)
// ---------------------------------------------------------------------------
export interface WeeklyLeaderRowData {
  orderLabel: string;
  pedido: string;
  internalPedido: string;
  tags: string[];
  lote: string;
  productTitle: string;
  pintura: string;
  laminadoAp?: string;
  opcionais: string;
  observacoes?: string;
  routingSummary?: string;
  specialCategory: string;
  tipoFabricacao: string;
  uf: string;
  isRedespacho: boolean;
  shipDate: string;
  qtyLabel: string;
  upsLabel: string;
}

export interface WeeklyLeaderWaveData {
  wave: number;
  title: string;
  regionsSummary: string;
  totalItems: number;
  totalPiecesLabel: string;
  totalUpsLabel: string;
  isOverdueSection?: boolean;
  rows: WeeklyLeaderRowData[];
}

export interface WeeklyLeaderReportData {
  weekLabel: string;
  periodLabel: string;
  factoryDeadlineBanner?: string;
  shippingWeekSummary?: string;
  issuedDate: string;
  filtersSummary: string;
  totalItemsLabel: string;
  totalPiecesLabel: string;
  upsSummaryLabel: string;
  capacitySummaryLabel: string;
  waves: WeeklyLeaderWaveData[];
}

export function openWeeklyLeaderPrintWindow(data: WeeklyLeaderReportData): { opened: boolean } {
  const wavesHtml =
    data.waves.every((w) => w.rows.length === 0)
      ? `<div class="empty-wave" style="border-top:1px solid #cbd5e1;text-align:center;padding:18px;">Nenhum pedido encontrado para esta semana/período com os filtros aplicados.</div>`
      : data.waves
          .map((wave) => {
            const rowsHtml =
              wave.rows.length === 0
                ? `<div class="empty-wave">Nenhum pedido programado nesta onda para os filtros aplicados.</div>`
                : `<table>
                    <thead>
                      <tr>
                        <th class="center" style="width:28px;">Ord</th>
                        <th style="width:108px;">Pedido Cliente/Repre</th>
                        <th style="width:52px;">Lote</th>
                        <th style="width:22%;">Produto + Pintura + Opcionais</th>
                        <th style="width:17%;">Observações</th>
                        <th style="width:16%;">Roteiro / Etapas</th>
                        <th style="width:58px;">Tipo Fabr.</th>
                        <th style="width:74px;">UF / Data Emb.</th>
                        <th class="right" style="width:36px;">Qtde</th>
                        <th class="center" style="width:38px;">Visto</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${wave.rows
                        .map((r) => {
                          const tagsHtml =
                            r.tags.length > 0
                              ? `<div>${r.tags
                                  .map((t) => {
                                    const cls = t.startsWith('ATRASADO')
                                      ? 'tag tag-overdue'
                                      : t === 'PRIORIDADE' || t === 'PRIORIDADE TAPEÇARIA'
                                        ? 'tag tag-dark'
                                        : 'tag';
                                    return `<span class="${cls}">${esc(t)}</span>`;
                                  })
                                  .join('')}</div>`
                              : '';
                          const pinturaHtml = r.pintura
                            ? `<div style="margin-top:2px;font-size:9px;color:#334155;"><strong>Pintura:</strong> ${esc(r.pintura)}</div>`
                            : '';
                          const lamHtml = r.laminadoAp
                            ? `<div style="margin-top:2px;"><span style="display:inline-block;padding:1px 5px;background:#eef2ff;border:1px solid #818cf8;border-radius:3px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:8.5px;font-weight:700;color:#312e81;">Lam. AP: ${esc(r.laminadoAp)}</span></div>`
                            : '';
                          const opcHtml = r.opcionais
                            ? `<div style="margin-top:1.5px;font-size:8.8px;color:#475569;"><strong>Opc.:</strong> ${esc(r.opcionais)}</div>`
                            : '';
                          const specsHtml = `${pinturaHtml}${lamHtml}${opcHtml}`;
                          const catHtml = r.specialCategory
                            ? `<div style="margin-top:2px;font-size:8.5px;font-weight:700;color:#475569;">[${esc(r.specialCategory)}]</div>`
                            : '';

                          return `<tr>
                            <td class="center mono bold">${esc(r.orderLabel)}</td>
                            <td class="mono">
                              <div class="bold" style="word-break:break-word;">${esc(r.pedido)}</div>
                              ${r.internalPedido ? `<div class="muted">Int. ${esc(r.internalPedido)}</div>` : ''}
                              ${tagsHtml}
                            </td>
                            <td class="mono bold nowrap">${esc(r.lote)}</td>
                            <td>
                              <div class="bold">${esc(r.productTitle)}</div>
                              ${specsHtml}
                              ${catHtml}
                            </td>
                            <td style="font-size:9px;color:#1e293b;white-space:pre-wrap;word-break:break-word;">${
                              r.observacoes ? esc(r.observacoes) : '<span class="muted">—</span>'
                            }</td>
                            <td style="font-size:9px;color:#1e293b;word-break:break-word;">${
                              r.routingSummary ? esc(r.routingSummary) : '<span class="muted">—</span>'
                            }</td>
                            <td class="nowrap">${esc(r.tipoFabricacao)}</td>
                            <td class="mono nowrap">
                              <div class="bold">${esc(r.uf || '—')}${r.isRedespacho ? ' <span style="font-size:8.5px;color:#475569;">RED</span>' : ''}</div>
                              <div class="muted">${esc(r.shipDate)}</div>
                            </td>
                            <td class="right mono bold nowrap">${esc(r.qtyLabel)}</td>
                            <td class="center" style="vertical-align:middle;"><span class="checkbox-box"></span></td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>`;

            return `<div class="wave-block">
              <div class="wave-header${wave.isOverdueSection ? ' wave-header-overdue' : ''}">
                <div class="wave-title">${esc(wave.title)}</div>
                <div class="wave-totals">${wave.totalItems} ${wave.totalItems === 1 ? 'item' : 'itens'} · ${esc(wave.totalPiecesLabel)} pçs · ${esc(wave.totalUpsLabel)} UPs</div>
              </div>
              ${rowsHtml}
              <div class="wave-regions">${esc(wave.regionsSummary)}</div>
            </div>`;
          })
          .join('');

  const bodyHtml = `
    <div class="header">
      <div class="brand-row">
        <div class="brand-badge">FB</div>
        <div>
          <div class="brand-name">FRANCO BACHOT</div>
          <h1 class="doc-title">Programação Semanal de Produção &amp; Embarque (A4 Paisagem)</h1>
          <div class="doc-subtitle">Folha de Acompanhamento para Líderes de Setor · Escala 5x2 (42h/sem) · Tapeçaria no topo de cada onda</div>
          ${
            data.factoryDeadlineBanner
              ? `<div style="margin-top:4px;display:inline-block;padding:2px 7px;background:#fef3c7;border:1px solid #f59e0b;border-radius:3px;font-size:9.5px;font-weight:700;color:#78350f;">${esc(data.factoryDeadlineBanner)}</div>`
              : ''
          }
        </div>
      </div>
      <div class="meta-right">
        <div><span class="meta-label">Produção Fabril: </span><strong>${esc(data.weekLabel)}</strong></div>
        <div><span class="meta-label">Período Fabril: </span><strong>${esc(data.periodLabel)}</strong></div>
        ${data.shippingWeekSummary ? `<div><span class="meta-label">Carregamento: </span><strong>${esc(data.shippingWeekSummary)}</strong></div>` : ''}
        <div class="muted">Emitido em ${esc(data.issuedDate)}</div>
      </div>
    </div>

    <div class="summary-box">
      <div class="filter-bar">
        <div><span style="font-size:9.5px;text-transform:uppercase;color:#475569;font-weight:700;margin-right:6px;">Filtros Aplicados:</span><strong>${esc(data.filtersSummary)}</strong></div>
        <div class="mono" style="font-size:9.5px;color:#475569;">Seg–Qui 07:00–17:30 · Sex 07:00–11:00</div>
      </div>
      <div class="kpi-grid">
        <div class="kpi-cell">
          <div class="kpi-label">Itens na Lista</div>
          <div class="kpi-val">${esc(data.totalItemsLabel)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Total de Peças</div>
          <div class="kpi-val">${esc(data.totalPiecesLabel)} pçs</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">UPs / Meta 5x2</div>
          <div class="kpi-val">${esc(data.upsSummaryLabel)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Capacidade Útil</div>
          <div class="kpi-val">${esc(data.capacitySummaryLabel)}</div>
        </div>
      </div>
    </div>

    ${wavesHtml}

    <div class="footer-sign">
      <div>
        <div class="bold" style="text-transform:uppercase;font-size:9px;color:#64748b;">Líder de Setor</div>
        <div class="sign-line"></div>
      </div>
      <div>
        <div class="bold" style="text-transform:uppercase;font-size:9px;color:#64748b;">Conferência / Data</div>
        <div class="sign-line"></div>
      </div>
      <div style="text-align:right;" class="mono">
        <div>FRANCO BACHOT · PCP Industrial</div>
        <div>Escala 5x2 (42h/sem · Seg–Qui 9,5h · Sex 4,0h)</div>
      </div>
    </div>
  `;

  return openDedicatedPrintWindow(
    `Programação Semanal Franco Bachot — ${data.weekLabel}`,
    bodyHtml,
    'landscape',
  );
}

export function downloadWeeklyLeaderPdf(data: WeeklyLeaderReportData): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 297mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210mm
  const marginX = 10;
  const contentWidth = pageWidth - marginX * 2; // 277mm
  let cursorY = 10;

  // Brand Emblem + Header
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(marginX, cursorY, 9.5, 9.5, 1.2, 1.2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('FB', marginX + 4.75, cursorY + 6.2, { align: 'center' });

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text('FRANCO BACHOT', marginX + 12, cursorY + 2.4);

  doc.setFontSize(12.5);
  doc.text('Programação Semanal de Produção & Embarque', marginX + 12, cursorY + 6.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'Folha de Acompanhamento para Líderes de Setor · Escala 5x2 (42h/sem) · Prioridade Tapeçaria no topo de cada onda',
    marginX + 12,
    cursorY + 10.4,
  );

  // Right metadata
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(`Produção: ${data.weekLabel} (${data.periodLabel})`, pageWidth - marginX, cursorY + 2.8, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  if (data.shippingWeekSummary) {
    doc.text(`Carregamento: ${data.shippingWeekSummary}`, pageWidth - marginX, cursorY + 6.6, {
      align: 'right',
    });
  }
  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.2);
  doc.text(`Emitido em ${data.issuedDate}`, pageWidth - marginX, cursorY + 10.2, {
    align: 'right',
  });

  cursorY += 12.2;

  // Highlighted 1-week-prior factory completion deadline banner
  if (data.factoryDeadlineBanner) {
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(245, 158, 11);
    doc.setLineWidth(0.3);
    doc.rect(marginX, cursorY, contentWidth, 5.8, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(120, 53, 15);
    doc.text(data.factoryDeadlineBanner, marginX + 2.5, cursorY + 3.9);
    cursorY += 7.2;
  } else {
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.6);
    doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
    cursorY += 3.2;
  }

  // Filters & KPI Box
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.setFillColor(241, 245, 249);
  doc.rect(marginX, cursorY, contentWidth, 6, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  const filterText = doc.splitTextToSize(`Filtros Aplicados: ${data.filtersSummary}`, contentWidth - 4);
  doc.text(filterText[0] || '', marginX + 2.5, cursorY + 4);
  cursorY += 6;

  const kpiCols = [
    { label: 'ITENS NA LISTA', value: data.totalItemsLabel },
    { label: 'TOTAL DE PEÇAS', value: `${data.totalPiecesLabel} pçs` },
    { label: 'UPs / META 5x2', value: data.upsSummaryLabel },
    { label: 'CAPACIDADE ÚTIL', value: data.capacitySummaryLabel },
  ];
  const colW = contentWidth / 4;
  doc.setFillColor(255, 255, 255);
  doc.rect(marginX, cursorY, contentWidth, 10, 'FD');
  kpiCols.forEach((col, i) => {
    const x = marginX + i * colW;
    if (i > 0) {
      doc.setDrawColor(226, 232, 240);
      doc.line(x, cursorY, x, cursorY + 10);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(col.label, x + 2.5, cursorY + 3.6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(col.value, x + 2.5, cursorY + 8.1);
  });
  cursorY += 13.5;

  // Waves
  const hasAnyRow = data.waves.some((w) => w.rows.length > 0);
  if (!hasAnyRow) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Nenhum pedido encontrado para esta semana/período com os filtros aplicados.',
      pageWidth / 2,
      cursorY + 10,
      { align: 'center' },
    );
    cursorY += 18;
  } else {
    for (const wave of data.waves) {
      if (cursorY > pageHeight - 32) {
        doc.addPage();
        cursorY = 12;
      }

      // Dark wave bar (or deep red for carried-over overdue section)
      if (wave.isOverdueSection) {
        doc.setFillColor(153, 27, 27);
      } else {
        doc.setFillColor(15, 23, 42);
      }
      doc.rect(marginX, cursorY, contentWidth, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text(wave.title, marginX + 2.5, cursorY + 4.4);

      const waveTotalsText = `${wave.totalItems} ${wave.totalItems === 1 ? 'item' : 'itens'} · ${wave.totalPiecesLabel} pçs · ${wave.totalUpsLabel} UPs`;
      doc.setFontSize(7.5);
      doc.text(waveTotalsText, pageWidth - marginX - 2.5, cursorY + 4.4, { align: 'right' });
      cursorY += 6.5;

      if (wave.rows.length === 0) {
        doc.setDrawColor(203, 213, 225);
        doc.setFillColor(255, 255, 255);
        doc.rect(marginX, cursorY, contentWidth, 6.5, 'FD');
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(
          'Nenhum pedido programado nesta onda para os filtros aplicados.',
          marginX + 2.5,
          cursorY + 4.2,
        );
        cursorY += 10;
        continue;
      }

      const tableBody = wave.rows.map((r) => {
        const pedidoLines = [r.pedido];
        if (r.internalPedido) pedidoLines.push(`Int. ${r.internalPedido}`);
        if (r.tags.length > 0) pedidoLines.push(r.tags.join(' | '));

        const prodLines = [r.productTitle];
        if (r.pintura) prodLines.push(`Pintura: ${r.pintura}`);
        if (r.laminadoAp) prodLines.push(`Lam. AP: ${r.laminadoAp}`);
        if (r.opcionais) prodLines.push(`Opc.: ${r.opcionais}`);
        if (r.specialCategory) prodLines.push(`[${r.specialCategory}]`);

        const ufLines = [
          `${r.uf || '—'}${r.isRedespacho ? ' RED' : ''}`,
          r.shipDate,
        ];

        return [
          r.orderLabel,
          pedidoLines.join('\n'),
          r.lote,
          prodLines.join('\n'),
          r.observacoes || '—',
          r.routingSummary || '—',
          r.tipoFabricacao,
          ufLines.join('\n'),
          r.qtyLabel,
          '', // Crisp vector checkbox drawn in didDrawCell
        ];
      });

      autoTable(doc, {
        startY: cursorY,
        margin: { left: marginX, right: marginX, bottom: 16 },
        head: [
          [
            'ORD',
            'PEDIDO CLIENTE/REPRE',
            'LOTE',
            'PRODUTO + PINTURA + OPCIONAIS',
            'OBSERVAÇÕES',
            'ROTEIRO / ETAPAS',
            'TIPO FABR.',
            'UF / DATA EMBARQUE',
            'QTDE',
            'VISTO',
          ],
        ],
        body: tableBody,
        theme: 'grid',
        showHead: 'everyPage',
        styles: {
          font: 'helvetica',
          fontSize: 7.2,
          cellPadding: 1.7,
          textColor: [15, 23, 42],
          lineColor: [148, 163, 184],
          lineWidth: 0.2,
          valign: 'top',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: 6.7,
          lineColor: [100, 116, 139],
          lineWidth: 0.25,
        },
        // Column widths sum to exactly 277mm (A4 landscape 297mm - 2*10mm margins)
        columnStyles: {
          0: { cellWidth: 10, halign: 'center', fontStyle: 'bold' },
          1: { cellWidth: 33, fontStyle: 'bold' },
          2: { cellWidth: 17, fontStyle: 'bold' },
          3: { cellWidth: 64 },
          4: { cellWidth: 48 },
          5: { cellWidth: 43 },
          6: { cellWidth: 18 },
          7: { cellWidth: 22 },
          8: { cellWidth: 11, halign: 'right', fontStyle: 'bold' },
          9: { cellWidth: 11, halign: 'center', valign: 'middle' },
        },
        didDrawCell: (hookData) => {
          if (hookData.section === 'body' && hookData.column.index === 3) {
            const rowData = wave.rows[hookData.row.index];
            if (rowData?.laminadoAp) {
              doc.setFillColor(67, 56, 202);
              doc.rect(hookData.cell.x, hookData.cell.y, 1.1, hookData.cell.height, 'F');
            }
          }
          if (hookData.section === 'body' && hookData.column.index === 9) {
            const boxSize = 3.8;
            const cx = hookData.cell.x + (hookData.cell.width - boxSize) / 2;
            const cy = hookData.cell.y + (hookData.cell.height - boxSize) / 2;
            doc.setDrawColor(15, 23, 42);
            doc.setLineWidth(0.35);
            doc.rect(cx, cy, boxSize, boxSize, 'S');
          }
        },
      });

      const lastY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
        cursorY + 12;
      cursorY = lastY + 2;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(wave.regionsSummary, marginX, cursorY + 1.4);
      cursorY += 5;
    }
  }

  // Sign-off lines at bottom of last page
  if (cursorY > pageHeight - 24) {
    doc.addPage();
    cursorY = 14;
  }
  cursorY += 3;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text('LÍDER DE SETOR', marginX, cursorY);
  doc.text('CONFERÊNCIA / DATA', marginX + 95, cursorY);
  doc.setDrawColor(100, 116, 139);
  doc.line(marginX, cursorY + 7, marginX + 82, cursorY + 7);
  doc.line(marginX + 95, cursorY + 7, marginX + 177, cursorY + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('FRANCO BACHOT · PCP Industrial', pageWidth - marginX, cursorY + 3, {
    align: 'right',
  });
  doc.text('Escala 5x2 (42h/sem · Seg–Qui 9,5h · Sex 4,0h)', pageWidth - marginX, cursorY + 7, {
    align: 'right',
  });

  // Page numbers on all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Página ${p} de ${totalPages} · Franco Bachot PCP`,
      pageWidth - marginX,
      pageHeight - 5,
      { align: 'right' },
    );
  }

  const fileSlug = sanitizeFilenamePart(data.weekLabel) || 'Semanal';
  doc.save(`Programacao_Semanal_FrancoBachot_${fileSlug}.pdf`);
}

// ---------------------------------------------------------------------------
// 2. Folha de Programação de Lote (BatchScheduleModule)
// ---------------------------------------------------------------------------
export interface BatchSheetSpecialRow {
  pedido: string;
  internalPedido: string;
  loadWeekLabel: string;
  loadDate: string;
  specs: Array<{
    title: string;
    qtyLabel: string;
    pintura: string;
    opcionais: string;
  }>;
  fallbackNote: string;
  category: string;
  page: string;
}

export interface BatchSheetReportData {
  batchCode: string;
  exercise: number;
  isAssistance?: boolean;
  unifiedWindow?: boolean;
  appliesGoal?: boolean;
  categoryLabel?: string;
  noGoalLabel?: string;
  linkedSummary?: string;
  pcpScheduleDate: string;
  issuedDate: string;
  line1Week: string;
  line2Week: string;
  goalLabel: string;
  progLabel: string;
  workTimeLabel: string;
  notes: string;
  specials: BatchSheetSpecialRow[];
}

export function openBatchSheetPrintWindow(data: BatchSheetReportData): { opened: boolean } {
  const isUnified = Boolean(data.unifiedWindow ?? data.isAssistance);
  const appliesGoal = data.appliesGoal ?? true;
  const catLabel = data.categoryLabel || (data.isAssistance ? 'Assistência Técnica' : '');
  const showCatInTitle = Boolean(catLabel && catLabel !== 'Lote Regular');

  const rowsHtml =
    data.specials.length === 0
      ? `<tr><td colspan="4" class="center" style="padding:16px;font-style:italic;color:#64748b;">${
          isUnified
            ? `Todos os pedidos deste lote (${esc(catLabel || 'Janela Única')}) seguem a janela única de expedição (nenhuma exceção especial cadastrada).`
            : 'Todos os pedidos deste lote seguem a data de expedição padrão das Linhas 1 e 2 (nenhuma exceção especial cadastrada).'
        }</td></tr>`
      : data.specials
          .map((sd) => {
            const specsHtml =
              sd.specs.length > 0
                ? sd.specs
                    .map((sp) => {
                      const details: string[] = [];
                      if (sp.pintura) details.push(`<strong>Pintura:</strong> ${esc(sp.pintura)}`);
                      if (sp.opcionais)
                        details.push(`<strong>Opc/Rev:</strong> ${esc(sp.opcionais)}`);
                      return `<div style="margin-bottom:4px;">
                        <div><strong>${esc(sp.title)}</strong> <span class="mono bold nowrap">(${esc(sp.qtyLabel)})</span></div>
                        ${details.length > 0 ? `<div style="font-size:9.5px;color:#334155;margin-top:1px;">${details.join(' · ')}</div>` : ''}
                      </div>`;
                    })
                    .join('')
                : `<div style="color:#475569;${sd.fallbackNote ? '' : 'font-style:italic;'}">${esc(
                    sd.fallbackNote || 'Especificação aguardando importação da planilha',
                  )}</div>`;

            return `<tr>
              <td class="mono">
                <div class="bold">${esc(sd.pedido)}</div>
                ${sd.internalPedido ? `<div class="muted">Int. ${esc(sd.internalPedido)}</div>` : ''}
              </td>
              <td class="mono">
                <div class="bold">${esc(sd.loadWeekLabel)}</div>
                <div class="muted">${esc(sd.loadDate)}</div>
              </td>
              <td>
                ${specsHtml}
                ${sd.category ? `<div style="font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;margin-top:2px;">[${esc(sd.category)}]</div>` : ''}
              </td>
              <td class="center mono bold">${esc(sd.page || '—')}</td>
            </tr>`;
          })
          .join('');

  const expeditionHtml = isUnified
    ? `<div style="border:1px solid #cbd5e1;border-radius:4px;margin-bottom:12px;">
        <div class="kpi-cell">
          <div class="kpi-label">Janela Única de Expedição — ${esc(catLabel || 'Lote Unificado')}</div>
          <div style="font-size:9.5px;color:#475569;margin-top:2px;">Todas as linhas unificadas em uma única janela de embarque</div>
          <div class="kpi-val">${esc(data.line1Week)}</div>
        </div>
      </div>`
    : `<div class="kpi-grid-2">
        <div class="kpi-cell">
          <div class="kpi-label">Data de Expedição Padrão — Linha 1</div>
          <div style="font-size:9.5px;color:#475569;margin-top:2px;">CLASSIC · TRENDS · L'AVENIR · URBAN</div>
          <div class="kpi-val">${esc(data.line1Week)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Data de Expedição Padrão — Linha 2 (+7d)</div>
          <div style="font-size:9.5px;color:#475569;margin-top:2px;">ZEALL · ENJOY</div>
          <div class="kpi-val">${esc(data.line2Week)}</div>
        </div>
      </div>`;

  const bodyHtml = `
    <div class="header">
      <div class="brand-row">
        <div class="brand-badge">FB</div>
        <div>
          <div class="brand-name">FRANCO BACHOT · PCP INDUSTRIAL</div>
          <h1 class="doc-title">Folha de Programação — LOTE ${esc(data.batchCode)}${showCatInTitle ? ` · ${esc(catLabel.toUpperCase())}` : ''}</h1>
          <div class="doc-subtitle">${
            data.linkedSummary
              ? esc(data.linkedSummary)
              : isUnified
                ? `${esc(catLabel)} · Janela Única de Expedição`
                : 'Datas Padrão de Expedição e Exceções de Carregamento Antecipado'
          }</div>
        </div>
      </div>
      <div class="meta-right">
        <div><span class="meta-label">Programação PCP: </span><strong>${esc(data.pcpScheduleDate)}</strong></div>
        <div><span class="meta-label">Exercício: </span><strong>${esc(data.exercise)}</strong></div>
        <div class="muted">Emitido em ${esc(data.issuedDate)}</div>
      </div>
    </div>

    ${expeditionHtml}

    <div class="kpi-grid-3">
      <div class="kpi-cell">
        <div class="kpi-label">${appliesGoal ? 'Meta Consolidada (L1 + L2)' : 'Regime de Meta'}</div>
        <div class="kpi-val">${esc(appliesGoal ? data.goalLabel : data.noGoalLabel || 'Sem meta')}</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Programado (Planilha)</div>
        <div class="kpi-val">${esc(data.progLabel)}</div>
      </div>
      <div class="kpi-cell">
        <div class="kpi-label">Tempo Útil (5x2 · 42h)</div>
        <div class="kpi-val">${esc(data.workTimeLabel)}</div>
      </div>
    </div>

    <h2 class="section-title">Pedidos com Prazo Especial / Carregamento Antecipado</h2>
    <table>
      <thead>
        <tr>
          <th style="width:120px;">Pedido (Cliente/Rep)</th>
          <th style="width:125px;">Data Carregamento</th>
          <th>Produto / Acabamento</th>
          <th class="center" style="width:48px;">Pág</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    ${data.notes ? `<div class="notes-box"><strong>Observações: </strong>${esc(data.notes)}</div>` : ''}

    <div class="footer-sign">
      <div>
        <div class="bold" style="text-transform:uppercase;font-size:9px;color:#64748b;">Responsável PCP</div>
        <div class="sign-line"></div>
      </div>
      <div>
        <div class="bold" style="text-transform:uppercase;font-size:9px;color:#64748b;">Recebido Produção / Data</div>
        <div class="sign-line"></div>
      </div>
      <div style="text-align:right;" class="mono">
        <div>FRANCO BACHOT · PCP Industrial</div>
        <div>Escala 5x2 (42h/sem · Seg–Qui 9,5h · Sex 4,0h)</div>
      </div>
    </div>
  `;

  return openDedicatedPrintWindow(
    `Folha de Programação — Lote ${data.batchCode}`,
    bodyHtml,
  );
}

export function downloadBatchSheetPdf(data: BatchSheetReportData): void {
  const isUnified = Boolean(data.unifiedWindow ?? data.isAssistance);
  const appliesGoal = data.appliesGoal ?? true;
  const catLabel = data.categoryLabel || (data.isAssistance ? 'Assistência Técnica' : '');
  const showCatInTitle = Boolean(catLabel && catLabel !== 'Lote Regular');

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 13;

  // Brand Emblem + Header
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(marginX, cursorY, 9.5, 9.5, 1.2, 1.2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('FB', marginX + 4.75, cursorY + 6.2, { align: 'center' });

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text(
    showCatInTitle
      ? `FRANCO BACHOT · PCP INDUSTRIAL · ${catLabel.toUpperCase()}`
      : 'FRANCO BACHOT · PCP INDUSTRIAL · FOLHA DE PROGRAMAÇÃO DE LOTE',
    marginX + 12,
    cursorY + 2.8,
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(14);
  doc.text(
    showCatInTitle ? `LOTE ${data.batchCode} · ${catLabel.toUpperCase()}` : `LOTE ${data.batchCode}`,
    marginX + 12,
    cursorY + 9,
  );

  // Right metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(`Programação PCP: ${data.pcpScheduleDate}`, pageWidth - marginX, cursorY + 3, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Exercício: ${data.exercise}`, pageWidth - marginX, cursorY + 6.8, { align: 'right' });
  doc.setTextColor(100, 116, 139);
  doc.setFontSize(7.5);
  doc.text(`Emitido em ${data.issuedDate}`, pageWidth - marginX, cursorY + 10.4, {
    align: 'right',
  });

  cursorY += 13;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4.5;

  if (data.linkedSummary) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 64, 175);
    doc.text(data.linkedSummary, marginX, cursorY);
    cursorY += 4.5;
  }

  // Expedition Windows Box (1 unified col for Estoque/Assistência, 2 cols for Regular/Especial/Terc. Zeall)
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.setFillColor(255, 255, 255);
  doc.rect(marginX, cursorY, contentWidth, 16, 'FD');

  if (isUnified) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `JANELA ÚNICA DE EXPEDIÇÃO — ${(catLabel || 'LOTE UNIFICADO').toUpperCase()}`,
      marginX + 3,
      cursorY + 4.2,
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Todas as linhas unificadas em uma única janela de embarque', marginX + 3, cursorY + 8.3);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(data.line1Week, marginX + 3, cursorY + 13.3);
  } else {
    const halfW = contentWidth / 2;
    doc.line(marginX + halfW, cursorY, marginX + halfW, cursorY + 16);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('DATA DE EXPEDIÇÃO PADRÃO — LINHA 1', marginX + 3, cursorY + 4.2);
    doc.text('DATA DE EXPEDIÇÃO PADRÃO — LINHA 2 (+7d)', marginX + halfW + 3, cursorY + 4.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text("CLASSIC · TRENDS · L'AVENIR · URBAN", marginX + 3, cursorY + 8.3);
    doc.text('ZEALL · ENJOY', marginX + halfW + 3, cursorY + 8.3);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(data.line1Week, marginX + 3, cursorY + 13.3);
    doc.text(data.line2Week, marginX + halfW + 3, cursorY + 13.3);
  }
  cursorY += 19.5;

  // Consolidated Goals Strip (3 cols)
  const thirdW = contentWidth / 3;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.rect(marginX, cursorY, contentWidth, 12, 'FD');
  const goalCols = [
    {
      label: appliesGoal ? 'META CONSOLIDADA (L1 + L2)' : 'REGIME DE META',
      value: appliesGoal ? data.goalLabel : data.noGoalLabel || 'Sem meta',
    },
    { label: 'PROGRAMADO (PLANILHA)', value: data.progLabel },
    { label: 'TEMPO ÚTIL (5x2 · 42h)', value: data.workTimeLabel },
  ];
  goalCols.forEach((col, i) => {
    const x = marginX + i * thirdW;
    if (i > 0) doc.line(x, cursorY, x, cursorY + 12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(col.label, x + 3, cursorY + 4.2);
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(col.value, x + 3, cursorY + 9.4);
  });
  cursorY += 17;

  // Special Deadlines Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('PEDIDOS COM PRAZO ESPECIAL / CARREGAMENTO ANTECIPADO', marginX, cursorY);
  cursorY += 3;

  const bodyRows =
    data.specials.length === 0
      ? [
          [
            {
              content: isUnified
                ? `Todos os pedidos deste lote (${catLabel || 'Janela Única'}) seguem a janela única de expedição (nenhuma exceção especial cadastrada).`
                : 'Todos os pedidos deste lote seguem a data de expedição padrão das Linhas 1 e 2 (nenhuma exceção especial cadastrada).',
              colSpan: 4,
              styles: { halign: 'center' as const, fontStyle: 'italic' as const, textColor: [100, 116, 139] as [number, number, number] },
            },
          ],
        ]
      : data.specials.map((sd) => {
          const orderLines = [sd.pedido];
          if (sd.internalPedido) orderLines.push(`Int. ${sd.internalPedido}`);

          const dateLines = [sd.loadWeekLabel, sd.loadDate].filter(Boolean);

          const specLines: string[] = [];
          if (sd.specs.length > 0) {
            sd.specs.forEach((sp) => {
              specLines.push(`${sp.title} (${sp.qtyLabel})`);
              const det: string[] = [];
              if (sp.pintura) det.push(`Pintura: ${sp.pintura}`);
              if (sp.opcionais) det.push(`Opc/Rev: ${sp.opcionais}`);
              if (det.length > 0) specLines.push(det.join(' · '));
            });
          } else {
            specLines.push(sd.fallbackNote || 'Especificação aguardando importação da planilha');
          }
          if (sd.category) specLines.push(`[${sd.category}]`);

          return [
            orderLines.join('\n'),
            dateLines.join('\n'),
            specLines.join('\n'),
            sd.page || '—',
          ];
        });

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 20 },
    head: [['Pedido (Cliente/Rep)', 'Data Carregamento', 'Produto / Acabamento', 'Pág']],
    body: bodyRows,
    theme: 'grid',
    showHead: 'everyPage',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 2.5,
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.25,
      valign: 'top',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.5,
      lineColor: [100, 116, 139],
      lineWidth: 0.3,
    },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: 'bold' },
      1: { cellWidth: 34 },
      2: { cellWidth: 103 },
      3: { cellWidth: 15, halign: 'center', fontStyle: 'bold' },
    },
  });

  let finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
    cursorY + 20;

  if (data.notes) {
    finalY += 5;
    if (finalY > pageHeight - 25) {
      doc.addPage();
      finalY = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    const wrappedNotes = doc.splitTextToSize(`Observações: ${data.notes}`, contentWidth);
    doc.setFont('helvetica', 'normal');
    doc.text(wrappedNotes, marginX, finalY);
    finalY += wrappedNotes.length * 4 + 3;
  }

  // Footer page numbers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Emitido em ${data.issuedDate} · FRANCO BACHOT PCP · Escala 5x2 (42h/sem)`,
      marginX,
      pageHeight - 7,
    );
    doc.text(`Página ${p} de ${totalPages}`, pageWidth - marginX, pageHeight - 7, {
      align: 'right',
    });
  }

  const slug = sanitizeFilenamePart(data.batchCode) || 'Lote';
  doc.save(`Folha_Programacao_Lote_${slug}.pdf`);
}

// ---------------------------------------------------------------------------
// 3. Programação por Setor (SectorScheduleModule — A4 Paisagem)
// ---------------------------------------------------------------------------
export interface SectorScheduleRowData {
  orderLabel: string;
  pedido: string;
  internalPedido: string;
  tags: string[];
  lote: string;
  produto: string;
  descricao: string;
  especificacao: string;
  pintura?: string;
  laminadoAp?: string;
  opcionais?: string;
  pesCode?: string;
  subConjuntoInstrucao: string;
  proximoSetor?: string;
  observacoes: string;
  uf: string;
  isRedespacho: boolean;
  shipDate: string;
  qtyLabel: string;
  statusLabel: string;
  isCompletedInSector: boolean;
}

export interface SectorScheduleBlockData {
  id: string;
  title: string;
  subtitle: string;
  totalItems: number;
  totalPiecesLabel: string;
  totalUpsLabel: string;
  isOverdueBlock?: boolean;
  rows: SectorScheduleRowData[];
}

export interface SectorScheduleReportData {
  sectorLabel: string;
  sectorTitle?: string;
  sectorHint: string;
  sectorSubtitle?: string;
  referenceLabel?: string;
  deadlineLimitLabel?: string;
  isExpedicao?: boolean;
  weekLabel: string;
  periodLabel: string;
  factoryDeadlineBanner?: string;
  shippingWeekSummary?: string;
  issuedDate: string;
  filtersSummary: string;
  totalItemsLabel: string;
  totalPiecesLabel: string;
  totalUpsLabel: string;
  priorityCountLabel: string;
  blocks: SectorScheduleBlockData[];
}

export function openSectorSchedulePrintWindow(data: SectorScheduleReportData): { opened: boolean } {
  const blocksHtml =
    data.blocks.every((b) => b.rows.length === 0)
      ? `<div class="empty-wave" style="border-top:1px solid #cbd5e1;text-align:center;padding:18px;">Nenhum pedido encontrado para o setor ${esc(data.sectorLabel)} neste período com os filtros aplicados.</div>`
      : data.blocks
          .filter((b) => b.rows.length > 0)
          .map((block) => {
            const rowsHtml = `<table>
              <thead>
                <tr>
                  <th class="center" style="width:26px;">Ord</th>
                  <th style="width:100px;">Pedido Cliente/Repre</th>
                  <th style="width:48px;">Lote</th>
                  <th style="width:16%;">Produto / Referência</th>
                  <th style="width:15%;">Especificação (Pintura / Opcionais)</th>
                  <th style="width:15%;">Sub-conjunto / Instrução</th>
                  <th style="width:15%;">Observações</th>
                  <th style="width:72px;">UF / Embarque</th>
                  <th class="right" style="width:36px;">Qtd</th>
                  <th class="center" style="width:54px;">Status / Visto</th>
                </tr>
              </thead>
              <tbody>
                ${block.rows
                  .map((r) => {
                    const tagsHtml =
                      r.tags.length > 0
                        ? `<div>${r.tags
                            .map((t) => {
                              const cls = t.startsWith('ATRASADO')
                                ? 'tag tag-overdue'
                                : t === 'TAPEÇARIA' || t === 'TURBO' || t === 'PRIORIDADE'
                                  ? 'tag tag-dark'
                                  : 'tag';
                              return `<span class="${cls}">${esc(t)}</span>`;
                            })
                            .join('')}</div>`
                        : '';
                    return `<tr>
                      <td class="center mono bold">${esc(r.orderLabel)}</td>
                      <td class="mono">
                        <div class="bold" style="word-break:break-word;">${esc(r.pedido)}</div>
                        ${r.internalPedido ? `<div class="muted">Int. ${esc(r.internalPedido)}</div>` : ''}
                        ${tagsHtml}
                      </td>
                      <td class="mono bold nowrap">${esc(r.lote)}</td>
                      <td>
                        <div class="bold">${esc(r.produto)}</div>
                        ${r.descricao ? `<div style="font-size:9px;color:#334155;margin-top:1px;">${esc(r.descricao)}</div>` : ''}
                      </td>
                      <td style="font-size:9px;color:#1e293b;word-break:break-word;">${(() => {
                        const hasStructured = Boolean(
                          r.pintura || r.laminadoAp || r.opcionais || r.pesCode,
                        );
                        if (!hasStructured) {
                          return r.especificacao
                            ? esc(r.especificacao)
                            : '<span class="muted">—</span>';
                        }
                        const parts: string[] = [];
                        if (r.pintura) {
                          parts.push(
                            `<div><strong>Pintura:</strong> ${esc(r.pintura)}</div>`,
                          );
                        }
                        if (r.laminadoAp) {
                          parts.push(
                            `<div style="margin-top:2px;"><span style="display:inline-block;padding:1px 5px;background:#eef2ff;border:1px solid #818cf8;border-radius:3px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:8.5px;font-weight:700;color:#312e81;">Lam. AP: ${esc(r.laminadoAp)}</span></div>`,
                          );
                        }
                        if (r.opcionais) {
                          parts.push(
                            `<div style="margin-top:1.5px;color:#475569;"><strong>Opc.:</strong> ${esc(r.opcionais)}</div>`,
                          );
                        }
                        if (r.pesCode) {
                          parts.push(
                            `<div style="margin-top:1.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700;color:#92400e;">${esc(r.pesCode)}</div>`,
                          );
                        }
                        return parts.join('');
                      })()}</td>
                      <td style="font-size:9px;color:#0f172a;word-break:break-word;">
                        <div class="bold">${esc(r.subConjuntoInstrucao || '—')}</div>
                        ${r.proximoSetor ? `<div class="muted" style="margin-top:1px;">Próx.: ${esc(r.proximoSetor)}</div>` : ''}
                      </td>
                      <td style="font-size:9px;color:#1e293b;white-space:pre-wrap;word-break:break-word;">${
                        r.observacoes ? esc(r.observacoes) : '<span class="muted">—</span>'
                      }</td>
                      <td class="mono nowrap">
                        <div class="bold">${esc(r.uf || '—')}${r.isRedespacho ? ' <span style="font-size:8.5px;color:#475569;">RED</span>' : ''}</div>
                        <div class="muted">${esc(r.shipDate)}</div>
                      </td>
                      <td class="right mono bold nowrap">${esc(r.qtyLabel)}</td>
                      <td class="center" style="vertical-align:middle;">
                        <div style="display:flex;align-items:center;justify-content:center;gap:4px;">
                          <span class="checkbox-box">${r.isCompletedInSector ? '<span style="font-weight:900;font-size:10px;line-height:10px;">✓</span>' : ''}</span>
                        </div>
                        <div class="muted" style="margin-top:2px;font-size:8px;">${esc(r.statusLabel)}</div>
                      </td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>`;

            return `<div class="wave-block">
              <div class="wave-header${block.isOverdueBlock ? ' wave-header-overdue' : ''}">
                <div class="wave-title">${esc(block.title)}</div>
                <div class="wave-totals">${block.totalItems} ${block.totalItems === 1 ? 'item' : 'itens'} · ${esc(block.totalPiecesLabel)} pçs · ${esc(block.totalUpsLabel)} UPs</div>
              </div>
              ${rowsHtml}
              ${block.subtitle ? `<div class="wave-regions">${esc(block.subtitle)}</div>` : ''}
            </div>`;
          })
          .join('');

  const officialTitle =
    data.sectorTitle || `PROGRAMAÇÃO OFICIAL PCP — ${data.sectorLabel.toUpperCase()}`;
  const officialSubtitle =
    data.sectorSubtitle ||
    `${data.sectorHint} · Meta da Semana: 100% dos itens listados (não deixar pendências)`;
  const rightRefValue = data.referenceLabel || data.weekLabel;
  const rightDeadlineValue = data.deadlineLimitLabel || data.periodLabel;

  const bodyHtml = `
    <div class="header">
      <div class="brand-row" style="min-width:0;flex:1;">
        <div class="brand-badge">FB</div>
        <div style="min-width:0;">
          <div class="brand-name">FRANCO BACHOT · PCP INDUSTRIAL</div>
          <h1 class="doc-title">${esc(officialTitle)}</h1>
          <div class="doc-subtitle">${esc(officialSubtitle)}</div>
        </div>
      </div>
      <div class="meta-right">
        <div><span class="meta-label">Lote(s) / Ref.: </span><strong>${esc(rightRefValue)}</strong></div>
        <div><span class="meta-label">Concluir até: </span><strong>${esc(rightDeadlineValue)}</strong></div>
        <div><span class="meta-label">Emissão PCP: </span><strong>${esc(data.issuedDate)}</strong></div>
      </div>
    </div>

    ${
      data.factoryDeadlineBanner
        ? `<div style="margin:-4px 0 10px;padding:5px 9px;background:#fef3c7;border:1px solid #f59e0b;border-left:4px solid #d97706;border-radius:3px;font-size:9.8px;font-weight:700;color:#78350f;">${esc(data.factoryDeadlineBanner)}</div>`
        : ''
    }

    <div class="summary-box">
      <div class="filter-bar">
        <div><span style="font-size:9.5px;text-transform:uppercase;color:#475569;font-weight:700;margin-right:6px;">Filtros:</span><strong>${esc(data.filtersSummary)}</strong></div>
        <div class="mono" style="font-size:9.5px;color:#475569;">Escala 5x2 (42h/sem · Seg–Qui 07:00–17:30 · Sex 07:00–11:00)</div>
      </div>
      <div class="kpi-grid">
        <div class="kpi-cell">
          <div class="kpi-label">Itens no Setor</div>
          <div class="kpi-val">${esc(data.totalItemsLabel)}</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Total de Peças</div>
          <div class="kpi-val">${esc(data.totalPiecesLabel)} pçs</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Total de UPs</div>
          <div class="kpi-val">${esc(data.totalUpsLabel)} UPs</div>
        </div>
        <div class="kpi-cell">
          <div class="kpi-label">Prioritários / Tapeçaria</div>
          <div class="kpi-val">${esc(data.priorityCountLabel)}</div>
        </div>
      </div>
    </div>

    ${blocksHtml}

    <div class="footer-sign">
      <div>
        <div class="bold" style="text-transform:uppercase;font-size:9px;color:#64748b;">Líder — ${esc(data.sectorLabel)}</div>
        <div class="sign-line"></div>
      </div>
      <div>
        <div class="bold" style="text-transform:uppercase;font-size:9px;color:#64748b;">Conferência PCP / Data</div>
        <div class="sign-line"></div>
      </div>
      <div style="text-align:right;" class="mono">
        <div>FRANCO BACHOT · Programação por Setor</div>
        <div>${esc(data.sectorLabel)} · ${esc(data.weekLabel)}</div>
      </div>
    </div>
  `;

  return openDedicatedPrintWindow(
    `Programação ${data.sectorLabel} — ${data.weekLabel} | Franco Bachot`,
    bodyHtml,
    'landscape',
  );
}

export function downloadSectorSchedulePdf(data: SectorScheduleReportData): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth(); // 297mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 210mm
  const marginX = 10;
  const contentWidth = pageWidth - marginX * 2; // 277mm
  let cursorY = 10;

  const officialTitle =
    data.sectorTitle || `PROGRAMAÇÃO OFICIAL PCP — ${data.sectorLabel.toUpperCase()}`;
  const officialSubtitle =
    data.sectorSubtitle ||
    `${data.sectorHint} · Meta da Semana: 100% dos itens listados (não deixar pendências)`;
  const rightRefValue = data.referenceLabel || data.weekLabel;
  const rightDeadlineValue = data.deadlineLimitLabel || data.periodLabel;

  // Header
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(marginX, cursorY, 9.5, 9.5, 1.2, 1.2, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('FB', marginX + 4.75, cursorY + 6.2, { align: 'center' });

  doc.setTextColor(71, 85, 105);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'bold');
  doc.text('FRANCO BACHOT · PCP INDUSTRIAL', marginX + 12, cursorY + 2.4);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12);
  doc.text(officialTitle, marginX + 12, cursorY + 6.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  doc.setTextColor(71, 85, 105);
  const subtitleLines = doc.splitTextToSize(officialSubtitle, contentWidth - 95);
  doc.text(subtitleLines[0] || officialSubtitle, marginX + 12, cursorY + 10.4);

  // Right metadata (strictly 3 clean right-aligned lines)
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(`Lote(s) / Ref.: ${rightRefValue}`, pageWidth - marginX, cursorY + 2.8, {
    align: 'right',
  });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text(`Concluir até: ${rightDeadlineValue}`, pageWidth - marginX, cursorY + 6.6, {
    align: 'right',
  });
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.text(`Emissão PCP: ${data.issuedDate}`, pageWidth - marginX, cursorY + 10.2, {
    align: 'right',
  });

  cursorY += 12.2;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 2.2;

  if (data.factoryDeadlineBanner) {
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(245, 158, 11);
    doc.setLineWidth(0.3);
    doc.rect(marginX, cursorY, contentWidth, 5.8, 'FD');
    doc.setFillColor(217, 119, 6);
    doc.rect(marginX, cursorY, 1.3, 5.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.7);
    doc.setTextColor(120, 53, 15);
    const bannerLines = doc.splitTextToSize(data.factoryDeadlineBanner, contentWidth - 6);
    doc.text(bannerLines[0] || data.factoryDeadlineBanner, marginX + 3, cursorY + 3.9);
    cursorY += 7.2;
  } else {
    cursorY += 1.4;
  }

  // Filters + 4 KPI strip
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.setFillColor(241, 245, 249);
  doc.rect(marginX, cursorY, contentWidth, 5.8, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(15, 23, 42);
  const filterLine = doc.splitTextToSize(`Filtros: ${data.filtersSummary}`, contentWidth - 4);
  doc.text(filterLine[0] || '', marginX + 2.5, cursorY + 3.9);
  cursorY += 5.8;

  const kpiCols = [
    { label: 'ITENS NO SETOR', value: data.totalItemsLabel },
    { label: 'TOTAL DE PEÇAS', value: `${data.totalPiecesLabel} pçs` },
    { label: 'TOTAL DE UPs', value: `${data.totalUpsLabel} UPs` },
    { label: 'PRIORITÁRIOS / TAPEÇARIA', value: data.priorityCountLabel },
  ];
  const colW = contentWidth / 4;
  doc.setFillColor(255, 255, 255);
  doc.rect(marginX, cursorY, contentWidth, 9.8, 'FD');
  kpiCols.forEach((col, i) => {
    const x = marginX + i * colW;
    if (i > 0) {
      doc.setDrawColor(226, 232, 240);
      doc.line(x, cursorY, x, cursorY + 9.8);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.4);
    doc.setTextColor(100, 116, 139);
    doc.text(col.label, x + 2.5, cursorY + 3.5);
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(col.value, x + 2.5, cursorY + 7.9);
  });
  cursorY += 13;

  const nonEmptyBlocks = data.blocks.filter((b) => b.rows.length > 0);
  if (nonEmptyBlocks.length === 0) {
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Nenhum pedido encontrado para o setor ${data.sectorLabel} neste período com os filtros aplicados.`,
      pageWidth / 2,
      cursorY + 10,
      { align: 'center' },
    );
    cursorY += 18;
  } else {
    for (const block of nonEmptyBlocks) {
      if (cursorY > pageHeight - 32) {
        doc.addPage();
        cursorY = 12;
      }

      if (block.isOverdueBlock) {
        doc.setFillColor(153, 27, 27);
      } else {
        doc.setFillColor(15, 23, 42);
      }
      doc.rect(marginX, cursorY, contentWidth, 6.4, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(255, 255, 255);
      doc.text(block.title, marginX + 2.5, cursorY + 4.3);

      const totalsText = `${block.totalItems} ${block.totalItems === 1 ? 'item' : 'itens'} · ${block.totalPiecesLabel} pçs · ${block.totalUpsLabel} UPs`;
      doc.setFontSize(7.4);
      doc.text(totalsText, pageWidth - marginX - 2.5, cursorY + 4.3, { align: 'right' });
      cursorY += 6.4;

      const tableBody = block.rows.map((r) => {
        const pedidoLines = [r.pedido];
        if (r.internalPedido) pedidoLines.push(`Int. ${r.internalPedido}`);
        if (r.tags.length > 0) pedidoLines.push(r.tags.join(' | '));

        const prodLines = [r.produto];
        if (r.descricao) prodLines.push(r.descricao);

        const subLines = [r.subConjuntoInstrucao || '—'];
        if (r.proximoSetor) subLines.push(`Próx.: ${r.proximoSetor}`);

        const ufLines = [`${r.uf || '—'}${r.isRedespacho ? ' RED' : ''}`, r.shipDate];

        const specLines: string[] = [];
        if (r.pintura || r.laminadoAp || r.opcionais || r.pesCode) {
          if (r.pintura) specLines.push(`Pintura: ${r.pintura}`);
          if (r.laminadoAp) specLines.push(`Lam. AP: ${r.laminadoAp}`);
          if (r.opcionais) specLines.push(`Opc.: ${r.opcionais}`);
          if (r.pesCode) specLines.push(r.pesCode);
        } else if (r.especificacao) {
          specLines.push(r.especificacao);
        }

        return [
          r.orderLabel,
          pedidoLines.join('\n'),
          r.lote,
          prodLines.join('\n'),
          specLines.join('\n') || '—',
          subLines.join('\n'),
          r.observacoes || '—',
          ufLines.join('\n'),
          r.qtyLabel,
          r.isCompletedInSector ? 'OK' : '',
        ];
      });

      autoTable(doc, {
        startY: cursorY,
        margin: { left: marginX, right: marginX, bottom: 16 },
        head: [
          [
            'ORD',
            'PEDIDO CLIENTE/REPRE',
            'LOTE',
            'PRODUTO / REFERÊNCIA',
            'ESPECIFICAÇÃO (Pintura / Opcionais)',
            'SUB-CONJUNTO / INSTRUÇÃO',
            'OBSERVAÇÕES',
            'UF / EMBARQUE',
            'QTD',
            'VISTO',
          ],
        ],
        body: tableBody,
        theme: 'grid',
        showHead: 'everyPage',
        styles: {
          font: 'helvetica',
          fontSize: 7.1,
          cellPadding: 1.6,
          textColor: [15, 23, 42],
          lineColor: [148, 163, 184],
          lineWidth: 0.2,
          valign: 'top',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: 6.5,
          lineColor: [100, 116, 139],
          lineWidth: 0.25,
        },
        // Sum = 10 + 32 + 16 + 44 + 41 + 40 + 40 + 23 + 12 + 19 = 277mm (A4 landscape usable width)
        columnStyles: {
          0: { cellWidth: 10, halign: 'center', fontStyle: 'bold' },
          1: { cellWidth: 32, fontStyle: 'bold' },
          2: { cellWidth: 16, fontStyle: 'bold' },
          3: { cellWidth: 44 },
          4: { cellWidth: 41 },
          5: { cellWidth: 40 },
          6: { cellWidth: 40 },
          7: { cellWidth: 23 },
          8: { cellWidth: 12, halign: 'right', fontStyle: 'bold' },
          9: { cellWidth: 19, halign: 'center', valign: 'middle' },
        },
        didDrawCell: (hookData) => {
          if (hookData.section === 'body' && hookData.column.index === 4) {
            const rowData = block.rows[hookData.row.index];
            if (rowData?.laminadoAp) {
              doc.setFillColor(67, 56, 202);
              doc.rect(hookData.cell.x, hookData.cell.y, 1.1, hookData.cell.height, 'F');
            }
          }
          if (hookData.section === 'body' && hookData.column.index === 9) {
            const boxSize = 3.8;
            const cx = hookData.cell.x + (hookData.cell.width - boxSize) / 2;
            const cy = hookData.cell.y + (hookData.cell.height - boxSize) / 2;
            doc.setDrawColor(15, 23, 42);
            doc.setLineWidth(0.35);
            doc.rect(cx, cy, boxSize, boxSize, 'S');
          }
        },
      });

      const lastY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
        cursorY + 12;
      cursorY = lastY + 2;
      if (block.subtitle) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(block.subtitle, marginX, cursorY + 1.4);
        cursorY += 4.8;
      } else {
        cursorY += 3;
      }
    }
  }

  // Sign-off footer
  if (cursorY > pageHeight - 24) {
    doc.addPage();
    cursorY = 14;
  }
  cursorY += 3;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(71, 85, 105);
  doc.text(`LÍDER — ${data.sectorLabel.toUpperCase()}`, marginX, cursorY);
  doc.text('CONFERÊNCIA PCP / DATA', marginX + 95, cursorY);
  doc.setDrawColor(100, 116, 139);
  doc.line(marginX, cursorY + 7, marginX + 82, cursorY + 7);
  doc.line(marginX + 95, cursorY + 7, marginX + 177, cursorY + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.text('FRANCO BACHOT · Programação por Setor', pageWidth - marginX, cursorY + 3, {
    align: 'right',
  });
  doc.text(`${data.sectorLabel} · ${data.weekLabel}`, pageWidth - marginX, cursorY + 7, {
    align: 'right',
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `Página ${p} de ${totalPages} · Franco Bachot PCP (${data.sectorLabel})`,
      pageWidth - marginX,
      pageHeight - 5,
      { align: 'right' },
    );
  }

  const sectorSlug = sanitizeFilenamePart(data.sectorLabel) || 'Setor';
  const weekSlug = sanitizeFilenamePart(data.weekLabel) || 'Semana';
  doc.save(`Programacao_Setor_${sectorSlug}_${weekSlug}.pdf`);
}

