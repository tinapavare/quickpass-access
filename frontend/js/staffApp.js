/**
 * QuickPass Access — Controlador principal del Panel Staff Multi-Tenant (v2.2)
 * Gestiona autenticación por organización (org_id) y rol (organizador | operador),
 * recuperación de contraseña (M15), gestión de operadores (A4), catálogo de eventos,
 * manejo de sesión expirada/sin conexión (A2) y navegación responsiva.
 */

import {
  CONFIG,
  authenticateDemoAccount,
  getAuthSession,
  saveAuthSession,
  clearAuthSession,
  getActiveContextForOrg,
  saveActiveContextForOrg,
} from './config.js?v=2.8';
import { loadMockCourses, loadMockTickets, resetDemoData } from './mockData.js?v=2.8';
import {
  listCourses,
  addCourseSession,
  registerOrganization,
  getOrganizationProfile,
  updateOrganizationProfile,
  listOperators,
  createOperator,
  requestPasswordReset,
  confirmPasswordReset,
} from './api.js?v=2.8';
import { initPwaSupport } from './pwa.js?v=2.8';
import { esc, openModal, closeModal, confirmDialog } from './ui.js?v=2.8';
import { initCoursesView, refreshCoursesView, focusNewCourseForm } from './coursesView.js?v=2.8';
import {
  initScannerView,
  refreshScannerView,
  stopScannerCamera,
} from './scannerView.js?v=2.8';
import { initRegisterView, refreshRegisterView } from './registerView.js?v=2.8';
import { initReportsView, refreshReportsView } from './reportsView.js?v=2.8';

const TAB_KEYS = ['courses', 'scanner', 'register', 'reports'];
const ORGANIZER_ONLY_TABS = new Set(['courses', 'register', 'reports']);

let activeTab = 'scanner';
let currentContext = { course_id: '', session_id: 'S01' };
let orgCourses = [];
let coursesLoadFailed = false;
let scannerInitialized = false;
let organizerViewsInitialized = false;
let toastTimer = null;
let recoveryEmailPending = '';

// Referencias DOM — Auth
const loginView = document.getElementById('login-view');
const appShell = document.getElementById('staff-app-shell');
const loginForm = document.getElementById('staff-login-form');
const emailInput = document.getElementById('login-email');
const passwordInput = document.getElementById('login-password');
const togglePasswordBtn = document.getElementById('toggle-password-btn');
const eyeOpenIcon = document.getElementById('eye-open-icon');
const eyeClosedIcon = document.getElementById('eye-closed-icon');
const demoAccountBtns = document.querySelectorAll('[data-demo-account]');
const demoOnlyEls = document.querySelectorAll('[data-demo-only]');
const loginErrorBox = document.getElementById('login-error');
const sessionExpiredBanner = document.getElementById('session-expired-banner');

const authCardTitle = document.getElementById('auth-card-title');
const authCardSubtitle = document.getElementById('auth-card-subtitle');
const authTabLoginBtn = document.getElementById('auth-tab-login');
const authTabSignupBtn = document.getElementById('auth-tab-signup');
const authPanelLogin = document.getElementById('auth-panel-login');
const authPanelSignup = document.getElementById('auth-panel-signup');
const authPanelRecovery = document.getElementById('auth-panel-recovery');

const signupForm = document.getElementById('staff-signup-form');
const signupOrgNameInput = document.getElementById('signup-org-name');
const signupOrganizerNameInput = document.getElementById('signup-organizer-name');
const signupOrgTypeSelect = document.getElementById('signup-org-type');
const signupEmailInput = document.getElementById('signup-email');
const signupEmailConfirmInput = document.getElementById('signup-email-confirm');
const signupPasswordInput = document.getElementById('signup-password');
const signupPrivacyCheckbox = document.getElementById('signup-privacy-accepted');
const signupErrorBox = document.getElementById('signup-error');
const signupSubmitBtn = document.getElementById('signup-submit-btn');

const forgotPasswordBtn = document.getElementById('forgot-password-btn');
const recoveryRequestForm = document.getElementById('recovery-request-form');
const recoveryEmailInput = document.getElementById('recovery-email');
const recoveryRequestError = document.getElementById('recovery-request-error');
const recoveryRequestBtn = document.getElementById('recovery-request-btn');
const recoveryConfirmForm = document.getElementById('recovery-confirm-form');
const recoveryInfoBanner = document.getElementById('recovery-info-banner');
const recoveryCodeInput = document.getElementById('recovery-code');
const recoveryNewPasswordInput = document.getElementById('recovery-new-password');
const recoveryConfirmError = document.getElementById('recovery-confirm-error');
const recoveryConfirmBtn = document.getElementById('recovery-confirm-btn');
const recoveryBackBtn = document.getElementById('recovery-back-btn');

// Referencias DOM — Perfil & Operadores
const openProfileBtns = document.querySelectorAll('[data-action="open-profile"]');
const profileModal = document.getElementById('org-profile-modal');
const profileForm = document.getElementById('org-profile-form');
const profileCloseBtn = document.getElementById('org-profile-close-btn');
const profileCancelBtn = document.getElementById('profile-cancel-btn');
const profileReadonlyOrgId = document.getElementById('profile-readonly-org-id');
const profileReadonlyEmail = document.getElementById('profile-readonly-email');
const profileOrgNameInput = document.getElementById('profile-org-name');
const profileOrganizerNameInput = document.getElementById('profile-organizer-name');
const profileOrgTypeSelect = document.getElementById('profile-org-type');
const profileContactPhoneInput = document.getElementById('profile-contact-phone');
const profileErrorBox = document.getElementById('profile-error');
const profileSaveBtn = document.getElementById('profile-save-btn');
const profileRegisterAnotherBtn = document.getElementById('profile-register-another-btn');
const profileOpenOperatorsBtn = document.getElementById('profile-open-operators-btn');

const openOperatorsBtns = document.querySelectorAll('[data-action="open-operators"]');
const operatorsModal = document.getElementById('operators-modal');
const operatorsCloseBtn = document.getElementById('operators-close-btn');
const operatorsOrgIdEl = document.getElementById('operators-org-id');
const operatorsListEl = document.getElementById('operators-list');
const operatorAddTriggerWrap = document.getElementById('operator-add-trigger-wrap');
const operatorShowFormBtn = document.getElementById('operator-show-form-btn');
const operatorCancelFormBtn = document.getElementById('operator-cancel-form-btn');
const createOperatorForm = document.getElementById('create-operator-form');
const operatorNameInput = document.getElementById('operator-name-input');
const operatorEmailInput = document.getElementById('operator-email-input');
const operatorPasswordInput = document.getElementById('operator-password-input');
const operatorFormError = document.getElementById('operator-form-error');
const operatorSubmitBtn = document.getElementById('operator-submit-btn');

// Referencias DOM — Shell
const sidebarOrgId = document.getElementById('sidebar-org-id');
const sidebarOrgName = document.getElementById('sidebar-org-name');
const sidebarOrganizerName = document.getElementById('sidebar-organizer-name');
const sidebarUserEmail = document.getElementById('sidebar-user-email');
const sidebarRoleBadge = document.getElementById('sidebar-role-badge');
const mobileOrgId = document.getElementById('mobile-org-id');
const mobileRoleLabel = document.getElementById('mobile-role-label');
const mobileOrgName = document.getElementById('mobile-org-name');
const mobileBottomNav = document.getElementById('mobile-bottom-nav');
const mainColumn = document.getElementById('staff-main-column');

const courseSelect = document.getElementById('context-course-select');
const sessionSelect = document.getElementById('context-session-select');
const customSessionWrap = document.getElementById('context-session-custom-wrap');
const customSessionInput = document.getElementById('context-session-custom');
const customSessionAddBtn = document.getElementById('context-session-add-btn');
const newCourseShortcutBtn = document.getElementById('new-course-shortcut-btn');
const resetDemoBtns = document.querySelectorAll('[data-action="reset-demo"]');
const connectionBanner = document.getElementById('connection-banner');
const logoutButtons = document.querySelectorAll('[data-action="logout"]');
const navButtons = document.querySelectorAll('[data-nav-tab]');
const organizerOnlyEls = document.querySelectorAll('[data-role-only="organizador"]');
const toastEl = document.getElementById('staff-toast');

function showToast(message) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 2600);
}

/**
 * A10: Oculta todos los controles, cuentas y textos de la maqueta cuando USE_MOCK_API = false.
 */
function syncDemoOnlyVisibility() {
  demoOnlyEls.forEach((el) => {
    if (!CONFIG.USE_MOCK_API) {
      el.classList.add('hidden');
    }
  });
}

function setSessionExpiredBanner(message) {
  if (!sessionExpiredBanner) return;
  if (!message) {
    sessionExpiredBanner.textContent = '';
    sessionExpiredBanner.classList.add('hidden');
  } else {
    sessionExpiredBanner.textContent = message;
    sessionExpiredBanner.classList.remove('hidden');
  }
}

/**
 * Actualiza los encabezados de organización y visibilidad de controles según el rol RBAC.
 */
function applyTenantAndRoleUi(session) {
  const isOrganizer = session.role === 'organizador';
  const roleLabel = isOrganizer ? 'Organizador' : 'Operador Puerta';

  if (sidebarOrgId) sidebarOrgId.textContent = session.org_id;
  if (sidebarOrgName) sidebarOrgName.textContent = session.org_name || session.org_id;
  if (sidebarOrganizerName) {
    sidebarOrganizerName.textContent =
      session.organizer_name || (isOrganizer ? 'Responsable principal' : 'Personal de puerta');
  }
  if (sidebarUserEmail) sidebarUserEmail.textContent = session.email;
  if (sidebarRoleBadge) sidebarRoleBadge.textContent = roleLabel;

  if (mobileOrgId) mobileOrgId.textContent = session.org_id;
  if (mobileRoleLabel) mobileRoleLabel.textContent = roleLabel;
  if (mobileOrgName) mobileOrgName.textContent = session.org_name || session.org_id;

  organizerOnlyEls.forEach((el) => {
    if (!CONFIG.USE_MOCK_API && el.hasAttribute('data-demo-only')) {
      el.classList.add('hidden');
      return;
    }
    el.classList.toggle('hidden', !isOrganizer);
  });

  if (mobileBottomNav) {
    mobileBottomNav.classList.toggle('hidden', !isOrganizer);
  }
  if (mainColumn) {
    mainColumn.classList.toggle('qp-main-with-nav', isOrganizer);
    mainColumn.classList.toggle('pb-6', !isOrganizer);
  }
}

/**
 * Pobla los selectores de Evento y Sesión exclusivamente con el catálogo de la organización.
 */
function renderContextSelectors() {
  const session = getAuthSession();
  const isOrganizer = session?.role === 'organizador';

  if (courseSelect) {
    courseSelect.innerHTML = '';
    if (orgCourses.length === 0) {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = coursesLoadFailed ? 'No se cargaron los eventos' : 'Sin eventos aún';
      courseSelect.appendChild(emptyOpt);
      courseSelect.disabled = true;
    } else {
      courseSelect.disabled = false;
      for (const c of orgCourses) {
        const opt = document.createElement('option');
        opt.value = c.course_id;
        const suffix = c.status === 'archivado' ? ' [Archivado]' : '';
        opt.textContent = `${c.course_name} (${c.course_id})${suffix}`;
        courseSelect.appendChild(opt);
      }
      if (currentContext.course_id) {
        courseSelect.value = currentContext.course_id;
      }
    }
  }

  const activeCourse = orgCourses.find((c) => c.course_id === currentContext.course_id);
  const declaredSessions =
    activeCourse && Array.isArray(activeCourse.sessions) && activeCourse.sessions.length > 0
      ? activeCourse.sessions
      : ['S01'];

  if (sessionSelect && customSessionWrap && customSessionInput) {
    sessionSelect.innerHTML = '';
    for (const sid of declaredSessions) {
      const opt = document.createElement('option');
      opt.value = sid;
      opt.textContent = sid;
      sessionSelect.appendChild(opt);
    }

    if (isOrganizer && activeCourse && activeCourse.status !== 'archivado') {
      const customOpt = document.createElement('option');
      customOpt.value = '__custom__';
      customOpt.textContent = '+ Nueva…';
      sessionSelect.appendChild(customOpt);
    }

    if (declaredSessions.includes(currentContext.session_id)) {
      sessionSelect.value = currentContext.session_id;
    } else {
      currentContext.session_id = declaredSessions[0];
      sessionSelect.value = currentContext.session_id;
    }
    customSessionWrap.classList.add('hidden');
    customSessionInput.value = '';
  }
}

/**
 * Carga GET /courses para el org_id autenticado y asegura un contexto válido y aislado.
 */
async function syncOrgCoursesAndContext() {
  const session = getAuthSession();
  if (!session) return;

  try {
    const res = await listCourses();
    orgCourses = Array.isArray(res.courses) ? res.courses : [];
    coursesLoadFailed = false;
  } catch {
    coursesLoadFailed = true;
  }

  const activeList = orgCourses.filter((c) => c.status !== 'archivado');
  const defaultCourse = activeList[0] || orgCourses[0] || null;
  const saved = getActiveContextForOrg(session.org_id, defaultCourse?.course_id || '');
  const validCourse =
    orgCourses.find((c) => c.course_id === saved.course_id) || defaultCourse;

  if (validCourse) {
    const validSession = validCourse.sessions.includes(saved.session_id)
      ? saved.session_id
      : validCourse.sessions[0] || 'S01';
    currentContext = {
      course_id: validCourse.course_id,
      session_id: validSession,
    };
    saveActiveContextForOrg(session.org_id, currentContext);
  } else {
    currentContext = { course_id: '', session_id: 'S01' };
  }

  renderContextSelectors();
}

function updateContext(patch) {
  const session = getAuthSession();
  if (!session) return;

  if (patch.course_id && patch.course_id !== currentContext.course_id) {
    const targetCourse = orgCourses.find((c) => c.course_id === patch.course_id);
    currentContext.course_id = patch.course_id;
    currentContext.session_id =
      patch.session_id || targetCourse?.sessions?.[0] || CONFIG.DEFAULT_SESSION_ID;
  } else if (patch.session_id) {
    currentContext.session_id = String(patch.session_id).trim().toUpperCase();
  }

  saveActiveContextForOrg(session.org_id, currentContext);
  renderContextSelectors();
  notifyActiveRoleViews();
}

function notifyActiveRoleViews() {
  const session = getAuthSession();
  if (!session) return;

  const snapshot = { ...currentContext };
  if (activeTab === 'scanner') refreshScannerView(snapshot);
  if (session.role !== 'organizador' || !organizerViewsInitialized) return;
  if (activeTab === 'courses') refreshCoursesView();
  if (activeTab === 'register') refreshRegisterView(snapshot);
  if (activeTab === 'reports') refreshReportsView(snapshot);
}

function setActiveTab(tabKey) {
  const session = getAuthSession();
  if (!session) return;

  let targetTab = TAB_KEYS.includes(tabKey) ? tabKey : 'scanner';
  if (session.role !== 'organizador' && ORGANIZER_ONLY_TABS.has(targetTab)) {
    targetTab = 'scanner';
  }

  if (activeTab === 'scanner' && targetTab !== 'scanner') {
    stopScannerCamera();
  }
  const tabChanged = activeTab !== targetTab;
  activeTab = targetTab;

  for (const key of TAB_KEYS) {
    const panel = document.getElementById(`tab-${key}`);
    if (panel) {
      panel.classList.toggle('hidden', key !== activeTab);
    }
  }

  navButtons.forEach((btn) => {
    const isCurrent = btn.dataset.navTab === activeTab;
    const isMobile = btn.dataset.navVariant === 'mobile';
    btn.setAttribute('aria-current', isCurrent ? 'page' : 'false');

    if (isMobile) {
      btn.classList.toggle('text-qp-primary', isCurrent);
      btn.classList.toggle('font-semibold', isCurrent);
      btn.classList.toggle('text-qp-text-secondary', !isCurrent);
    } else {
      btn.classList.toggle('bg-qp-primary-soft', isCurrent);
      btn.classList.toggle('text-qp-primary', isCurrent);
      btn.classList.toggle('font-semibold', isCurrent);
      btn.classList.toggle('border-qp-primary-border', isCurrent);
      btn.classList.toggle('text-qp-text-secondary', !isCurrent);
      btn.classList.toggle('border-transparent', !isCurrent);
      btn.classList.toggle('hover:bg-qp-subtle', !isCurrent);
    }
  });

  notifyActiveRoleViews();
  if (tabChanged) window.scrollTo({ top: 0 });
}

function ensureViewsForRole(session) {
  const sharedOptions = {
    getContext: () => ({ ...currentContext }),
    onDataChanged: async () => {
      await syncOrgCoursesAndContext();
      notifyActiveRoleViews();
    },
  };

  if (!scannerInitialized) {
    initScannerView({
      ...sharedOptions,
      container: document.getElementById('tab-scanner'),
    });
    scannerInitialized = true;
  }

  if (session.role === 'organizador' && !organizerViewsInitialized) {
    initCoursesView({
      ...sharedOptions,
      container: document.getElementById('tab-courses'),
      onCourseCreated: async (created) => {
        await syncOrgCoursesAndContext();
        updateContext({
          course_id: created.course_id,
          session_id: created.sessions?.[0] || 'S01',
        });
        showToast(`Evento ${created.course_id} creado en ${session.org_id}`);
      },
      onSelectCourse: (courseId, jumpTab = null) => {
        updateContext({ course_id: courseId });
        if (jumpTab) {
          setActiveTab(jumpTab);
        } else {
          showToast(`Evento activo: ${courseId}`);
        }
      },
      onCourseUpdated: async (toastMsg, nextCtx = null) => {
        await syncOrgCoursesAndContext();
        if (nextCtx) updateContext(nextCtx);
        else notifyActiveRoleViews();
        if (toastMsg) showToast(toastMsg);
      },
    });

    initRegisterView({
      ...sharedOptions,
      container: document.getElementById('tab-register'),
    });

    initReportsView({
      ...sharedOptions,
      container: document.getElementById('tab-reports'),
      onSelectCourse: (courseId) => {
        updateContext({ course_id: courseId });
        showToast(`Evento cambiado a ${courseId}`);
      },
    });

    organizerViewsInitialized = true;
  }
}

async function renderAuthState() {
  const session = getAuthSession();
  const isAuthenticated = Boolean(session);

  if (loginView) {
    loginView.classList.toggle('hidden', isAuthenticated);
    loginView.hidden = isAuthenticated;
  }
  if (appShell) {
    appShell.classList.toggle('hidden', !isAuthenticated);
    appShell.hidden = !isAuthenticated;
  }

  if (isAuthenticated) {
    setSessionExpiredBanner('');
    if (CONFIG.USE_MOCK_API) {
      loadMockCourses();
      loadMockTickets();
    } else {
      // A5: sincronizar perfil actualizado al recargar en modo AWS real
      try {
        await getOrganizationProfile();
      } catch {
        // Mantener los datos locales de sesión si aún no responde
      }
    }
    const freshSession = getAuthSession() || session;
    applyTenantAndRoleUi(freshSession);
    await syncOrgCoursesAndContext();
    ensureViewsForRole(freshSession);
    const defaultTab =
      freshSession.role === 'organizador'
        ? orgCourses.length === 0 && !coursesLoadFailed
          ? 'courses'
          : activeTab
        : 'scanner';
    setActiveTab(defaultTab);
  }
}

function setLoginError(message) {
  if (!loginErrorBox) return;
  if (!message) {
    loginErrorBox.textContent = '';
    loginErrorBox.classList.add('hidden');
  } else {
    loginErrorBox.textContent = message;
    loginErrorBox.classList.remove('hidden');
  }
}

function setSignupError(message) {
  if (!signupErrorBox) return;
  if (!message) {
    signupErrorBox.textContent = '';
    signupErrorBox.classList.add('hidden');
  } else {
    signupErrorBox.textContent = message;
    signupErrorBox.classList.remove('hidden');
  }
}

/**
 * Alterna entre "Iniciar sesión", "Registrarse" y "Recuperar contraseña" (M15).
 * @param {'login' | 'signup' | 'recovery'} mode
 */
function setAuthMode(mode) {
  const isSignup = mode === 'signup';
  const isRecovery = mode === 'recovery';
  setLoginError('');
  setSignupError('');

  authPanelLogin?.classList.toggle('hidden', isSignup || isRecovery);
  authPanelSignup?.classList.toggle('hidden', !isSignup);
  authPanelRecovery?.classList.toggle('hidden', !isRecovery);

  if (authCardTitle) {
    authCardTitle.textContent = isRecovery
      ? 'Recuperar contraseña'
      : isSignup
        ? 'Registrar nueva organización'
        : 'Iniciar sesión';
  }
  if (authCardSubtitle) {
    authCardSubtitle.textContent = isRecovery
      ? 'Restablece tu acceso con un código de verificación.'
      : isSignup
        ? 'Crea tu espacio aislado para gestionar tus clases, talleres o eventos.'
        : 'Ingresa a tu panel de eventos, escáner QR e informes de asistencia.';
  }

  if (authTabLoginBtn && authTabSignupBtn) {
    const loginSelected = !isSignup;
    authTabLoginBtn.setAttribute('aria-selected', String(loginSelected));
    authTabSignupBtn.setAttribute('aria-selected', String(isSignup));

    authTabLoginBtn.classList.toggle('bg-qp-navy', loginSelected);
    authTabLoginBtn.classList.toggle('text-white', loginSelected);
    authTabLoginBtn.classList.toggle('shadow-qp-sm', loginSelected);
    authTabLoginBtn.classList.toggle('text-qp-text-secondary', !loginSelected);

    authTabSignupBtn.classList.toggle('bg-qp-navy', isSignup);
    authTabSignupBtn.classList.toggle('text-white', isSignup);
    authTabSignupBtn.classList.toggle('shadow-qp-sm', isSignup);
    authTabSignupBtn.classList.toggle('text-qp-text-secondary', !isSignup);
  }
}

authTabLoginBtn?.addEventListener('click', () => setAuthMode('login'));
authTabSignupBtn?.addEventListener('click', () => {
  setAuthMode('signup');
  signupOrgNameInput?.focus();
});

// =============================================================================
// Recuperación de contraseña (M15)
// =============================================================================

forgotPasswordBtn?.addEventListener('click', () => {
  recoveryRequestForm?.classList.remove('hidden');
  recoveryConfirmForm?.classList.add('hidden');
  recoveryRequestError?.classList.add('hidden');
  recoveryConfirmError?.classList.add('hidden');
  if (recoveryEmailInput && emailInput?.value) {
    recoveryEmailInput.value = emailInput.value.trim();
  }
  setAuthMode('recovery');
  recoveryEmailInput?.focus();
});

recoveryBackBtn?.addEventListener('click', () => {
  setAuthMode('login');
  emailInput?.focus();
});

recoveryRequestForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  recoveryRequestError?.classList.add('hidden');
  const email = String(recoveryEmailInput?.value || '').trim().toLowerCase();

  if (recoveryRequestBtn) {
    recoveryRequestBtn.disabled = true;
    recoveryRequestBtn.textContent = 'Enviando código…';
  }

  try {
    const res = await requestPasswordReset(email);
    recoveryEmailPending = email;
    recoveryRequestForm.classList.add('hidden');
    recoveryConfirmForm?.classList.remove('hidden');
    if (recoveryInfoBanner) {
      recoveryInfoBanner.textContent = res.demo_code
        ? `Si la cuenta existe, enviamos un código de verificación a ${email}. Código simulado para pruebas: ${res.demo_code}`
        : `Si existe una cuenta asociada a ${email}, recibirás un código de 6 dígitos en tu correo.`;
    }
    recoveryCodeInput?.focus();
  } catch (err) {
    if (recoveryRequestError) {
      recoveryRequestError.textContent = err?.message || 'No se pudo enviar el código.';
      recoveryRequestError.classList.remove('hidden');
    }
  } finally {
    if (recoveryRequestBtn) {
      recoveryRequestBtn.disabled = false;
      recoveryRequestBtn.textContent = 'Enviar código de verificación';
    }
  }
});

recoveryConfirmForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  recoveryConfirmError?.classList.add('hidden');

  if (recoveryConfirmBtn) {
    recoveryConfirmBtn.disabled = true;
    recoveryConfirmBtn.textContent = 'Guardando…';
  }

  try {
    await confirmPasswordReset({
      email: recoveryEmailPending,
      code: recoveryCodeInput?.value || '',
      new_password: recoveryNewPasswordInput?.value || '',
    });
    recoveryConfirmForm.reset();
    recoveryRequestForm?.reset();
    setAuthMode('login');
    if (emailInput) emailInput.value = recoveryEmailPending;
    setSessionExpiredBanner('');
    showToast('Contraseña actualizada. Inicia sesión con tu nueva clave.');
    passwordInput?.focus();
  } catch (err) {
    if (recoveryConfirmError) {
      recoveryConfirmError.textContent = err?.message || 'No se pudo actualizar la contraseña.';
      recoveryConfirmError.classList.remove('hidden');
    }
  } finally {
    if (recoveryConfirmBtn) {
      recoveryConfirmBtn.disabled = false;
      recoveryConfirmBtn.textContent = 'Guardar nueva contraseña';
    }
  }
});

// =============================================================================
// Registro de nueva organización
// =============================================================================

if (signupForm) {
  signupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setSignupError('');

    const orgName = String(signupOrgNameInput?.value || '').trim();
    const organizerName = String(signupOrganizerNameInput?.value || '').trim();
    const orgType = String(signupOrgTypeSelect?.value || 'clases').trim();
    const email = String(signupEmailInput?.value || '').trim().toLowerCase();
    const emailConfirm = String(signupEmailConfirmInput?.value || '').trim().toLowerCase();
    const password = String(signupPasswordInput?.value || '');
    const privacyAccepted = Boolean(signupPrivacyCheckbox?.checked);

    if (email !== emailConfirm) {
      setSignupError(
        'Los correos electrónicos no coinciden. Verifica que ambos estén escritos exactamente igual.'
      );
      signupEmailConfirmInput?.focus();
      return;
    }

    if (!privacyAccepted) {
      setSignupError('Debes aceptar el aviso de privacidad (Habeas Data) para crear tu cuenta.');
      signupPrivacyCheckbox?.focus();
      return;
    }

    if (signupSubmitBtn) {
      signupSubmitBtn.disabled = true;
      signupSubmitBtn.textContent = 'Registrando organización…';
    }

    try {
      const created = await registerOrganization({
        org_name: orgName,
        organizer_name: organizerName,
        org_type: orgType,
        email,
        password,
        privacy_accepted: true,
      });

      if (!CONFIG.USE_MOCK_API) {
        signupForm.reset();
        setAuthMode('login');
        if (emailInput) emailInput.value = created.email;
        showToast('Organización creada. Inicia sesión con tus credenciales.');
        return;
      }

      saveAuthSession({
        token: `demo-id-jwt-${created.org_id}-${Date.now()}`,
        email: created.email,
        org_id: created.org_id,
        org_name: created.org_name,
        organizer_name: created.organizer_name,
        org_type: created.org_type,
        contact_phone: created.contact_phone || '',
        role: 'organizador',
        operator_id: created.operator_id,
        display_name: created.display_name,
      });

      signupForm.reset();
      activeTab = 'courses';
      await renderAuthState();
      showToast(`¡Bienvenido! Crea tu primer evento en ${created.org_name}.`);
    } catch (err) {
      setSignupError(err?.message || 'No fue posible registrar la organización.');
    } finally {
      if (signupSubmitBtn) {
        signupSubmitBtn.disabled = false;
        signupSubmitBtn.innerHTML =
          '<span>Completar registro y entrar</span><span aria-hidden="true">→</span>';
      }
    }
  });
}

// =============================================================================
// Eventos de Login Multi-Tenant
// =============================================================================

if (togglePasswordBtn && passwordInput) {
  togglePasswordBtn.addEventListener('click', () => {
    const isPassword = passwordInput.type === 'password';
    passwordInput.type = isPassword ? 'text' : 'password';
    togglePasswordBtn.setAttribute(
      'aria-label',
      isPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'
    );
    togglePasswordBtn.setAttribute('aria-pressed', String(isPassword));
    if (eyeOpenIcon) eyeOpenIcon.classList.toggle('hidden', isPassword);
    if (eyeClosedIcon) eyeClosedIcon.classList.toggle('hidden', !isPassword);
  });
}

demoAccountBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.demoAccount;
    const acc = CONFIG.DEMO_ACCOUNTS.find((a) => a.key === key);
    if (!acc || !emailInput || !passwordInput) return;
    emailInput.value = acc.email;
    passwordInput.value = acc.password;
    setLoginError('');
    emailInput.focus();
  });
});

if (loginForm) {
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setLoginError('');

    const email = String(emailInput?.value || '').trim().toLowerCase();
    const password = String(passwordInput?.value || '');

    if (!email || !password) {
      setLoginError('Ingresa tu correo y contraseña.');
      return;
    }

    if (CONFIG.USE_MOCK_API) {
      const matched = await authenticateDemoAccount(email, password);
      if (!matched) {
        setLoginError(
          'Correo o contraseña incorrectos. En la maqueta puedes usar uno de los 3 perfiles de abajo.'
        );
        return;
      }

      saveAuthSession({
        token: `demo-id-jwt-${matched.org_id}-${Date.now()}`,
        email: matched.email,
        org_id: matched.org_id,
        org_name: matched.org_name,
        organizer_name: matched.organizer_name || '',
        org_type: matched.org_type || 'clases',
        contact_phone: matched.contact_phone || '',
        role: matched.role,
        operator_id: matched.operator_id,
        display_name: matched.display_name,
      });

      passwordInput.value = '';
      activeTab = 'scanner';
      await renderAuthState();
      return;
    }

    setLoginError(
      'El inicio de sesión con Amazon Cognito se activará al conectar js/auth.js con tu User Pool.'
    );
  });
}

// A2: Manejo global de sesión expirada (401) conservando evento y sesión activos
window.addEventListener('qp:auth-expired', (event) => {
  const msg =
    event?.detail?.message ||
    'Tu sesión venció. Inicia sesión de nuevo; conservamos tu evento y sesión activos.';
  stopScannerCamera();
  closeProfileModal();
  closeOperatorsModal();
  clearAuthSession();
  setAuthMode('login');
  setSessionExpiredBanner(msg);
  renderAuthState();
});

// =============================================================================
// Eventos del Shell Autenticado
// =============================================================================

navButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    setActiveTab(btn.dataset.navTab);
  });
});

logoutButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    stopScannerCamera();
    closeProfileModal();
    closeOperatorsModal();
    clearAuthSession();
    setLoginError('');
    setSessionExpiredBanner('');
    setAuthMode('login');
    renderAuthState();
  });
});

if (courseSelect) {
  courseSelect.addEventListener('change', () => {
    if (courseSelect.value) {
      updateContext({ course_id: courseSelect.value });
    }
  });
}

async function commitCustomSession() {
  if (!customSessionInput || !currentContext.course_id) return;
  const val = customSessionInput.value.trim().toUpperCase();
  if (!val) return;
  if (!/^[A-Z0-9_-]{1,32}$/.test(val)) {
    showToast('La sesión solo admite letras, números y guiones.');
    return;
  }

  try {
    await addCourseSession(currentContext.course_id, val);
    await syncOrgCoursesAndContext();
    updateContext({ session_id: val });
    showToast(`Sesión ${val} agregada a ${currentContext.course_id}.`);
  } catch (err) {
    showToast(err?.message || 'No se pudo agregar la sesión.');
  }
}

if (sessionSelect && customSessionWrap && customSessionInput) {
  sessionSelect.addEventListener('change', () => {
    if (sessionSelect.value === '__custom__') {
      customSessionWrap.classList.remove('hidden');
      customSessionInput.value = '';
      customSessionInput.focus();
    } else {
      customSessionWrap.classList.add('hidden');
      updateContext({ session_id: sessionSelect.value });
    }
  });

  customSessionAddBtn?.addEventListener('click', commitCustomSession);
  customSessionInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitCustomSession();
      customSessionInput.blur();
    }
  });
}

if (newCourseShortcutBtn) {
  newCourseShortcutBtn.addEventListener('click', () => {
    setActiveTab('courses');
    focusNewCourseForm();
  });
}

resetDemoBtns.forEach((btn) => {
  btn.addEventListener('click', async () => {
    const accepted = await confirmDialog({
      title: '¿Reiniciar los datos de la demo?',
      message: 'Se borrarán los eventos y asistentes que creaste en este navegador.',
      confirmLabel: 'Sí, reiniciar',
      danger: true,
    });
    if (!accepted) return;
    closeProfileModal();
    resetDemoData();
    await syncOrgCoursesAndContext();
    notifyActiveRoleViews();
    showToast('Datos de la demo restablecidos.');
  });
});

// A2: Aviso de conexión y restablecimiento
let wasOffline = !navigator.onLine;
function syncConnectionBanner() {
  const online = navigator.onLine;
  connectionBanner?.classList.toggle('hidden', online);
  if (online && wasOffline) {
    showToast('Conexión restablecida.');
    notifyActiveRoleViews();
  }
  wasOffline = !online;
}
window.addEventListener('online', syncConnectionBanner);
window.addEventListener('offline', syncConnectionBanner);
syncConnectionBanner();

// =============================================================================
// Modal editable: Perfil del Organizador / Organización
// =============================================================================

function openProfileModal() {
  const session = getAuthSession();
  if (!session || session.role !== 'organizador' || !profileModal) return;

  if (profileReadonlyOrgId) profileReadonlyOrgId.textContent = session.org_id;
  if (profileReadonlyEmail) profileReadonlyEmail.textContent = session.email;
  if (profileOrgNameInput) profileOrgNameInput.value = session.org_name || '';
  if (profileOrganizerNameInput) profileOrganizerNameInput.value = session.organizer_name || '';
  if (profileOrgTypeSelect) profileOrgTypeSelect.value = session.org_type || 'clases';
  if (profileContactPhoneInput) profileContactPhoneInput.value = session.contact_phone || '';
  if (profileErrorBox) profileErrorBox.classList.add('hidden');

  openModal(profileModal, { onDismiss: closeProfileModal });
}

function closeProfileModal() {
  if (profileModal) closeModal(profileModal);
}

openProfileBtns.forEach((btn) => {
  btn.addEventListener('click', openProfileModal);
});

profileCloseBtn?.addEventListener('click', closeProfileModal);
profileCancelBtn?.addEventListener('click', closeProfileModal);
profileModal?.addEventListener('click', (event) => {
  if (event.target === profileModal) closeProfileModal();
});

profileOpenOperatorsBtn?.addEventListener('click', () => {
  closeProfileModal();
  openOperatorsModal();
});

profileRegisterAnotherBtn?.addEventListener('click', () => {
  closeProfileModal();
  stopScannerCamera();
  clearAuthSession();
  setAuthMode('signup');
  renderAuthState();
  setTimeout(() => signupOrgNameInput?.focus(), 50);
});

profileForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (profileErrorBox) profileErrorBox.classList.add('hidden');

  if (profileSaveBtn) {
    profileSaveBtn.disabled = true;
    profileSaveBtn.textContent = 'Guardando…';
  }

  try {
    const updated = await updateOrganizationProfile({
      org_name: profileOrgNameInput?.value || '',
      organizer_name: profileOrganizerNameInput?.value || '',
      org_type: profileOrgTypeSelect?.value || 'clases',
      contact_phone: profileContactPhoneInput?.value || '',
    });

    applyTenantAndRoleUi(updated);
    notifyActiveRoleViews();
    closeProfileModal();
    showToast('Perfil de organización actualizado.');
  } catch (err) {
    if (profileErrorBox) {
      profileErrorBox.textContent = err?.message || 'No se pudo guardar el perfil.';
      profileErrorBox.classList.remove('hidden');
    }
  } finally {
    if (profileSaveBtn) {
      profileSaveBtn.disabled = false;
      profileSaveBtn.textContent = 'Guardar cambios';
    }
  }
});

// =============================================================================
// Modal Gestión de Operadores en puerta (A4, solo Organizador)
// =============================================================================

async function renderOperatorsList() {
  if (!operatorsListEl) return;
  operatorsListEl.innerHTML =
    '<p class="text-xs text-qp-text-secondary py-2">Cargando operadores…</p>';

  try {
    const res = await listOperators();
    const ops = Array.isArray(res.operators) ? res.operators : [];
    if (ops.length === 0) {
      operatorsListEl.innerHTML = `
        <div class="bg-qp-canvas border border-dashed border-qp-border-strong rounded-xl p-4 text-center space-y-1">
          <p class="text-xs font-semibold text-qp-text-primary">Trabajas sin operadores adicionales</p>
          <p class="text-xs text-qp-text-secondary">No necesitas crear ninguno si validas los pases tú mismo. Si algún evento requiere apoyo en puerta, agrégalo abajo.</p>
        </div>
      `;
      return;
    }

    operatorsListEl.innerHTML = ops
      .map(
        (op) => `
          <div class="bg-qp-canvas border border-qp-border rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div class="min-w-0">
              <p class="text-sm font-bold text-qp-text-primary truncate">${esc(op.display_name)}</p>
              <p class="text-xs font-mono text-qp-text-secondary truncate">${esc(op.email)}</p>
            </div>
            <span class="shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-qp-primary-soft text-qp-primary border border-qp-primary-border">
              Operador
            </span>
          </div>
        `
      )
      .join('');
  } catch (err) {
    operatorsListEl.innerHTML = `
      <p class="text-xs text-qp-danger-text bg-qp-danger-soft border border-qp-danger-border rounded-xl p-3">
        ${esc(err?.message || 'No se pudieron cargar los operadores.')}
      </p>
    `;
  }
}

function setOperatorFormVisible(visible) {
  createOperatorForm?.classList.toggle('hidden', !visible);
  operatorAddTriggerWrap?.classList.toggle('hidden', visible);
  if (operatorFormError) operatorFormError.classList.add('hidden');
  if (visible) {
    operatorNameInput?.focus();
  } else {
    createOperatorForm?.reset();
  }
}

function openOperatorsModal() {
  const session = getAuthSession();
  if (!session || session.role !== 'organizador' || !operatorsModal) return;
  if (operatorsOrgIdEl) operatorsOrgIdEl.textContent = session.org_id;
  setOperatorFormVisible(false);
  openModal(operatorsModal, { onDismiss: closeOperatorsModal });
  operatorsModal.querySelector('.qp-modal-panel')?.scrollTo(0, 0);
  renderOperatorsList();
}

function closeOperatorsModal() {
  setOperatorFormVisible(false);
  if (operatorsModal) closeModal(operatorsModal);
}

openOperatorsBtns.forEach((btn) => {
  btn.addEventListener('click', openOperatorsModal);
});

operatorShowFormBtn?.addEventListener('click', () => setOperatorFormVisible(true));
operatorCancelFormBtn?.addEventListener('click', () => {
  setOperatorFormVisible(false);
  operatorShowFormBtn?.focus();
});
operatorsCloseBtn?.addEventListener('click', closeOperatorsModal);
operatorsModal?.addEventListener('click', (event) => {
  if (event.target === operatorsModal) closeOperatorsModal();
});

createOperatorForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (operatorFormError) operatorFormError.classList.add('hidden');

  if (operatorSubmitBtn) {
    operatorSubmitBtn.disabled = true;
    operatorSubmitBtn.textContent = 'Creando operador…';
  }

  try {
    const created = await createOperator({
      display_name: operatorNameInput?.value || '',
      email: operatorEmailInput?.value || '',
      temporary_password: operatorPasswordInput?.value || '',
    });
    setOperatorFormVisible(false);
    await renderOperatorsList();
    showToast(`Operador ${created.display_name} creado (${created.email}).`);
  } catch (err) {
    if (operatorFormError) {
      operatorFormError.textContent = err?.message || 'No se pudo crear el operador.';
      operatorFormError.classList.remove('hidden');
    }
  } finally {
    if (operatorSubmitBtn) {
      operatorSubmitBtn.disabled = false;
      operatorSubmitBtn.textContent = 'Crear cuenta de operador';
    }
  }
});

// =============================================================================
// Arranque inicial
// =============================================================================

syncDemoOnlyVisibility();
initPwaSupport();

const initialUrlParams = new URLSearchParams(window.location.search);
if (
  initialUrlParams.get('mode') === 'signup' ||
  window.location.hash === '#signup'
) {
  clearAuthSession();
  setAuthMode('signup');
  if (window.history?.replaceState) {
    window.history.replaceState({}, '', 'staff.html');
  }
  setTimeout(() => signupOrgNameInput?.focus(), 50);
}

renderAuthState();
