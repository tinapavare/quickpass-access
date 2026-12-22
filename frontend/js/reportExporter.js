/**
 * QuickPass Access — Exportadores de Reportes en Cliente (Iteración 3)
 * - CSV nativo (0 librerías): UTF-8 BOM, escape de comillas y saneamiento RN-07
 * - Informe PDF (jsPDF + jspdf-autotable): encabezado Navy #0B1F3A, logo con fallback,
 *   KPIs, tablas paginadas, numeración de páginas y bloque de firma.
 */

import { getAuthSession } from './config.js?v=2.5';
import { formatLocalDateTime } from './qr.js?v=2.5';

const LOGO_URL = 'assets/logo-informe.jpg';
const FORMULA_INJECTION_REGEX = /^[=+\-@\t\r\n]/;

/**
 * Excel usa ";" como separador donde el decimal es coma (Colombia, España) y "," en el resto.
 */
const DECIMAL_SEPARATOR = (1.1).toLocaleString().charAt(1);
const CSV_DELIMITER = DECIMAL_SEPARATOR === ',' ? ';' : ',';

/**
 * Sanea una celda contra CSV Formula Injection (RN-07) y la entrega siempre entre comillas.
 * También neutraliza fórmulas tras un separador interno ("Ana;=1+1"), que Excel podría
 * partir en una celda propia según su configuración regional.
 * @param {unknown} rawValue
 * @returns {string}
 */
export function sanitizeCsvCell(rawValue) {
  let str = rawValue === null || rawValue === undefined ? '' : String(rawValue);
  if (typeof rawValue === 'number') {
    str = str.replace('.', DECIMAL_SEPARATOR);
  } else {
    if (FORMULA_INJECTION_REGEX.test(str)) str = `'${str}`;
    str = str.replace(/([;,\t\r\n|]\s*)([=+\-@])/g, "$1'$2");
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Serializa una matriz de filas a cadena CSV con prefijo obligatorio UTF-8 BOM.
 * @param {string[]} headers
 * @param {Array<Array<unknown>>} rows
 * @returns {string}
 */
function buildCsvContent(headers, rows) {
  const lines = [headers, ...rows].map((row) => row.map(sanitizeCsvCell).join(CSV_DELIMITER));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/**
 * Limpia un segmento para nombre de archivo seguro.
 * @param {string} value
 * @returns {string}
 */
function safeFileSegment(value) {
  return String(value || 'reporte')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_');
}

/**
 * Dispara la descarga de un archivo CSV en el navegador.
 * @param {string} csvContent
 * @param {string} filename
 */
function triggerCsvDownload(csvContent, filename) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// =============================================================================
// 1. EXPORTACIÓN CSV NATIVA (0 LIBRERÍAS)
// =============================================================================

/**
 * Genera el contenido CSV de detalle de sesión (exportado para pruebas).
 * Columnas exactas:
 * course_id,session_id,ticket_id,attendee_id,attendee_name,status,checked_in_at,operator_id
 * @param {Object} data - SessionSummaryResponse
 * @returns {string}
 */
export function buildSessionCsvString(data) {
  const headers = [
    'course_id',
    'session_id',
    'ticket_id',
    'attendee_id',
    'attendee_name',
    'status',
    'checked_in_at',
    'operator_id',
    'cancelled_at',
    'cancelled_by',
  ];

  const tickets = Array.isArray(data?.tickets) ? data.tickets : [];
  const rows = tickets.map((t) => [
    t.course_id,
    t.session_id,
    t.ticket_id,
    t.attendee_id,
    t.attendee_name,
    t.status,
    t.checked_in_at ? formatLocalDateTime(t.checked_in_at) : '',
    t.operator_id || '',
    t.cancelled_at ? formatLocalDateTime(t.cancelled_at) : '',
    t.cancelled_by || '',
  ]);

  return buildCsvContent(headers, rows);
}

/**
 * Descarga el CSV de una sesión puntual: asistencia_{course_id}_{session_id}.csv
 * @param {Object} data - SessionSummaryResponse
 */
export function exportSessionCsv(data) {
  const csv = buildSessionCsvString(data);
  const filename = `asistencia_${safeFileSegment(data?.course_id)}_${safeFileSegment(data?.session_id)}.csv`;
  triggerCsvDownload(csv, filename);
}

/**
 * Genera el contenido CSV consolidado del curso (exportado para pruebas).
 * Columnas exactas:
 * course_id,attendee_id,attendee_name,total_sessions,sessions_attended,attendance_rate_pct,<S01>,<S02>,...
 * @param {Object} data - CourseConsolidatedSummaryResponse
 * @returns {string}
 */
export function buildCourseCsvString(data) {
  const sessionIds = (Array.isArray(data?.by_session) ? data.by_session : []).map(
    (s) => s.session_id
  );

  const headers = [
    'course_id',
    'attendee_id',
    'attendee_name',
    'total_sessions',
    'sessions_attended',
    'attendance_rate_pct',
    ...sessionIds,
  ];

  const attendees = Array.isArray(data?.by_attendee) ? data.by_attendee : [];
  const rows = attendees.map((a) => [
    data?.course_id || '',
    a.attendee_id,
    a.attendee_name,
    a.total_sessions,
    a.sessions_attended,
    a.attendance_rate_pct,
    ...sessionIds.map((sid) => (a.sessions_detail && a.sessions_detail[sid]) || ''),
  ]);

  return buildCsvContent(headers, rows);
}

/**
 * Descarga el CSV consolidado del curso: consolidado_{course_id}.csv
 * @param {Object} data - CourseConsolidatedSummaryResponse
 */
export function exportCourseCsv(data) {
  const csv = buildCourseCsvString(data);
  const filename = `consolidado_${safeFileSegment(data?.course_id)}.csv`;
  triggerCsvDownload(csv, filename);
}

// =============================================================================
// 2. DESCARGA DE INFORME PDF (jsPDF + jspdf-autotable)
// =============================================================================

/**
 * Carga el logo horizontal como DataURL para incrustarlo en el PDF.
 * Si falla (offline, 404, etc.), retorna null para activar el fallback a texto limpio.
 * @returns {Promise<{ dataUrl: string, width: number, height: number } | null>}
 */
function loadLogoAsDataUrl() {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timeout = setTimeout(() => resolve(null), 2000);

    img.onload = () => {
      clearTimeout(timeout);
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 320;
        canvas.height = img.naturalHeight || 96;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve({
          dataUrl: canvas.toDataURL('image/jpeg', 0.92),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => {
      clearTimeout(timeout);
      resolve(null);
    };

    img.src = LOGO_URL;
  });
}

/**
 * Crea la instancia de jsPDF validando que el CDN esté disponible.
 * @returns {any}
 */
function createPdfDoc() {
  const jsPDFCtor = window.jspdf && window.jspdf.jsPDF;
  if (typeof jsPDFCtor !== 'function') {
    throw new Error(
      'No se pudo cargar la librería jsPDF. Verifica tu conexión a internet e intenta nuevamente.'
    );
  }
  return new jsPDFCtor({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });
}

/**
 * Dibuja el encabezado corporativo Navy #0B1F3A con logo o fallback a texto.
 * @param {any} doc
 * @param {{ title: string, courseId: string, courseName?: string | null, sessionId?: string | null, generatedAt: string }} meta
 * @param {{ dataUrl: string, width: number, height: number } | null} logo
 * @returns {number} Coordenada Y donde continuar dibujando
 */
function drawPdfHeader(doc, meta, logo) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const headerHeight = 104;

  // Fondo Navy #0B1F3A
  doc.setFillColor(11, 31, 58);
  doc.rect(0, 0, pageWidth, headerHeight, 'F');

  // Franja inferior acento cian #06B6D4
  doc.setFillColor(6, 182, 212);
  doc.rect(0, headerHeight - 3, pageWidth, 3, 'F');

  const marginX = 36;

  // Logo a la derecha sobre contenedor blanco limpio, o texto limpio si falla
  if (logo && logo.dataUrl) {
    const maxW = 126;
    const maxH = 38;
    const ratio = Math.min(maxW / logo.width, maxH / logo.height);
    const drawW = logo.width * ratio;
    const drawH = logo.height * ratio;
    const boxX = pageWidth - marginX - drawW - 10;
    const boxY = 18;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(boxX, boxY, drawW + 10, drawH + 10, 4, 4, 'F');
    doc.addImage(logo.dataUrl, 'JPEG', boxX + 5, boxY + 5, drawW, drawH);
  } else {
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text('QuickPass Access', pageWidth - marginX, 34, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('Ziruma Cloud Consulting', pageWidth - marginX, 46, { align: 'right' });
  }

  // Título y metadatos a la izquierda
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(meta.title, marginX, 34);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  const session = getAuthSession();
  const maxTextWidth = pageWidth - marginX * 2 - 150;
  const fitLine = (text) => {
    const lines = doc.splitTextToSize(String(text), maxTextWidth);
    return lines.length > 1 ? `${lines[0]}…` : lines[0];
  };
  const scope = meta.sessionId ? `Sesión ${meta.sessionId}` : 'Todas las sesiones';
  const responsible = session?.organizer_name ? `Responsable: ${session.organizer_name}   |   ` : '';

  doc.text(fitLine(session?.org_name || session?.org_id || ''), marginX, 51);
  doc.text(fitLine(meta.courseName || meta.courseId), marginX, 65);

  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(fitLine(`${meta.courseId}   |   ${scope}`), marginX, 78);
  doc.text(
    fitLine(`${responsible}Emitido: ${formatLocalDateTime(meta.generatedAt)}`),
    marginX,
    91
  );

  return headerHeight + 18;
}

/**
 * Dibuja las 5 tarjetas de KPIs en el PDF.
 * @param {any} doc
 * @param {number} startY
 * @param {Array<{ label: string, value: string, accent: [number, number, number] }>} kpis
 * @returns {number} Coordenada Y siguiente
 */
function drawPdfKpis(doc, startY, kpis) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 36;
  const gap = 8;
  const usableW = pageWidth - marginX * 2;
  const cardW = (usableW - gap * (kpis.length - 1)) / kpis.length;
  const cardH = 54;

  kpis.forEach((kpi, idx) => {
    const x = marginX + idx * (cardW + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, startY, cardW, cardH, 6, 6, 'FD');

    // Barra superior de color
    doc.setFillColor(kpi.accent[0], kpi.accent[1], kpi.accent[2]);
    doc.rect(x + 1, startY + 1, cardW - 2, 3, 'F');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(kpi.label, x + 8, startY + 20);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(15, 23, 42);
    doc.text(String(kpi.value), x + 8, startY + 41);
  });

  return startY + cardH + 18;
}

/**
 * Agrega espacio para firma del docente/organizador al final del documento
 * y numeración "Página X de Y" + pie corporativo en todas las páginas.
 * @param {any} doc
 */
function finalizePdfFootersAndSignature(doc) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 36;

  // Bloque de firma en la última página
  const lastTableY = doc.lastAutoTable ? doc.lastAutoTable.finalY : 200;
  let sigY = lastTableY + 42;
  if (sigY > pageHeight - 95) {
    doc.addPage();
    sigY = 90;
  }

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.7);
  doc.line(marginX, sigY, marginX + 210, sigY);
  doc.line(pageWidth - marginX - 150, sigY, pageWidth - marginX, sigY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Firma del docente / organizador', marginX, sigY + 13);
  doc.text('Fecha de conformidad', pageWidth - marginX - 150, sigY + 13);

  // Numeración y pie corporativo en todas las páginas
  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 36, pageWidth - marginX, pageHeight - 36);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'QuickPass Access · Powered by Ziruma Cloud Consulting',
      marginX,
      pageHeight - 22
    );
    doc.text(
      `Página ${i} de ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 22,
      { align: 'right' }
    );
  }
}

/**
 * Descarga el Informe PDF de una sesión específica.
 * @param {Object} data - SessionSummaryResponse
 */
export async function downloadSessionPdf(data) {
  const doc = createPdfDoc();
  const logo = await loadLogoAsDataUrl();

  let y = drawPdfHeader(
    doc,
    {
      title: 'Informe de Asistencia por Sesión',
      courseId: data.course_id,
      courseName: data.course_name,
      sessionId: data.session_id,
      generatedAt: data.generated_at || new Date().toISOString(),
    },
    logo
  );

  const s = data.summary || {
    registered: 0,
    checked_in: 0,
    cancelled: 0,
    total_active: 0,
    attendance_rate_pct: 0,
  };
  const totalIssued = s.registered + s.checked_in + s.cancelled;

  y = drawPdfKpis(doc, y, [
    { label: 'Total emitidos', value: String(totalIssued), accent: [11, 31, 58] },
    { label: 'Ingresados', value: String(s.checked_in), accent: [4, 120, 87] },
    { label: 'Pendientes', value: String(s.registered), accent: [29, 78, 216] },
    { label: 'Anulados', value: String(s.cancelled), accent: [220, 38, 38] },
    {
      label: '% Asistencia',
      value: `${Number(s.attendance_rate_pct || 0).toFixed(1)}%`,
      accent: [6, 182, 212],
    },
  ]);

  const tickets = Array.isArray(data.tickets) ? data.tickets : [];
  const bodyRows = tickets.map((t, idx) => [
    String(idx + 1),
    t.ticket_id,
    t.attendee_name,
    t.attendee_id,
    t.status,
    t.checked_in_at ? formatLocalDateTime(t.checked_in_at) : '—',
    t.operator_id || '—',
  ]);

  doc.autoTable({
    startY: y,
    margin: { left: 36, right: 36, bottom: 52 },
    head: [['#', 'Código', 'Asistente', 'Identificador', 'Estado', 'Hora ingreso', 'Operador']],
    body: bodyRows.length > 0 ? bodyRows : [['—', '—', 'Sin registros en esta sesión', '—', '—', '—', '—']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 5,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [11, 31, 58],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 24, halign: 'center' },
      1: { cellWidth: 74 },
      4: { cellWidth: 58 },
    },
  });

  finalizePdfFootersAndSignature(doc);
  doc.save(
    `informe_sesion_${safeFileSegment(data.course_id)}_${safeFileSegment(data.session_id)}.pdf`
  );
}

/**
 * Descarga el Informe PDF consolidado del curso (resumen por sesión + matriz por estudiante).
 * @param {Object} data - CourseConsolidatedSummaryResponse
 */
export async function downloadCoursePdf(data) {
  const doc = createPdfDoc();
  const logo = await loadLogoAsDataUrl();

  let y = drawPdfHeader(
    doc,
    {
      title: 'Informe Consolidado del Curso',
      courseId: data.course_id,
      courseName: data.course_name,
      sessionId: null,
      generatedAt: data.generated_at || new Date().toISOString(),
    },
    logo
  );

  const g = data.global_summary || {
    total_sessions: 0,
    total_active_enrollments: 0,
    total_checked_in: 0,
    total_cancelled: 0,
    attendance_rate_pct: 0,
  };
  const totalIssued = g.total_active_enrollments + g.total_cancelled;
  const totalPending = Math.max(0, g.total_active_enrollments - g.total_checked_in);

  y = drawPdfKpis(doc, y, [
    { label: 'Total emitidos', value: String(totalIssued), accent: [11, 31, 58] },
    { label: 'Ingresados', value: String(g.total_checked_in), accent: [4, 120, 87] },
    { label: 'Pendientes', value: String(totalPending), accent: [29, 78, 216] },
    { label: 'Anulados', value: String(g.total_cancelled), accent: [220, 38, 38] },
    {
      label: '% Asistencia',
      value: `${Number(g.attendance_rate_pct || 0).toFixed(1)}%`,
      accent: [6, 182, 212],
    },
  ]);

  // Tabla 1: Resumen por sesión
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(11, 31, 58);
  doc.text('1. Resumen por sesión', 36, y);

  const bySession = Array.isArray(data.by_session) ? data.by_session : [];
  const sessionRows = bySession.map((s) => [
    s.session_id,
    String(s.registered + s.checked_in + s.cancelled),
    String(s.checked_in),
    String(s.registered),
    String(s.cancelled),
    `${Number(s.attendance_rate_pct || 0).toFixed(1)}%`,
  ]);

  doc.autoTable({
    startY: y + 8,
    margin: { left: 36, right: 36, bottom: 52 },
    head: [['Sesión', 'Emitidos', 'Ingresados', 'Pendientes', 'Anulados', '% Asistencia']],
    body: sessionRows.length > 0 ? sessionRows : [['—', '0', '0', '0', '0', '0.0%']],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 5,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [29, 78, 216],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  // Tabla 2: Matriz de cumplimiento por estudiante
  const nextY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y + 80) + 22;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(11, 31, 58);
  doc.text('2. Cumplimiento acumulado por estudiante', 36, nextY);

  const sessionIds = bySession.map((s) => s.session_id);
  const byAttendee = Array.isArray(data.by_attendee) ? data.by_attendee : [];
  const attendeeRows = byAttendee.map((a) => [
    a.attendee_name,
    a.attendee_id,
    `${a.sessions_attended} / ${a.total_sessions}`,
    `${Number(a.attendance_rate_pct || 0).toFixed(1)}%`,
    ...sessionIds.map((sid) => (a.sessions_detail && a.sessions_detail[sid]) || '—'),
  ]);

  doc.autoTable({
    startY: nextY + 8,
    margin: { left: 36, right: 36, bottom: 52 },
    head: [['Estudiante', 'Identificador', 'Asistencia', '%', ...sessionIds]],
    body:
      attendeeRows.length > 0
        ? attendeeRows
        : [['Sin asistentes registrados', '—', '0 / 0', '0.0%', ...sessionIds.map(() => '—')]],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 4.5,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [11, 31, 58],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  finalizePdfFootersAndSignature(doc);
  doc.save(`informe_consolidado_${safeFileSegment(data.course_id)}.pdf`);
}
