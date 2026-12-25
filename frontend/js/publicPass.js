/**
 * QuickPass Access — Controlador del Portal Público del Asistente (Iteración 2)
 * Consume únicamente GET /tickets/{ticket_id} (PublicTicket, RN-03).
 */

import { getTicket, TICKET_ID_REGEX } from './api.js?v=2.8';
import { CONFIG } from './config.js?v=2.8';
import { renderQr, downloadQrPng, formatLocalDateTime } from './qr.js?v=2.8';
import { initPwaSupport } from './pwa.js?v=2.8';

const lookupForm = document.getElementById('public-lookup-form');
const ticketInput = document.getElementById('ticket-id-input');
const submitBtn = document.getElementById('lookup-submit-btn');
const tryExampleBtn = document.getElementById('try-example-btn');
const lookupAnotherBtn = document.getElementById('lookup-another-btn');

const resultSection = document.getElementById('ticket-result-section');
const errorCard = document.getElementById('ticket-error-card');
const errorIcon = document.getElementById('ticket-error-icon');
const errorTitle = document.getElementById('ticket-error-title');
const errorMessage = document.getElementById('ticket-error-message');

const walletCard = document.getElementById('ticket-wallet-card');
const passCourseId = document.getElementById('pass-course-id');
const passSessionBadge = document.getElementById('pass-session-badge');
const passStatusPill = document.getElementById('pass-status-pill');
const passStatusDetail = document.getElementById('pass-status-detail');
const passQrContainer = document.getElementById('pass-qr-container');
const passAttendeeName = document.getElementById('pass-attendee-name');
const passTicketId = document.getElementById('pass-ticket-id');
const passSessionId = document.getElementById('pass-session-id');
const passOfflineNotice = document.getElementById('pass-offline-notice');
const downloadQrBtn = document.getElementById('download-qr-btn');

let currentTicket = null;

function saveCachedPublicPass(ticket) {
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.LAST_PUBLIC_PASS, JSON.stringify(ticket));
  } catch {
    // Ignorar error de almacenamiento
  }
}

function loadCachedPublicPass(ticketId) {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.LAST_PUBLIC_PASS);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      String(parsed.ticket_id || '').toUpperCase() === String(ticketId || '').toUpperCase()
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Aplica los estilos y textos semánticos según el estado del pase.
 * @param {Object} ticket - PublicTicket
 */
function renderStatusPill(ticket) {
  if (!passStatusPill || !passStatusDetail) return;

  passStatusPill.className =
    'inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold uppercase tracking-wide ring-1 ring-inset shadow-qp-xs';

  if (ticket.status === 'registrado') {
    passStatusPill.classList.add(
      'bg-qp-primary-soft',
      'text-qp-primary',
      'ring-qp-primary-border'
    );
    passStatusPill.innerHTML = `
      <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
      </svg>
      <span>Registrado · Listo para ingreso</span>
    `;
    passStatusDetail.textContent = 'Presenta este código QR en la puerta de tu sesión.';
    return;
  }

  if (ticket.status === 'ingresado') {
    passStatusPill.classList.add(
      'bg-qp-success-soft',
      'text-qp-success-text',
      'ring-qp-success-border'
    );
    passStatusPill.innerHTML = `
      <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 2.75L4.75 5.75V11.5C4.75 16.35 7.82 20.42 12 21.75C16.18 20.42 19.25 16.35 19.25 11.5V5.75L12 2.75Z" fill="#10b981" fill-opacity="0.18" stroke="#047857" stroke-width="1.8" stroke-linejoin="round" />
        <path d="M8.75 12.25L11 14.5L15.5 9.75" stroke="#047857" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span>Ingresado</span>
    `;
    passStatusDetail.textContent = ticket.checked_in_at
      ? `Ingreso validado el ${formatLocalDateTime(ticket.checked_in_at)}`
      : 'Ingreso validado en puerta.';
    return;
  }

  // anulado
  passStatusPill.classList.add(
    'bg-qp-danger-soft',
    'text-qp-danger-text',
    'ring-qp-danger-border'
  );
  passStatusPill.innerHTML = `
    <svg class="w-4 h-4 shrink-0" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path fill-rule="evenodd" d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM8.28 7.22a.75.75 0 0 0-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 1 0 1.06 1.06L10 11.06l1.72 1.72a.75.75 0 1 0 1.06-1.06L11.06 10l1.72-1.72a.75.75 0 0 0-1.06-1.06L10 8.94 8.28 7.22Z" clip-rule="evenodd" />
    </svg>
    <span>Anulado</span>
  `;
  passStatusDetail.textContent =
    'Este pase fue anulado por el organizador y no habilita el acceso.';
}

/**
 * Muestra la tarjeta real de pase digital (PublicTicket).
 * Nunca expone attendee_id ni operator_id (RN-03).
 * @param {Object} ticket
 */
function showTicketCard(ticket, { offline = false } = {}) {
  currentTicket = ticket;

  if (resultSection) resultSection.classList.remove('hidden');
  if (errorCard) errorCard.classList.add('hidden');
  if (walletCard) walletCard.classList.remove('hidden');
  if (passOfflineNotice) passOfflineNotice.classList.toggle('hidden', !offline);

  // El pase real es lo primero: la portada se oculta hasta pedir otro código
  document.documentElement.classList.add('qp-has-ticket');

  if (passCourseId) {
    passCourseId.textContent = ticket.course_name || ticket.course_id;
  }
  if (passSessionBadge) passSessionBadge.textContent = ticket.session_id;
  if (passAttendeeName) passAttendeeName.textContent = ticket.attendee_name;
  if (passTicketId) passTicketId.textContent = ticket.ticket_id;
  if (passSessionId) passSessionId.textContent = ticket.session_id;

  renderStatusPill(ticket);
  renderQr(passQrContainer, ticket.ticket_id, 220);

  window.scrollTo({ top: 0 });
}

/**
 * Muestra un estado de error claro (404 ámbar o error general).
 * @param {string} title
 * @param {string} message
 * @param {'warning' | 'danger'} [variant='warning']
 */
function showErrorCard(title, message, variant = 'warning') {
  currentTicket = null;
  document.documentElement.classList.remove('qp-has-ticket');

  if (resultSection) resultSection.classList.remove('hidden');
  if (walletCard) walletCard.classList.add('hidden');
  if (!errorCard) return;

  errorCard.classList.remove(
    'hidden',
    'border-qp-warning-border',
    'border-qp-danger-border'
  );

  if (errorIcon) {
    errorIcon.className =
      'w-12 h-12 rounded-xl border flex items-center justify-center shrink-0';
  }

  if (variant === 'danger') {
    errorCard.classList.add('border-qp-danger-border');
    if (errorIcon) {
      errorIcon.classList.add('bg-qp-danger-soft', 'border-qp-danger-border', 'text-qp-danger');
      errorIcon.innerHTML = `
        <svg class="w-6 h-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 3L21 19.5H3L12 3Z" fill="#dc2626" fill-opacity="0.14" stroke="#dc2626" stroke-width="1.8" stroke-linejoin="round" />
          <path d="M12 9.5V13.5M12 16.5H12.01" stroke="#dc2626" stroke-width="2" stroke-linecap="round" />
        </svg>
      `;
    }
  } else {
    errorCard.classList.add('border-qp-warning-border');
    if (errorIcon) {
      errorIcon.classList.add('bg-qp-warning-soft', 'border-qp-warning-border');
      // Ícono personalizado: tiquete con lupa / signo de interrogación en ámbar vibrante (#f59e0b)
      errorIcon.innerHTML = `
        <svg class="w-7 h-7" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3.75 7.25C3.75 6.42 4.42 5.75 5.25 5.75H16.75C17.58 5.75 18.25 6.42 18.25 7.25V9.5C17.15 9.5 16.25 10.4 16.25 11.5C16.25 12.6 17.15 13.5 18.25 13.5V15.75C18.25 16.58 17.58 17.25 16.75 17.25H5.25C4.42 17.25 3.75 16.58 3.75 15.75V13.5C4.85 13.5 5.75 12.6 5.75 11.5C5.75 10.4 4.85 9.5 3.75 9.5V7.25Z" fill="#f59e0b" fill-opacity="0.18" stroke="#d97706" stroke-width="1.7" stroke-linejoin="round" />
          <circle cx="17.5" cy="17.5" r="3.5" fill="#ffffff" stroke="#f59e0b" stroke-width="1.9" />
          <path d="M20.1 20.1L21.75 21.75" stroke="#d97706" stroke-width="2" stroke-linecap="round" />
          <path d="M9.5 10.1C9.5 9.35 10.15 8.85 11 8.85C11.85 8.85 12.45 9.35 12.45 10.05C12.45 10.65 12.05 11 11.4 11.35C11.05 11.55 10.95 11.75 10.95 12.15" stroke="#d97706" stroke-width="1.7" stroke-linecap="round" />
          <circle cx="10.95" cy="14.15" r="0.85" fill="#d97706" />
        </svg>
      `;
    }
  }

  if (errorTitle) errorTitle.textContent = title;
  if (errorMessage) errorMessage.textContent = message;
  errorCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/**
 * Ejecuta la consulta GET /tickets/{ticket_id} y actualiza la URL con ?ticket=...
 * @param {string} rawTicketId
 * @param {{ syncUrl?: boolean }} [options]
 */
async function lookupTicket(rawTicketId, { syncUrl = true } = {}) {
  const cleanId = String(rawTicketId || '').trim().toUpperCase();
  if (!cleanId) {
    showErrorCard(
      'Código requerido',
      'Ingresa tu código de pase (por ejemplo, QP-9F4A-8C12) para consultarlo.',
      'warning'
    );
    return;
  }

  if (!TICKET_ID_REGEX.test(cleanId)) {
    showErrorCard(
      'Código no válido',
      `El código "${cleanId}" no tiene el formato esperado (por ejemplo, QP-9F4A-8C12). Revisa que esté bien escrito.`,
      'warning'
    );
    return;
  }

  if (ticketInput) ticketInput.value = cleanId;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = 'Consultando…';
  }

  try {
    const ticket = await getTicket(cleanId);
    saveCachedPublicPass(ticket);
    if (syncUrl && window.history?.replaceState) {
      const url = new URL(window.location.href);
      url.searchParams.set('ticket', ticket.ticket_id);
      window.history.replaceState({}, '', url.toString());
    }
    showTicketCard(ticket, { offline: false });
  } catch (err) {
    if (err?.status === 0) {
      const cached = loadCachedPublicPass(cleanId);
      if (cached) {
        showTicketCard(cached, { offline: true });
        return;
      }
    }
    if (err?.status === 400 || err?.error_code === 'INVALID_PAYLOAD') {
      showErrorCard(
        'Código no válido',
        'El código ingresado no tiene el formato esperado (por ejemplo, QP-9F4A-8C12). Verifica que esté bien escrito.',
        'warning'
      );
    } else if (err?.status === 404 || err?.error_code === 'TICKET_NOT_FOUND') {
      showErrorCard(
        'Pase no encontrado',
        `No encontramos ningún pase con el código ${cleanId}. Verifica que esté bien escrito o consulta con el organizador.`,
        'warning'
      );
    } else if (err?.status === 429) {
      showErrorCard(
        'Demasiadas consultas',
        'Has realizado varias consultas seguidas. Espera unos segundos e intenta nuevamente.',
        'warning'
      );
    } else {
      showErrorCard(
        'No fue posible consultar el pase',
        err?.message || 'Ocurrió un error inesperado al consultar tu pase.',
        'danger'
      );
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Consultar pase';
    }
  }
}

// =============================================================================
// Eventos
// =============================================================================

if (lookupForm) {
  lookupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    lookupTicket(ticketInput?.value || '');
  });
}

if (tryExampleBtn) {
  tryExampleBtn.addEventListener('click', () => {
    lookupTicket('QP-9F4A-8C12');
  });
}

if (downloadQrBtn) {
  downloadQrBtn.addEventListener('click', () => {
    if (!currentTicket) return;
    downloadQrPng(passQrContainer, `${currentTicket.ticket_id}.png`);
  });
}

if (lookupAnotherBtn) {
  lookupAnotherBtn.addEventListener('click', () => {
    currentTicket = null;
    document.documentElement.classList.remove('qp-has-ticket');
    resultSection?.classList.add('hidden');
    window.history?.replaceState?.({}, '', 'index.html');
    if (ticketInput) {
      ticketInput.value = '';
      ticketInput.focus();
    }
    window.scrollTo({ top: 0 });
  });
}

// Ocultar pistas demo cuando USE_MOCK_API = false (A10)
if (!CONFIG.USE_MOCK_API) {
  document.querySelectorAll('[data-demo-only]').forEach((el) => el.classList.add('hidden'));
}

// Lectura automática de ?ticket=QP-XXXX, soporte PWA e inicialización de QR del hero
initPwaSupport();
window.addEventListener('DOMContentLoaded', () => {
  const heroDemoQr = document.getElementById('hero-demo-qr');
  if (heroDemoQr && typeof window.QRCode === 'function') {
    heroDemoQr.innerHTML = '';
    // Renderizado a 2x (128px) para máxima nitidez al estar inclinado en el hero
    // eslint-disable-next-line no-new
    new window.QRCode(heroDemoQr, {
      text: 'QP-9F4A-8C12',
      width: 128,
      height: 128,
      colorDark: '#0b1f3a',
      colorLight: '#ffffff',
      correctLevel: window.QRCode.CorrectLevel
        ? window.QRCode.CorrectLevel.M
        : 0,
    });
  }

  const params = new URLSearchParams(window.location.search);
  const ticketFromUrl = params.get('ticket');
  if (ticketFromUrl) {
    // Esperar un micro-tick para asegurar que el script defer de qrcodejs esté disponible
    setTimeout(() => {
      lookupTicket(ticketFromUrl, { syncUrl: false });
    }, 0);
  }
});
