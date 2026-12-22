/**
 * QuickPass Access — Configuración global del Frontend (v2.1 Multi-Tenant SaaS)
 * Alineado con docs/openapi.yaml (v2.1.0) y .antigravity/rules.md
 */

export const CONFIG = Object.freeze({
  // Interruptor principal: true usa motor Multi-Tenant simulado; false usa API Gateway + Cognito JWT
  USE_MOCK_API: true,

  // Placeholders para integración con AWS API Gateway + Amazon Cognito (ID Token con custom:org_id)
  API_BASE_URL: '',
  COGNITO_DOMAIN: '',
  COGNITO_CLIENT_ID: '',

  // Sesiones sugeridas por defecto al crear un evento
  DEFAULT_SESSION_ID: 'S01',
  DEFAULT_SESSIONS: ['S01', 'S02', 'S03'],

  // Perfiles de demostración Multi-Tenant (2 organizaciones aisladas + separación de roles RBAC)
  DEMO_ACCOUNTS: Object.freeze([
    Object.freeze({
      key: 'nails_admin',
      email: 'admin@nails.demo',
      password: 'Demo2026!',
      org_id: 'ORG-NAILS-CO',
      org_name: 'Academia Nails Studio',
      organizer_name: 'Valeria Restrepo',
      org_type: 'academia',
      contact_phone: '+57 310 450 8890',
      role: 'organizador',
      operator_id: 'nails-org-01',
      display_name: 'Organizador · Academia Nails Studio',
      default_course_id: 'CURSO-MANICURA-DIC',
    }),
    Object.freeze({
      key: 'nails_door',
      email: 'puerta@nails.demo',
      password: 'Demo2026!',
      org_id: 'ORG-NAILS-CO',
      org_name: 'Academia Nails Studio',
      organizer_name: 'Portería Principal',
      org_type: 'academia',
      contact_phone: '',
      role: 'operador',
      operator_id: 'nails-puerta-01',
      display_name: 'Operador en puerta · Academia Nails Studio',
      default_course_id: 'CURSO-MANICURA-DIC',
    }),
    Object.freeze({
      key: 'ziruma_admin',
      email: 'eventos@ziruma.demo',
      password: 'Demo2026!',
      org_id: 'ORG-ZIRUMA',
      org_name: 'Ziruma Tech Events',
      organizer_name: 'Dirección Cloud Ziruma',
      org_type: 'empresa',
      contact_phone: '+57 300 720 1140',
      role: 'organizador',
      operator_id: 'ziruma-org-01',
      display_name: 'Organizador · Ziruma Tech Events',
      default_course_id: 'CHARLA-AWS-01',
    }),
  ]),

  // Claves de persistencia Multi-Tenant v2 en localStorage
  STORAGE_KEYS: Object.freeze({
    COURSES: 'qp_demo_courses_v2',
    TICKETS: 'qp_demo_tickets_v2',
    CUSTOM_ACCOUNTS: 'qp_custom_accounts_v2',
    ORG_PROFILES: 'qp_org_profiles_v2',
    AUTH_SESSION: 'qp_staff_auth_v2',
    ACTIVE_CONTEXT_BY_ORG: 'qp_active_context_by_org_v2',
  }),
});

/**
 * Obtiene los overrides editados del perfil de cada organización (org_id -> datos editables).
 * @returns {Record<string, Object>}
 */
export function loadOrgProfileOverrides() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.ORG_PROFILES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Persiste cambios editables del perfil de una organización (nombre, responsable, tipo, teléfono).
 * El org_id jamás cambia (es la llave inmutable del tenant).
 * @param {string} orgId
 * @param {{ org_name: string, organizer_name?: string, org_type?: string, contact_phone?: string }} patch
 */
export function saveOrgProfileOverride(orgId, patch) {
  const cleanOrg = String(orgId || '').trim();
  if (!cleanOrg) return;
  const map = loadOrgProfileOverrides();
  map[cleanOrg] = {
    ...(map[cleanOrg] || {}),
    org_name: String(patch.org_name || '').trim(),
    organizer_name: String(patch.organizer_name || '').trim(),
    org_type: String(patch.org_type || 'clases').trim(),
    contact_phone: String(patch.contact_phone || '').trim(),
    updated_at: new Date().toISOString(),
  };
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.ORG_PROFILES, JSON.stringify(map));
  } catch {
    // Ignorar error de almacenamiento
  }
}

/**
 * Carga las cuentas de organizaciones creadas desde el formulario de auto-registro.
 * @returns {Array<Object>}
 */
export function loadCustomAccounts() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.CUSTOM_ACCOUNTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Guarda una nueva cuenta de organización creada en modo auto-servicio.
 * @param {Object} account
 */
export function saveCustomAccount(account) {
  const current = loadCustomAccounts();
  current.push(account);
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.CUSTOM_ACCOUNTS, JSON.stringify(current));
  } catch {
    // Ignorar error de cuota
  }
}

/**
 * Verifica si un correo ya está registrado (en cuentas demo o cuentas creadas).
 * @param {string} email
 * @returns {boolean}
 */
export function accountEmailExists(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  const inDemo = CONFIG.DEMO_ACCOUNTS.some((a) => a.email.toLowerCase() === normalized);
  if (inDemo) return true;
  return loadCustomAccounts().some((a) => String(a.email).toLowerCase() === normalized);
}

/**
 * Busca una cuenta por correo y contraseña (tanto en perfiles demo como en organizaciones registradas).
 * @param {string} email
 * @param {string} password
 * @returns {Object | null}
 */
export function authenticateDemoAccount(email, password) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  const lookupEmail =
    normalizedEmail === 'staff@quickpass.demo' ? 'admin@nails.demo' : normalizedEmail;

  const demoMatch = CONFIG.DEMO_ACCOUNTS.find(
    (acc) => acc.email.toLowerCase() === lookupEmail && acc.password === password
  );
  const customMatch = !demoMatch
    ? loadCustomAccounts().find(
        (acc) => String(acc.email).toLowerCase() === lookupEmail && acc.password === password
      )
    : null;

  const matched = demoMatch || customMatch;
  if (!matched) return null;

  const overrides = loadOrgProfileOverrides()[matched.org_id] || {};
  return {
    ...matched,
    org_name: overrides.org_name || matched.org_name,
    organizer_name: overrides.organizer_name ?? matched.organizer_name ?? '',
    org_type: overrides.org_type || matched.org_type || 'clases',
    contact_phone: overrides.contact_phone ?? matched.contact_phone ?? '',
  };
}

/**
 * Lee la sesión de autenticación Staff actual (incluyendo org_id y role firmados en el token).
 * @returns {{
 *   token: string,
 *   email: string,
 *   org_id: string,
 *   org_name: string,
 *   role: 'organizador' | 'operador',
 *   operator_id: string,
 *   display_name: string
 * } | null}
 */
export function getAuthSession() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.AUTH_SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.token && parsed.email && parsed.org_id && parsed.role) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Guarda la sesión de autenticación Staff en localStorage.
 * @param {Object} session
 */
export function saveAuthSession(session) {
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.AUTH_SESSION, JSON.stringify(session));
  } catch {
    // Ignorar error de almacenamiento
  }
}

/**
 * Cierra la sesión Staff actual.
 */
export function clearAuthSession() {
  try {
    localStorage.removeItem(CONFIG.STORAGE_KEYS.AUTH_SESSION);
  } catch {
    // Ignorar error de almacenamiento
  }
}

/**
 * Obtiene el contexto activo (course_id y session_id) aislado por org_id.
 * @param {string} orgId
 * @param {string} [fallbackCourseId='']
 * @returns {{ course_id: string, session_id: string }}
 */
export function getActiveContextForOrg(orgId, fallbackCourseId = '') {
  const cleanOrg = String(orgId || '').trim();
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.ACTIVE_CONTEXT_BY_ORG);
    if (raw && cleanOrg) {
      const map = JSON.parse(raw);
      const entry = map && map[cleanOrg];
      if (entry && entry.course_id && entry.session_id) {
        return {
          course_id: String(entry.course_id),
          session_id: String(entry.session_id),
        };
      }
    }
  } catch {
    // Usar fallback de la organización
  }
  return {
    course_id: fallbackCourseId,
    session_id: CONFIG.DEFAULT_SESSION_ID,
  };
}

/**
 * Persiste el contexto activo (course_id y session_id) aislado dentro del namespace de org_id.
 * @param {string} orgId
 * @param {{ course_id: string, session_id: string }} context
 */
export function saveActiveContextForOrg(orgId, context) {
  const cleanOrg = String(orgId || '').trim();
  if (!cleanOrg) return;
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.ACTIVE_CONTEXT_BY_ORG);
    const map = raw ? JSON.parse(raw) : {};
    map[cleanOrg] = {
      course_id: String(context.course_id || '').trim(),
      session_id: String(context.session_id || CONFIG.DEFAULT_SESSION_ID).trim(),
    };
    localStorage.setItem(CONFIG.STORAGE_KEYS.ACTIVE_CONTEXT_BY_ORG, JSON.stringify(map));
  } catch {
    // Ignorar error de almacenamiento
  }
}

/**
 * Limpia los contextos activos guardados al reiniciar la demo.
 */
export function resetActiveContexts() {
  try {
    localStorage.removeItem(CONFIG.STORAGE_KEYS.ACTIVE_CONTEXT_BY_ORG);
    localStorage.removeItem(CONFIG.STORAGE_KEYS.ORG_PROFILES);
  } catch {
    // Ignorar error de almacenamiento
  }
}
