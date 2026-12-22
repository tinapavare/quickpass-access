/**
 * QuickPass Access — Vista "Mis eventos" Multi-Tenant (v2.2)
 * - Lista exclusivamente los cursos/eventos de la organización autenticada (GET /courses)
 * - Permite crear eventos (POST /courses), agregar sesiones (POST /courses/{id}/sessions, M9)
 *   y archivar/reactivar eventos (PATCH /courses/{id}, M14)
 * - Acceso rápido a gestión de operadores en puerta (A4)
 */

import {
  listCourses,
  createCourse,
  updateCourse,
  addCourseSession,
} from './api.js?v=2.5';
import { getAuthSession } from './config.js?v=2.5';
import { esc, confirmDialog } from './ui.js?v=2.5';

let mountedContainer = null;
let getContextFn = () => ({ course_id: '', session_id: '' });
let onCourseCreatedFn = () => {};
let onSelectCourseFn = () => {};
let onCourseUpdatedFn = () => {};
let onOpenOperatorsFn = () => {};
let els = {};
let orgCoursesCache = [];
let showArchived = false;
let addingSessionCourseId = '';

/**
 * Sugiere un course_id limpio a partir del nombre legible del evento.
 * @param {string} name
 * @returns {string}
 */
function suggestCourseCode(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/**
 * Sugiere el siguiente código de sesión (ej. S03 -> S04).
 * @param {string[]} sessions
 * @returns {string}
 */
function suggestNextSession(sessions = []) {
  let maxNum = 0;
  for (const s of sessions) {
    const match = /^S(\d+)$/i.exec(String(s || ''));
    if (match) maxNum = Math.max(maxNum, Number(match[1]));
  }
  const next = maxNum + 1;
  return `S${String(next).padStart(2, '0')}`;
}

function buildCoursesMarkup(container) {
  container.innerHTML = `
    <div class="space-y-4 sm:space-y-6 min-w-0">

      <!-- Banner de aislamiento Multi-Tenant de la organización -->
      <section class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div class="space-y-1 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-lg font-bold text-qp-text-primary">Mis eventos</h2>
            <span
              data-el="org-badge"
              class="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-mono font-bold bg-qp-primary-soft text-qp-primary border border-qp-primary-border"
            >
              ORG
            </span>
          </div>
          <p class="text-sm text-qp-text-secondary">
            <span data-el="courses-count" class="font-semibold text-qp-navy qp-tabular">0 eventos</span> de <strong data-el="org-name" class="text-qp-navy">—</strong>. Solo tu equipo puede verlos.
          </p>
        </div>

        <div class="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
          <button
            type="button"
            data-el="open-operators-btn"
            class="min-h-[44px] px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-qp-navy bg-qp-subtle hover:bg-qp-border border border-qp-border-strong rounded-xl whitespace-nowrap transition-colors"
          >
            Operadores
          </button>
          <button
            type="button"
            data-el="jump-to-form"
            class="lg:hidden min-h-[44px] px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover rounded-xl whitespace-nowrap transition-colors"
          >
            + Crear evento
          </button>
        </div>
      </section>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">

        <!-- Columna izquierda: Catálogo de eventos de la organización -->
        <section
          aria-label="Eventos de tu organización"
          class="lg:col-span-7 space-y-3 min-w-0"
        >
          <div data-el="archived-bar" class="hidden flex items-center justify-between gap-2 px-1">
            <span data-el="archived-summary" class="text-xs text-qp-text-secondary"></span>
            <button
              type="button"
              data-el="toggle-archived-btn"
              class="min-h-[44px] px-3 py-1.5 text-xs font-semibold text-qp-primary hover:underline rounded-lg"
            >
              Ver archivados
            </button>
          </div>
          <div data-el="courses-list" class="space-y-3"></div>
        </section>

        <!-- Columna derecha: Crear nuevo evento en la organización -->
        <section
          aria-label="Crear nuevo evento"
          data-el="form-section"
          class="scroll-mt-32 lg:col-span-5 bg-qp-surface border border-qp-border rounded-2xl shadow-qp-sm p-4 sm:p-6 space-y-4 min-w-0"
        >
          <div class="pb-3 border-b border-qp-border">
            <h3 class="text-base font-bold text-qp-text-primary">Crear nuevo evento</h3>
            <p class="text-xs text-qp-text-secondary mt-0.5">
              Quedará disponible al instante para todos los operadores de tu organización.
            </p>
          </div>

          <form data-el="create-course-form" class="space-y-4" novalidate>
            <div>
              <label
                for="new-course-name"
                class="block text-sm font-medium text-qp-text-primary mb-1.5"
              >
                Nombre del curso o evento
              </label>
              <input
                id="new-course-name"
                data-el="course-name-input"
                type="text"
                required
                minlength="3"
                maxlength="120"
                autocomplete="off"
                placeholder="Ej. Diplomado Estética Facial"
                class="w-full min-h-[44px] px-3.5 py-2.5 text-base bg-qp-surface border border-qp-border-strong rounded-xl text-qp-text-primary placeholder:text-qp-text-muted focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
              />
            </div>

            <div>
              <label
                for="new-course-id"
                class="block text-sm font-medium text-qp-text-primary mb-1.5"
              >
                Código identificador (course_id)
              </label>
              <input
                id="new-course-id"
                data-el="course-id-input"
                type="text"
                required
                minlength="2"
                maxlength="64"
                autocomplete="off"
                spellcheck="false"
                placeholder="Ej. DIPLOMADO-FACIAL-01"
                class="w-full min-h-[44px] px-3.5 py-2.5 text-base font-mono uppercase bg-qp-surface border border-qp-border-strong rounded-xl text-qp-text-primary placeholder:text-qp-text-muted placeholder:normal-case placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
              />
              <p class="text-xs text-qp-text-muted mt-1">
                Solo letras, números y guiones. Puede coincidir con códigos de otras empresas sin cruzarse.
              </p>
            </div>

            <div>
              <label
                for="new-course-sessions-preset"
                class="block text-sm font-medium text-qp-text-primary mb-1.5"
              >
                Sesiones / Jornadas
              </label>
              <select
                id="new-course-sessions-preset"
                data-el="sessions-preset"
                class="w-full min-h-[44px] px-3.5 py-2.5 text-base bg-qp-surface border border-qp-border-strong rounded-xl text-qp-text-primary focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
              >
                <option value="S01">Evento de 1 sola jornada (S01)</option>
                <option value="S01,S02">Taller de 2 sesiones (S01, S02)</option>
                <option value="S01,S02,S03" selected>Curso de 3 sesiones (S01, S02, S03)</option>
                <option value="__custom__">Personalizar sesiones…</option>
              </select>

              <input
                id="new-course-sessions-custom"
                data-el="sessions-custom"
                type="text"
                placeholder="Separadas por coma: S01, S02, S03, S04"
                class="hidden mt-2 w-full min-h-[44px] px-3.5 py-2.5 text-base font-mono uppercase bg-qp-canvas border border-qp-border-strong rounded-xl text-qp-text-primary placeholder:text-qp-text-muted placeholder:normal-case placeholder:font-sans focus:bg-qp-surface focus:outline-none focus:ring-2 focus:ring-qp-primary focus:border-qp-primary"
              />
            </div>

            <div
              data-el="form-error"
              role="alert"
              class="hidden text-sm bg-qp-danger-soft text-qp-danger-text border border-qp-danger-border rounded-xl px-3.5 py-2.5"
            ></div>

            <button
              type="submit"
              data-el="submit-btn"
              class="w-full min-h-[48px] px-5 py-3 text-base font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover active:bg-qp-primary-active rounded-xl shadow-qp-xs transition-colors"
            >
              Crear evento en mi organización
            </button>
          </form>
        </section>

      </div>
    </div>
  `;

  els = {
    orgBadge: container.querySelector('[data-el="org-badge"]'),
    orgName: container.querySelector('[data-el="org-name"]'),
    openOperatorsBtn: container.querySelector('[data-el="open-operators-btn"]'),
    jumpToForm: container.querySelector('[data-el="jump-to-form"]'),
    formSection: container.querySelector('[data-el="form-section"]'),
    coursesCount: container.querySelector('[data-el="courses-count"]'),
    archivedBar: container.querySelector('[data-el="archived-bar"]'),
    archivedSummary: container.querySelector('[data-el="archived-summary"]'),
    toggleArchivedBtn: container.querySelector('[data-el="toggle-archived-btn"]'),
    coursesList: container.querySelector('[data-el="courses-list"]'),
    form: container.querySelector('[data-el="create-course-form"]'),
    nameInput: container.querySelector('[data-el="course-name-input"]'),
    idInput: container.querySelector('[data-el="course-id-input"]'),
    sessionsPreset: container.querySelector('[data-el="sessions-preset"]'),
    sessionsCustom: container.querySelector('[data-el="sessions-custom"]'),
    formError: container.querySelector('[data-el="form-error"]'),
    submitBtn: container.querySelector('[data-el="submit-btn"]'),
  };
}

function renderCoursesList(activeCourseId) {
  const activeCourses = orgCoursesCache.filter((c) => c.status !== 'archivado');
  const archivedCourses = orgCoursesCache.filter((c) => c.status === 'archivado');
  const visibleCourses = showArchived ? orgCoursesCache : activeCourses;

  els.coursesCount.textContent =
    activeCourses.length === 1 ? '1 evento activo' : `${activeCourses.length} eventos activos`;

  if (archivedCourses.length > 0) {
    els.archivedBar.classList.remove('hidden');
    els.archivedSummary.textContent =
      archivedCourses.length === 1
        ? '1 evento archivado'
        : `${archivedCourses.length} eventos archivados`;
    els.toggleArchivedBtn.textContent = showArchived
      ? 'Ocultar archivados'
      : 'Ver archivados';
  } else {
    els.archivedBar.classList.add('hidden');
  }

  if (visibleCourses.length === 0) {
    els.coursesList.innerHTML = `
      <div class="bg-qp-surface border border-dashed border-qp-border-strong rounded-2xl p-6 sm:p-8 text-center space-y-2">
        <p class="text-base font-bold text-qp-text-primary">${
          archivedCourses.length > 0
            ? 'Todos tus eventos están archivados'
            : 'Aún no tienes eventos creados'
        }</p>
        <p class="text-sm text-qp-text-secondary">${
          archivedCourses.length > 0
            ? 'Pulsa "Ver archivados" para reactivar uno o crea un evento nuevo.'
            : 'Usa el formulario para registrar el primer curso o evento de tu organización.'
        }</p>
      </div>
    `;
    return;
  }

  els.coursesList.innerHTML = visibleCourses
    .map((c) => {
      const isSelected = c.course_id === activeCourseId;
      const isArchived = c.status === 'archivado';
      const isAddingSession = addingSessionCourseId === c.course_id;
      const cardBorder = isArchived
        ? 'border-qp-border bg-qp-canvas/70'
        : isSelected
          ? 'border-qp-primary ring-1 ring-qp-primary/30 bg-qp-surface'
          : 'border-qp-border bg-qp-surface';
      const sessionsPills = (c.sessions || ['S01'])
        .map(
          (sid) =>
            `<span class="px-2 py-0.5 rounded-md text-xs font-mono font-semibold bg-qp-subtle text-qp-navy border border-qp-border">${esc(sid)}</span>`
        )
        .join('');

      const addSessionForm = isAddingSession
        ? `
          <form data-session-form="${esc(c.course_id)}" class="pt-3 border-t border-qp-border space-y-2" novalidate>
            <label class="block text-xs font-semibold text-qp-text-primary">
              Nueva sesión para ${esc(c.course_id)}
            </label>
            <div class="flex flex-wrap sm:flex-nowrap gap-2">
              <input
                type="text"
                name="session_id"
                value="${esc(suggestNextSession(c.sessions))}"
                maxlength="32"
                autocomplete="off"
                spellcheck="false"
                placeholder="Ej. S04"
                class="flex-1 min-w-[120px] min-h-[44px] px-3 py-2 text-base font-mono uppercase bg-qp-canvas border border-qp-border-strong rounded-xl text-qp-text-primary focus:bg-qp-surface focus:outline-none focus:ring-2 focus:ring-qp-primary"
              />
              <button
                type="submit"
                class="min-h-[44px] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover rounded-xl whitespace-nowrap"
              >
                Guardar
              </button>
              <button
                type="button"
                data-course-action="cancel-add-session"
                class="min-h-[44px] px-3 py-2 text-xs sm:text-sm font-semibold text-qp-text-secondary bg-qp-subtle hover:bg-qp-border rounded-xl whitespace-nowrap"
              >
                Cancelar
              </button>
            </div>
            <p data-session-error class="hidden text-xs text-qp-danger-text"></p>
          </form>
        `
        : '';

      return `
        <article class="border ${cardBorder} rounded-2xl p-4 sm:p-5 shadow-qp-xs space-y-3 transition-all">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-bold text-qp-text-primary break-words min-w-0">${esc(c.course_name)}</h3>
                ${
                  isArchived
                    ? '<span class="px-2.5 py-0.5 rounded-lg text-[11px] font-bold uppercase tracking-wide bg-qp-warning-soft text-qp-warning-text border border-qp-warning-border">Archivado</span>'
                    : isSelected
                      ? '<span class="px-2.5 py-0.5 rounded-lg text-[11px] font-bold uppercase tracking-wide bg-qp-primary-soft text-qp-primary border border-qp-primary-border">Activo</span>'
                      : ''
                }
              </div>
              <p class="qp-ticket-code text-xs font-semibold text-qp-text-secondary break-all">${esc(c.course_id)}</p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs text-qp-text-muted mr-1">Sesiones:</span>
            ${sessionsPills}
          </div>

          ${addSessionForm}

          <div class="pt-3 border-t border-qp-border grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
            <button
              type="button"
              data-course-action="select"
              data-course-id="${esc(c.course_id)}"
              class="col-span-2 min-h-[44px] px-3.5 py-2 text-sm font-semibold rounded-xl transition-colors ${
                isSelected
                  ? 'bg-qp-navy text-white'
                  : 'bg-qp-primary text-white hover:bg-qp-primary-hover'
              }"
            >
              ${isSelected ? 'Evento seleccionado ✓' : 'Trabajar en este evento'}
            </button>
            ${
              !isArchived
                ? `
                  <button
                    type="button"
                    data-course-action="go-register"
                    data-course-id="${esc(c.course_id)}"
                    class="min-h-[44px] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold text-qp-navy bg-qp-subtle hover:bg-qp-border border border-qp-border-strong rounded-xl transition-colors whitespace-nowrap"
                  >
                    Registrar
                  </button>
                  <button
                    type="button"
                    data-course-action="open-add-session"
                    data-course-id="${esc(c.course_id)}"
                    class="min-h-[44px] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold text-qp-primary bg-qp-primary-soft hover:bg-qp-primary-border/50 border border-qp-primary-border rounded-xl transition-colors whitespace-nowrap"
                  >
                    + Sesión
                  </button>
                `
                : ''
            }
            <button
              type="button"
              data-course-action="go-reports"
              data-course-id="${esc(c.course_id)}"
              class="min-h-[44px] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold text-qp-navy bg-qp-surface hover:bg-qp-subtle border border-qp-border-strong rounded-xl transition-colors whitespace-nowrap"
            >
              Informes
            </button>
            <button
              type="button"
              data-course-action="toggle-archive"
              data-course-id="${esc(c.course_id)}"
              data-next-status="${isArchived ? 'activo' : 'archivado'}"
              class="min-h-[44px] px-2.5 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold ${
                isArchived
                  ? 'text-qp-primary bg-qp-primary-soft border-qp-primary-border'
                  : 'text-qp-text-secondary bg-qp-surface hover:bg-qp-subtle border-qp-border'
              } border rounded-xl transition-colors whitespace-nowrap"
            >
              ${isArchived ? 'Reactivar' : 'Archivar'}
            </button>
          </div>
        </article>
      `;
    })
    .join('');

  if (addingSessionCourseId) {
    els.coursesList.querySelector('form[data-session-form] input')?.focus();
  }
}

async function loadAndRenderCourses() {
  if (!mountedContainer || !els.orgBadge) return;
  const session = getAuthSession();
  if (!session || session.role !== 'organizador') return;

  els.orgBadge.textContent = session.org_id;
  els.orgName.textContent = session.org_name || session.org_id;

  try {
    const res = await listCourses();
    orgCoursesCache = Array.isArray(res.courses) ? res.courses : [];
    renderCoursesList(getContextFn().course_id);
  } catch {
    els.coursesCount.textContent = 'Eventos';
    els.coursesList.innerHTML = `
      <div role="alert" class="bg-qp-warning-soft border border-qp-warning-border rounded-2xl p-6 text-center space-y-3">
        <p class="text-base font-bold text-qp-warning-text">No pudimos cargar tus eventos</p>
        <p class="text-sm text-qp-warning-text">Tus datos siguen guardados. Revisa la conexión e intenta de nuevo.</p>
        <button type="button" data-course-action="retry" class="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover rounded-xl">Reintentar</button>
      </div>
    `;
  }
}

/**
 * Inicializa la vista #tab-courses.
 */
export function initCoursesView({
  container,
  getContext,
  onCourseCreated = () => {},
  onSelectCourse = () => {},
  onCourseUpdated = () => {},
  onOpenOperators = () => {},
}) {
  if (!container) return;
  mountedContainer = container;
  getContextFn = getContext;
  onCourseCreatedFn = onCourseCreated;
  onSelectCourseFn = onSelectCourse;
  onCourseUpdatedFn = onCourseUpdated;
  onOpenOperatorsFn = onOpenOperators;

  buildCoursesMarkup(container);

  let manualIdEdited = false;

  els.idInput.addEventListener('input', () => {
    manualIdEdited = els.idInput.value.trim().length > 0;
  });

  els.nameInput.addEventListener('input', () => {
    if (!manualIdEdited) {
      els.idInput.value = suggestCourseCode(els.nameInput.value);
    }
  });

  els.jumpToForm.addEventListener('click', focusNewCourseForm);
  els.openOperatorsBtn.addEventListener('click', () => onOpenOperatorsFn());

  els.toggleArchivedBtn.addEventListener('click', () => {
    showArchived = !showArchived;
    renderCoursesList(getContextFn().course_id);
  });

  els.sessionsPreset.addEventListener('change', () => {
    const isCustom = els.sessionsPreset.value === '__custom__';
    els.sessionsCustom.classList.toggle('hidden', !isCustom);
    if (isCustom) els.sessionsCustom.focus();
  });

  els.coursesList.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-course-action]');
    if (!btn) return;
    const action = btn.dataset.courseAction;
    if (action === 'retry') {
      loadAndRenderCourses();
      return;
    }
    if (action === 'cancel-add-session') {
      addingSessionCourseId = '';
      renderCoursesList(getContextFn().course_id);
      return;
    }

    const courseId = btn.dataset.courseId;
    if (!courseId) return;

    if (action === 'select') {
      onSelectCourseFn(courseId);
    } else if (action === 'go-register') {
      onSelectCourseFn(courseId, 'register');
    } else if (action === 'go-reports') {
      onSelectCourseFn(courseId, 'reports');
    } else if (action === 'open-add-session') {
      addingSessionCourseId = addingSessionCourseId === courseId ? '' : courseId;
      renderCoursesList(getContextFn().course_id);
    } else if (action === 'toggle-archive') {
      const nextStatus = btn.dataset.nextStatus;
      const archiving = nextStatus === 'archivado';
      const accepted = await confirmDialog({
        title: archiving ? `¿Archivar ${courseId}?` : `¿Reactivar ${courseId}?`,
        message: archiving
          ? 'Mientras esté archivado no se podrán emitir ni validar nuevos pases, pero sus informes seguirán disponibles.'
          : 'El evento volverá a estar disponible para registrar asistentes y validar ingresos en puerta.',
        confirmLabel: archiving ? 'Sí, archivar' : 'Sí, reactivar',
      });
      if (!accepted) return;
      try {
        await updateCourse(courseId, { status: nextStatus });
        await loadAndRenderCourses();
        onCourseUpdatedFn(
          archiving
            ? `Evento ${courseId} archivado.`
            : `Evento ${courseId} reactivado.`
        );
      } catch (err) {
        await confirmDialog({
          title: 'No se pudo actualizar el evento',
          message: err?.message || 'Intenta de nuevo.',
          confirmLabel: 'Entendido',
          cancelLabel: null,
        });
      }
    }
  });

  els.coursesList.addEventListener('submit', async (event) => {
    const form = event.target.closest('form[data-session-form]');
    if (!form) return;
    event.preventDefault();

    const courseId = form.dataset.sessionForm;
    const input = form.querySelector('input[name="session_id"]');
    const errEl = form.querySelector('[data-session-error]');
    const newSession = String(input?.value || '').trim().toUpperCase();

    if (errEl) errEl.classList.add('hidden');

    try {
      await addCourseSession(courseId, newSession);
      addingSessionCourseId = '';
      await loadAndRenderCourses();
      onCourseUpdatedFn(`Sesión ${newSession} agregada a ${courseId}.`, {
        course_id: courseId,
        session_id: newSession,
      });
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || 'No se pudo agregar la sesión.';
        errEl.classList.remove('hidden');
      }
    }
  });

  els.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.formError.classList.add('hidden');

    const courseName = els.nameInput.value.trim();
    const courseId = els.idInput.value.trim().toUpperCase();
    const rawSessionsStr =
      els.sessionsPreset.value === '__custom__'
        ? els.sessionsCustom.value
        : els.sessionsPreset.value;

    const sessions = rawSessionsStr
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    els.submitBtn.disabled = true;
    els.submitBtn.textContent = 'Creando evento…';

    try {
      const created = await createCourse({
        course_id: courseId,
        course_name: courseName,
        sessions: sessions.length > 0 ? sessions : ['S01'],
      });

      els.form.reset();
      els.sessionsCustom.classList.add('hidden');
      manualIdEdited = false;

      await loadAndRenderCourses();
      onCourseCreatedFn(created);
    } catch (err) {
      els.formError.textContent = err?.message || 'No fue posible crear el evento.';
      els.formError.classList.remove('hidden');
    } finally {
      els.submitBtn.disabled = false;
      els.submitBtn.textContent = 'Crear evento en mi organización';
    }
  });

  loadAndRenderCourses();
}

export function focusNewCourseForm() {
  els.formSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  els.nameInput?.focus({ preventScroll: true });
}

export function refreshCoursesView() {
  loadAndRenderCourses();
}
