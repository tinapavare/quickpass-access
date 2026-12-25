/**
 * QuickPass Access — Datos de demostración Multi-Tenant (v2.1)
 * Simula las 2 tablas DynamoDB del modelo Pool:
 * 1. quickpass_courses (PK = org_id, SK = course_id)
 * 2. quickpass_tickets (PK = ticket_id, GSI org_course_pk = "<org_id>#<course_id>")
 *
 * Todas las marcas de tiempo se almacenan en UTC ISO-8601 (RN-08).
 */

import { CONFIG, resetActiveContexts } from './config.js?v=2.8';

const INITIAL_COURSES_SEED = [
  // =========================================================================
  // Tenant 1: ORG-NAILS-CO (Academia Nails Studio)
  // =========================================================================
  {
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    course_name: 'Taller Intensivo de Manicura Rusa',
    sessions: ['S01', 'S02', 'S03'],
    status: 'activo',
    created_at: '2026-12-15T12:00:00Z',
  },
  {
    org_id: 'ORG-NAILS-CO',
    course_id: 'TALLER-NAILART-ENE',
    course_name: 'Masterclass Nail Art Profesional',
    sessions: ['S01', 'S02'],
    status: 'activo',
    created_at: '2026-12-16T15:30:00Z',
  },

  // =========================================================================
  // Tenant 2: ORG-ZIRUMA (Ziruma Tech Events) — 100% aislado de ORG-NAILS-CO
  // =========================================================================
  {
    org_id: 'ORG-ZIRUMA',
    course_id: 'CHARLA-AWS-01',
    course_name: 'Arquitectura Serverless Multi-Tenant en AWS',
    sessions: ['S01'],
    status: 'activo',
    created_at: '2026-12-16T10:00:00Z',
  },
  {
    org_id: 'ORG-ZIRUMA',
    course_id: 'BOOTCAMP-PYTHON-01',
    course_name: 'Bootcamp Python Cloud & Automatización',
    sessions: ['S01', 'S02'],
    status: 'activo',
    created_at: '2026-12-17T09:00:00Z',
  },
];

const INITIAL_TICKETS_SEED = [
  // =========================================================================
  // ORG-NAILS-CO :: CURSO-MANICURA-DIC — S01 (7 registros)
  // =========================================================================
  {
    ticket_id: 'QP-9F4A-8C12',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S01',
    attendee_id: 'laura.martinez@ejemplo.com',
    attendee_name: 'Laura Martínez',
    status: 'registrado',
    created_at: '2026-12-18T14:00:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-4B7E-2D91',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S01',
    attendee_id: 'camila.herrera@ejemplo.com',
    attendee_name: 'Camila Herrera',
    status: 'registrado',
    created_at: '2026-12-18T14:15:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-1A3C-7E05',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S01',
    attendee_id: 'sofia.ramirez@ejemplo.com',
    attendee_name: 'Sofía Ramírez',
    status: 'ingresado',
    created_at: '2026-12-18T13:20:00Z',
    checked_in_at: '2026-12-19T14:02:18Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-2C5D-9F14',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S01',
    attendee_id: 'valentina.gomez@ejemplo.com',
    attendee_name: 'Valentina Gómez',
    status: 'ingresado',
    created_at: '2026-12-18T13:35:00Z',
    checked_in_at: '2026-12-19T14:05:44Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-3E6F-1A28',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S01',
    attendee_id: 'daniela.torres@ejemplo.com',
    attendee_name: 'Daniela Torres',
    status: 'ingresado',
    created_at: '2026-12-18T13:50:00Z',
    checked_in_at: '2026-12-19T14:09:11Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-5A8B-3C40',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S01',
    attendee_id: 'mariana.castro@ejemplo.com',
    attendee_name: 'Mariana Castro',
    status: 'ingresado',
    created_at: '2026-12-18T14:30:00Z',
    checked_in_at: '2026-12-19T14:12:03Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-6D9E-4B52',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S01',
    attendee_id: 'paula.morales@ejemplo.com',
    attendee_name: 'Paula Morales',
    status: 'anulado',
    created_at: '2026-12-18T15:00:00Z',
    checked_in_at: null,
    operator_id: null,
    cancelled_at: '2026-12-18T16:15:00Z',
    cancelled_by: 'nails-org-01',
  },

  // =========================================================================
  // ORG-NAILS-CO :: CURSO-MANICURA-DIC — S02 (7 registros)
  // =========================================================================
  {
    ticket_id: 'QP-7F1A-5D63',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S02',
    attendee_id: 'laura.martinez@ejemplo.com',
    attendee_name: 'Laura Martínez',
    status: 'ingresado',
    created_at: '2026-12-18T14:01:00Z',
    checked_in_at: '2026-12-20T14:01:30Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-8B2C-6E74',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S02',
    attendee_id: 'sofia.ramirez@ejemplo.com',
    attendee_name: 'Sofía Ramírez',
    status: 'ingresado',
    created_at: '2026-12-18T13:21:00Z',
    checked_in_at: '2026-12-20T14:03:55Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-9C3D-7F85',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S02',
    attendee_id: 'valentina.gomez@ejemplo.com',
    attendee_name: 'Valentina Gómez',
    status: 'ingresado',
    created_at: '2026-12-18T13:36:00Z',
    checked_in_at: '2026-12-20T14:06:20Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-0D4E-8A96',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S02',
    attendee_id: 'daniela.torres@ejemplo.com',
    attendee_name: 'Daniela Torres',
    status: 'ingresado',
    created_at: '2026-12-18T13:51:00Z',
    checked_in_at: '2026-12-20T14:11:42Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-1E5F-9B07',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S02',
    attendee_id: 'camila.herrera@ejemplo.com',
    attendee_name: 'Camila Herrera',
    status: 'registrado',
    created_at: '2026-12-18T14:16:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-2F6A-0C18',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S02',
    attendee_id: 'natalia.vargas@ejemplo.com',
    attendee_name: 'Natalia Vargas',
    status: 'registrado',
    created_at: '2026-12-18T16:10:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-3A7B-1D29',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S02',
    attendee_id: 'mariana.castro@ejemplo.com',
    attendee_name: 'Mariana Castro',
    status: 'anulado',
    created_at: '2026-12-18T14:31:00Z',
    checked_in_at: null,
    operator_id: null,
    cancelled_at: '2026-12-19T11:20:00Z',
    cancelled_by: 'nails-org-01',
  },

  // =========================================================================
  // ORG-NAILS-CO :: CURSO-MANICURA-DIC — S03 (6 registros)
  // =========================================================================
  {
    ticket_id: 'QP-4C8D-2E30',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S03',
    attendee_id: 'laura.martinez@ejemplo.com',
    attendee_name: 'Laura Martínez',
    status: 'ingresado',
    created_at: '2026-12-18T14:02:00Z',
    checked_in_at: '2026-12-21T14:00:48Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-5D9E-3F41',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S03',
    attendee_id: 'sofia.ramirez@ejemplo.com',
    attendee_name: 'Sofía Ramírez',
    status: 'ingresado',
    created_at: '2026-12-18T13:22:00Z',
    checked_in_at: '2026-12-21T14:04:19Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-6E0F-4A52',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S03',
    attendee_id: 'valentina.gomez@ejemplo.com',
    attendee_name: 'Valentina Gómez',
    status: 'ingresado',
    created_at: '2026-12-18T13:37:00Z',
    checked_in_at: '2026-12-21T14:07:33Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-7F1B-5B63',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S03',
    attendee_id: 'daniela.torres@ejemplo.com',
    attendee_name: 'Daniela Torres',
    status: 'registrado',
    created_at: '2026-12-18T13:52:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-8A2C-6C74',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S03',
    attendee_id: 'isabela.rojas@ejemplo.com',
    attendee_name: 'Isabela Rojas',
    status: 'registrado',
    created_at: '2026-12-19T09:30:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-9B3D-7D85',
    org_id: 'ORG-NAILS-CO',
    course_id: 'CURSO-MANICURA-DIC',
    session_id: 'S03',
    attendee_id: 'natalia.vargas@ejemplo.com',
    attendee_name: 'Natalia Vargas',
    status: 'anulado',
    created_at: '2026-12-18T16:11:00Z',
    checked_in_at: null,
    operator_id: null,
    cancelled_at: '2026-12-19T12:00:00Z',
    cancelled_by: 'nails-org-01',
  },

  // =========================================================================
  // ORG-NAILS-CO :: TALLER-NAILART-ENE — S01 (3 registros)
  // =========================================================================
  {
    ticket_id: 'QP-NA11-2201',
    org_id: 'ORG-NAILS-CO',
    course_id: 'TALLER-NAILART-ENE',
    session_id: 'S01',
    attendee_id: 'lucia.fernandez@ejemplo.com',
    attendee_name: 'Lucía Fernández',
    status: 'registrado',
    created_at: '2026-12-19T11:00:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-NA11-2202',
    org_id: 'ORG-NAILS-CO',
    course_id: 'TALLER-NAILART-ENE',
    session_id: 'S01',
    attendee_id: 'gabriela.ortiz@ejemplo.com',
    attendee_name: 'Gabriela Ortiz',
    status: 'ingresado',
    created_at: '2026-12-19T11:05:00Z',
    checked_in_at: '2026-12-20T09:10:00Z',
    operator_id: 'nails-puerta-01',
  },
  {
    ticket_id: 'QP-NA11-2203',
    org_id: 'ORG-NAILS-CO',
    course_id: 'TALLER-NAILART-ENE',
    session_id: 'S02',
    attendee_id: 'lucia.fernandez@ejemplo.com',
    attendee_name: 'Lucía Fernández',
    status: 'registrado',
    created_at: '2026-12-19T11:06:00Z',
    checked_in_at: null,
    operator_id: null,
  },

  // =========================================================================
  // ORG-ZIRUMA :: CHARLA-AWS-01 — S01 (4 registros de otra organización)
  // =========================================================================
  {
    ticket_id: 'QP-A1B2-C3D4',
    org_id: 'ORG-ZIRUMA',
    course_id: 'CHARLA-AWS-01',
    session_id: 'S01',
    attendee_id: 'andres.silva@ejemplo.com',
    attendee_name: 'Andrés Silva',
    status: 'registrado',
    created_at: '2026-12-17T18:00:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-E5F6-7890',
    org_id: 'ORG-ZIRUMA',
    course_id: 'CHARLA-AWS-01',
    session_id: 'S01',
    attendee_id: 'julian.mendoza@ejemplo.com',
    attendee_name: 'Julián Mendoza',
    status: 'ingresado',
    created_at: '2026-12-17T18:10:00Z',
    checked_in_at: '2026-12-19T23:02:15Z',
    operator_id: 'ziruma-org-01',
  },
  {
    ticket_id: 'QP-B3C4-D5E6',
    org_id: 'ORG-ZIRUMA',
    course_id: 'CHARLA-AWS-01',
    session_id: 'S01',
    attendee_id: 'carolina.duarte@ejemplo.com',
    attendee_name: 'Carolina Duarte',
    status: 'ingresado',
    created_at: '2026-12-17T18:25:00Z',
    checked_in_at: '2026-12-19T23:05:40Z',
    operator_id: 'ziruma-org-01',
  },
  {
    ticket_id: 'QP-F7A8-9012',
    org_id: 'ORG-ZIRUMA',
    course_id: 'CHARLA-AWS-01',
    session_id: 'S01',
    attendee_id: 'diego.pena@ejemplo.com',
    attendee_name: 'Diego Peña',
    status: 'anulado',
    created_at: '2026-12-17T19:00:00Z',
    checked_in_at: null,
    operator_id: null,
    cancelled_at: '2026-12-18T08:30:00Z',
    cancelled_by: 'ziruma-org-01',
  },

  // =========================================================================
  // ORG-ZIRUMA :: BOOTCAMP-PYTHON-01 — S01 (3 registros)
  // =========================================================================
  {
    ticket_id: 'QP-ZR90-1101',
    org_id: 'ORG-ZIRUMA',
    course_id: 'BOOTCAMP-PYTHON-01',
    session_id: 'S01',
    attendee_id: 'mateo.rios@ejemplo.com',
    attendee_name: 'Mateo Ríos',
    status: 'ingresado',
    created_at: '2026-12-18T10:00:00Z',
    checked_in_at: '2026-12-19T13:02:00Z',
    operator_id: 'ziruma-org-01',
  },
  {
    ticket_id: 'QP-ZR90-1102',
    org_id: 'ORG-ZIRUMA',
    course_id: 'BOOTCAMP-PYTHON-01',
    session_id: 'S01',
    attendee_id: 'elena.suarez@ejemplo.com',
    attendee_name: 'Elena Suárez',
    status: 'registrado',
    created_at: '2026-12-18T10:15:00Z',
    checked_in_at: null,
    operator_id: null,
  },
  {
    ticket_id: 'QP-ZR90-1103',
    org_id: 'ORG-ZIRUMA',
    course_id: 'BOOTCAMP-PYTHON-01',
    session_id: 'S02',
    attendee_id: 'mateo.rios@ejemplo.com',
    attendee_name: 'Mateo Ríos',
    status: 'registrado',
    created_at: '2026-12-18T10:16:00Z',
    checked_in_at: null,
    operator_id: null,
  },
];

function cloneCoursesSeed() {
  return INITIAL_COURSES_SEED.map((c) => ({ ...c, sessions: [...c.sessions] }));
}

function cloneTicketsSeed() {
  return INITIAL_TICKETS_SEED.map((t) => ({ ...t }));
}

/**
 * Carga el catálogo de cursos (quickpass_courses) desde localStorage.
 * @returns {Array<Object>}
 */
export function loadMockCourses() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.COURSES);
    if (!raw) {
      const seed = cloneCoursesSeed();
      saveMockCourses(seed);
      return seed;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Restaurar seed si hay JSON corrupto
  }
  const seed = cloneCoursesSeed();
  saveMockCourses(seed);
  return seed;
}

/**
 * Persiste el catálogo de cursos en localStorage.
 * @param {Array<Object>} courses
 */
export function saveMockCourses(courses) {
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.COURSES, JSON.stringify(courses));
  } catch {
    // Ignorar errores de cuota
  }
}

/**
 * Carga los pases (quickpass_tickets) desde localStorage.
 * @returns {Array<Object>}
 */
export function loadMockTickets() {
  try {
    const raw = localStorage.getItem(CONFIG.STORAGE_KEYS.TICKETS);
    if (!raw) {
      const seed = cloneTicketsSeed();
      saveMockTickets(seed);
      return seed;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Restaurar seed si el contenido está dañado
  }
  const seed = cloneTicketsSeed();
  saveMockTickets(seed);
  return seed;
}

/**
 * Persiste el arreglo completo de pases en localStorage.
 * @param {Array<Object>} tickets
 */
export function saveMockTickets(tickets) {
  try {
    localStorage.setItem(CONFIG.STORAGE_KEYS.TICKETS, JSON.stringify(tickets));
  } catch {
    // Ignorar errores de cuota
  }
}

/**
 * Restaura los datos de demostración Multi-Tenant originales (cursos + pases + contextos).
 * @returns {{ courses: Array<Object>, tickets: Array<Object> }}
 */
export function resetDemoData() {
  const courses = cloneCoursesSeed();
  const tickets = cloneTicketsSeed();
  saveMockCourses(courses);
  saveMockTickets(tickets);
  resetActiveContexts();
  return { courses, tickets };
}
