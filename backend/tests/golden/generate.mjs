/**
 * Genera summary.json ejecutando el getCourseSummary real de frontend/js/api.js.
 * Solo hace falta repetirlo si cambia esa función. Requiere Node 22 o superior, sin npm:
 *
 *   node backend/tests/golden/generate.mjs
 */
import { writeFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key),
};

const js = '../../../frontend/js';
const { getCourseSummary } = await import(`${js}/api.js`);
const { CONFIG } = await import(`${js}/config.js?v=2.8`);
if (!CONFIG.USE_MOCK_API) throw new Error('Se necesita USE_MOCK_API = true');

// Generador con semilla fija: el archivo sale igual en cada ejecución.
let seed = 20261228;
const random = (max) => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * max);
};
const pick = (list) => list[random(list.length)];

const ORG = 'ORG-NAILS-CO';
const COURSE = 'CURSO-PARIDAD';
const SESSIONS = ['S10', 'S2', 'S01', 'S1', 'A_1', 'A-1', 'VACIA'];
const NAMES = [
  'Ñandú Pérez', 'Nora Díaz', 'Nzinga Mora', 'Oscar Peña', 'Oscar Pena', 'Oscar Penz', 'álvaro ruiz',
  'Álvaro Ruiz', 'Alvaro Ruiz', 'ana', 'Ana', 'Ána', 'Ana María', 'Ana-María', 'Anabel', "O'Brien",
  'Obrien', 'Zoe', 'Muñoz, Luz', 'Munoz Luz', 'N\u0303ato', 'Dª Ana', '3M Colombia', 'Güiza', 'Guiza',
];

const tickets = [];
const start = Date.parse('2026-12-28T12:00:00.000Z');
const addTicket = (person, session, status) => {
  const n = tickets.length;
  tickets.push({
    ticket_id: `QP-${String(n).padStart(4, '0')}-0000`,
    org_id: ORG,
    course_id: COURSE,
    course_name: 'Curso de paridad',
    session_id: session,
    attendee_id: `persona${person}@ejemplo.com`,
    // Algunas personas cambian de nombre entre inscripciones: gana la más reciente.
    attendee_name: n % 11 === 0 ? pick(NAMES) : NAMES[person % NAMES.length],
    status,
    created_at: new Date(start - n * 1000).toISOString(),
    checked_in_at: status === 'ingresado' ? '2026-12-28T13:00:00.000Z' : null,
    operator_id: status === 'ingresado' ? 'nails-puerta-01' : null,
    cancelled_at: status === 'anulado' ? '2026-12-28T13:00:00.000Z' : null,
    cancelled_by: status === 'anulado' ? 'org-4f92a1b2' : null,
  });
};

for (let i = 0; i < 260; i += 1) {
  addTicket(random(40), pick([...SESSIONS.slice(0, 6), 'S99']), pick(['registrado', 'ingresado', 'ingresado', 'anulado']));
}
// 1 de 16: 6,25 % es un empate de redondeo (JavaScript 6,3; round() de Python 6,2).
for (let i = 0; i < 16; i += 1) addTicket(100 + i, 'EMPATE', i === 0 ? 'ingresado' : 'registrado');

const course = {
  org_id: ORG,
  course_id: COURSE,
  course_name: 'Curso de paridad',
  sessions: SESSIONS,
  status: 'activo',
  created_at: '2026-12-01T00:00:00.000Z',
};
const save = (key, value) => localStorage.setItem(CONFIG.STORAGE_KEYS[key], JSON.stringify(value));
save('COURSES', [course]);
save('TICKETS', tickets);
save('AUTH_SESSION', { token: 'demo', email: 'admin@nails.demo', org_id: ORG, role: 'organizador' });

const expected = { consolidated: await getCourseSummary(COURSE), sessions: {} };
for (const id of [...SESSIONS, 'S99', 'EMPATE', 'NO-EXISTE']) {
  expected.sessions[id] = await getCourseSummary(COURSE, id);
}
for (const report of [expected.consolidated, ...Object.values(expected.sessions)]) {
  delete report.generated_at;
  // De cada pase basta el código: el resto ya está en `tickets`.
  if (report.tickets) report.tickets = report.tickets.map((ticket) => ticket.ticket_id);
}
writeFileSync(
  new URL('./summary.json', import.meta.url),
  `${JSON.stringify({ course, tickets, expected })}\n`
);
