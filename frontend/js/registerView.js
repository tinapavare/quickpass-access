/**
 * QuickPass Access — Vista Registrar asistente (Iteración 3)
 * - Formulario limpio precargado con course_id y session_id activos
 * - POST /tickets con manejo explícito de 409 DUPLICATE_ENROLLMENT
 * - Tarjeta inmediata del pase generado con QR (renderQr), enlace directo,
 *   botón "Copiar enlace del pase" ("¡Copiado!") y "Descargar QR (PNG)"
 */

import { registerTicket } from './api.js?v=2.8';
import { renderQr, downloadQrPng } from './qr.js?v=2.8';
import {
  buildPublicPassUrl,
  buildWhatsAppShareUrl,
  buildEmailShareUrl,
  copyTextToClipboard,
} from './share.js?v=2.8';

let mountedContainer = null;
let getContextFn = () => ({ course_id: '', session_id: '' });
let onDataChangedFn = () => { };
let els = {};
let lastCreatedTicket = null;
let duplicateTicketId = null;

/**
 * Feedback temporal "¡Copiado!" en un botón.
 * @param {HTMLButtonElement} btn
 * @param {string} originalLabel
 */
function flashCopiedState(btn, originalLabel) {
  if (!btn) return;
  const labelEl = btn.querySelector('[data-btn-label]') || btn;
  labelEl.textContent = '¡Copiado!';
  setTimeout(() => {
    labelEl.textContent = originalLabel;
  }, 1800);
}

/**
 * Construye el marcado inicial de #tab-register.
 * @param {HTMLElement} container
 */
function buildRegisterMarkup(container) {
  container.innerHTML = `
    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">

      <!-- Columna izquierda: Formulario de registro -->
      <section
        aria-label="Formulario de registro de asistente"
        class="lg:col-span-7 bg-qp-surface border border-qp-border rounded-2xl shadow-qp-sm p-4 sm:p-6 space-y-4 sm:space-y-5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 sm:pb-4 border-b border-qp-border">
          <div>
            <h2 class="text-lg font-bold text-qp-text-primary">Registrar asistente</h2>
            <p class="text-sm text-qp-text-secondary mt-0.5">
              Emite un pase único con código QR para el curso y sesión activos.
            </p>
          </div>
          <span
            data-el="context-badge"
            class="inline-flex items-center px-3 py-1 rounded-full text-xs font-mono font-semibold bg-qp-primary-soft text-qp-primary border border-qp-primary-border"
          >
            —
          </span>
        </div>

        <!-- Resumen de contexto precargado -->
        <div class="hidden sm:grid sm:grid-cols-2 gap-3 bg-qp-canvas border border-qp-border rounded-xl p-3.5">
          <div>
            <p class="text-[11px] font-semibold uppercase tracking-wide text-qp-text-muted">
              Curso / Evento activo
            </p>
            <p data-el="readonly-course" class="text-sm font-mono font-semibold text-qp-navy mt-0.5 break-all">
              —
            </p>
          </div>
          <div>
            <p class="text-[11px] font-semibold uppercase tracking-wide text-qp-text-muted">
              Sesión activa
            </p>
            <p data-el="readonly-session" class="text-sm font-mono font-semibold text-qp-navy mt-0.5">
              —
            </p>
          </div>
        </div>

        <form data-el="register-form" class="space-y-4" novalidate>
          <div>
            <label
              for="reg-attendee-name"
              class="block text-sm font-medium text-qp-text-primary mb-1.5"
            >
              Nombre completo del asistente
            </label>
            <input
              id="reg-attendee-name"
              data-el="name-input"
              type="text"
              required
              minlength="2"
              maxlength="120"
              autocomplete="off"
              placeholder="Ej. Andrea Morales"
              class="w-full min-h-[44px] px-3.5 py-2.5 text-base bg-qp-surface border border-qp-border-strong rounded-xl text-qp-text-primary placeholder:text-qp-text-muted focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
            />
          </div>

          <div>
            <label
              for="reg-attendee-id"
              class="block text-sm font-medium text-qp-text-primary mb-1.5"
            >
              Correo electrónico o número de documento
            </label>
            <input
              id="reg-attendee-id"
              data-el="id-input"
              type="text"
              required
              minlength="3"
              maxlength="120"
              autocomplete="off"
              placeholder="Ej. andrea.morales@ejemplo.com o 1020304050"
              class="w-full min-h-[44px] px-3.5 py-2.5 text-base bg-qp-surface border border-qp-border-strong rounded-xl text-qp-text-primary placeholder:text-qp-text-muted focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
            />
            <p class="text-xs text-qp-text-secondary mt-1.5">
              Usa siempre el mismo dato para reunir la asistencia de la persona en todas las sesiones.
            </p>
          </div>

          <!-- Aviso de privacidad y autorización Habeas Data (M13) -->
          <div class="bg-qp-canvas border border-qp-border rounded-xl p-3 space-y-2">
            <label class="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                id="reg-privacy-accepted"
                data-el="privacy-checkbox"
                type="checkbox"
                required
                class="mt-0.5 w-5 h-5 shrink-0 rounded border-qp-border-strong text-qp-primary focus:ring-qp-primary"
              />
              <span class="text-xs text-qp-text-secondary leading-relaxed">
                Confirmo que cuento con la autorización del asistente para registrar su nombre e identificador únicamente con fines de control de acceso y asistencia (Habeas Data).
              </span>
            </label>
            <details class="text-xs text-qp-text-muted pl-7">
              <summary class="cursor-pointer font-semibold text-qp-primary hover:underline">
                Ver aviso de privacidad y retención
              </summary>
              <p class="mt-1 leading-relaxed">
                Los datos se almacenan aislados por organización en AWS DynamoDB. El pase público nunca muestra correos ni documentos; el operador en puerta solo ve el nombre al validar. Los pases y sus candados de inscripción se eliminan automáticamente a los 12 meses de su creación (TTL); descarga tus informes PDF o CSV antes de ese plazo si requieres conservar histórico.
              </p>
            </details>
          </div>

          <!-- Alerta de error / duplicado (409 DUPLICATE_ENROLLMENT) -->
          <div
            data-el="error-box"
            role="alert"
            class="hidden rounded-xl border p-4 space-y-3"
          >
            <div class="space-y-1">
              <p data-el="error-title" class="text-sm font-bold"></p>
              <p data-el="error-message" class="text-sm"></p>
            </div>
            <div data-el="duplicate-actions" class="hidden flex flex-wrap items-center gap-2 pt-1">
              <span
                data-el="duplicate-code-pill"
                class="qp-ticket-code px-2.5 py-1 rounded-lg text-xs font-semibold bg-white border border-qp-danger-border text-qp-navy"
              ></span>
              <button
                type="button"
                data-el="copy-duplicate-btn"
                class="min-h-[44px] px-3.5 py-2 inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-qp-primary bg-white hover:bg-qp-primary-soft border border-qp-primary-border rounded-lg transition-colors"
              >
                <span data-btn-label>Copiar enlace del pase existente</span>
              </button>
              <a
                data-el="duplicate-whatsapp-link"
                href="#"
                target="_blank"
                rel="noopener noreferrer"
                class="min-h-[44px] px-3.5 py-2 inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-qp-navy bg-white hover:bg-qp-subtle border border-qp-border-strong rounded-lg transition-colors"
              >
                <svg class="w-4 h-4 text-qp-text-secondary shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z" />
                </svg>
                <span>Enviar por WhatsApp</span>
              </a>
            </div>
          </div>

          <button
            type="submit"
            data-el="submit-btn"
            class="w-full min-h-[48px] px-5 py-3 text-base font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover active:bg-qp-primary-active rounded-xl shadow-qp-xs transition-colors"
          >
            Generar pase y código QR
          </button>
        </form>
      </section>

      <!-- Columna derecha: Tarjeta del pase recién emitido -->
      <section
        aria-label="Pase recién generado"
        class="lg:col-span-5"
      >
        <!-- Placeholder inicial -->
        <div
          data-el="empty-pass-card"
          class="bg-qp-surface border border-dashed border-qp-border-strong rounded-2xl p-6 text-center space-y-2"
        >
          <div class="w-12 h-12 mx-auto rounded-xl bg-qp-primary-soft border border-qp-primary-border text-qp-primary flex items-center justify-center">
            <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 3.75 9.375v-4.5ZM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 0 1-1.125-1.125v-4.5ZM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 13.5 9.375v-4.5Z" />
            </svg>
          </div>
          <h3 class="text-base font-bold text-qp-text-primary">Pase listo para compartir</h3>
          <p class="text-sm text-qp-text-secondary">
            Al registrar un asistente aparecerá aquí su código QR, enlace público y acciones rápidas de envío.
          </p>
        </div>

        <!-- Tarjeta real del pase generado (201) -->
        <article
          data-el="created-pass-card"
          aria-live="polite"
          tabindex="-1"
          class="scroll-mt-32 hidden bg-qp-surface border border-qp-border rounded-2xl shadow-qp-md overflow-hidden"
        >
          <div class="bg-qp-navy text-white px-5 py-4 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-[11px] font-semibold uppercase tracking-wider text-qp-cyan">
                Pase generado con éxito
              </p>
              <p data-el="pass-course" class="text-sm font-bold text-white truncate">—</p>
            </div>
            <span
              data-el="pass-session"
              class="shrink-0 px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold bg-white/15 text-white border border-white/20"
            >
              S01
            </span>
          </div>

          <div class="p-5 flex flex-col items-center text-center space-y-4">
            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-qp-primary-soft text-qp-primary border border-qp-primary-border">
              Registrado · Listo para compartir
            </span>

            <div class="qp-qr-frame inline-flex">
              <div data-el="pass-qr"></div>
            </div>

            <div class="w-full bg-qp-canvas border border-qp-border rounded-xl p-3.5 text-left space-y-2">
              <div>
                <p class="text-[11px] font-semibold uppercase tracking-wide text-qp-text-muted">Asistente</p>
                <p data-el="pass-name" class="text-base font-bold text-qp-text-primary break-words">—</p>
                <p data-el="pass-attendee-id" class="text-xs text-qp-text-secondary break-all"></p>
              </div>
              <div class="pt-2 border-t border-qp-border flex items-center justify-between gap-2">
                <span class="text-xs text-qp-text-muted">Código</span>
                <span data-el="pass-ticket-id" class="qp-ticket-code text-sm font-bold text-qp-navy">—</span>
              </div>
              <div class="pt-1">
                <p class="text-[11px] font-semibold uppercase tracking-wide text-qp-text-muted mb-0.5">
                  Enlace público del pase
                </p>
                <p data-el="pass-link-text" class="text-xs font-mono text-qp-primary break-all"></p>
              </div>
            </div>

            <div class="w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                data-el="copy-link-btn"
                class="min-h-[44px] px-4 py-2.5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover rounded-xl transition-colors"
              >
                <span data-btn-label>Copiar enlace del pase</span>
              </button>
              <button
                type="button"
                data-el="download-qr-btn"
                class="min-h-[44px] px-4 py-2.5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-qp-navy bg-qp-subtle hover:bg-qp-border border border-qp-border-strong rounded-xl transition-colors"
              >
                <span>Descargar QR (PNG)</span>
              </button>
            </div>

            <!-- Envío directo a costo $0 y vista previa pública -->
            <div class="w-full pt-3 border-t border-qp-border space-y-2">
              <p class="text-[11px] font-semibold uppercase tracking-wide text-qp-text-muted text-left">
                Envío directo al asistente
              </p>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  data-el="share-whatsapp-link"
                  href="#"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="min-h-[44px] px-3.5 py-2.5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-qp-navy bg-qp-surface hover:bg-qp-subtle border border-qp-border-strong rounded-xl transition-colors"
                >
                  <svg class="w-4 h-4 text-qp-text-secondary shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z" />
                  </svg>
                  <span>Enviar por WhatsApp</span>
                </a>
                <a
                  data-el="share-email-link"
                  href="#"
                  class="min-h-[44px] px-3.5 py-2.5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-qp-navy bg-qp-surface hover:bg-qp-subtle border border-qp-border-strong rounded-xl transition-colors"
                >
                  <svg class="w-4 h-4 text-qp-text-secondary shrink-0" fill="none" stroke="currentColor" stroke-width="1.9" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75" />
                  </svg>
                  <span>Enviar por correo</span>
                </a>
              </div>
              <button
                type="button"
                data-el="register-another-btn"
                class="lg:hidden w-full min-h-[48px] px-4 py-2.5 text-base font-semibold text-white bg-qp-navy hover:bg-qp-navy-hover rounded-xl"
              >
                Registrar otro asistente
              </button>
              <a
                data-el="open-public-pass-link"
                href="#"
                target="_blank"
                rel="noopener noreferrer"
                class="w-full min-h-[44px] px-4 py-2.5 inline-flex items-center justify-center gap-1.5 text-sm font-semibold text-qp-text-secondary hover:text-qp-primary bg-qp-canvas hover:bg-qp-primary-soft border border-qp-border rounded-xl transition-colors"
              >
                <span>Abrir pase público ↗</span>
              </a>
            </div>
          </div>
        </article>
      </section>

    </div>
  `;

  els = {
    contextBadge: container.querySelector('[data-el="context-badge"]'),
    readonlyCourse: container.querySelector('[data-el="readonly-course"]'),
    readonlySession: container.querySelector('[data-el="readonly-session"]'),
    form: container.querySelector('[data-el="register-form"]'),
    nameInput: container.querySelector('[data-el="name-input"]'),
    idInput: container.querySelector('[data-el="id-input"]'),
    privacyCheckbox: container.querySelector('[data-el="privacy-checkbox"]'),
    errorBox: container.querySelector('[data-el="error-box"]'),
    errorTitle: container.querySelector('[data-el="error-title"]'),
    errorMessage: container.querySelector('[data-el="error-message"]'),
    duplicateActions: container.querySelector('[data-el="duplicate-actions"]'),
    duplicateCodePill: container.querySelector('[data-el="duplicate-code-pill"]'),
    copyDuplicateBtn: container.querySelector('[data-el="copy-duplicate-btn"]'),
    duplicateWhatsAppLink: container.querySelector('[data-el="duplicate-whatsapp-link"]'),
    submitBtn: container.querySelector('[data-el="submit-btn"]'),
    emptyPassCard: container.querySelector('[data-el="empty-pass-card"]'),
    createdPassCard: container.querySelector('[data-el="created-pass-card"]'),
    passCourse: container.querySelector('[data-el="pass-course"]'),
    passSession: container.querySelector('[data-el="pass-session"]'),
    passQr: container.querySelector('[data-el="pass-qr"]'),
    passName: container.querySelector('[data-el="pass-name"]'),
    passAttendeeId: container.querySelector('[data-el="pass-attendee-id"]'),
    passTicketId: container.querySelector('[data-el="pass-ticket-id"]'),
    passLinkText: container.querySelector('[data-el="pass-link-text"]'),
    registerAnotherBtn: container.querySelector('[data-el="register-another-btn"]'),
    copyLinkBtn: container.querySelector('[data-el="copy-link-btn"]'),
    downloadQrBtn: container.querySelector('[data-el="download-qr-btn"]'),
    shareWhatsAppLink: container.querySelector('[data-el="share-whatsapp-link"]'),
    shareEmailLink: container.querySelector('[data-el="share-email-link"]'),
    openPublicPassLink: container.querySelector('[data-el="open-public-pass-link"]'),
  };
}

/**
 * Oculta el bloque de error/duplicado.
 */
function clearError() {
  duplicateTicketId = null;
  if (!els.errorBox) return;
  els.errorBox.classList.add('hidden');
  els.duplicateActions.classList.add('hidden');
}

/**
 * Muestra un error de validación o de inscripción duplicada (409).
 * @param {{ title: string, message: string, existingTicketId?: string | null, variant?: 'danger' | 'warning' }} opts
 */
function showError({
  title,
  message,
  existingTicketId = null,
  existingTicketMeta = null,
  variant = 'danger',
}) {
  if (!els.errorBox) return;

  els.errorBox.classList.remove(
    'hidden',
    'bg-qp-danger-soft',
    'border-qp-danger-border',
    'text-qp-danger-text',
    'bg-qp-warning-soft',
    'border-qp-warning-border',
    'text-qp-warning-text'
  );

  if (variant === 'warning') {
    els.errorBox.classList.add(
      'bg-qp-warning-soft',
      'border-qp-warning-border',
      'text-qp-warning-text'
    );
  } else {
    els.errorBox.classList.add(
      'bg-qp-danger-soft',
      'border-qp-danger-border',
      'text-qp-danger-text'
    );
  }

  els.errorTitle.textContent = title;
  els.errorMessage.textContent = message;

  if (existingTicketId) {
    duplicateTicketId = existingTicketId;
    els.duplicateCodePill.textContent = `Pase existente: ${existingTicketId}`;
    if (els.duplicateWhatsAppLink) {
      els.duplicateWhatsAppLink.href = buildWhatsAppShareUrl({
        ticket_id: existingTicketId,
        course_id: existingTicketMeta?.course_id || '',
        session_id: existingTicketMeta?.session_id || '',
        attendee_name: existingTicketMeta?.attendee_name || '',
      });
    }
    els.duplicateActions.classList.remove('hidden');
  } else {
    duplicateTicketId = null;
    els.duplicateActions.classList.add('hidden');
  }
}

/**
 * Muestra la tarjeta del pase recién creado (201).
 * @param {Object} ticket
 */
function showCreatedTicket(ticket) {
  lastCreatedTicket = ticket;
  const shareUrl = buildPublicPassUrl(ticket.ticket_id);

  els.emptyPassCard.classList.add('hidden');
  els.createdPassCard.classList.remove('hidden');

  els.passCourse.textContent = ticket.course_id;
  els.passSession.textContent = ticket.session_id;
  els.passName.textContent = ticket.attendee_name;
  els.passAttendeeId.textContent = ticket.attendee_id;
  els.passTicketId.textContent = ticket.ticket_id;
  els.passLinkText.textContent = shareUrl;

  if (els.shareWhatsAppLink) {
    els.shareWhatsAppLink.href = buildWhatsAppShareUrl(ticket);
  }
  if (els.shareEmailLink) {
    els.shareEmailLink.href = buildEmailShareUrl(ticket);
  }
  if (els.openPublicPassLink) {
    els.openPublicPassLink.href = shareUrl;
  }

  renderQr(els.passQr, ticket.ticket_id, 200);
}

/**
 * Maneja el envío del formulario POST /tickets.
 * @param {SubmitEvent} event
 */
async function handleSubmit(event) {
  event.preventDefault();
  clearError();

  const context = getContextFn();
  if (!context.course_id) {
    showError({
      title: 'Sin evento activo',
      message: 'Crea o selecciona un evento en "Mis eventos" antes de registrar asistentes.',
      variant: 'warning',
    });
    return;
  }
  const attendeeName = String(els.nameInput.value || '').trim();
  const attendeeId = String(els.idInput.value || '').trim();

  if (attendeeName.length < 2) {
    showError({
      title: 'Nombre incompleto',
      message: 'Ingresa el nombre completo del asistente (mínimo 2 caracteres).',
      variant: 'warning',
    });
    els.nameInput.focus();
    return;
  }

  if (attendeeId.length < 3) {
    showError({
      title: 'Identificador inválido',
      message: 'Ingresa un correo electrónico o número de documento (mínimo 3 caracteres).',
      variant: 'warning',
    });
    els.idInput.focus();
    return;
  }

  if (!els.privacyCheckbox?.checked) {
    showError({
      title: 'Autorización requerida',
      message: 'Confirma la autorización de tratamiento de datos (Habeas Data) antes de emitir el pase.',
      variant: 'warning',
    });
    els.privacyCheckbox?.focus();
    return;
  }

  els.submitBtn.disabled = true;
  els.submitBtn.textContent = 'Generando pase…';

  try {
    const created = await registerTicket({
      course_id: context.course_id,
      session_id: context.session_id,
      attendee_name: attendeeName,
      attendee_id: attendeeId,
      privacy_accepted: true,
    });

    showCreatedTicket(created);
    els.form.reset();
    if (window.matchMedia('(min-width: 1024px)').matches) {
      els.nameInput.focus();
    } else {
      // En celular la tarjeta queda debajo: llevar hasta el QR y cerrar el teclado
      document.activeElement?.blur();
      els.createdPassCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    onDataChangedFn();
  } catch (err) {
    if (err?.status === 409 && err?.error_code === 'DUPLICATE_ENROLLMENT') {
      showError({
        title: 'Inscripción duplicada en esta sesión',
        message:
          err.message ||
          `Este asistente ya cuenta con un pase activo en ${context.course_id} / ${context.session_id}.`,
        existingTicketId: err.existing_ticket_id || null,
        existingTicketMeta: {
          course_id: err.ticket_course_id || context.course_id,
          session_id: err.ticket_session_id || context.session_id,
          attendee_name: attendeeName,
        },
        variant: 'danger',
      });
    } else {
      showError({
        title: 'No se pudo registrar al asistente',
        message: err?.message || 'Revisa los datos e intenta nuevamente.',
        variant: 'warning',
      });
    }
  } finally {
    els.submitBtn.disabled = false;
    els.submitBtn.textContent = 'Generar pase y código QR';
  }
}

/**
 * Inicializa #tab-register.
 * @param {{
 *   container: HTMLElement,
 *   getContext: () => { course_id: string, session_id: string },
 *   onDataChanged?: () => void
 * }} options
 */
export function initRegisterView({ container, getContext, onDataChanged = () => { } }) {
  if (!container) return;
  mountedContainer = container;
  getContextFn = getContext;
  onDataChangedFn = onDataChanged;

  buildRegisterMarkup(container);

  els.form.addEventListener('submit', handleSubmit);

  els.registerAnotherBtn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    els.nameInput.focus({ preventScroll: true });
  });

  els.copyLinkBtn.addEventListener('click', async () => {
    if (!lastCreatedTicket) return;
    const ok = await copyTextToClipboard(buildPublicPassUrl(lastCreatedTicket.ticket_id));
    if (ok) flashCopiedState(els.copyLinkBtn, 'Copiar enlace del pase');
  });

  els.downloadQrBtn.addEventListener('click', () => {
    if (!lastCreatedTicket) return;
    downloadQrPng(els.passQr, `${lastCreatedTicket.ticket_id}.png`);
  });

  els.copyDuplicateBtn.addEventListener('click', async () => {
    if (!duplicateTicketId) return;
    const ok = await copyTextToClipboard(buildPublicPassUrl(duplicateTicketId));
    if (ok) flashCopiedState(els.copyDuplicateBtn, 'Copiar enlace del pase existente');
  });

  refreshRegisterView(getContextFn());
}

/**
 * Actualiza el contexto precargado cuando cambia course_id o session_id.
 * @param {{ course_id: string, session_id: string }} context
 */
export function refreshRegisterView(context) {
  if (!mountedContainer || !els.contextBadge) return;
  if (!context.course_id) {
    els.contextBadge.textContent = 'Sin evento activo';
    els.readonlyCourse.textContent = 'Crea primero un evento en la pestaña "Mis eventos"';
    els.readonlySession.textContent = '—';
    return;
  }
  els.contextBadge.textContent = `${context.course_id} · ${context.session_id}`;
  els.readonlyCourse.textContent = context.course_id;
  els.readonlySession.textContent = context.session_id;
}
