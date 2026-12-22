/**
 * QuickPass Access — Controlador principal del Panel Staff Multi-Tenant (v2.1)
 * Gestiona autenticación por organización (org_id) y rol (organizador | operador),
 * catálogo aislado de eventos (GET /courses) y navegación responsiva.
 */

import {
  CONFIG,
  authenticateDemoAccount,
  getAuthSession,
  saveAuthSession,
  clearAuthSession,
  getActiveContextForOrg,
  saveActiveContextForOrg,
} from './config.js?v=2.4';
import { loadMockCourses, loadMockTickets, resetDemoData } from './mockData.js?v=2.4';
import {
  listCourses,
  registerOrganization,
  updateOrganizationProfile,
} from './api.js?v=2.4';
import { initPwaSupport } from './pwa.js?v=2.4';
import { openModal, closeModal, confirmDialog } from './ui.js?v=2.4';
import { initCoursesView, refreshCoursesView, focusNewCourseForm } from './coursesView.js?v=2.4';
import {
  initScannerView,
  refreshScannerView,
  stopScannerCamera,
} from './scannerView.js?v=2.4';
import { initRegisterView, refreshRegisterView } from './registerView.js?v=2.4';
import { initReportsView, refreshReportsView } from './reportsView.js?v=2.4';

const TAB_KEYS = ['courses', 'scanner', 'register', 'reports'];
const ORGANIZER_ONLY_TABS = new Set(['courses', 'register', 'reports']);

let activeTab = 'scanner';
let currentContext = { course_id: '', session_id: 'S01' };
let orgCourses = [];
let coursesLoadFailed = false;
let scannerInitialized = false;
let organizerViewsInitialized = false;
let toastTimer = null;

// Referencias DOM
const loginView = document.getElementById('login-view');
const appShell = document.getElementById('staff-app-shell');
const loginForm = document.getElementById('staff-login-form');
const emailInput = document.getElementById('login-email');
const passwordInput = document.getElementById('login-password');
const togglePasswordBtn = document.getElementById('toggle-password-btn');
const eyeOpenIcon = document.getElementById('eye-open-icon');
const eyeClosedIcon = document.getElementById('eye-closed-icon');
const demoAccountBtns = document.querySelectorAll('[data-demo-account]');
const loginErrorBox = document.getElementById('login-error');

const authCardTitle = document.getElementById('auth-card-title');
const authCardSubtitle = document.getElementById('auth-card-subtitle');
const authTabLoginBtn = document.getElementById('auth-tab-login');
const authTabSignupBtn = document.getElementById('auth-tab-signup');
const authPanelLogin = document.getElementById('auth-panel-login');
const authPanelSignup = document.getElementById('auth-panel-signup');
const signupForm = document.getElementById('staff-signup-form');
const signupOrgNameInput = document.getElementById('signup-org-name');
const signupOrganizerNameInput = document.getElementById('signup-organizer-name');
const signupOrgTypeSelect = document.getElementById('signup-org-type');
const signupEmailInput = document.getElementById('signup-email');
const signupPasswordInput = document.getElementById('signup-password');
const signupErrorBox = document.getElementById('signup-error');
const signupSubmitBtn = document.getElementById('signup-submit-btn');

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
const customSessionInput = document.getElementById('context-session-custom');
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
  }, 2500);
}

/**
 * Actualiza los encabezados de organización y visibilidad de controles según el rol RBAC.
 * @param {Object} session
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
        opt.textContent = `${c.course_name} (${c.course_id})`;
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

  if (sessionSelect && customSessionInput) {
    sessionSelect.innerHTML = '';
    for (const sid of declaredSessions) {
      const opt = document.createElement('option');
      opt.value = sid;
      opt.textContent = sid;
      sessionSelect.appendChild(opt);
    }

    if (isOrganizer) {
      const customOpt = document.createElement('option');
      customOpt.value = '__custom__';
      customOpt.textContent = 'Nueva…';
      sessionSelect.appendChild(customOpt);
    }

    if (declaredSessions.includes(currentContext.session_id)) {
      sessionSelect.value = currentContext.session_id;
      customSessionInput.classList.add('hidden');
      customSessionInput.value = '';
    } else if (isOrganizer && currentContext.session_id) {
      sessionSelect.value = '__custom__';
      customSessionInput.classList.remove('hidden');
      customSessionInput.value = currentContext.session_id;
    } else {
      currentContext.session_id = declaredSessions[0];
      sessionSelect.value = currentContext.session_id;
      customSessionInput.classList.add('hidden');
    }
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
    // Conservar los últimos eventos válidos: un fallo de red no significa que no existan
    coursesLoadFailed = true;
  }

  const firstCourseId = orgCourses[0]?.course_id || '';
  const saved = getActiveContextForOrg(session.org_id, firstCourseId);
  const validCourse =
    orgCourses.find((c) => c.course_id === saved.course_id) || orgCourses[0] || null;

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
      targetCourse?.sessions?.[0] || patch.session_id || CONFIG.DEFAULT_SESSION_ID;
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

  // Solo la pestaña visible consulta datos; las demás se actualizan al abrirlas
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
    loadMockCourses();
    loadMockTickets();
    applyTenantAndRoleUi(session);
    await syncOrgCoursesAndContext();
    ensureViewsForRole(session);
    const defaultTab =
      session.role === 'organizador'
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
 * Alterna entre las pestañas "Iniciar sesión" y "Registrarse" con jerarquía visual marcada.
 * @param {'login' | 'signup'} mode
 */
function setAuthMode(mode) {
  const isSignup = mode === 'signup';
  setLoginError('');
  setSignupError('');

  authPanelLogin?.classList.toggle('hidden', isSignup);
  authPanelSignup?.classList.toggle('hidden', !isSignup);

  if (authCardTitle) {
    authCardTitle.textContent = isSignup
      ? 'Registrar nueva organización'
      : 'Iniciar sesión';
  }
  if (authCardSubtitle) {
    authCardSubtitle.textContent = isSignup
      ? 'Crea tu espacio aislado para gestionar tus clases, talleres o eventos.'
      : 'Ingresa a tu panel de eventos, escáner QR e informes de asistencia.';
  }

  if (authTabLoginBtn && authTabSignupBtn) {
    authTabLoginBtn.setAttribute('aria-selected', String(!isSignup));
    authTabSignupBtn.setAttribute('aria-selected', String(isSignup));

    authTabLoginBtn.classList.toggle('bg-qp-navy', !isSignup);
    authTabLoginBtn.classList.toggle('text-white', !isSignup);
    authTabLoginBtn.classList.toggle('shadow-qp-sm', !isSignup);
    authTabLoginBtn.classList.toggle('text-qp-text-secondary', isSignup);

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

if (signupForm) {
  signupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setSignupError('');

    const orgName = String(signupOrgNameInput?.value || '').trim();
    const organizerName = String(signupOrganizerNameInput?.value || '').trim();
    const orgType = String(signupOrgTypeSelect?.value || 'clases').trim();
    const email = String(signupEmailInput?.value || '').trim().toLowerCase();
    const password = String(signupPasswordInput?.value || '');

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
      });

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
      const matched = authenticateDemoAccount(email, password);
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
      'El inicio de sesión con Amazon Cognito aún no está configurado en config.js.'
    );
  });
}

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
    clearAuthSession();
    setLoginError('');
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

if (sessionSelect && customSessionInput) {
  sessionSelect.addEventListener('change', () => {
    if (sessionSelect.value === '__custom__') {
      customSessionInput.classList.remove('hidden');
      customSessionInput.value = '';
      customSessionInput.focus();
    } else {
      customSessionInput.classList.add('hidden');
      updateContext({ session_id: sessionSelect.value });
    }
  });

  const commitCustomSession = () => {
    const val = customSessionInput.value.trim().toUpperCase();
    if (!val || val === currentContext.session_id) return;
    if (!/^[A-Z0-9_-]{1,32}$/.test(val)) {
      showToast('La sesión solo admite letras, números y guiones.');
      return;
    }
    updateContext({ session_id: val });
  };
  customSessionInput.addEventListener('change', commitCustomSession);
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

// Aviso de conexión
function syncConnectionBanner() {
  connectionBanner?.classList.toggle('hidden', navigator.onLine);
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
