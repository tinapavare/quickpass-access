/**
 * QuickPass Access — Utilidades de interfaz compartidas
 * Escape HTML, ventanas modales accesibles y confirmaciones.
 */

/**
 * Escapa texto para interpolación segura en HTML.
 * @param {unknown} value
 * @returns {string}
 */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
const openModals = [];

function visibleFocusables(el) {
  return [...el.querySelectorAll(FOCUSABLE)].filter((node) => node.offsetParent !== null);
}

function handleModalKeydown(event) {
  const current = openModals[openModals.length - 1];
  if (!current) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    current.onDismiss();
    return;
  }
  if (event.key !== 'Tab') return;

  const items = visibleFocusables(current.el);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const inside = current.el.contains(document.activeElement);

  if (event.shiftKey && (!inside || document.activeElement === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Abre una ventana modal: retiene el foco, cierra con Escape y bloquea el desplazamiento del fondo.
 * @param {HTMLElement} el
 * @param {{ onDismiss: () => void, initialFocus?: HTMLElement | null }} options
 */
export function openModal(el, { onDismiss, initialFocus = null }) {
  if (!el || openModals.some((m) => m.el === el)) return;
  openModals.push({ el, onDismiss, returnFocus: document.activeElement });
  el.classList.remove('hidden');
  document.body.classList.add('qp-modal-open');
  if (openModals.length === 1) document.addEventListener('keydown', handleModalKeydown);
  (initialFocus || visibleFocusables(el)[0])?.focus();
}

/**
 * Cierra una ventana modal y devuelve el foco al control que la abrió.
 * @param {HTMLElement} el
 */
export function closeModal(el) {
  const index = openModals.findIndex((m) => m.el === el);
  if (index === -1) return;
  const [closed] = openModals.splice(index, 1);
  el.classList.add('hidden');
  if (openModals.length === 0) {
    document.body.classList.remove('qp-modal-open');
    document.removeEventListener('keydown', handleModalKeydown);
  }
  if (closed.returnFocus?.isConnected) closed.returnFocus.focus();
}

/**
 * Muestra un aviso o confirmación con el estilo de la app.
 * @param {{ title: string, message: string, confirmLabel?: string, cancelLabel?: string | null, danger?: boolean }} options
 * @returns {Promise<boolean>}
 */
export function confirmDialog({
  title,
  message,
  confirmLabel = 'Aceptar',
  cancelLabel = 'Cancelar',
  danger = false,
}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'qp-confirm-title');
    overlay.setAttribute('aria-describedby', 'qp-confirm-message');
    overlay.className =
      'hidden fixed inset-0 z-50 qp-modal-backdrop flex items-center justify-center p-4';
    overlay.innerHTML = `
      <div class="qp-modal-panel w-full max-w-md bg-qp-surface border border-qp-border rounded-2xl shadow-qp-md p-5 sm:p-6 space-y-4">
        <div class="space-y-1.5">
          <h2 id="qp-confirm-title" class="text-lg font-bold text-qp-text-primary">${esc(title)}</h2>
          <p id="qp-confirm-message" class="text-sm text-qp-text-secondary leading-relaxed">${esc(message)}</p>
        </div>
        <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          ${
            cancelLabel
              ? `<button type="button" data-ui="cancel" class="min-h-[44px] px-4 py-2 text-sm font-semibold text-qp-text-secondary bg-qp-subtle hover:bg-qp-border rounded-xl">${esc(cancelLabel)}</button>`
              : ''
          }
          <button type="button" data-ui="confirm" class="min-h-[44px] px-4 py-2 text-sm font-semibold text-white rounded-xl ${
            danger ? 'bg-qp-danger hover:bg-qp-danger-text' : 'bg-qp-primary hover:bg-qp-primary-hover'
          }">${esc(confirmLabel)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const finish = (result) => {
      closeModal(overlay);
      overlay.remove();
      resolve(result);
    };
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) finish(false);
    });
    overlay.querySelector('[data-ui="cancel"]')?.addEventListener('click', () => finish(false));
    overlay.querySelector('[data-ui="confirm"]').addEventListener('click', () => finish(true));
    openModal(overlay, { onDismiss: () => finish(false) });
  });
}
