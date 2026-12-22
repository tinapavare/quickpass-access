/**
 * QuickPass Access — Configuración global del Frontend (v2.2 Multi-Tenant SaaS)
 * Alineado con docs/openapi.yaml (v2.2.0) y la especificación del sistema
 */

export const CONFIG = Object.freeze({
  // Interruptor principal: true usa motor Multi-Tenant simulado; false usa API Gateway + Cognito JWT
  USE_MOCK_API: true,

  // Placeholders para integración con AWS API Gateway (/api vía CloudFront) + Amazon Cognito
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
      created_at: '2026-12-15T12:00:00Z',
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
      display_name: 'Portería Principal',
      default_course_id: 'CURSO-MANICURA-DIC',
      created_at: '2026-12-15T12:05:00Z',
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
      created_at: '2026-12-16T10:00:00Z',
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
    DEMO_PASSWORD_OVERRIDES: 'qp_demo_pw_overrides_v2',
    LAST_PUBLIC_PASS: 'qp_last_public_pass_v1',
  }),
});

/**
 * Calcula un hash SHA-256 (o fallback FNV-1a si no hay contexto seguro) para
 * nunca guardar contraseñas en texto plano en localStorage (A11).
 * @param {string} email
 * @param {string} password
 * @returns {Promise<string>}
 */
export async function hashDemoPassword(email, password) {
  const material = `qp-demo-v2::${String(email || '').trim().toLowerCase()}::${String(password || '')}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const bytes = new TextEncoder().encode(material);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return (
        'sha256:' +
        Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      );
    }
  } catch {
    // Continuar con fallback determinista
  }

  // Fallback ligero para desarrollo HTTP por IP local donde crypto.subtle no existe
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < material.length; i += 1) {
    const ch = material.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `fnv:${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

function loadPasswordOverrides() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.DEMO_PASSWORD_OVERRIDES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePasswordOverrides(map) {
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.DEMO_PASSWORD_OVERRIDES, JSON.stringify(map));
  } catch {
    // Ignorar error de almacenamiento
  }
}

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
 * Carga las cuentas creadas en la maqueta (nuevas organizaciones y operadores de puerta).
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
 * Guarda una nueva cuenta (sin contraseña en texto plano).
 * @param {Object} account
 */
export function saveCustomAccount(account) {
  const current = loadCustomAccounts();
  const safeAccount = { ...account };
  delete safeAccount.password;
  current.push(safeAccount);
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.CUSTOM_ACCOUNTS, JSON.stringify(current));
  } catch {
    // Ignorar error de cuota
  }
}

/**
 * Actualiza el hash de contraseña de una cuenta en el entorno de demostración (M15).
 * @param {string} email
 * @param {string} newPassword
 * @returns {Promise<boolean>}
 */
export async function updateDemoAccountPassword(email, newPassword) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!accountEmailExists(normalized)) return false;

  const passwordHash = await hashDemoPassword(normalized, newPassword);
  const custom = loadCustomAccounts();
  let updatedCustom = false;
  for (let i = 0; i < custom.length; i += 1) {
    if (String(custom[i].email).toLowerCase() === normalized) {
      custom[i] = { ...custom[i], password_hash: passwordHash };
      delete custom[i].password;
      updatedCustom = true;
    }
  }
  if (updatedCustom) {
    try {
      localStorage.setItem(CONFIG.STORAGE_KEYS.CUSTOM_ACCOUNTS, JSON.stringify(custom));
    } catch {
      // Ignorar error
    }
  }

  const overrides = loadPasswordOverrides();
  overrides[normalized] = passwordHash;
  savePasswordOverrides(overrides);
  return true;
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
 * Retorna todos los operadores en puerta de una organización (demo + creados).
 * @param {string} orgId
 * @returns {Array<Object>}
 */
export function listOrgOperatorsFromStore(orgId) {
  const cleanOrg = String(orgId || '').trim();
  const demoOps = CONFIG.DEMO_ACCOUNTS.filter(
    (a) => a.org_id === cleanOrg && a.role === 'operador'
  ).map((a) => ({
    operator_id: a.operator_id,
    org_id: a.org_id,
    display_name: a.organizer_name || a.display_name,
    email: a.email,
    role: 'operador',
    status: 'activo',
    created_at: a.created_at || '2026-12-15T12:00:00Z',
  }));

  const customOps = loadCustomAccounts()
    .filter((a) => a.org_id === cleanOrg && a.role === 'operador')
    .map((a) => ({
      operator_id: a.operator_id,
      org_id: a.org_id,
      display_name: a.display_name || a.organizer_name || a.email,
      email: a.email,
      role: 'operador',
      status: a.status || 'activo',
      created_at: a.created_at || new Date().toISOString(),
    }));

  return [...customOps, ...demoOps];
}

/**
 * Busca una cuenta por correo y contraseña (perfiles demo + organizaciones y operadores creados).
 * @param {string} email
 * @param {string} password
 * @returns {Promise<Object | null>}
 */
export async function authenticateDemoAccount(email, password) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !password) return null;

  const candidateHash = await hashDemoPassword(normalizedEmail, password);
  const pwOverrides = loadPasswordOverrides();

  const demoAccount = CONFIG.DEMO_ACCOUNTS.find(
    (acc) => acc.email.toLowerCase() === normalizedEmail
  );
  const customAccount = !demoAccount
    ? loadCustomAccounts().find((acc) => String(acc.email).toLowerCase() === normalizedEmail)
    : null;

  const matched = demoAccount || customAccount;
  if (!matched) return null;

  let validPassword = false;
  if (pwOverrides[normalizedEmail]) {
    validPassword = pwOverrides[normalizedEmail] === candidateHash;
  } else if (matched.password_hash) {
    validPassword = matched.password_hash === candidateHash;
  } else if (matched.password) {
    validPassword = matched.password === password;
  }

  if (!validPassword) return null;

  const overrides = loadOrgProfileOverrides()[matched.org_id] || {};
  const result = {
    ...matched,
    org_name: overrides.org_name || matched.org_name,
    organizer_name:
      matched.role === 'organizador'
        ? (overrides.organizer_name ?? matched.organizer_name ?? '')
        : (matched.display_name || matched.organizer_name || 'Personal de puerta'),
    org_type: overrides.org_type || matched.org_type || 'clases',
    contact_phone: overrides.contact_phone ?? matched.contact_phone ?? '',
  };
  delete result.password;
  delete result.password_hash;
  return result;
}

/**
 * Lee la sesión de autenticación Staff actual (incluyendo org_id y role firmados en el token).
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
 * Limpia los contextos activos y overrides guardados al reiniciar la demo.
 */
export function resetActiveContexts() {
  try {
    localStorage.removeItem(CONFIG.STORAGE_KEYS.ACTIVE_CONTEXT_BY_ORG);
    localStorage.removeItem(CONFIG.STORAGE_KEYS.ORG_PROFILES);
    localStorage.removeItem(CONFIG.STORAGE_KEYS.DEMO_PASSWORD_OVERRIDES);
  } catch {
    // Ignorar error de almacenamiento
  }
}
