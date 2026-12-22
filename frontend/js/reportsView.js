/**
 * QuickPass Access — Vista Resumen e Informes (Iteración 3)
 * - Conmutador Sesión actual vs. Consolidado del curso
 * - Botones fijos Descargar Informe (PDF) y Exportar Datos (CSV)
 * - 5 tarjetas KPI con íconos en contenedores pastel semánticos y qp-tabular
 * - Tarjeta Distribución de asistencia con barra apilada de 3 segmentos + leyenda
 * - Modo Sesión: buscador en vivo, vista responsiva, Copiar enlace, Ver QR modal y Anular pase
 * - Modo Consolidado: resumen por sesión + matriz por estudiante
 * - Bloque inferior: Cursos recientes en este dispositivo (1 clic)
 */

import { getCourseSummary, cancelTicket, listCourses } from './api.js?v=2.5';
import { getAuthSession } from './config.js?v=2.5';
import { esc, openModal, closeModal } from './ui.js?v=2.5';
import { renderQr, downloadQrPng, formatLocalDateTime } from './qr.js?v=2.5';
import {
  buildPublicPassUrl,
  buildWhatsAppShareUrl,
  buildEmailShareUrl,
  copyTextToClipboard,
} from './share.js?v=2.5';
import {
  exportSessionCsv,
  exportCourseCsv,
  downloadSessionPdf,
  downloadCoursePdf,
} from './reportExporter.js?v=2.5';

let mountedContainer = null;
let getContextFn = () => ({ course_id: '', session_id: '' });
let onDataChangedFn = () => {};
let onSelectCourseFn = () => {};

let viewMode = 'session'; // 'session' | 'consolidated'
let searchTerm = '';
let lastData = null;
let reportRequest = 0;
let modalTicket = null;
let pendingCancelTicket = null;
let els = {};

/**
 * Retorna el HTML de un pill semántico de estado.
 * @param {string} status
 * @param {boolean} [compact=false]
 * @returns {string}
 */
function renderStatusBadge(status, compact = false) {
  const sizeCls = compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs';
  if (status === 'ingresado') {
    return `<span class="inline-flex items-center rounded-full font-semibold border bg-qp-success-soft text-qp-success-text border-qp-success-border ${sizeCls}">Ingresado</span>`;
  }
  if (status === 'anulado') {
    return `<span class="inline-flex items-center rounded-full font-semibold border bg-qp-danger-soft text-qp-danger-text border-qp-danger-border ${sizeCls}">Anulado</span>`;
  }
  if (status === 'registrado') {
    return `<span class="inline-flex items-center rounded-full font-semibold border bg-qp-primary-soft text-qp-primary border-qp-primary-border ${sizeCls}">Registrado</span>`;
  }
  return `<span class="inline-flex items-center rounded-full font-medium text-qp-text-muted ${sizeCls}">—</span>`;
}

/**
 * Construye el esqueleto principal de #tab-reports.
 * @param {HTMLElement} container
 */
function buildReportsMarkup(container) {
  container.innerHTML = `
    <div class="space-y-5 min-w-0">

      <!-- 1. Barra superior: conmutador de modo + acciones PDF / CSV -->
      <section
        aria-label="Controles de informe"
        class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3"
      >
        <!-- Conmutador de 2 modos -->
        <div
          role="tablist"
          aria-label="Modo de reporte"
          class="inline-grid grid-cols-2 bg-qp-subtle p-1 rounded-xl border border-qp-border w-full lg:w-auto"
        >
          <button
            type="button"
            role="tab"
            data-el="mode-session-btn"
            class="min-h-[44px] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
          >
            Sesión <span data-el="mode-session-label" class="font-mono">S01</span>
          </button>
          <button
            type="button"
            role="tab"
            data-el="mode-consolidated-btn"
            class="min-h-[44px] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
          >
            Todo el curso
          </button>
        </div>

        <!-- Botones fijos de acción principal -->
        <div class="grid grid-cols-1 min-[360px]:grid-cols-2 sm:flex gap-2.5 w-full lg:w-auto">
          <button
            type="button"
            data-el="download-pdf-btn"
            class="min-h-[44px] px-3 sm:px-4 py-2.5 inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover active:bg-qp-primary-active rounded-xl shadow-qp-xs transition-colors whitespace-nowrap"
          >
            <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m.75 12 3 3m0 0 3-3m-3 3v-6m-1.5-9H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
            </svg>
            <span><span class="hidden sm:inline">Descargar </span>Informe PDF</span>
          </button>

          <button
            type="button"
            data-el="export-csv-btn"
            class="min-h-[44px] px-3 sm:px-4 py-2.5 inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm font-semibold text-qp-navy bg-qp-surface hover:bg-qp-subtle border border-qp-border-strong rounded-xl transition-colors whitespace-nowrap"
          >
            <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            <span><span class="hidden sm:inline">Exportar </span>Datos CSV</span>
          </button>
        </div>
      </section>

      <!-- Alerta inline de errores -->
      <div
        data-el="reports-error"
        role="alert"
        class="hidden text-sm bg-qp-danger-soft text-qp-danger-text border border-qp-danger-border rounded-xl px-4 py-3"
      ></div>

      <!-- 2. Bloque de 5 KPIs con íconos en contenedores pastel semánticos -->
      <section aria-label="Indicadores clave" class="grid grid-cols-2 md:grid-cols-5 gap-2.5 sm:gap-3">
        <!-- Total emitidos -->
        <div class="bg-qp-surface border border-qp-border rounded-2xl p-3 sm:p-4 shadow-qp-xs">
          <div class="flex items-center justify-between gap-2 mb-1.5 sm:mb-2.5">
            <span class="text-xs font-semibold text-qp-text-secondary">Total emitidos</span>
            <span class="w-8 h-8 rounded-lg bg-qp-subtle text-qp-navy flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 6v.75m0 3v.75m0 3v.75m0 3V18m-9-5.25h5.25M7.5 15h3M3.375 5.25c-.621 0-1.125.504-1.125 1.125v3.026a2.999 2.999 0 0 1 0 5.198v3.026c0 .621.504 1.125 1.125 1.125h17.25c.621 0 1.125-.504 1.125-1.125v-3.026a2.999 2.999 0 0 1 0-5.198V6.375c0-.621-.504-1.125-1.125-1.125H3.375Z" />
              </svg>
            </span>
          </div>
          <p data-el="kpi-issued" class="text-2xl font-extrabold text-qp-text-primary qp-tabular">0</p>
        </div>

        <!-- Ingresados -->
        <div class="bg-qp-surface border border-qp-border rounded-2xl p-3 sm:p-4 shadow-qp-xs">
          <div class="flex items-center justify-between gap-2 mb-1.5 sm:mb-2.5">
            <span class="text-xs font-semibold text-qp-text-secondary">Ingresados</span>
            <span class="w-8 h-8 rounded-lg bg-qp-success-soft text-qp-success-text border border-qp-success-border flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5" />
              </svg>
            </span>
          </div>
          <p data-el="kpi-checked-in" class="text-2xl font-extrabold text-qp-success-text qp-tabular">0</p>
        </div>

        <!-- Pendientes -->
        <div class="bg-qp-surface border border-qp-border rounded-2xl p-3 sm:p-4 shadow-qp-xs">
          <div class="flex items-center justify-between gap-2 mb-1.5 sm:mb-2.5">
            <span class="text-xs font-semibold text-qp-text-secondary">Pendientes</span>
            <span class="w-8 h-8 rounded-lg bg-qp-primary-soft text-qp-primary border border-qp-primary-border flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
              </svg>
            </span>
          </div>
          <p data-el="kpi-pending" class="text-2xl font-extrabold text-qp-primary qp-tabular">0</p>
        </div>

        <!-- Anulados -->
        <div class="bg-qp-surface border border-qp-border rounded-2xl p-3 sm:p-4 shadow-qp-xs">
          <div class="flex items-center justify-between gap-2 mb-1.5 sm:mb-2.5">
            <span class="text-xs font-semibold text-qp-text-secondary">Anulados</span>
            <span class="w-8 h-8 rounded-lg bg-qp-danger-soft text-qp-danger-text border border-qp-danger-border flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </span>
          </div>
          <p data-el="kpi-cancelled" class="text-2xl font-extrabold text-qp-danger-text qp-tabular">0</p>
        </div>

        <!-- % Asistencia (sobre activos) -->
        <div class="col-span-2 md:col-span-1 bg-qp-surface border border-qp-border rounded-2xl p-3 sm:p-4 shadow-qp-xs">
          <div class="flex items-center justify-between gap-2 mb-1.5 sm:mb-2.5">
            <span class="text-xs font-semibold text-qp-text-secondary">% Asistencia</span>
            <span class="w-8 h-8 rounded-lg bg-qp-cyan-soft text-qp-cyan-text border border-qp-primary-border flex items-center justify-center shrink-0" aria-hidden="true">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z" />
              </svg>
            </span>
          </div>
          <p data-el="kpi-rate" class="text-2xl font-extrabold text-qp-navy qp-tabular">0.0%</p>
          <p class="text-[11px] text-qp-text-muted mt-0.5">Sobre pases activos</p>
        </div>
      </section>

      <!-- 3. Tarjeta "Distribución de asistencia" con barra apilada de 3 segmentos -->
      <section
        aria-label="Distribución de asistencia"
        class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-5 space-y-3"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-qp-text-primary">Distribución de asistencia</h3>
          <span data-el="dist-subtitle" class="text-xs text-qp-text-secondary qp-tabular">0 pases emitidos</span>
        </div>

        <div
          class="w-full h-3.5 bg-qp-subtle rounded-full overflow-hidden flex"
          role="img"
          aria-label="Barra proporcional de ingresados, pendientes y anulados"
        >
          <div data-el="bar-checked-in" class="h-full bg-qp-success transition-all duration-300" style="width: 0%"></div>
          <div data-el="bar-pending" class="h-full bg-qp-primary transition-all duration-300" style="width: 0%"></div>
          <div data-el="bar-cancelled" class="h-full bg-qp-danger transition-all duration-300" style="width: 0%"></div>
        </div>

        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-qp-text-secondary qp-tabular">
          <span class="inline-flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded-full bg-qp-success"></span>
            Ingresados: <strong data-el="legend-checked-in" class="text-qp-text-primary">0</strong>
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded-full bg-qp-primary"></span>
            Pendientes: <strong data-el="legend-pending" class="text-qp-text-primary">0</strong>
          </span>
          <span class="inline-flex items-center gap-1.5">
            <span class="w-2.5 h-2.5 rounded-full bg-qp-danger"></span>
            Anulados: <strong data-el="legend-cancelled" class="text-qp-text-primary">0</strong>
          </span>
        </div>
      </section>

      <!-- 4A. Contenido modo SESIÓN ACTUAL -->
      <section
        data-el="session-panel"
        aria-label="Listado de asistentes de la sesión"
        class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-4 sm:p-5 space-y-4"
      >
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 class="text-base font-bold text-qp-text-primary">Listado de asistentes</h3>
            <p data-el="session-count-label" class="text-xs text-qp-text-secondary mt-0.5">0 registros</p>
          </div>

          <div class="w-full sm:w-80">
            <label for="reports-search-input" class="sr-only">Buscar asistente o código</label>
            <input
              id="reports-search-input"
              data-el="search-input"
              type="search"
              placeholder="Buscar nombre, correo o código…"
              class="w-full min-h-[44px] px-3.5 py-2 text-base bg-qp-canvas border border-qp-border-strong rounded-xl text-qp-text-primary placeholder:text-qp-text-muted focus:bg-qp-surface focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
            />
          </div>
        </div>

        <!-- Tarjetas (< xl): la tabla con acciones no cabe sin desplazamiento horizontal -->
        <div data-el="session-cards-mobile" class="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden"></div>

        <!-- Tabla escritorio (xl:) -->
        <div class="hidden xl:block overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="bg-qp-subtle text-qp-text-secondary text-xs uppercase tracking-wide border-y border-qp-border">
                <th class="py-3 px-3 font-semibold">Asistente</th>
                <th class="py-3 px-3 font-semibold">Código</th>
                <th class="py-3 px-3 font-semibold">Estado</th>
                <th class="py-3 px-3 font-semibold">Hora de ingreso</th>
                <th class="py-3 px-3 font-semibold text-right">Acciones</th>
              </tr>
            </thead>
            <tbody data-el="session-table-body" class="divide-y divide-qp-border text-sm"></tbody>
          </table>
        </div>
      </section>

      <!-- 4B. Contenido modo CONSOLIDADO DEL CURSO -->
      <div data-el="consolidated-panel" class="hidden space-y-5">
        <!-- Tabla resumen por sesión -->
        <section
          aria-label="Resumen por sesión"
          class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-4 sm:p-5 space-y-3"
        >
          <h3 class="text-base font-bold text-qp-text-primary">Resumen por sesión</h3>
          <div class="overflow-x-auto -mx-1 px-1">
            <table class="w-full text-left border-collapse min-w-[520px]">
              <thead>
                <tr class="bg-qp-subtle text-qp-text-secondary text-xs uppercase tracking-wide border-y border-qp-border">
                  <th class="qp-sticky-col py-2.5 px-3 font-semibold">Sesión</th>
                  <th class="py-2.5 px-3 font-semibold text-right">Emitidos</th>
                  <th class="py-2.5 px-3 font-semibold text-right">Ingresados</th>
                  <th class="py-2.5 px-3 font-semibold text-right">Pendientes</th>
                  <th class="py-2.5 px-3 font-semibold text-right">Anulados</th>
                  <th class="py-2.5 px-3 font-semibold text-right">% Asistencia</th>
                </tr>
              </thead>
              <tbody data-el="consolidated-sessions-body" class="divide-y divide-qp-border text-sm qp-tabular"></tbody>
            </table>
          </div>
        </section>

        <!-- Tabla cumplimiento por estudiante -->
        <section
          aria-label="Cumplimiento por estudiante"
          class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-4 sm:p-5 space-y-3"
        >
          <h3 class="text-base font-bold text-qp-text-primary">Cumplimiento por estudiante</h3>
          <p class="sm:hidden text-xs text-qp-text-secondary">Desliza la tabla para ver todas las sesiones.</p>
          <div class="overflow-x-auto -mx-1 px-1">
            <table class="w-full text-left border-collapse min-w-[480px]">
              <thead data-el="consolidated-attendees-head"></thead>
              <tbody data-el="consolidated-attendees-body" class="divide-y divide-qp-border text-sm"></tbody>
            </table>
          </div>
        </section>
      </div>

      <!-- 5. Bloque compacto: Eventos de tu organización (aislados por org_id) -->
      <section
        aria-label="Eventos de tu organización"
        class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-4 sm:p-5 space-y-2.5"
      >
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-qp-text-primary">
            Eventos de tu organización (<span data-el="reports-org-badge" class="font-mono text-qp-primary">—</span>)
          </h3>
          <span class="text-xs text-qp-text-muted">Aislados · Cambio en 1 clic</span>
        </div>
        <div data-el="recent-courses-list" class="flex flex-wrap gap-2"></div>
      </section>

    </div>

    <!-- Modal Ver QR -->
    <div
      data-el="qr-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
      class="hidden fixed inset-0 z-50 qp-modal-backdrop flex items-center justify-center p-4"
    >
      <div class="qp-modal-panel w-full max-w-sm bg-qp-surface border border-qp-border rounded-2xl shadow-qp-md">
        <div class="bg-qp-navy text-white px-5 py-4 rounded-t-2xl flex items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="text-[11px] font-semibold uppercase tracking-wider text-qp-cyan">Código QR del pase</p>
            <h4 id="qr-modal-title" data-el="qr-modal-name" class="text-base font-bold truncate">—</h4>
          </div>
          <button
            type="button"
            data-el="qr-modal-close"
            aria-label="Cerrar modal"
            class="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-white/80 hover:text-white hover:bg-white/10"
          >
            ✕
          </button>
        </div>

        <div class="p-5 flex flex-col items-center text-center space-y-4">
          <div data-el="qr-modal-status"></div>
          <div class="qp-qr-frame inline-flex">
            <div data-el="qr-modal-canvas"></div>
          </div>
          <p data-el="qr-modal-code" class="qp-ticket-code text-sm font-bold text-qp-navy">—</p>
          <div class="w-full grid grid-cols-1 min-[360px]:grid-cols-2 gap-2.5">
            <button
              type="button"
              data-el="qr-modal-copy"
              class="min-h-[44px] px-3 py-2 text-sm font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover rounded-xl whitespace-nowrap"
            >
              <span data-btn-label>Copiar enlace</span>
            </button>
            <button
              type="button"
              data-el="qr-modal-download"
              class="min-h-[44px] px-3 py-2 text-sm font-semibold text-qp-navy bg-qp-subtle hover:bg-qp-border border border-qp-border-strong rounded-xl whitespace-nowrap"
            >
              Descargar PNG
            </button>
          </div>
          <div class="w-full grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-qp-border">
            <a
              data-el="qr-modal-whatsapp"
              href="#"
              target="_blank"
              rel="noopener noreferrer"
              class="min-h-[44px] px-3 py-2 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-qp-navy bg-qp-surface hover:bg-qp-subtle border border-qp-border-strong rounded-xl transition-colors"
            >
              <svg class="w-4 h-4 text-qp-text-secondary shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z" />
              </svg>
              <span>Enviar por WhatsApp</span>
            </a>
            <a
              data-el="qr-modal-email"
              href="#"
              class="min-h-[44px] px-3 py-2 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-qp-navy bg-qp-surface hover:bg-qp-subtle border border-qp-border-strong rounded-xl transition-colors"
            >
              <svg class="w-4 h-4 text-qp-text-secondary shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75" />
              </svg>
              <span>Enviar por correo</span>
            </a>
          </div>
        </div>
      </div>
    </div>

    <!-- Modal confirmación de anulación -->
    <div
      data-el="cancel-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cancel-modal-title"
      class="hidden fixed inset-0 z-50 qp-modal-backdrop flex items-center justify-center p-4"
    >
      <div class="qp-modal-panel w-full max-w-md bg-qp-surface border border-qp-border rounded-2xl shadow-qp-md p-5 sm:p-6 space-y-4">
        <div class="space-y-1.5">
          <h4 id="cancel-modal-title" class="text-lg font-bold text-qp-text-primary">
            ¿Anular este pase?
          </h4>
          <p data-el="cancel-modal-desc" class="text-sm text-qp-text-secondary"></p>
        </div>
        <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
          <button
            type="button"
            data-el="cancel-modal-dismiss"
            class="min-h-[44px] px-4 py-2 text-sm font-semibold text-qp-text-secondary bg-qp-subtle hover:bg-qp-border rounded-xl"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-el="cancel-modal-confirm"
            class="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-qp-danger hover:bg-qp-danger-text rounded-xl"
          >
            Sí, anular pase
          </button>
        </div>
      </div>
    </div>
  `;

  els = {
    modeSessionBtn: container.querySelector('[data-el="mode-session-btn"]'),
    modeSessionLabel: container.querySelector('[data-el="mode-session-label"]'),
    modeConsolidatedBtn: container.querySelector('[data-el="mode-consolidated-btn"]'),
    downloadPdfBtn: container.querySelector('[data-el="download-pdf-btn"]'),
    exportCsvBtn: container.querySelector('[data-el="export-csv-btn"]'),
    errorBox: container.querySelector('[data-el="reports-error"]'),
    kpiIssued: container.querySelector('[data-el="kpi-issued"]'),
    kpiCheckedIn: container.querySelector('[data-el="kpi-checked-in"]'),
    kpiPending: container.querySelector('[data-el="kpi-pending"]'),
    kpiCancelled: container.querySelector('[data-el="kpi-cancelled"]'),
    kpiRate: container.querySelector('[data-el="kpi-rate"]'),
    distSubtitle: container.querySelector('[data-el="dist-subtitle"]'),
    barCheckedIn: container.querySelector('[data-el="bar-checked-in"]'),
    barPending: container.querySelector('[data-el="bar-pending"]'),
    barCancelled: container.querySelector('[data-el="bar-cancelled"]'),
    legendCheckedIn: container.querySelector('[data-el="legend-checked-in"]'),
    legendPending: container.querySelector('[data-el="legend-pending"]'),
    legendCancelled: container.querySelector('[data-el="legend-cancelled"]'),
    sessionPanel: container.querySelector('[data-el="session-panel"]'),
    sessionCountLabel: container.querySelector('[data-el="session-count-label"]'),
    searchInput: container.querySelector('[data-el="search-input"]'),
    sessionCardsMobile: container.querySelector('[data-el="session-cards-mobile"]'),
    sessionTableBody: container.querySelector('[data-el="session-table-body"]'),
    consolidatedPanel: container.querySelector('[data-el="consolidated-panel"]'),
    consolidatedSessionsBody: container.querySelector('[data-el="consolidated-sessions-body"]'),
    consolidatedAttendeesHead: container.querySelector('[data-el="consolidated-attendees-head"]'),
    consolidatedAttendeesBody: container.querySelector('[data-el="consolidated-attendees-body"]'),
    reportsOrgBadge: container.querySelector('[data-el="reports-org-badge"]'),
    recentCoursesList: container.querySelector('[data-el="recent-courses-list"]'),
    qrModal: container.querySelector('[data-el="qr-modal"]'),
    qrModalName: container.querySelector('[data-el="qr-modal-name"]'),
    qrModalStatus: container.querySelector('[data-el="qr-modal-status"]'),
    qrModalCanvas: container.querySelector('[data-el="qr-modal-canvas"]'),
    qrModalCode: container.querySelector('[data-el="qr-modal-code"]'),
    qrModalClose: container.querySelector('[data-el="qr-modal-close"]'),
    qrModalCopy: container.querySelector('[data-el="qr-modal-copy"]'),
    qrModalDownload: container.querySelector('[data-el="qr-modal-download"]'),
    qrModalWhatsApp: container.querySelector('[data-el="qr-modal-whatsapp"]'),
    qrModalEmail: container.querySelector('[data-el="qr-modal-email"]'),
    cancelModal: container.querySelector('[data-el="cancel-modal"]'),
    cancelModalDesc: container.querySelector('[data-el="cancel-modal-desc"]'),
    cancelModalDismiss: container.querySelector('[data-el="cancel-modal-dismiss"]'),
    cancelModalConfirm: container.querySelector('[data-el="cancel-modal-confirm"]'),
  };
}

/**
 * Actualiza estilos activos del conmutador de 2 modos.
 */
function syncModeToggleUi() {
  const isSession = viewMode === 'session';

  els.modeSessionBtn.setAttribute('aria-selected', String(isSession));
  els.modeConsolidatedBtn.setAttribute('aria-selected', String(!isSession));

  els.modeSessionBtn.classList.toggle('bg-qp-surface', isSession);
  els.modeSessionBtn.classList.toggle('text-qp-primary', isSession);
  els.modeSessionBtn.classList.toggle('shadow-qp-xs', isSession);
  els.modeSessionBtn.classList.toggle('text-qp-text-secondary', !isSession);

  els.modeConsolidatedBtn.classList.toggle('bg-qp-surface', !isSession);
  els.modeConsolidatedBtn.classList.toggle('text-qp-primary', !isSession);
  els.modeConsolidatedBtn.classList.toggle('shadow-qp-xs', !isSession);
  els.modeConsolidatedBtn.classList.toggle('text-qp-text-secondary', isSession);

  els.sessionPanel.classList.toggle('hidden', !isSession);
  els.consolidatedPanel.classList.toggle('hidden', isSession);
}

/**
 * Renderiza los 5 KPIs y la barra apilada de distribución.
 * @param {{ issued: number, checkedIn: number, pending: number, cancelled: number, ratePct: number }} stats
 */
function renderKpisAndDistribution({ issued, checkedIn, pending, cancelled, ratePct }) {
  els.kpiIssued.textContent = String(issued);
  els.kpiCheckedIn.textContent = String(checkedIn);
  els.kpiPending.textContent = String(pending);
  els.kpiCancelled.textContent = String(cancelled);
  els.kpiRate.textContent = `${Number(ratePct || 0).toFixed(1)}%`;

  els.distSubtitle.textContent = `${issued} ${issued === 1 ? 'pase emitido' : 'pases emitidos'}`;

  const checkedPct = issued > 0 ? (checkedIn / issued) * 100 : 0;
  const pendingPct = issued > 0 ? (pending / issued) * 100 : 0;
  const cancelledPct = issued > 0 ? (cancelled / issued) * 100 : 0;

  els.barCheckedIn.style.width = `${checkedPct}%`;
  els.barPending.style.width = `${pendingPct}%`;
  els.barCancelled.style.width = `${cancelledPct}%`;

  els.legendCheckedIn.textContent = `${checkedIn} (${checkedPct.toFixed(0)}%)`;
  els.legendPending.textContent = `${pending} (${pendingPct.toFixed(0)}%)`;
  els.legendCancelled.textContent = `${cancelled} (${cancelledPct.toFixed(0)}%)`;
}

/**
 * Renderiza la lista filtrada de asistentes en modo Sesión actual (móvil + escritorio).
 */
function renderSessionTickets() {
  if (!lastData || lastData.mode !== 'session_detail') return;

  const allTickets = Array.isArray(lastData.tickets) ? lastData.tickets : [];
  const query = searchTerm.trim().toLowerCase();

  const filtered = query
    ? allTickets.filter(
        (t) =>
          String(t.attendee_name).toLowerCase().includes(query) ||
          String(t.attendee_id).toLowerCase().includes(query) ||
          String(t.ticket_id).toLowerCase().includes(query)
      )
    : allTickets;

  els.sessionCountLabel.textContent =
    filtered.length === allTickets.length
      ? `${allTickets.length} registros en ${lastData.session_id}`
      : `${filtered.length} de ${allTickets.length} registros`;

  if (filtered.length === 0) {
    const emptyMsg = query
      ? 'No hay asistentes que coincidan con tu búsqueda.'
      : 'Aún no hay pases registrados en esta sesión.';
    els.sessionCardsMobile.innerHTML = `<p class="md:col-span-2 text-sm text-qp-text-secondary text-center py-6">${esc(emptyMsg)}</p>`;
    els.sessionTableBody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-sm text-qp-text-secondary">${esc(emptyMsg)}</td></tr>`;
    return;
  }

  // Tarjetas (< xl)
  els.sessionCardsMobile.innerHTML = filtered
    .map((t) => {
      const timeStr = t.checked_in_at
        ? formatLocalDateTime(t.checked_in_at)
        : t.status === 'anulado' && t.cancelled_at
          ? `Anulado: ${formatLocalDateTime(t.cancelled_at)}`
          : 'Sin ingreso';
      const cancelBtn =
        t.status === 'registrado'
          ? `<button type="button" data-row-action="cancel" data-ticket-id="${esc(t.ticket_id)}" class="min-h-[44px] px-3 py-2 text-xs font-semibold text-qp-danger-text bg-qp-danger-soft border border-qp-danger-border rounded-lg whitespace-nowrap">Anular</button>`
          : '';
      return `
        <div class="bg-qp-canvas border border-qp-border rounded-xl p-3.5 space-y-2.5">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <p class="text-sm font-bold text-qp-text-primary break-words">${esc(t.attendee_name)}</p>
              <p class="text-xs text-qp-text-secondary break-all">${esc(t.attendee_id)}</p>
            </div>
            ${renderStatusBadge(t.status, true)}
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-qp-text-secondary pt-1 border-t border-qp-border">
            <span class="qp-ticket-code font-semibold text-qp-navy">${esc(t.ticket_id)}</span>
            <span>${esc(timeStr)}</span>
          </div>
          <div class="flex flex-wrap gap-2 pt-1">
            <button type="button" data-row-action="copy" data-ticket-id="${esc(t.ticket_id)}" class="flex-1 min-w-[110px] min-h-[44px] px-3 py-2 text-xs font-semibold text-qp-primary bg-qp-surface border border-qp-primary-border rounded-lg whitespace-nowrap">Copiar enlace</button>
            <button type="button" data-row-action="qr" data-ticket-id="${esc(t.ticket_id)}" class="min-h-[44px] px-3 py-2 text-xs font-semibold text-qp-navy bg-qp-surface border border-qp-border-strong rounded-lg whitespace-nowrap">Ver QR</button>
            ${cancelBtn}
          </div>
        </div>
      `;
    })
    .join('');

  // Tabla escritorio (xl:)
  els.sessionTableBody.innerHTML = filtered
    .map((t) => {
      const timeStr = t.checked_in_at
        ? formatLocalDateTime(t.checked_in_at)
        : t.status === 'anulado' && t.cancelled_at
          ? `Anulado ${formatLocalDateTime(t.cancelled_at)}`
          : '—';
      const cancelBtn =
        t.status === 'registrado'
          ? `<button type="button" data-row-action="cancel" data-ticket-id="${esc(t.ticket_id)}" class="min-h-[44px] px-2.5 py-1.5 text-xs font-semibold text-qp-danger-text bg-qp-danger-soft hover:bg-qp-danger-border/50 border border-qp-danger-border rounded-lg transition-colors">Anular</button>`
          : '';
      return `
        <tr class="hover:bg-qp-canvas/70">
          <td class="py-3 px-3">
            <p class="font-semibold text-qp-text-primary">${esc(t.attendee_name)}</p>
            <p class="text-xs text-qp-text-secondary">${esc(t.attendee_id)}</p>
          </td>
          <td class="py-3 px-3 qp-ticket-code text-xs font-semibold text-qp-navy whitespace-nowrap">${esc(t.ticket_id)}</td>
          <td class="py-3 px-3 whitespace-nowrap">${renderStatusBadge(t.status)}</td>
          <td class="py-3 px-3 text-xs text-qp-text-secondary whitespace-nowrap">${esc(timeStr)}</td>
          <td class="py-3 px-3 text-right whitespace-nowrap">
            <div class="inline-flex items-center justify-end gap-1.5">
              <button type="button" data-row-action="copy" data-ticket-id="${esc(t.ticket_id)}" class="min-h-[44px] px-2.5 py-1.5 text-xs font-semibold text-qp-primary bg-qp-primary-soft hover:bg-qp-primary-border/60 border border-qp-primary-border rounded-lg transition-colors">Copiar enlace</button>
              <button type="button" data-row-action="qr" data-ticket-id="${esc(t.ticket_id)}" class="min-h-[44px] px-2.5 py-1.5 text-xs font-semibold text-qp-navy bg-qp-subtle hover:bg-qp-border border border-qp-border-strong rounded-lg transition-colors">Ver QR</button>
              ${cancelBtn}
            </div>
          </td>
        </tr>
      `;
    })
    .join('');
}

/**
 * Renderiza las dos tablas del modo Consolidado del curso.
 */
function renderConsolidatedTables() {
  if (!lastData || lastData.mode !== 'course_consolidated') return;

  const bySession = Array.isArray(lastData.by_session) ? lastData.by_session : [];
  const byAttendee = Array.isArray(lastData.by_attendee) ? lastData.by_attendee : [];
  const sessionIds = bySession.map((s) => s.session_id);

  // Tabla 1: Resumen por sesión
  if (bySession.length === 0) {
    els.consolidatedSessionsBody.innerHTML =
      '<tr><td colspan="6" class="py-6 text-center text-sm text-qp-text-secondary">Sin sesiones registradas para este curso.</td></tr>';
  } else {
    els.consolidatedSessionsBody.innerHTML = bySession
      .map((s) => {
        const issued = s.registered + s.checked_in + s.cancelled;
        return `
          <tr class="hover:bg-qp-canvas/70">
            <td class="qp-sticky-col py-2.5 px-3 font-mono font-bold text-qp-navy">${esc(s.session_id)}</td>
            <td class="py-2.5 px-3 text-right font-medium text-qp-text-primary">${issued}</td>
            <td class="py-2.5 px-3 text-right font-semibold text-qp-success-text">${s.checked_in}</td>
            <td class="py-2.5 px-3 text-right font-semibold text-qp-primary">${s.registered}</td>
            <td class="py-2.5 px-3 text-right font-semibold text-qp-danger-text">${s.cancelled}</td>
            <td class="py-2.5 px-3 text-right font-bold text-qp-navy">${Number(s.attendance_rate_pct || 0).toFixed(1)}%</td>
          </tr>
        `;
      })
      .join('');
  }

  // Tabla 2: Cumplimiento por estudiante
  els.consolidatedAttendeesHead.innerHTML = `
    <tr class="bg-qp-subtle text-qp-text-secondary text-xs uppercase tracking-wide border-y border-qp-border">
      <th class="qp-sticky-col py-2.5 px-3 font-semibold">Estudiante</th>
      <th class="py-2.5 px-3 font-semibold text-center">Asistidas</th>
      <th class="py-2.5 px-3 font-semibold text-right">%</th>
      ${sessionIds.map((sid) => `<th class="py-2.5 px-3 font-mono font-semibold text-center">${esc(sid)}</th>`).join('')}
    </tr>
  `;

  if (byAttendee.length === 0) {
    els.consolidatedAttendeesBody.innerHTML = `<tr><td colspan="${3 + sessionIds.length}" class="py-6 text-center text-sm text-qp-text-secondary">Sin asistentes registrados en este curso.</td></tr>`;
  } else {
    els.consolidatedAttendeesBody.innerHTML = byAttendee
      .map(
        (a) => `
          <tr class="hover:bg-qp-canvas/70">
            <td class="qp-sticky-col py-2.5 px-3 w-40 max-w-[10rem] sm:w-auto sm:max-w-xs">
              <p class="font-semibold text-qp-text-primary break-words">${esc(a.attendee_name)}</p>
              <p class="text-xs text-qp-text-secondary truncate" title="${esc(a.attendee_id)}">${esc(a.attendee_id)}</p>
            </td>
            <td class="py-2.5 px-3 text-center font-semibold text-qp-navy qp-tabular whitespace-nowrap">
              ${a.sessions_attended} / ${a.total_sessions}
            </td>
            <td class="py-2.5 px-3 text-right font-bold text-qp-navy qp-tabular whitespace-nowrap">
              ${Number(a.attendance_rate_pct || 0).toFixed(1)}%
            </td>
            ${sessionIds
              .map(
                (sid) =>
                  `<td class="py-2.5 px-3 text-center whitespace-nowrap">${renderStatusBadge(
                    a.sessions_detail && a.sessions_detail[sid],
                    true
                  )}</td>`
              )
              .join('')}
          </tr>
        `
      )
      .join('');
  }
}

/**
 * Renderiza exclusivamente los eventos de la organización autenticada (GET /courses).
 * @param {string} activeCourseId
 */
async function renderOrgCoursesChips(activeCourseId) {
  const session = getAuthSession();
  if (els.reportsOrgBadge) {
    els.reportsOrgBadge.textContent = session?.org_id || 'ORG';
  }

  let courses = [];
  try {
    const res = await listCourses();
    courses = Array.isArray(res.courses) ? res.courses : [];
  } catch {
    courses = [];
  }

  els.recentCoursesList.innerHTML = courses
    .map((c) => {
      const isCurrent = c.course_id === activeCourseId;
      const cls = isCurrent
        ? 'bg-qp-navy text-white border-qp-navy'
        : 'bg-qp-canvas text-qp-navy hover:bg-qp-primary-soft hover:text-qp-primary border-qp-border-strong';
      return `
        <button
          type="button"
          data-recent-course="${esc(c.course_id)}"
          title="${esc(c.course_name)}"
          class="min-h-[44px] px-3.5 py-2 text-xs font-mono font-semibold border rounded-xl transition-colors ${cls}"
        >
          ${esc(c.course_id)}
        </button>
      `;
    })
    .join('');
}

/**
 * Abre el modal de QR para un ticket dado.
 * @param {Object} ticket
 */
function openQrModal(ticket) {
  modalTicket = ticket;
  els.qrModalName.textContent = ticket.attendee_name;
  els.qrModalStatus.innerHTML = renderStatusBadge(ticket.status);
  els.qrModalCode.textContent = `${ticket.ticket_id} · ${ticket.course_id} (${ticket.session_id})`;
  if (els.qrModalWhatsApp) {
    els.qrModalWhatsApp.href = buildWhatsAppShareUrl(ticket);
  }
  if (els.qrModalEmail) {
    els.qrModalEmail.href = buildEmailShareUrl(ticket);
  }
  renderQr(els.qrModalCanvas, ticket.ticket_id, 200);
  openModal(els.qrModal, { onDismiss: closeQrModal });
}

/**
 * Cierra el modal de QR.
 */
function closeQrModal() {
  modalTicket = null;
  closeModal(els.qrModal);
}

/**
 * Abre el modal de confirmación de anulación.
 * @param {Object} ticket
 */
function openCancelModal(ticket) {
  pendingCancelTicket = ticket;
  els.cancelModalDesc.textContent = `El pase ${ticket.ticket_id} de ${ticket.attendee_name} (${ticket.course_id} · ${ticket.session_id}) no podrá usarse para ingresar. Esta acción no se puede deshacer.`;
  openModal(els.cancelModal, { onDismiss: closeCancelModal, initialFocus: els.cancelModalDismiss });
}

/**
 * Cierra el modal de confirmación de anulación.
 */
function closeCancelModal() {
  pendingCancelTicket = null;
  closeModal(els.cancelModal);
}

/**
 * Carga y renderiza los datos desde GET /courses/{course_id}/summary.
 * @param {{ course_id: string, session_id: string }} context
 */
async function loadAndRenderReports(context) {
  if (!els.modeSessionLabel) return;

  els.modeSessionLabel.textContent = context.session_id || 'S01';
  syncModeToggleUi();
  renderOrgCoursesChips(context.course_id);
  els.errorBox.classList.add('hidden');

  if (!context.course_id) {
    lastData = null;
    renderKpisAndDistribution({
      issued: 0,
      checkedIn: 0,
      pending: 0,
      cancelled: 0,
      ratePct: 0,
    });
    const msg = 'Aún no tienes eventos creados. Ve a "Mis eventos" para crear el primero.';
    els.sessionCountLabel.textContent = '0 registros';
    els.sessionCardsMobile.innerHTML = `<p class="md:col-span-2 text-sm text-qp-text-secondary text-center py-6">${msg}</p>`;
    els.sessionTableBody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-sm text-qp-text-secondary">${msg}</td></tr>`;
    return;
  }

  reportRequest += 1;
  const requestId = reportRequest;
  try {
    const data =
      viewMode === 'session'
        ? await getCourseSummary(context.course_id, context.session_id)
        : await getCourseSummary(context.course_id);

    if (requestId !== reportRequest) return; // Llegó tarde: ya se eligió otro evento
    lastData = data;

    if (data.mode === 'session_detail') {
      const s = data.summary;
      const issued = s.registered + s.checked_in + s.cancelled;
      renderKpisAndDistribution({
        issued,
        checkedIn: s.checked_in,
        pending: s.registered,
        cancelled: s.cancelled,
        ratePct: s.attendance_rate_pct,
      });
      renderSessionTickets();
    } else {
      const g = data.global_summary;
      const issued = g.total_active_enrollments + g.total_cancelled;
      const pending = Math.max(0, g.total_active_enrollments - g.total_checked_in);
      renderKpisAndDistribution({
        issued,
        checkedIn: g.total_checked_in,
        pending,
        cancelled: g.total_cancelled,
        ratePct: g.attendance_rate_pct,
      });
      renderConsolidatedTables();
    }
  } catch {
    if (requestId !== reportRequest) return;
    lastData = null;
    // No dejar en pantalla cifras de otro evento
    for (const el of [els.kpiIssued, els.kpiCheckedIn, els.kpiPending, els.kpiCancelled, els.kpiRate]) {
      el.textContent = '—';
    }
    for (const el of [els.barCheckedIn, els.barPending, els.barCancelled]) el.style.width = '0%';
    for (const el of [els.legendCheckedIn, els.legendPending, els.legendCancelled]) el.textContent = '—';
    els.distSubtitle.textContent = 'Sin datos';
    els.sessionCountLabel.textContent = 'Sin datos';
    els.sessionCardsMobile.innerHTML = '';
    els.sessionTableBody.innerHTML = '';
    els.consolidatedSessionsBody.innerHTML = '';
    els.consolidatedAttendeesBody.innerHTML = '';
    els.errorBox.textContent = 'No pudimos cargar el informe. Tus datos siguen guardados. ';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'min-h-[44px] px-3 font-semibold underline';
    retryBtn.textContent = 'Reintentar';
    retryBtn.addEventListener('click', () => loadAndRenderReports(getContextFn()));
    els.errorBox.appendChild(retryBtn);
    els.errorBox.classList.remove('hidden');
  }
}

/**
 * Maneja los clics delegados en acciones de fila (Copiar enlace, Ver QR, Anular).
 * @param {MouseEvent} event
 */
async function handleRowActionClick(event) {
  const btn = event.target.closest('[data-row-action]');
  if (!btn || !lastData || lastData.mode !== 'session_detail') return;

  const action = btn.dataset.rowAction;
  const ticketId = btn.dataset.ticketId;
  const ticket = (lastData.tickets || []).find((t) => t.ticket_id === ticketId);
  if (!ticket) return;

  if (action === 'copy') {
    const ok = await copyTextToClipboard(buildPublicPassUrl(ticket.ticket_id));
    if (ok) {
      const prev = btn.textContent;
      btn.textContent = '¡Copiado!';
      setTimeout(() => {
        btn.textContent = prev;
      }, 1500);
    }
    return;
  }

  if (action === 'qr') {
    openQrModal(ticket);
    return;
  }

  if (action === 'cancel' && ticket.status === 'registrado') {
    openCancelModal(ticket);
  }
}

/**
 * Inicializa la pestaña #tab-reports.
 * @param {{
 *   container: HTMLElement,
 *   getContext: () => { course_id: string, session_id: string },
 *   onDataChanged?: () => void,
 *   onSelectCourse?: (courseId: string) => void
 * }} options
 */
export function initReportsView({
  container,
  getContext,
  onDataChanged = () => {},
  onSelectCourse = () => {},
}) {
  if (!container) return;
  mountedContainer = container;
  getContextFn = getContext;
  onDataChangedFn = onDataChanged;
  onSelectCourseFn = onSelectCourse;

  buildReportsMarkup(container);

  els.modeSessionBtn.addEventListener('click', () => {
    if (viewMode === 'session') return;
    viewMode = 'session';
    loadAndRenderReports(getContextFn());
  });

  els.modeConsolidatedBtn.addEventListener('click', () => {
    if (viewMode === 'consolidated') return;
    viewMode = 'consolidated';
    loadAndRenderReports(getContextFn());
  });

  els.searchInput.addEventListener('input', () => {
    searchTerm = els.searchInput.value;
    renderSessionTickets();
  });

  els.sessionCardsMobile.addEventListener('click', handleRowActionClick);
  els.sessionTableBody.addEventListener('click', handleRowActionClick);

  els.exportCsvBtn.addEventListener('click', () => {
    if (!lastData) return;
    if (lastData.mode === 'session_detail') {
      exportSessionCsv(lastData);
    } else {
      exportCourseCsv(lastData);
    }
  });

  els.downloadPdfBtn.addEventListener('click', async () => {
    if (!lastData) return;
    els.downloadPdfBtn.disabled = true;
    try {
      if (lastData.mode === 'session_detail') {
        await downloadSessionPdf(lastData);
      } else {
        await downloadCoursePdf(lastData);
      }
    } catch (err) {
      els.errorBox.textContent = err?.message || 'Error al generar el informe PDF.';
      els.errorBox.classList.remove('hidden');
    } finally {
      els.downloadPdfBtn.disabled = false;
    }
  });

  // Cambio de curso en 1 clic desde Cursos recientes
  els.recentCoursesList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-recent-course]');
    if (!btn) return;
    const courseId = btn.dataset.recentCourse;
    if (courseId) {
      onSelectCourseFn(courseId);
    }
  });

  // Eventos modal QR
  els.qrModalClose.addEventListener('click', closeQrModal);
  els.qrModal.addEventListener('click', (event) => {
    if (event.target === els.qrModal) closeQrModal();
  });
  els.qrModalCopy.addEventListener('click', async () => {
    if (!modalTicket) return;
    const ok = await copyTextToClipboard(buildPublicPassUrl(modalTicket.ticket_id));
    if (ok) {
      const label = els.qrModalCopy.querySelector('[data-btn-label]');
      if (label) {
        label.textContent = '¡Copiado!';
        setTimeout(() => {
          label.textContent = 'Copiar enlace';
        }, 1500);
      }
    }
  });
  els.qrModalDownload.addEventListener('click', () => {
    if (!modalTicket) return;
    downloadQrPng(els.qrModalCanvas, `${modalTicket.ticket_id}.png`);
  });

  // Eventos modal Anulación
  els.cancelModalDismiss.addEventListener('click', closeCancelModal);
  els.cancelModal.addEventListener('click', (event) => {
    if (event.target === els.cancelModal) closeCancelModal();
  });
  els.cancelModalConfirm.addEventListener('click', async () => {
    if (!pendingCancelTicket) return;
    const targetId = pendingCancelTicket.ticket_id;
    els.cancelModalConfirm.disabled = true;
    els.cancelModalConfirm.textContent = 'Anulando…';
    try {
      await cancelTicket(targetId);
      closeCancelModal();
      await loadAndRenderReports(getContextFn());
      onDataChangedFn();
    } catch (err) {
      closeCancelModal();
      els.errorBox.textContent = err?.message || 'No se pudo anular el pase.';
      els.errorBox.classList.remove('hidden');
    } finally {
      els.cancelModalConfirm.disabled = false;
      els.cancelModalConfirm.textContent = 'Sí, anular pase';
    }
  });

  refreshReportsView(getContextFn());
}

/**
 * Refresca el panel cuando cambia course_id, session_id o los datos subyacentes.
 * @param {{ course_id: string, session_id: string }} context
 */
export function refreshReportsView(context) {
  if (!mountedContainer || !els.modeSessionLabel) return;
  loadAndRenderReports(context);
}
