/**
 * QuickPass Access — Vista Escáner en puerta (modo puerta)
 * - Aforo en vivo en una línea compacta
 * - Visor de cámara con pausa de 2 s entre códigos y sin releer el mismo pase
 * - Resultado superpuesto: pantalla completa en celular, sobre el visor en escritorio
 * - Entrada manual de respaldo siempre visible (input 16px, controles >= 48px)
 */

import {
  validateTicket,
  getCourseSummary,
  generateScanId,
  TICKET_ID_REGEX,
} from './api.js?v=2.8';
import { CONFIG, getAuthSession } from './config.js?v=2.8';
import { esc } from './ui.js?v=2.8';
import {
  createQrScannerController,
  playSuccessTone,
  playErrorTone,
  unlockAudio,
  vibrate,
  formatLocalDateTime,
  formatLocalTime,
} from './qr.js?v=2.8';

let mountedContainer = null;
let getContextFn = () => ({ course_id: '', session_id: '' });
let scannerController = null;
let isValidating = false;
let queuedCode = '';
let capacityRequest = 0;
let resultTimer = null;
let pendingTimer = null;
let lastTicketId = '';
let lastScanId = '';
let unconfirmedAttempt = null; // { ticketId, contextKey, scanId } para re-escaneo idempotente tras fallo de red
let lastContextKey = '';

const SUCCESS_VISIBLE_MS = 2500;

// Referencias DOM internas
let els = {};

/**
 * Extrae el ticket_id limpio aunque el QR contenga una URL con ?ticket=QP-XXXX.
 * @param {string} rawText
 * @returns {string}
 */
function extractTicketId(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return '';
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const url = new URL(trimmed);
      const param = url.searchParams.get('ticket');
      if (param) return param.trim().toUpperCase();
    }
  } catch {
    // No es URL válida; usar valor directo
  }
  return trimmed.toUpperCase();
}

/**
 * Construye el DOM de la pestaña #tab-scanner.
 * @param {HTMLElement} container
 */
function buildScannerMarkup(container) {
  container.innerHTML = `
    <div class="space-y-4">

      <!-- 1. Aforo en vivo -->
      <section
        aria-label="Aforo en vivo de la sesión activa"
        class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs px-3.5 py-3 sm:px-5"
      >
        <div class="flex items-center justify-between gap-2 sm:gap-3">
          <div class="min-w-0">
            <h2 class="text-sm sm:text-base font-bold text-qp-text-primary leading-tight">Escáner en puerta</h2>
            <p data-el="context-pill" class="text-xs font-mono text-qp-text-secondary truncate mt-0.5">—</p>
          </div>
          <div class="shrink-0 text-right qp-tabular" aria-live="polite">
            <p class="text-lg sm:text-xl font-extrabold text-qp-navy leading-tight">
              <span data-el="capacity-ratio">0 / 0</span>
            </p>
            <p class="text-[11px] sm:text-xs text-qp-text-secondary whitespace-nowrap">ingresados · <span data-el="capacity-pct" class="font-semibold">0.0%</span></p>
          </div>
        </div>
        <div class="mt-2 w-full h-2 bg-qp-subtle rounded-full overflow-hidden" aria-hidden="true">
          <div data-el="capacity-bar" class="h-full bg-qp-primary rounded-full transition-all duration-300" style="width: 0%"></div>
        </div>
      </section>

      <!-- 2. Cámara QR + entrada manual -->
      <div class="qp-scan-grid grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-start">

        <section
          aria-label="Lector de cámara QR"
          class="lg:col-span-7 bg-qp-surface border border-qp-border rounded-2xl shadow-qp-sm p-3 sm:p-5 space-y-3"
        >
          <div class="relative rounded-2xl overflow-hidden bg-qp-navy min-h-[220px] lg:min-h-[360px] flex items-center justify-center">
            <div id="qp-qr-reader"></div>
            <div
              data-el="camera-placeholder"
              class="absolute inset-0 flex flex-col items-center justify-center text-center p-5 pointer-events-none"
            >
              <svg class="w-11 h-11 text-qp-cyan mb-2" fill="none" stroke="currentColor" stroke-width="1.6" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z" />
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z" />
              </svg>
              <p class="text-sm font-semibold text-white">Cámara en pausa</p>
              <p class="text-xs text-white/75 mt-1 max-w-xs">Pulsa Iniciar cámara y apunta al código QR.</p>
            </div>

            <!-- Resultado en escritorio se dibuja sobre este visor; en celular ocupa toda la pantalla -->
            <div data-el="result" class="qp-result" role="alert" aria-live="assertive" hidden>
              <div data-el="result-icon" class="qp-result-icon" aria-hidden="true"></div>
              <div class="max-w-md space-y-1.5 min-w-0">
                <h3 data-el="result-title" class="text-3xl lg:text-2xl font-extrabold leading-tight"></h3>
                <p data-el="result-primary" class="text-xl lg:text-lg font-semibold break-words"></p>
                <p data-el="result-detail" class="text-base lg:text-sm text-white/90"></p>
              </div>
              <div data-el="result-actions" class="flex flex-wrap justify-center gap-2.5">
                <button
                  type="button"
                  data-el="result-retry"
                  class="min-h-[48px] px-5 py-2.5 text-base font-semibold rounded-xl bg-white text-qp-navy"
                >
                  Reintentar
                </button>
                <button
                  type="button"
                  data-el="result-dismiss"
                  class="min-h-[48px] px-5 py-2.5 text-base font-semibold rounded-xl bg-white/20 hover:bg-white/30 text-white border border-white/40"
                >
                  Siguiente pase
                </button>
              </div>
            </div>
          </div>

          <div class="flex gap-2">
            <button
              type="button"
              data-el="camera-toggle-btn"
              class="flex-1 min-w-0 min-h-[48px] px-3 sm:px-5 py-2.5 text-sm sm:text-base font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover rounded-xl shadow-qp-xs transition-colors"
            >
              Iniciar cámara
            </button>
            <button
              type="button"
              data-el="torch-btn"
              aria-pressed="false"
              class="hidden shrink-0 min-h-[48px] px-3 sm:px-4 py-2.5 text-sm sm:text-base font-semibold text-qp-navy bg-qp-subtle border border-qp-border-strong rounded-xl whitespace-nowrap"
            >
              Linterna
            </button>
          </div>
          <p data-el="camera-status" role="status" class="text-xs text-qp-text-secondary text-center"></p>

          <div
            data-el="camera-warning"
            role="alert"
            class="hidden text-sm bg-qp-warning-soft text-qp-warning-text border border-qp-warning-border rounded-xl px-4 py-3"
          ></div>
        </section>

        <!-- Entrada manual de respaldo (siempre visible) -->
        <section
          aria-label="Validación manual de respaldo"
          class="lg:col-span-5 bg-qp-surface border border-qp-border rounded-2xl shadow-qp-sm p-4 sm:p-5 space-y-3"
        >
          <form data-el="manual-form" class="space-y-3" novalidate>
            <div>
              <label for="scanner-manual-input" class="block text-base font-bold text-qp-text-primary">
                Validar con el código
              </label>
              <p class="text-xs text-qp-text-secondary mt-0.5 mb-2">
                Úsalo si la pantalla del asistente no se puede leer.
              </p>
              <input
                id="scanner-manual-input"
                data-el="manual-input"
                type="text"
                autocomplete="off"
                autocapitalize="characters"
                enterkeyhint="go"
                spellcheck="false"
                placeholder="Ej. QP-9F4A-8C12"
                class="w-full min-h-[48px] px-4 py-3 text-base font-mono uppercase tracking-wider bg-qp-canvas border border-qp-border-strong rounded-xl text-qp-text-primary placeholder:text-qp-text-muted placeholder:normal-case placeholder:font-sans focus:bg-qp-surface focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
              />
            </div>
            <button
              type="submit"
              data-el="manual-submit-btn"
              class="w-full min-h-[48px] px-5 py-3 text-base font-semibold text-white bg-qp-navy hover:bg-qp-navy-hover rounded-xl shadow-qp-xs transition-colors"
            >
              Validar código
            </button>
          </form>

          <!-- Códigos de prueba: solo en la maqueta y para las organizaciones de ejemplo -->
          <details data-el="demo-hints" class="hidden pt-1 border-t border-qp-border text-xs text-qp-text-secondary">
            <summary class="min-h-[44px] flex items-center cursor-pointer font-semibold text-qp-text-primary">
              Códigos de prueba ▾
            </summary>
            <div data-el="demo-hints-body" class="space-y-1.5 pb-1"></div>
          </details>
        </section>

      </div>
    </div>
  `;

  els = {
    contextPill: container.querySelector('[data-el="context-pill"]'),
    capacityRatio: container.querySelector('[data-el="capacity-ratio"]'),
    capacityPct: container.querySelector('[data-el="capacity-pct"]'),
    capacityBar: container.querySelector('[data-el="capacity-bar"]'),
    result: container.querySelector('[data-el="result"]'),
    resultIcon: container.querySelector('[data-el="result-icon"]'),
    resultTitle: container.querySelector('[data-el="result-title"]'),
    resultPrimary: container.querySelector('[data-el="result-primary"]'),
    resultDetail: container.querySelector('[data-el="result-detail"]'),
    resultActions: container.querySelector('[data-el="result-actions"]'),
    resultRetry: container.querySelector('[data-el="result-retry"]'),
    resultDismiss: container.querySelector('[data-el="result-dismiss"]'),
    torchBtn: container.querySelector('[data-el="torch-btn"]'),
    cameraStatus: container.querySelector('[data-el="camera-status"]'),
    cameraToggleBtn: container.querySelector('[data-el="camera-toggle-btn"]'),
    cameraPlaceholder: container.querySelector('[data-el="camera-placeholder"]'),
    cameraWarning: container.querySelector('[data-el="camera-warning"]'),
    manualForm: container.querySelector('[data-el="manual-form"]'),
    manualInput: container.querySelector('[data-el="manual-input"]'),
    manualSubmitBtn: container.querySelector('[data-el="manual-submit-btn"]'),
    demoHints: container.querySelector('[data-el="demo-hints"]'),
    demoHintsBody: container.querySelector('[data-el="demo-hints-body"]'),
  };
}

const DEMO_HINTS = {
  'ORG-NAILS-CO': [
    ['QP-9F4A-8C12', 'S01: permitido; si se repite, ya ingresado'],
    ['QP-4B7E-2D91', 'S01: sesión incorrecta si eliges S02'],
    ['QP-6D9E-4B52', 'S01: pase anulado'],
    ['QP-A1B2-C3D4', 'pase de otra organización'],
  ],
  'ORG-ZIRUMA': [
    ['QP-A1B2-C3D4', 'CHARLA-AWS-01 · S01: permitido'],
    ['QP-F7A8-9012', 'CHARLA-AWS-01 · S01: pase anulado'],
    ['QP-9F4A-8C12', 'pase de otra organización'],
  ],
};

function renderOrgDemoHints() {
  const hints = CONFIG.USE_MOCK_API ? DEMO_HINTS[getAuthSession()?.org_id] : null;
  els.demoHints.classList.toggle('hidden', !hints);
  els.demoHintsBody.innerHTML = (hints || [])
    .map(([code, note]) => `<p><span class="font-mono text-qp-navy">${esc(code)}</span> — ${esc(note)}</p>`)
    .join('');
}

/**
 * Actualiza el indicador de aforo en vivo para el curso y sesión activos.
 * @param {{ course_id: string, session_id: string }} context
 */
async function updateLiveCapacity(context) {
  if (!els.contextPill) return;
  capacityRequest += 1;
  const requestId = capacityRequest;
  if (!context.course_id) {
    els.contextPill.textContent = 'Sin evento activo';
    els.capacityRatio.textContent = '0 / 0';
    els.capacityPct.textContent = '0.0%';
    els.capacityBar.style.width = '0%';
    return;
  }
  els.contextPill.textContent = `${context.course_id} · ${context.session_id}`;

  try {
    const data = await getCourseSummary(context.course_id, context.session_id);
    if (requestId !== capacityRequest) return;
    const summary = data.summary || {
      checked_in: 0,
      total_active: 0,
      attendance_rate_pct: 0,
    };

    const pct = Number(summary.attendance_rate_pct || 0);
    els.capacityRatio.textContent = `${summary.checked_in} / ${summary.total_active}`;
    els.capacityPct.textContent = `${pct.toFixed(1)}%`;
    els.capacityBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  } catch {
    if (requestId !== capacityRequest) return;
    els.capacityRatio.textContent = '— / —';
    els.capacityPct.textContent = 'sin datos';
    els.capacityBar.style.width = '0%';
  }
}

/**
 * Oculta el resultado.
 */
function hideResult() {
  clearTimeout(resultTimer);
  clearTimeout(pendingTimer);
  if (els.result) els.result.hidden = true;
}

/**
 * Muestra el resultado con color semántico, ícono grande y causa exacta.
 * El permitido se cierra solo; los rechazos esperan al operador o al siguiente pase.
 * @param {{ variant: 'success' | 'danger' | 'warning' | 'pending', icon: string, title: string, primary: string, detail?: string, retry?: boolean }} payload
 */
function showResult({ variant, icon, title, primary, detail = '', retry = false }) {
  hideResult();
  els.result.dataset.variant = variant;
  els.resultIcon.textContent = icon;
  els.resultTitle.textContent = title;
  els.resultPrimary.textContent = primary;
  els.resultDetail.textContent = detail;
  els.resultActions.classList.toggle('hidden', variant === 'pending');
  els.resultRetry.classList.toggle('hidden', !retry);
  els.result.hidden = false;
  if (variant === 'success') resultTimer = setTimeout(hideResult, SUCCESS_VISIBLE_MS);
}

/**
 * Traduce el error de validación a un resultado claro para el operador.
 * @param {any} err
 * @param {string} ticketId
 * @param {{ course_id: string, session_id: string }} context
 */
function describeError(err, ticketId, context) {
  const code = err?.error_code || '';
  const base = { variant: 'danger', icon: '✕', primary: ticketId };

  if (code === 'FORBIDDEN_ORG') {
    return {
      ...base,
      title: 'Pase de otra organización',
      detail: 'Este código no pertenece a tus eventos. No permitas el ingreso.',
    };
  }
  if (code === 'ALREADY_USED') {
    return {
      ...base,
      title: 'Pase ya ingresado',
      detail: err.checked_in_at
        ? `Primer ingreso: ${formatLocalDateTime(err.checked_in_at)}`
        : 'Este pase ya fue utilizado.',
    };
  }
  if (code === 'WRONG_SESSION') {
    const realCourse = err.ticket_course_id || context.course_id;
    const realSession = err.ticket_session_id || 'otra sesión';
    return {
      ...base,
      title: 'Sesión incorrecta',
      primary:
        realCourse === context.course_id
          ? `El pase es para la sesión ${realSession}`
          : `El pase es para ${realCourse} · ${realSession}`,
      detail: `Estás validando ${context.course_id} · ${context.session_id}`,
    };
  }
  if (code === 'COURSE_ARCHIVED') {
    return {
      ...base,
      variant: 'warning',
      icon: '!',
      title: 'Evento archivado',
      detail: 'Este evento está archivado y no admite ingresos. Reactívalo en Mis eventos.',
    };
  }
  if (code === 'TICKET_CANCELLED') {
    return {
      ...base,
      title: 'Pase anulado',
      detail: 'El organizador anuló este pase. No permitas el ingreso.',
    };
  }
  if (err?.status === 404) {
    return {
      ...base,
      variant: 'warning',
      icon: '?',
      title: 'Pase no encontrado',
      detail: 'Verifica el código o consulta con el organizador.',
    };
  }
  return {
    ...base,
    variant: 'warning',
    icon: '!',
    title: 'No se pudo validar',
    detail: err?.message || 'El ingreso no quedó confirmado. Revisa la conexión e intenta de nuevo.',
    retry: true,
  };
}

/**
 * Ejecuta POST /tickets/{ticket_id}/validate contra la sesión activa.
 * Usa un scan_id idempotente (A1): al pulsar Reintentar se envía el mismo scan_id.
 * @param {string} rawCode
 * @param {{ scanId?: string }} [options]
 */
async function handleValidateCode(rawCode, { scanId = '' } = {}) {
  const ticketId = extractTicketId(rawCode);
  if (!ticketId) {
    showResult({
      variant: 'warning',
      icon: '!',
      title: 'Código vacío',
      primary: 'Escribe o escanea un código de pase.',
      detail: 'Formato: QP-XXXX-XXXX',
    });
    return;
  }

  if (!TICKET_ID_REGEX.test(ticketId)) {
    playErrorTone();
    vibrate([120, 80, 120]);
    showResult({
      variant: 'warning',
      icon: '!',
      title: 'Código no válido',
      primary: 'Este código no corresponde a un pase de QuickPass.',
      detail: 'Formato esperado: QP-XXXX-XXXX',
      retry: false,
    });
    return;
  }

  const context = getContextFn();
  if (!context.course_id) {
    showResult({
      variant: 'warning',
      icon: '!',
      title: 'Sin evento activo',
      primary: 'Selecciona un evento antes de validar.',
    });
    return;
  }

  if (isValidating) {
    queuedCode = ticketId;
    return;
  }

  const contextKey = `${context.course_id}::${context.session_id}`;
  const reusedScanId =
    !scanId &&
    unconfirmedAttempt &&
    unconfirmedAttempt.ticketId === ticketId &&
    unconfirmedAttempt.contextKey === contextKey
      ? unconfirmedAttempt.scanId
      : '';

  isValidating = true;
  lastTicketId = ticketId;
  lastScanId = scanId || reusedScanId || generateScanId();
  hideResult(); // El resultado del asistente anterior no debe quedar visible
  pendingTimer = setTimeout(() => {
    showResult({ variant: 'pending', icon: '…', title: 'Validando', primary: ticketId });
  }, 120);
  els.manualSubmitBtn.disabled = true;
  els.manualSubmitBtn.textContent = 'Validando…';

  try {
    const ticket = await validateTicket(ticketId, {
      course_id: context.course_id,
      session_id: context.session_id,
      scan_id: lastScanId,
    });
    unconfirmedAttempt = null;
    playSuccessTone();
    vibrate(80);
    showResult({
      variant: 'success',
      icon: '✓',
      title: 'Acceso permitido',
      primary: ticket.attendee_name,
      detail: `${ticket.session_id} · ${formatLocalTime(ticket.checked_in_at)} · ${ticket.ticket_id}`,
    });
    els.manualInput.value = '';
    updateLiveCapacity(context); // En paralelo: no bloquea al siguiente asistente
  } catch (err) {
    const described = describeError(err, ticketId, context);
    if (described.retry) {
      unconfirmedAttempt = { ticketId, contextKey, scanId: lastScanId };
    } else {
      unconfirmedAttempt = null;
    }
    playErrorTone();
    vibrate([120, 80, 120]);
    showResult(described);
  } finally {
    // Si hay otro pase en espera, dejar ver este resultado antes de seguir
    if (queuedCode) await new Promise((resolve) => setTimeout(resolve, 1200));
    isValidating = false;
    els.manualSubmitBtn.disabled = false;
    els.manualSubmitBtn.textContent = 'Validar código';
  }

  if (queuedCode) {
    const next = queuedCode;
    queuedCode = '';
    if (next !== ticketId) await handleValidateCode(next);
  }
}

/**
 * Actualiza los controles visuales de la cámara según su estado.
 * @param {{ status: string, message?: string }} state
 */
function handleCameraStatus({ status, message }) {
  if (!els.cameraStatus || !els.cameraToggleBtn) return;

  if (status === 'error') {
    els.cameraStatus.textContent = 'Cámara no disponible.';
    els.cameraWarning.textContent = message || 'Error al acceder a la cámara.';
    els.cameraWarning.classList.remove('hidden');
    els.cameraPlaceholder.classList.remove('hidden');
    els.cameraToggleBtn.textContent = 'Iniciar cámara';
    els.cameraToggleBtn.disabled = false;
    els.torchBtn.classList.add('hidden');
    return;
  }

  els.cameraWarning.classList.add('hidden');

  if (status === 'starting') {
    els.cameraStatus.textContent = message || 'Iniciando cámara…';
    els.cameraToggleBtn.textContent = 'Iniciando…';
    els.cameraToggleBtn.disabled = true;
    return;
  }

  if (status === 'scanning' || status === 'cooldown') {
    els.cameraStatus.textContent = message || 'Cámara activa.';
    els.cameraPlaceholder.classList.add('hidden');
    els.cameraToggleBtn.textContent = 'Pausar cámara';
    els.cameraToggleBtn.disabled = false;
    els.torchBtn.classList.toggle('hidden', !scannerController.supportsTorch());
    return;
  }

  // idle
  els.torchBtn.classList.add('hidden');
  els.torchBtn.setAttribute('aria-pressed', 'false');
  els.cameraStatus.textContent = message || '';
  els.cameraPlaceholder.classList.remove('hidden');
  els.cameraToggleBtn.textContent = 'Iniciar cámara';
  els.cameraToggleBtn.disabled = false;
}

/**
 * Inicializa la pestaña #tab-scanner.
 * @param {{
 *   container: HTMLElement,
 *   getContext: () => { course_id: string, session_id: string }
 * }} options
 */
export function initScannerView({ container, getContext }) {
  if (!container) return;
  mountedContainer = container;
  getContextFn = getContext;

  buildScannerMarkup(container);

  scannerController = createQrScannerController({
    elementId: 'qp-qr-reader',
    cooldownMs: 2000,
    onScan: (decodedText) => handleValidateCode(decodedText),
    onStatusChange: handleCameraStatus,
  });

  els.cameraToggleBtn.addEventListener('click', async () => {
    unlockAudio();
    if (scannerController.isRunning()) {
      await scannerController.stop();
    } else {
      await scannerController.start();
    }
  });

  els.manualForm.addEventListener('submit', (event) => {
    event.preventDefault();
    unlockAudio();
    if (window.matchMedia('(pointer: coarse)').matches) els.manualInput.blur();
    handleValidateCode(els.manualInput.value);
  });

  els.torchBtn.addEventListener('click', async () => {
    const isOn = await scannerController.toggleTorch();
    els.torchBtn.setAttribute('aria-pressed', String(isOn));
  });

  els.resultDismiss.addEventListener('click', hideResult);
  els.resultRetry.addEventListener('click', () =>
    handleValidateCode(lastTicketId, { scanId: lastScanId })
  );
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.result.hidden) hideResult();
  });

  // Liberar la cámara si la app pasa a segundo plano
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopScannerCamera();
  });

  // Al girar el celular, reiniciar para recalcular el tamaño del visor
  window.screen?.orientation?.addEventListener?.('change', async () => {
    if (!scannerController.isRunning()) return;
    await scannerController.stop();
    await scannerController.start();
  });

  refreshScannerView(getContextFn());
}

/**
 * Reacciona automáticamente a cambios de course_id / session_id o reinicio de datos.
 * @param {{ course_id: string, session_id: string }} context
 */
export function refreshScannerView(context) {
  if (!mountedContainer || !els.contextPill) return;
  const nextKey = `${context.course_id}::${context.session_id}`;
  if (lastContextKey && lastContextKey !== nextKey) {
    hideResult();
    unconfirmedAttempt = null;
  }
  lastContextKey = nextKey;
  renderOrgDemoHints();
  updateLiveCapacity(context);
}

/**
 * Detiene la cámara limpiamente al salir de la pestaña o cerrar sesión.
 */
export function stopScannerCamera() {
  hideResult();
  scannerController?.stop();
}
