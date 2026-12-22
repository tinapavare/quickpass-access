/**
 * QuickPass Access — Cliente API REST Multi-Tenant (v2.1)
 * Implementa literalmente los 9 endpoints de docs/openapi.yaml (v2.1.0):
 *    POST   /orgs/register
 *    PATCH  /orgs/profile
 * 1. GET    /courses
 * 2. POST   /courses
 * 3. POST   /tickets
 * 4. GET    /tickets/{ticket_id}
 * 5. POST   /tickets/{ticket_id}/validate
 * 6. PATCH  /tickets/{ticket_id}/cancel
 * 7. GET    /courses/{course_id}/summary?session_id=...
 *
 * Aplica aislamiento estricto por org_id del JWT (RN-09, 403 FORBIDDEN_ORG)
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
} from './config.js?v=2.4';
import {
  loadMockCourses,
  saveMockCourses,
  loadMockTickets,
  saveMockTickets,
} from './mockData.js?v=2.4';

const COURSE_ID_REGEX = /^[A-Za-z0-9_-]{2,64}$/;
const SESSION_ID_REGEX = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * Error tipado alineado con ErrorResponse, ForbiddenErrorResponse y ConflictErrorResponse.
 */
export class ApiError extends Error {
  /**
   * @param {number} status - Código HTTP (400, 401, 403, 404, 409, 429, 500)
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

function generateTicketId(existingIds) {
  const chars = 'ABCDEF0123456789';
  const block = () => {
    let out = '';
    for (let i = 0; i < 4; i += 1) {
      out += chars[Math.floor(Math.random() * chars.length)];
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
 * Proyecta un Ticket al esquema PublicTicket (RN-03: sin correo, operator_id ni org_id interno).
 * @param {Object} ticket
 * @param {string | null} [courseName=null]
 * @returns {Object}
 */
function toPublicTicket(ticket, courseName = null) {
  return {
    ticket_id: ticket.ticket_id,
    course_id: ticket.course_id,
    course_name: courseName,
    session_id: ticket.session_id,
    attendee_name: ticket.attendee_name,
    status: ticket.status,
    created_at: ticket.created_at,
    checked_in_at: ticket.checked_in_at ?? null,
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
      message: 'Token JWT ausente, inválido o sin claim de organización. Inicia sesión nuevamente.',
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

async function realRequest(path, { method = 'GET', body = null, requiresAuth = true } = {}) {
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

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data || {
        error_code: response.status === 429 ? 'TOO_MANY_REQUESTS' : 'HTTP_ERROR',
        message: `La solicitud falló con código HTTP ${response.status}.`,
      }
    );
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

  const chars = 'ABCDEF0123456789';
  const suffix = () => {
    let out = '';
    for (let i = 0; i < 4; i += 1) {
      out += chars[Math.floor(Math.random() * chars.length)];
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
// 0. POST /orgs/register — Auto-registro de nueva organización / docente (SaaS)
// =============================================================================

/**
 * Registra una nueva organización o docente particular asignándole un org_id único
 * e inmutable generado por el servidor, con rol 'organizador'.
 * @param {{ org_name: string, organizer_name?: string, email: string, password: string }} payload
 * @returns {Promise<Object>}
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

  if (password.length < 6) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'La contraseña debe tener al menos 6 caracteres.',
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

  const newAccount = {
    key: `custom_${Date.now()}`,
    email,
    password,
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
 * Actualiza los datos descriptivos del perfil de la organización autenticada (solo Organizador).
 * El identificador org_id es inmutable por seguridad Multi-Tenant.
 * @param {{ org_name: string, organizer_name?: string, org_type?: string, contact_phone?: string }} payload
 * @returns {Promise<Object>}
 */
export async function updateOrganizationProfile(payload) {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/orgs/profile', {
      method: 'PATCH',
      body: payload,
      requiresAuth: true,
    });
  }

  const session = requireOrganizerRole();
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

// =============================================================================
// 1. GET /courses — Listar cursos de la organización autenticada (RN-09)
// =============================================================================

/**
 * Retorna exclusivamente los cursos donde PK == jwt.org_id.
 * @returns {Promise<{ org_id: string, courses: Array<Object> }>}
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

// =============================================================================
// 2. POST /courses — Crear curso dentro de la organización autenticada
// =============================================================================

/**
 * Crea un nuevo curso/evento bajo el org_id del JWT (solo rol Organizador).
 * @param {{ course_id: string, course_name: string, sessions?: string[] }} payload
 * @returns {Promise<Object>} Course (201)
 */
export async function createCourse(payload) {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/courses', { method: 'POST', body: payload, requiresAuth: true });
  }

  const session = requireOrganizerRole();

  const courseId = String(payload?.course_id || '').trim().toUpperCase();
  const courseName = String(payload?.course_name || '').trim();
  const rawSessions = Array.isArray(payload?.sessions) && payload.sessions.length > 0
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
      message: 'course_id debe tener entre 2 y 64 caracteres alfanuméricos, guiones o guiones bajos.',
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
  // Unicidad solo dentro de la MISMA organización (dos orgs distintas pueden tener el mismo course_id)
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
  };

  courses.unshift(newCourse);
  saveMockCourses(courses);

  return { ...newCourse, sessions: [...newCourse.sessions] };
}

// =============================================================================
// 3. POST /tickets — Registrar asistente (RF-01, RN-05, RN-06, RN-09)
// =============================================================================

/**
 * Registra un asistente estampando org_id = jwt.org_id (solo rol Organizador).
 * @param {{ course_id: string, session_id: string, attendee_id: string, attendee_name: string }} payload
 * @returns {Promise<Object>} Ticket (201)
 */
export async function registerTicket(payload) {
  if (!CONFIG.USE_MOCK_API) {
    return realRequest('/tickets', { method: 'POST', body: payload, requiresAuth: true });
  }

  const session = requireOrganizerRole();

  const courseId = String(payload?.course_id || '').trim();
  const sessionId = String(payload?.session_id || '').trim();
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
      message: 'course_id debe tener entre 2 y 64 caracteres alfanuméricos, guiones o guiones bajos.',
    });
  }

  if (!SESSION_ID_REGEX.test(sessionId)) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'session_id debe tener entre 1 y 32 caracteres alfanuméricos, guiones o guiones bajos.',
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

  // RN-09: Verificar que el curso pertenezca a la organización autenticada
  const courses = loadMockCourses();
  const courseIdx = courses.findIndex(
    (c) => c.org_id === session.org_id && c.course_id === courseId
  );

  if (courseIdx === -1) {
    throw new ApiError(404, {
      error_code: 'COURSE_NOT_FOUND',
      message: `El evento ${courseId} no existe en tu organización (${session.org_id}). Créalo primero en Mis eventos.`,
    });
  }

  // Si el organizador registra en una sesión nueva del curso, agregarla al catálogo del curso
  if (!courses[courseIdx].sessions.includes(sessionId)) {
    courses[courseIdx].sessions.push(sessionId);
    saveMockCourses(courses);
  }

  const tickets = loadMockTickets();

  // RN-06 + RN-09: Doble inscripción evaluada sobre (jwt.org_id, course_id, session_id)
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
  const newTicket = {
    ticket_id: generateTicketId(existingIds),
    org_id: session.org_id,
    course_id: courseId,
    session_id: sessionId,
    attendee_id: attendeeId,
    attendee_name: attendeeName,
    status: 'registrado',
    created_at: new Date().toISOString(),
    checked_in_at: null,
    operator_id: null,
  };

  tickets.unshift(newTicket);
  saveMockTickets(tickets);

  return { ...newTicket };
}

// =============================================================================
// 4. GET /tickets/{ticket_id} — Consulta pública de pase (RF-02, RN-03)
// =============================================================================

/**
 * Consulta un pase en modo público sin exponer correo, operator_id ni org_id (RN-03).
 * @param {string} ticketId
 * @returns {Promise<Object>} PublicTicket (200)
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

// =============================================================================
// 5. POST /tickets/{ticket_id}/validate — Validación atómica anti-IDOR (RN-09)
// =============================================================================

/**
 * Valida un pase verificando pertenencia a la organización del JWT (403 FORBIDDEN_ORG).
 * @param {string} ticketId
 * @param {{ course_id: string, session_id: string }} context
 * @returns {Promise<Object>} Ticket actualizado a 'ingresado' (200)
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

  if (!courseId || !sessionId) {
    throw new ApiError(400, {
      error_code: 'INVALID_PAYLOAD',
      message: 'Los campos course_id y session_id activos son obligatorios para validar.',
    });
  }

  const tickets = loadMockTickets();
  const normalizedId = cleanId.toUpperCase();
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
    status: 'ingresado',
    checked_in_at: new Date().toISOString(),
    operator_id: session.operator_id || 'staff-operador',
  };

  tickets[index] = updated;
  saveMockTickets(tickets);

  return { ...updated };
}

// =============================================================================
// 6. PATCH /tickets/{ticket_id}/cancel — Anular pase (solo Organizador + misma Org)
// =============================================================================

/**
 * Anula un pase en estado 'registrado' dentro de la organización del JWT.
 * @param {string} ticketId
 * @returns {Promise<Object>} Ticket actualizado a 'anulado' (200)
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
  const tickets = loadMockTickets();
  const normalizedId = cleanId.toUpperCase();
  const index = tickets.findIndex((t) => String(t.ticket_id).toUpperCase() === normalizedId);

  if (index === -1) {
    throw new ApiError(404, {
      error_code: 'TICKET_NOT_FOUND',
      message: `No se encontró un pase con el código ${cleanId}.`,
    });
  }

  const ticket = tickets[index];

  // RN-09: Bloqueo anti-IDOR entre organizaciones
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
    operator_id: session.operator_id || 'staff-organizador',
  };

  tickets[index] = updated;
  saveMockTickets(tickets);

  return { ...updated };
}

// =============================================================================
// 7. GET /courses/{course_id}/summary?session_id=... — Aforo y consolidado aislado
// =============================================================================

/**
 * Consulta métricas usando la clave compuesta lógica "<jwt.org_id>#<course_id>".
 * @param {string} courseId
 * @param {string|null} [sessionId=null]
 * @returns {Promise<Object>}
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

  // Verificar que el curso pertenezca a jwt.org_id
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

  // RBAC Habeas Data: Operador solo puede consultar métricas de aforo de sesión (sin consolidado ni PII)
  if (session.role !== 'organizador' && !cleanSession) {
    throw new ApiError(403, {
      error_code: 'FORBIDDEN_ROLE',
      message: 'El reporte consolidado con datos personales es exclusivo del rol Organizador.',
    });
  }

  // Simula Query sobre GSI con org_course_pk = `${session.org_id}#${cleanCourse}`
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
      // Operador en puerta recibe métricas de aforo en vivo pero sin listado de correos/PII
      tickets: session.role === 'organizador' ? sessionTickets : [],
    };
  }

  // Consolidado del curso (incluye todas las sesiones declaradas en el curso + sesiones con tickets)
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
