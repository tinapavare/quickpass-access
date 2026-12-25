/**
 * QuickPass Access — Cliente API REST Multi-Tenant (v2.3)
 * Implementa las 14 operaciones sobre 11 rutas de docs/openapi.yaml (v2.3.0):
 *  - POST   /orgs/register
 *  - GET    /orgs/profile
 *  - PATCH  /orgs/profile
 *  - GET    /orgs/operators
 *  - POST   /orgs/operators
 *  - GET    /courses
 *  - POST   /courses
 *  - PATCH  /courses/{course_id}
 *  - POST   /courses/{course_id}/sessions
 *  - POST   /tickets
 *  - GET    /tickets/{ticket_id}
 *  - POST   /tickets/{ticket_id}/validate  (idempotente con scan_id)
 *  - PATCH  /tickets/{ticket_id}/cancel    (registra cancelled_at / cancelled_by)
 *  - GET    /courses/{course_id}/summary?session_id=...
 *
 * Aplica aislamiento lógico estricto por org_id del JWT (RN-09, 403 FORBIDDEN_ORG)
 * y separación de privilegios por rol (organizador vs. operador, 403 FORBIDDEN_ROLE).
 */

import {
  CONFIG,
  getAuthSession,
  saveAuthSession,
  loadCustomAccounts,
  saveCustomAccount,
  accountEmailExists,
  saveOrgProfileOverride,
  loadOrgProfileOverrides,
  listOrgOperatorsFromStore,
  hashDemoPassword,
  updateDemoAccountPassword,
} from './config.js?v=2.8';
import {
  loadMockCourses,
  saveMockCourses,
  loadMockTickets,
  saveMockTickets,
} from './mockData.js?v=2.8';

const COURSE_ID_REGEX = /^[A-Za-z0-9_-]{2,64}$/;
const SESSION_ID_REGEX = /^[A-Za-z0-9_-]{1,32}$/;
export const TICKET_ID_REGEX = /^QP-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const PASSWORD_POLICY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;
const PASSWORD_POLICY_MSG =
  'La contraseña debe tener al menos 8 caracteres, incluyendo mayúscula, minúscula y número.';
const TICKET_ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 símbolos sin I, L, O, U (40 bits)
const TTL_12_MONTHS_SEC = 365 * 24 * 60 * 60;
const REQUEST_TIMEOUT_MS = 5000;

// Códigos de recuperación temporales (solo para pruebas en la maqueta)
const demoResetCodes = new Map();

/**
 * Error tipado alineado con ErrorResponse, ForbiddenErrorResponse y ConflictErrorResponse.
 */
export class ApiError extends Error {
  /**
   * @param {number} status - Código HTTP (0 para red/timeout, 400, 401, 403, 404, 409, 429, 500)
   * @param {Object} payload - Cuerpo JSON del error
   */
  constructor(status, payload = {}) {
    super(payload.message || `Error HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.error_code = payload.error_code || 'UNKNOWN_ERROR';
    this.message = payload.message || `Error HTTP ${status}`;
    this.ticket_status = payload.ticket_status ?? null;
    this.ticket_course_id = payload.ticket_course_id ?? null;
    this.ticket_session_id = payload.ticket_session_id ?? null;
    this.checked_in_at = payload.checked_in_at ?? null;
    this.existing_ticket_id = payload.existing_ticket_id ?? null;
  }
}

function calculateAttendanceRate(checkedIn, totalActive) {
  if (!totalActive || totalActive <= 0) return 0.0;
  return Math.round((checkedIn / totalActive) * 1000) / 10;
}

/**
 * Genera índices aleatorios criptográficamente seguros en [0, max).
 * @param {number} max
 * @returns {number}
 */
function secureRandomInt(max) {
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] % max;
  }
  return Math.floor(Math.random() * max);
}

/**
 * Genera un código QP-XXXX-XXXX con 40 bits de entropía (A7, 32 símbolos Crockford).
 * @param {Set<string>} existingIds
 * @returns {string}
 */
function generateTicketId(existingIds) {
  const block = () => {
    let out = '';
    for (let i = 0; i < 4; i += 1) {
      out += TICKET_ID_ALPHABET[secureRandomInt(TICKET_ID_ALPHABET.length)];
    }
    return out;
  };
  let candidate = `QP-${block()}-${block()}`;
  while (existingIds.has(candidate)) {
    candidate = `QP-${block()}-${block()}`;
  }
  return candidate;
}

/**
 * Genera un identificador idempotente único por intento de validación en puerta (A1).
 * @returns {string}
 */
export function generateScanId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `scan-${crypto.randomUUID()}`;
  }
  const rand = () => secureRandomInt(0xffffffff).toString(16).padStart(8, '0');
  return `scan-${Date.now().toString(36)}-${rand()}`;
}

/**
 * Proyecta un Ticket al esquema PublicTicket (RN-03: sin correo, operator_id ni org_id interno).
 * @param {Object} ticket
 * @param {string | null} [courseName=null]
 * @returns {Object}
 */
function toPublicTicket(ticket, courseName = null) {
  return {
    ticket_id: ticket.ticket_id,
    course_id: ticket.course_id,
    course_name: ticket.course_name || courseName || null,
    session_id: ticket.session_id,
    attendee_name: ticket.attendee_name,
    status: ticket.status,
    created_at: ticket.created_at,
    checked_in_at: ticket.checked_in_at ?? null,
  };
}

/**
 * Proyecta un Ticket al esquema ValidatedTicket (RN-03: sin attendee_id para no exponer PII al Operador).
 * @param {Object} ticket
 * @returns {Object}
 */
function toValidatedTicket(ticket) {
  return {
    ticket_id: ticket.ticket_id,
    org_id: ticket.org_id,
    course_id: ticket.course_id,
    course_name: ticket.course_name ?? null,
    session_id: ticket.session_id,
    attendee_name: ticket.attendee_name,
    status: ticket.status,
    created_at: ticket.created_at,
    checked_in_at: ticket.checked_in_at,
    operator_id: ticket.operator_id,
  };
}

/**
 * Exige un token JWT válido con claim org_id.
 */
function requireAuthSession() {
  const session = getAuthSession();
  if (!session || !session.token || !session.org_id) {
    throw new ApiError(401, {
      error_code: 'UNAUTHORIZED',
      message: 'Tu sesión no está activa o venció. Inicia sesión nuevamente.',
    });
  }
  return session;
}

/**
 * Exige que el usuario autenticado tenga rol 'organizador'.
 */
function requireOrganizerRole() {
  const session = requireAuthSession();
  if (session.role !== 'organizador') {
    throw new ApiError(403, {
      error_code: 'FORBIDDEN_ROLE',
      message: 'Tu cuenta tiene rol de Operador en puerta y no tiene permisos para esta acción.',
    });
  }
  return session;
}

/**
 * Traduce respuestas HTTP de API Gateway (incluso {"message":"Unauthorized"} sin error_code)
 * a mensajes claros en español y dispara el evento de expiración ante 401 (A2).
 */
function normalizeHttpError(status, data, requiresAuth) {
  const hasStructuredCode = Boolean(data && typeof data.error_code === 'string' && data.error_code);

  if (status === 401) {
    const message = hasStructuredCode
      ? data.message
      : 'Tu sesión venció. Inicia sesión de nuevo; conservamos tu evento y sesión activos.';
    if (requiresAuth && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qp:auth-expired', { detail: { message } }));
    }
    return new ApiError(401, { ...(data || {}), error_code: 'UNAUTHORIZED', message });
  }

  if (status === 429) {
    return new ApiError(429, {
      ...(data || {}),
      error_code: 'TOO_MANY_REQUESTS',
      message: hasStructuredCode
        ? data.message
        : 'Demasiadas solicitudes seguidas. Espera unos segundos e intenta de nuevo.',
    });
  }

  if (status === 403 && !hasStructuredCode) {
    return new ApiError(403, {
      ...(data || {}),
      error_code: 'FORBIDDEN_ROLE',
      message: 'No tienes permisos para realizar esta acción.',
    });
  }

  if (status >= 500 && !hasStructuredCode) {
    return new ApiError(status, {
      ...(data || {}),
      error_code: 'INTERNAL_ERROR',
      message: 'El servicio no pudo responder en este momento. Intenta de nuevo en unos segundos.',
    });
  }

  return new ApiError(
    status,
    hasStructuredCode
      ? data
      : {
        error_code: status === 404 ? 'NOT_FOUND' : 'INVALID_PAYLOAD',
        message:
          (data && typeof data.message === 'string' && data.message !== 'Unauthorized'
            ? data.message
            : null) || `No se pudo completar la solicitud (código ${status}).`,
      }
  );
}

/**
 * Ejecuta una petición HTTP real con tiempo límite de 5 s (AbortController, A1)
 * y traducción amigable de errores HTTP/red (A2).
 */
async function realRequest(
  path,
  { method = 'GET', body = null, requiresAuth = true, timeoutMs = REQUEST_TIMEOUT_MS } = {}
) {
  const baseUrl = String(CONFIG.API_BASE_URL || '').replace(/\/+$/, '');
  if (!baseUrl) {
    throw new ApiError(500, {
      error_code: 'API_NOT_CONFIGURED',
      message: 'API_BASE_URL no está configurado en config.js.',
    });
  }

  const headers = { Accept: 'application/json' };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  if (requiresAuth) {
    const session = requireAuthSession();
    headers.Authorization = `Bearer ${session.token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      throw new ApiError(0, {
        error_code: 'REQUEST_TIMEOUT',
        message: 'La respuesta tardó demasiado. Revisa tu conexión e intenta de nuevo.',
      });
    }
    throw new ApiError(0, {
      error_code: 'NETWORK_ERROR',
      message: 'No hay conexión con el servidor. Verifica tu señal de internet e intenta de nuevo.',
    });
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw normalizeHttpError(response.status, data, requiresAuth);
  }

  return data;
}

function buildSessionMetrics(sessionId, sessionTickets) {
  let registered = 0;
  let checkedIn = 0;
  let cancelled = 0;

  for (const ticket of sessionTickets) {
    if (ticket.status === 'registrado') registered += 1;
    else if (ticket.status === 'ingresado') checkedIn += 1;
    else if (ticket.status === 'anulado') cancelled += 1;
  }

  const totalActive = sessionTickets.length - cancelled;
  return {
    session_id: sessionId,
    registered,
    checked_in: checkedIn,
    cancelled,
    total_active: totalActive,
    attendance_rate_pct: calculateAttendanceRate(checkedIn, totalActive),
  };
}

function generateOrgId(orgName, existingOrgIds) {
  const prefixWord =
    String(orgName || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .split('-')[0]
      ?.slice(0, 10) || 'TENANT';

  const suffix = () => {
    let out = '';
    for (let i = 0; i < 4; i += 1) {
      out += TICKET_ID_ALPHABET[secureRandomInt(TICKET_ID_ALPHABET.length)];
    }
    return out;
  };

  let candidate = `ORG-${prefixWord}-${suffix()}`;
  while (existingOrgIds.has(candidate)) {
    candidate = `ORG-${prefixWord}-${suffix()}`;
  }
  return candidate;
}

// =============================================================================
// 0. ORGANIZACIONES, PERFIL Y OPERADORES (qp-orgs)
// =============================================================================

/**
 * POST /orgs/register — Auto-registro de nueva organización / docente (SaaS).
 */
export async function registerOrganization(payload) {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/orgs/register', {
      method: 'POST',
      body: payload,
      requiresAuth: false,
    });
  }

  const orgName = String(payload?.org_name || '').trim();
  const organizerName = String(payload?.organizer_name || '').trim();
  const orgType = String(payload?.org_type || 'clases').trim();
  const contactPhone = String(payload?.contact_phone || '').trim();
  const email = String(payload?.email || '').trim().toLowerCase();
  const password = String(payload?.password || '');
  const privacyAccepted = Boolean(payload?.privacy_accepted);

  if (orgName.length < 3 || orgName.length > 100) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El nombre de tu organización, clase o evento debe tener entre 3 y 100 caracteres.',
    });
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Ingresa un correo electrónico válido.',
    });
  }

  if (!PASSWORD_POLICY_REGEX.test(password)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: PASSWORD_POLICY_MSG,
    });
  }

  if (!privacyAccepted) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Debes aceptar el aviso de privacidad y tratamiento de datos para continuar.',
    });
  }

  if (accountEmailExists(email)) {
    throw new ApiError(409, {
      error_code: 'EMAIL_ALREADY_REGISTERED',
      message: `Ya existe una cuenta registrada con el correo ${email}. Inicia sesión en la pestaña contigua.`,
    });
  }

  const existingOrgIds = new Set([
    ...CONFIG.DEMO_ACCOUNTS.map((a) => a.org_id),
    ...loadCustomAccounts().map((a) => a.org_id),
  ]);
  const orgId = generateOrgId(orgName, existingOrgIds);
  const operatorId = `org-${orgId.toLowerCase().replace(/[^a-z0-9]/g, '').slice(-8)}`;
  const passwordHash = await hashDemoPassword(email, password);

  const newAccount = {
    key: `custom_${Date.now()}`,
    email,
    password_hash: passwordHash,
    org_id: orgId,
    org_name: orgName,
    organizer_name: organizerName || orgName,
    org_type: orgType,
    contact_phone: contactPhone,
    role: 'organizador',
    operator_id: operatorId,
    display_name: `Organizador · ${orgName}`,
    created_at: new Date().toISOString(),
  };

  saveCustomAccount(newAccount);

  return {
    org_id: newAccount.org_id,
    org_name: newAccount.org_name,
    organizer_name: newAccount.organizer_name,
    org_type: newAccount.org_type,
    contact_phone: newAccount.contact_phone,
    email: newAccount.email,
    role: newAccount.role,
    operator_id: newAccount.operator_id,
    display_name: newAccount.display_name,
    created_at: newAccount.created_at,
  };
}

/**
 * GET /orgs/profile — Obtiene el perfil persistido de la organización autenticada (A5).
 */
export async function getOrganizationProfile() {
  if (!CONFIG.USE_MOCK_API) {
    const profile = await realRequest('/orgs/profile', {
      method: 'GET',
      requiresAuth: true,
    });
    const session = getAuthSession();
    if (session && profile) {
      saveAuthSession({
        ...session,
        org_name: profile.org_name || session.org_name,
        organizer_name: profile.organizer_name ?? session.organizer_name ?? '',
        org_type: profile.org_type || session.org_type || 'clases',
        contact_phone: profile.contact_phone ?? session.contact_phone ?? '',
      });
    }
    return profile;
  }

  const session = requireAuthSession();
  const overrides = loadOrgProfileOverrides()[session.org_id] || {};
  const orgName = overrides.org_name || session.org_name;
  const orgType = overrides.org_type || session.org_type || 'clases';

  // RN-03: Proyección reducida para Operador (sin correo ni teléfono del organizador)
  if (session.role !== 'organizador') {
    return {
      org_id: session.org_id,
      org_name: orgName,
      org_type: orgType,
      role: 'operador',
      operator_id: session.operator_id,
      display_name: session.display_name,
    };
  }

  return {
    org_id: session.org_id,
    org_name: orgName,
    organizer_name: overrides.organizer_name ?? session.organizer_name ?? '',
    org_type: orgType,
    contact_phone: overrides.contact_phone ?? session.contact_phone ?? '',
    email: session.email,
    role: session.role,
    operator_id: session.operator_id,
    display_name: session.display_name,
    created_at: session.created_at || '2026-12-15T12:00:00Z',
    updated_at: overrides.updated_at || null,
  };
}

/**
 * PATCH /orgs/profile — Actualiza datos descriptivos de la organización (solo Organizador).
 * Guarda la sesión actualizada tanto en modo real como en modo demo (A5).
 */
export async function updateOrganizationProfile(payload) {
  const session = requireOrganizerRole();

  if (!CONFIG.USE_MOCK_API) {
    const remote = await realRequest('/orgs/profile', {
      method: 'PATCH',
      body: payload,
      requiresAuth: true,
    });
    const updatedSession = {
      ...session,
      org_name: remote.org_name || session.org_name,
      organizer_name: remote.organizer_name ?? session.organizer_name ?? '',
      org_type: remote.org_type || session.org_type || 'clases',
      contact_phone: remote.contact_phone ?? session.contact_phone ?? '',
      display_name: `Organizador · ${remote.org_name || session.org_name}`,
    };
    saveAuthSession(updatedSession);
    return updatedSession;
  }

  const orgName = String(payload?.org_name || '').trim();
  const organizerName = String(payload?.organizer_name || '').trim();
  const orgType = String(payload?.org_type || 'clases').trim();
  const contactPhone = String(payload?.contact_phone || '').trim();

  if (orgName.length < 3 || orgName.length > 100) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El nombre de la organización debe tener entre 3 y 100 caracteres.',
    });
  }

  saveOrgProfileOverride(session.org_id, {
    org_name: orgName,
    organizer_name: organizerName,
    org_type: orgType,
    contact_phone: contactPhone,
  });

  const updatedSession = {
    ...session,
    org_name: orgName,
    organizer_name: organizerName,
    org_type: orgType,
    contact_phone: contactPhone,
    display_name: `Organizador · ${orgName}`,
  };
  saveAuthSession(updatedSession);

  return { ...updatedSession };
}

/**
 * GET /orgs/operators — Lista los operadores de puerta de la organización (A4, solo Organizador).
 */
export async function listOperators() {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/orgs/operators', {
      method: 'GET',
      requiresAuth: true,
    });
  }

  const session = requireOrganizerRole();
  return {
    org_id: session.org_id,
    operators: listOrgOperatorsFromStore(session.org_id),
  };
}

/**
 * POST /orgs/operators — Crea un operador en puerta bajo el mismo org_id (A4, solo Organizador).
 */
export async function createOperator(payload) {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/orgs/operators', {
      method: 'POST',
      body: payload,
      requiresAuth: true,
    });
  }

  const session = requireOrganizerRole();
  const displayName = String(payload?.display_name || '').trim();
  const email = String(payload?.email || '').trim().toLowerCase();
  const temporaryPassword = String(payload?.temporary_password || '');

  if (displayName.length < 2 || displayName.length > 80) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El nombre o puesto del operador debe tener entre 2 y 80 caracteres.',
    });
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Ingresa un correo electrónico válido para el operador.',
    });
  }

  if (!PASSWORD_POLICY_REGEX.test(temporaryPassword)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: PASSWORD_POLICY_MSG,
    });
  }

  if (accountEmailExists(email)) {
    throw new ApiError(409, {
      error_code: 'EMAIL_ALREADY_REGISTERED',
      message: `El correo ${email} ya está registrado en el sistema.`,
    });
  }

  const operatorId = `op-${secureRandomInt(0xffffff).toString(16).padStart(6, '0')}`;
  const passwordHash = await hashDemoPassword(email, temporaryPassword);
  const createdAt = new Date().toISOString();

  const newOperator = {
    key: `op_${Date.now()}`,
    email,
    password_hash: passwordHash,
    org_id: session.org_id,
    org_name: session.org_name,
    organizer_name: displayName,
    org_type: session.org_type || 'clases',
    contact_phone: '',
    role: 'operador',
    operator_id: operatorId,
    display_name: displayName,
    status: 'activo',
    created_at: createdAt,
  };

  saveCustomAccount(newOperator);

  return {
    operator_id: newOperator.operator_id,
    org_id: newOperator.org_id,
    display_name: newOperator.display_name,
    email: newOperator.email,
    role: 'operador',
    status: 'activo',
    created_at: createdAt,
  };
}

/**
 * Solicita código de recuperación de contraseña (M15 — demo local / Cognito ForgotPassword).
 * @param {string} email
 */
export async function requestPasswordReset(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Ingresa un correo electrónico válido.',
    });
  }

  if (!CONFIG.USE_MOCK_API) {
    throw new ApiError(500, {
      error_code: 'COGNITO_NOT_CONFIGURED',
      message: 'La recuperación con Amazon Cognito se activa al conectar auth.js con tu User Pool.',
    });
  }

  // Por seguridad nunca confirmamos si un correo existe o no, salvo mostrar el código simulado si existe en la maqueta
  const code = String(100000 + secureRandomInt(900000));
  if (accountEmailExists(cleanEmail)) {
    demoResetCodes.set(cleanEmail, { code, expiresAt: Date.now() + 10 * 60 * 1000 });
  }
  return {
    sent: true,
    demo_code: accountEmailExists(cleanEmail) ? code : null,
  };
}

/**
 * Confirma el cambio de contraseña con el código recibido (M15).
 * @param {{ email: string, code: string, new_password: string }} payload
 */
export async function confirmPasswordReset({ email, code, new_password }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  const password = String(new_password || '');

  if (!cleanEmail || !cleanCode) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Ingresa tu correo y el código de verificación de 6 dígitos.',
    });
  }

  if (!PASSWORD_POLICY_REGEX.test(password)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: PASSWORD_POLICY_MSG,
    });
  }

  if (!CONFIG.USE_MOCK_API) {
    throw new ApiError(500, {
      error_code: 'COGNITO_NOT_CONFIGURED',
      message: 'La recuperación con Amazon Cognito se activa al conectar auth.js con tu User Pool.',
    });
  }

  const entry = demoResetCodes.get(cleanEmail);
  if (!entry || entry.code !== cleanCode || Date.now() > entry.expiresAt) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El código de verificación no es válido o venció. Solicita uno nuevo.',
    });
  }

  const updated = await updateDemoAccountPassword(cleanEmail, password);
  if (!updated) {
    throw new ApiError(404, {
      error_code: 'NOT_FOUND',
      message: 'No pudimos actualizar la cuenta indicada.',
    });
  }

  demoResetCodes.delete(cleanEmail);
  return { reset: true };
}

// =============================================================================
// 1. CURSOS Y SESIONES (qp-courses)
// =============================================================================

/**
 * GET /courses — Retorna exclusivamente los cursos donde PK == jwt.org_id.
 */
export async function listCourses() {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/courses', { method: 'GET', requiresAuth: true });
  }

  const session = requireAuthSession();
  const allCourses = loadMockCourses();
  const orgCourses = allCourses
    .filter((c) => c.org_id === session.org_id)
    .map((c) => ({ ...c, sessions: [...(c.sessions || ['S01'])] }));

  return {
    org_id: session.org_id,
    courses: orgCourses,
  };
}

/**
 * POST /courses — Crea un nuevo curso/evento bajo el org_id del JWT (solo Organizador).
 */
export async function createCourse(payload) {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/courses', { method: 'POST', body: payload, requiresAuth: true });
  }

  const session = requireOrganizerRole();

  const courseId = String(payload?.course_id || '').trim().toUpperCase();
  const courseName = String(payload?.course_name || '').trim();
  const rawSessions =
    Array.isArray(payload?.sessions) && payload.sessions.length > 0
      ? payload.sessions
      : ['S01'];

  if (!courseId || !courseName) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Los campos course_id y course_name son obligatorios.',
    });
  }

  if (!COURSE_ID_REGEX.test(courseId)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message:
        'course_id debe tener entre 2 y 64 caracteres alfanuméricos, guiones o guiones bajos.',
    });
  }

  if (courseName.length < 3 || courseName.length > 120) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El nombre del evento debe tener entre 3 y 120 caracteres.',
    });
  }

  const normalizedSessions = [];
  const seenSessions = new Set();
  for (const s of rawSessions) {
    const cleanS = String(s || '').trim().toUpperCase();
    if (!cleanS) continue;
    if (!SESSION_ID_REGEX.test(cleanS)) {
      throw new ApiError(400, {
        error_code: 'INVALID_PAYLOAD',
        message: `La sesión "${cleanS}" contiene caracteres no permitidos.`,
      });
    }
    if (!seenSessions.has(cleanS)) {
      seenSessions.add(cleanS);
      normalizedSessions.push(cleanS);
    }
  }

  if (normalizedSessions.length > 30) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Un evento puede tener máximo 30 sesiones.',
    });
  }

  if (normalizedSessions.length === 0) {
    normalizedSessions.push('S01');
  }

  const courses = loadMockCourses();
  const existsInOrg = courses.some(
    (c) => c.org_id === session.org_id && c.course_id.toUpperCase() === courseId
  );

  if (existsInOrg) {
    throw new ApiError(409, {
      error_code: 'COURSE_ALREADY_EXISTS',
      message: `Ya existe el evento ${courseId} dentro de tu organización (${session.org_id}).`,
    });
  }

  const newCourse = {
    org_id: session.org_id,
    course_id: courseId,
    course_name: courseName,
    sessions: normalizedSessions,
    status: 'activo',
    created_at: new Date().toISOString(),
    updated_at: null,
  };

  courses.unshift(newCourse);
  saveMockCourses(courses);

  return { ...newCourse, sessions: [...newCourse.sessions] };
}

/**
 * PATCH /courses/{course_id} — Actualiza nombre o estado (activo/archivado) de un curso (M14).
 */
export async function updateCourse(courseId, payload) {
  const cleanCourse = String(courseId || '').trim();
  if (!CONFIG.USE_MOCK_API) {
    return realRequest(`/courses/${encodeURIComponent(cleanCourse)}`, {
      method: 'PATCH',
      body: payload,
      requiresAuth: true,
    });
  }

  const session = requireOrganizerRole();
  const courses = loadMockCourses();
  const idx = courses.findIndex(
    (c) => c.org_id === session.org_id && c.course_id === cleanCourse
  );

  if (idx === -1) {
    throw new ApiError(404, {
      error_code: 'COURSE_NOT_FOUND',
      message: `El evento ${cleanCourse} no existe en tu organización.`,
    });
  }

  const next = { ...courses[idx] };

  if (payload?.course_name !== undefined) {
    const cleanName = String(payload.course_name || '').trim();
    if (cleanName.length < 3 || cleanName.length > 120) {
      throw new ApiError(400, {
        error_code: 'INVALID_PAYLOAD',
        message: 'El nombre del evento debe tener entre 3 y 120 caracteres.',
      });
    }
    next.course_name = cleanName;
  }

  if (payload?.status !== undefined) {
    if (payload.status !== 'activo' && payload.status !== 'archivado') {
      throw new ApiError(400, {
        error_code: 'INVALID_PAYLOAD',
        message: 'El estado del evento solo puede ser activo o archivado.',
      });
    }
    next.status = payload.status;
  }

  next.updated_at = new Date().toISOString();
  courses[idx] = next;
  saveMockCourses(courses);

  return { ...next, sessions: [...(next.sessions || ['S01'])] };
}

/**
 * POST /courses/{course_id}/sessions — Agrega una nueva sesión a un evento existente (M9).
 */
export async function addCourseSession(courseId, sessionId) {
  const cleanCourse = String(courseId || '').trim();
  const cleanSession = String(sessionId || '').trim().toUpperCase();

  if (!CONFIG.USE_MOCK_API) {
    return realRequest(`/courses/${encodeURIComponent(cleanCourse)}/sessions`, {
      method: 'POST',
      body: { session_id: cleanSession },
      requiresAuth: true,
    });
  }

  const session = requireOrganizerRole();

  if (!SESSION_ID_REGEX.test(cleanSession)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El código de sesión solo admite letras, números, guiones y hasta 32 caracteres.',
    });
  }

  const courses = loadMockCourses();
  const idx = courses.findIndex(
    (c) => c.org_id === session.org_id && c.course_id === cleanCourse
  );

  if (idx === -1) {
    throw new ApiError(404, {
      error_code: 'COURSE_NOT_FOUND',
      message: `El evento ${cleanCourse} no existe en tu organización.`,
    });
  }

  const course = courses[idx];
  if (course.status === 'archivado') {
    throw new ApiError(409, {
      error_code: 'COURSE_ARCHIVED',
      message: 'Este evento está archivado. Reactívalo antes de agregar nuevas sesiones.',
    });
  }

  const currentSessions = Array.isArray(course.sessions) ? [...course.sessions] : [];
  if (currentSessions.includes(cleanSession)) {
    throw new ApiError(409, {
      error_code: 'SESSION_ALREADY_EXISTS',
      message: `La sesión ${cleanSession} ya existe en ${cleanCourse}.`,
    });
  }

  if (currentSessions.length >= 30) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Un evento puede tener máximo 30 sesiones.',
    });
  }

  currentSessions.push(cleanSession);
  courses[idx] = {
    ...course,
    sessions: currentSessions,
    updated_at: new Date().toISOString(),
  };
  saveMockCourses(courses);

  return { ...courses[idx], sessions: [...currentSessions] };
}

// =============================================================================
// 2. PASES Y VALIDACIÓN (qp-register-ticket, qp-get-ticket, qp-validate-ticket, qp-cancel-ticket)
// =============================================================================

/**
 * POST /tickets — Registrar asistente (RF-01, RN-05, RN-06, RN-09, M9, M14, A14).
 */
export async function registerTicket(payload) {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/tickets', { method: 'POST', body: payload, requiresAuth: true });
  }

  const session = requireOrganizerRole();

  const courseId = String(payload?.course_id || '').trim();
  const sessionId = String(payload?.session_id || '').trim().toUpperCase();
  const attendeeId = String(payload?.attendee_id || '').trim().toLowerCase();
  const attendeeName = String(payload?.attendee_name || '').trim();

  if (!courseId || !sessionId || !attendeeId || !attendeeName) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Los campos course_id, session_id, attendee_id y attendee_name son obligatorios.',
    });
  }

  if (!COURSE_ID_REGEX.test(courseId)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message:
        'course_id debe tener entre 2 y 64 caracteres alfanuméricos, guiones o guiones bajos.',
    });
  }

  if (!SESSION_ID_REGEX.test(sessionId)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message:
        'session_id debe tener entre 1 y 32 caracteres alfanuméricos, guiones o guiones bajos.',
    });
  }

  if (attendeeId.length < 3 || attendeeId.length > 120) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'attendee_id debe tener entre 3 y 120 caracteres.',
    });
  }

  if (attendeeName.length < 2 || attendeeName.length > 120) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'attendee_name debe tener entre 2 y 120 caracteres.',
    });
  }

  if (payload?.privacy_accepted !== true) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Debes confirmar la autorización de tratamiento de datos (Habeas Data).',
    });
  }

  // RN-09: Verificar que el curso pertenezca a la organización autenticada
  const courses = loadMockCourses();
  const course = courses.find(
    (c) => c.org_id === session.org_id && c.course_id === courseId
  );

  if (!course) {
    throw new ApiError(404, {
      error_code: 'COURSE_NOT_FOUND',
      message: `El evento ${courseId} no existe en tu organización (${session.org_id}). Créalo primero en Mis eventos.`,
    });
  }

  // M14: Rechazar inscripciones sobre cursos archivados
  if (course.status === 'archivado') {
    throw new ApiError(409, {
      error_code: 'COURSE_ARCHIVED',
      message: `El evento ${courseId} está archivado. Reactívalo en "Mis eventos" para emitir nuevos pases.`,
    });
  }

  // M9: La sesión debe existir previamente en el catálogo del curso
  if (!Array.isArray(course.sessions) || !course.sessions.includes(sessionId)) {
    throw new ApiError(404, {
      error_code: 'SESSION_NOT_FOUND',
      message: `La sesión ${sessionId} no existe en ${courseId}. Agrégala primero desde "Mis eventos" o el selector superior.`,
    });
  }

  const tickets = loadMockTickets();

  // C3 + RN-06 + RN-09: Unicidad por (org_id, course_id, session_id, attendee_id)
  const duplicate = tickets.find(
    (t) =>
      t.org_id === session.org_id &&
      t.course_id === courseId &&
      t.session_id === sessionId &&
      String(t.attendee_id).trim().toLowerCase() === attendeeId &&
      (t.status === 'registrado' || t.status === 'ingresado')
  );

  if (duplicate) {
    throw new ApiError(409, {
      error_code: 'DUPLICATE_ENROLLMENT',
      message: `El asistente ${attendeeId} ya tiene un pase activo en ${courseId} / ${sessionId}.`,
      ticket_status: duplicate.status,
      ticket_course_id: duplicate.course_id,
      ticket_session_id: duplicate.session_id,
      checked_in_at: duplicate.checked_in_at ?? null,
      existing_ticket_id: duplicate.ticket_id,
    });
  }

  const existingIds = new Set(tickets.map((t) => t.ticket_id));
  const nowIso = new Date().toISOString();
  const expiresAt = Math.floor(Date.now() / 1000) + TTL_12_MONTHS_SEC;
  const newTicket = {
    ticket_id: generateTicketId(existingIds),
    org_id: session.org_id,
    course_id: courseId,
    course_name: course.course_name, // A14: copia desnormalizada para GetItem único en qp-get-ticket
    session_id: sessionId,
    attendee_id: attendeeId,
    attendee_name: attendeeName,
    status: 'registrado',
    created_at: nowIso,
    privacy_accepted_at: nowIso,
    expires_at: expiresAt,
    checked_in_at: null,
    operator_id: null,
    cancelled_at: null,
    cancelled_by: null,
  };

  tickets.unshift(newTicket);
  saveMockTickets(tickets);

  return { ...newTicket };
}

/**
 * GET /tickets/{ticket_id} — Consulta pública de pase (RF-02, RN-03).
 */
export async function getTicket(ticketId) {
  const cleanId = String(ticketId || '').trim();
  if (!cleanId) {
    throw new ApiError(404, {
      error_code: 'TICKET_NOT_FOUND',
      message: 'No se encontró un pase con el ticket_id especificado.',
    });
  }

  if (!CONFIG.USE_MOCK_API) {
    return realRequest(`/tickets/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      requiresAuth: false,
    });
  }

  const tickets = loadMockTickets();
  const normalizedId = cleanId.toUpperCase();
  if (!TICKET_ID_REGEX.test(normalizedId)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El código de pase no tiene un formato válido (ej. QP-9F4A-8C12).',
    });
  }
  const found = tickets.find((t) => String(t.ticket_id).toUpperCase() === normalizedId);

  if (!found) {
    throw new ApiError(404, {
      error_code: 'TICKET_NOT_FOUND',
      message: `No se encontró un pase con el código ${cleanId}.`,
    });
  }

  const courses = loadMockCourses();
  const course = courses.find(
    (c) => c.org_id === found.org_id && c.course_id === found.course_id
  );

  return toPublicTicket(found, course?.course_name || null);
}

/**
 * POST /tickets/{ticket_id}/validate — Validación atómica anti-IDOR e idempotente (A1, M14, RN-09).
 * @param {string} ticketId
 * @param {{ course_id: string, session_id: string, scan_id?: string }} context
 */
export async function validateTicket(ticketId, context) {
  const cleanId = String(ticketId || '').trim();

  if (!CONFIG.USE_MOCK_API) {
    return realRequest(`/tickets/${encodeURIComponent(cleanId)}/validate`, {
      method: 'POST',
      body: context,
      requiresAuth: true,
    });
  }

  const session = requireAuthSession();
  const courseId = String(context?.course_id || '').trim();
  const sessionId = String(context?.session_id || '').trim();
  const scanId = context?.scan_id ? String(context.scan_id).trim() : '';

  if (!courseId || !sessionId) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Los campos course_id y session_id activos son obligatorios para validar.',
    });
  }

  const normalizedId = cleanId.toUpperCase();
  if (!TICKET_ID_REGEX.test(normalizedId)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El código de pase no tiene un formato válido (ej. QP-9F4A-8C12).',
    });
  }

  // Orden determinístico v2.3: verificar existencia y estado del curso antes del UpdateItem
  const courses = loadMockCourses();
  const activeCourse = courses.find(
    (c) => c.org_id === session.org_id && c.course_id === courseId
  );
  if (!activeCourse) {
    throw new ApiError(404, {
      error_code: 'COURSE_NOT_FOUND',
      message: `El evento ${courseId} no existe en tu organización.`,
    });
  }
  if (activeCourse.status === 'archivado') {
    throw new ApiError(409, {
      error_code: 'COURSE_ARCHIVED',
      message: `El evento ${courseId} está archivado y no admite nuevos ingresos.`,
    });
  }

  const tickets = loadMockTickets();
  const index = tickets.findIndex((t) => String(t.ticket_id).toUpperCase() === normalizedId);

  if (index === -1) {
    throw new ApiError(404, {
      error_code: 'TICKET_NOT_FOUND',
      message: `No se encontró un pase con el código ${cleanId}.`,
    });
  }

  const ticket = tickets[index];

  // RN-09: Protección anti-BOLA/IDOR entre organizaciones
  if (ticket.org_id !== session.org_id) {
    throw new ApiError(403, {
      error_code: 'FORBIDDEN_ORG',
      message: 'Este pase pertenece a otra organización y no puede validarse desde tu cuenta.',
    });
  }

  if (ticket.status === 'anulado') {
    throw new ApiError(409, {
      error_code: 'TICKET_CANCELLED',
      message: 'Este pase se encuentra anulado y no tiene acceso permitido.',
      ticket_status: ticket.status,
      ticket_course_id: ticket.course_id,
      ticket_session_id: ticket.session_id,
      checked_in_at: null,
    });
  }

  if (ticket.status === 'ingresado') {
    // A1: Idempotencia ante reintento de red con el mismo scan_id
    const storedScanId = ticket.scan_id || ticket.last_scan_id;
    if (scanId && storedScanId && storedScanId === scanId) {
      return toValidatedTicket(ticket);
    }
    throw new ApiError(409, {
      error_code: 'ALREADY_USED',
      message: 'Este pase ya fue ingresado anteriormente.',
      ticket_status: ticket.status,
      ticket_course_id: ticket.course_id,
      ticket_session_id: ticket.session_id,
      checked_in_at: ticket.checked_in_at ?? null,
    });
  }

  if (ticket.course_id !== courseId || ticket.session_id !== sessionId) {
    throw new ApiError(409, {
      error_code: 'WRONG_SESSION',
      message: `El pase pertenece a ${ticket.course_id} / ${ticket.session_id}, no a la sesión activa ${courseId} / ${sessionId}.`,
      ticket_status: ticket.status,
      ticket_course_id: ticket.course_id,
      ticket_session_id: ticket.session_id,
      checked_in_at: ticket.checked_in_at ?? null,
    });
  }

  const updated = {
    ...ticket,
    course_name: ticket.course_name || activeCourse.course_name || null,
    status: 'ingresado',
    checked_in_at: new Date().toISOString(),
    operator_id: session.operator_id || 'staff-operador',
    ...(scanId ? { scan_id: scanId } : {}),
  };

  tickets[index] = updated;
  saveMockTickets(tickets);

  return toValidatedTicket(updated);
}

/**
 * PATCH /tickets/{ticket_id}/cancel — Anula un pase en estado 'registrado' (solo Organizador).
 * M17: Registra cancelled_at y cancelled_by sin sobrescribir operator_id.
 */
export async function cancelTicket(ticketId) {
  const cleanId = String(ticketId || '').trim();

  if (!CONFIG.USE_MOCK_API) {
    return realRequest(`/tickets/${encodeURIComponent(cleanId)}/cancel`, {
      method: 'PATCH',
      requiresAuth: true,
    });
  }

  const session = requireOrganizerRole();
  const normalizedId = cleanId.toUpperCase();
  if (!TICKET_ID_REGEX.test(normalizedId)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'El código de pase no tiene un formato válido (ej. QP-9F4A-8C12).',
    });
  }
  const tickets = loadMockTickets();
  const index = tickets.findIndex((t) => String(t.ticket_id).toUpperCase() === normalizedId);

  if (index === -1) {
    throw new ApiError(404, {
      error_code: 'TICKET_NOT_FOUND',
      message: `No se encontró un pase con el código ${cleanId}.`,
    });
  }

  const ticket = tickets[index];

  if (ticket.org_id !== session.org_id) {
    throw new ApiError(403, {
      error_code: 'FORBIDDEN_ORG',
      message: 'Este pase pertenece a otra organización y no puede anularse desde tu cuenta.',
    });
  }

  if (ticket.status === 'ingresado') {
    throw new ApiError(409, {
      error_code: 'ALREADY_USED',
      message: 'No se puede anular un pase que ya registró ingreso.',
      ticket_status: ticket.status,
      ticket_course_id: ticket.course_id,
      ticket_session_id: ticket.session_id,
      checked_in_at: ticket.checked_in_at ?? null,
    });
  }

  if (ticket.status === 'anulado') {
    throw new ApiError(409, {
      error_code: 'ALREADY_CANCELLED',
      message: 'Este pase ya se encuentra anulado.',
      ticket_status: ticket.status,
      ticket_course_id: ticket.course_id,
      ticket_session_id: ticket.session_id,
      checked_in_at: null,
    });
  }

  const updated = {
    ...ticket,
    status: 'anulado',
    cancelled_at: new Date().toISOString(),
    cancelled_by: session.operator_id || 'staff-organizador',
  };

  tickets[index] = updated;
  saveMockTickets(tickets);

  return { ...updated };
}

// =============================================================================
// 3. REPORTES (qp-course-summary)
// =============================================================================

/**
 * GET /courses/{course_id}/summary?session_id=... — Aforo y consolidado aislado.
 */
export async function getCourseSummary(courseId, sessionId = null) {
  const cleanCourse = String(courseId || '').trim();
  const cleanSession = sessionId ? String(sessionId).trim() : '';

  if (!CONFIG.USE_MOCK_API) {
    const query = cleanSession ? `?session_id=${encodeURIComponent(cleanSession)}` : '';
    return realRequest(`/courses/${encodeURIComponent(cleanCourse)}/summary${query}`, {
      method: 'GET',
      requiresAuth: true,
    });
  }

  const session = requireAuthSession();

  const courses = loadMockCourses();
  const course = courses.find(
    (c) => c.org_id === session.org_id && c.course_id === cleanCourse
  );

  if (!course) {
    throw new ApiError(404, {
      error_code: 'COURSE_NOT_FOUND',
      message: `El evento ${cleanCourse} no existe en tu organización (${session.org_id}).`,
    });
  }

  if (session.role !== 'organizador' && !cleanSession) {
    throw new ApiError(403, {
      error_code: 'FORBIDDEN_ROLE',
      message: 'El reporte consolidado con datos personales es exclusivo del rol Organizador.',
    });
  }

  const allTickets = loadMockTickets();
  const courseTickets = allTickets.filter(
    (t) => t.org_id === session.org_id && t.course_id === cleanCourse
  );
  const generatedAt = new Date().toISOString();

  if (cleanSession) {
    const sessionTickets = courseTickets
      .filter((t) => t.session_id === cleanSession)
      .map((t) => ({ ...t }));

    return {
      org_id: session.org_id,
      course_id: cleanCourse,
      course_name: course.course_name,
      session_id: cleanSession,
      mode: 'session_detail',
      generated_at: generatedAt,
      summary: buildSessionMetrics(cleanSession, sessionTickets),
      tickets: session.role === 'organizador' ? sessionTickets : [],
    };
  }

  const sessionsMap = new Map();
  for (const declaredSid of course.sessions || []) {
    sessionsMap.set(declaredSid, []);
  }
  for (const ticket of courseTickets) {
    if (!sessionsMap.has(ticket.session_id)) {
      sessionsMap.set(ticket.session_id, []);
    }
    sessionsMap.get(ticket.session_id).push(ticket);
  }

  const sortedSessionIds = Array.from(sessionsMap.keys()).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  );

  const bySession = sortedSessionIds.map((sid) =>
    buildSessionMetrics(sid, sessionsMap.get(sid))
  );

  let totalActiveEnrollments = 0;
  let totalCheckedIn = 0;
  let totalCancelled = 0;

  for (const metric of bySession) {
    totalActiveEnrollments += metric.total_active;
    totalCheckedIn += metric.checked_in;
    totalCancelled += metric.cancelled;
  }

  const statusPriority = { ingresado: 3, registrado: 2, anulado: 1 };
  const attendeesMap = new Map();

  for (const ticket of courseTickets) {
    const key = String(ticket.attendee_id).trim().toLowerCase();
    if (!attendeesMap.has(key)) {
      attendeesMap.set(key, {
        attendee_id: key,
        attendee_name: ticket.attendee_name,
        sessions_detail: {},
      });
    }
    const entry = attendeesMap.get(key);
    const prevStatus = entry.sessions_detail[ticket.session_id];
    if (!prevStatus || statusPriority[ticket.status] > statusPriority[prevStatus]) {
      entry.sessions_detail[ticket.session_id] = ticket.status;
    }
  }

  const byAttendee = Array.from(attendeesMap.values())
    .map((entry) => {
      let sessionsAttended = 0;
      let activeSessions = 0;

      for (const status of Object.values(entry.sessions_detail)) {
        if (status === 'ingresado') {
          sessionsAttended += 1;
          activeSessions += 1;
        } else if (status === 'registrado') {
          activeSessions += 1;
        }
      }

      return {
        attendee_id: entry.attendee_id,
        attendee_name: entry.attendee_name,
        sessions_attended: sessionsAttended,
        total_sessions: activeSessions,
        attendance_rate_pct: calculateAttendanceRate(sessionsAttended, activeSessions),
        sessions_detail: entry.sessions_detail,
      };
    })
    .sort((a, b) => a.attendee_name.localeCompare(b.attendee_name, 'es'));

  return {
    org_id: session.org_id,
    course_id: cleanCourse,
    course_name: course.course_name,
    mode: 'course_consolidated',
    generated_at: generatedAt,
    global_summary: {
      total_sessions: bySession.length,
      total_active_enrollments: totalActiveEnrollments,
      total_checked_in: totalCheckedIn,
      total_cancelled: totalCancelled,
      attendance_rate_pct: calculateAttendanceRate(totalCheckedIn, totalActiveEnrollments),
    },
    by_session: bySession,
    by_attendee: byAttendee,
  };
}
