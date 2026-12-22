/**
 * QuickPass Access — Vista "Mis eventos" Multi-Tenant (v2.1)
 * - Lista exclusivamente los cursos/eventos de la organización autenticada (GET /courses)
 * - Permite al rol Organizador crear nuevos eventos aislados con sus sesiones (POST /courses)
 */

import { listCourses, createCourse } from './api.js?v=2.4';
import { getAuthSession } from './config.js?v=2.4';
import { esc } from './ui.js?v=2.4';

let mountedContainer = null;
let getContextFn = () => ({ course_id: '', session_id: '' });
let onCourseCreatedFn = () => {};
let onSelectCourseFn = () => {};
let els = {};
let orgCoursesCache = [];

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

function buildCoursesMarkup(container) {
  container.innerHTML = `
    <div class="space-y-4 sm:space-y-6 min-w-0">

      <!-- Banner de aislamiento Multi-Tenant de la organización -->
      <section class="bg-qp-surface border border-qp-border rounded-2xl shadow-qp-xs p-4 sm:p-5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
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
        <button
          type="button"
          data-el="jump-to-form"
          class="lg:hidden w-full sm:w-auto min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-qp-primary hover:bg-qp-primary-hover rounded-xl"
        >
          + Crear evento
        </button>
      </section>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">

        <!-- Columna izquierda: Catálogo de eventos de la organización -->
        <section
          aria-label="Eventos de tu organización"
          class="lg:col-span-7 space-y-3"
        >
          <div data-el="courses-list" class="space-y-3"></div>
        </section>

        <!-- Columna derecha: Crear nuevo evento en la organización -->
        <section
          aria-label="Crear nuevo evento"
          data-el="form-section"
          class="scroll-mt-32 lg:col-span-5 bg-qp-surface border border-qp-border rounded-2xl shadow-qp-sm p-5 sm:p-6 space-y-4"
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
    jumpToForm: container.querySelector('[data-el="jump-to-form"]'),
    formSection: container.querySelector('[data-el="form-section"]'),
    coursesCount: container.querySelector('[data-el="courses-count"]'),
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
  els.coursesCount.textContent =
    orgCoursesCache.length === 1 ? '1 evento' : `${orgCoursesCache.length} eventos`;

  if (orgCoursesCache.length === 0) {
    els.coursesList.innerHTML = `
      <div class="bg-qp-surface border border-dashed border-qp-border-strong rounded-2xl p-8 text-center space-y-2">
        <p class="text-base font-bold text-qp-text-primary">Aún no tienes eventos creados</p>
        <p class="text-sm text-qp-text-secondary">Usa el formulario para registrar el primer curso o evento de tu organización.</p>
      </div>
    `;
    return;
  }

  els.coursesList.innerHTML = orgCoursesCache
    .map((c) => {
      const isSelected = c.course_id === activeCourseId;
      const cardBorder = isSelected
        ? 'border-qp-primary ring-1 ring-qp-primary/30'
        : 'border-qp-border';
      const sessionsPills = (c.sessions || ['S01'])
        .map(
          (sid) =>
            `<span class="px-2 py-0.5 rounded-md text-xs font-mono font-semibold bg-qp-subtle text-qp-navy border border-qp-border">${esc(sid)}</span>`
        )
        .join('');

      return `
        <article class="bg-qp-surface border ${cardBorder} rounded-2xl p-4 sm:p-5 shadow-qp-xs space-y-3 transition-all">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="min-w-0 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-bold text-qp-text-primary break-words min-w-0">${esc(c.course_name)}</h3>
                ${
                  isSelected
                    ? '<span class="px-2.5 py-0.5 rounded-lg text-[11px] font-bold uppercase tracking-wide bg-qp-primary-soft text-qp-primary border border-qp-primary-border">Activo</span>'
                    : ''
                }
              </div>
              <p class="qp-ticket-code text-xs font-semibold text-qp-text-secondary">${esc(c.course_id)}</p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs text-qp-text-muted mr-1">Sesiones:</span>
            ${sessionsPills}
          </div>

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
            <button
              type="button"
              data-course-action="go-register"
              data-course-id="${esc(c.course_id)}"
              class="min-h-[44px] px-3 sm:px-3.5 py-2 text-sm font-semibold text-qp-navy bg-qp-subtle hover:bg-qp-border border border-qp-border-strong rounded-xl transition-colors"
            >
              Registrar
            </button>
            <button
              type="button"
              data-course-action="go-reports"
              data-course-id="${esc(c.course_id)}"
              class="min-h-[44px] px-3 sm:px-3.5 py-2 text-sm font-semibold text-qp-navy bg-qp-surface hover:bg-qp-subtle border border-qp-border-strong rounded-xl transition-colors"
            >
              Informes
            </button>
          </div>
        </article>
      `;
    })
    .join('');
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
    // Un fallo de red no es lo mismo que no tener eventos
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
 * @param {{
 *   container: HTMLElement,
 *   getContext: () => { course_id: string, session_id: string },
 *   onCourseCreated: (course: Object) => void,
 *   onSelectCourse: (courseId: string, targetTab?: string) => void
 * }} options
 */
export function initCoursesView({
  container,
  getContext,
  onCourseCreated = () => {},
  onSelectCourse = () => {},
}) {
  if (!container) return;
  mountedContainer = container;
  getContextFn = getContext;
  onCourseCreatedFn = onCourseCreated;
  onSelectCourseFn = onSelectCourse;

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

  els.sessionsPreset.addEventListener('change', () => {
    const isCustom = els.sessionsPreset.value === '__custom__';
    els.sessionsCustom.classList.toggle('hidden', !isCustom);
    if (isCustom) els.sessionsCustom.focus();
  });

  els.coursesList.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-course-action]');
    if (!btn) return;
    const action = btn.dataset.courseAction;
    if (action === 'retry') {
      loadAndRenderCourses();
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

/**
 * Lleva al formulario de creación (en celular queda debajo del listado).
 */
export function focusNewCourseForm() {
  els.formSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  els.nameInput?.focus({ preventScroll: true });
}

export function refreshCoursesView() {
  loadAndRenderCourses();
}
