/**
 * QuickPass Access — Utilitario ligero de envío directo a costo $0
 * Genera enlaces públicos absolutos, mensajes prellenados para WhatsApp (wa.me)
 * y correos electrónicos (mailto:) sin consumo de backend ni servicios pagos.
 */

/**
 * Construye la URL absoluta hacia index.html?ticket=<ticket_id> usando window.location.href.
 * @param {string} ticketId
 * @returns {string}
 */
export function buildPublicPassUrl(ticketId) {
  const cleanId = String(ticketId || '').trim();
  const relative = `index.html?ticket=${encodeURIComponent(cleanId)}`;
  try {
    if (typeof window !== 'undefined' && window.location && window.location.href) {
      return new URL(relative, window.location.href).href;
    }
  } catch {
    // Fallback relativo si window.location no es una URL estándar
  }
  return relative;
}

/**
 * Construye el enlace de WhatsApp (https://wa.me/?text=...) con mensaje claro en español.
 * @param {{ ticket_id: string, course_id?: string, session_id?: string, attendee_name?: string }} ticket
 * @returns {string}
 */
export function buildWhatsAppShareUrl(ticket) {
  const ticketId = String(ticket?.ticket_id || '').trim();
  const attendeeName = String(ticket?.attendee_name || '').trim();
  const courseId = String(ticket?.course_id || '').trim();
  const sessionId = String(ticket?.session_id || '').trim();
  const passUrl = buildPublicPassUrl(ticketId);

  const greeting = attendeeName ? `Hola ${attendeeName},` : 'Hola,';
  const lines = [
    greeting,
    '',
    'Aquí tienes tu pase digital de QuickPass Access:',
  ];

  if (courseId) lines.push(`• Curso / Evento: ${courseId}`);
  if (sessionId) lines.push(`• Sesión: ${sessionId}`);
  if (ticketId) lines.push(`• Código de pase: ${ticketId}`);

  lines.push(
    '',
    `Abre tu código QR aquí: ${passUrl}`,
    '',
    'Preséntalo en la entrada desde tu celular para agilizar tu ingreso.'
  );

  return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * Construye el enlace mailto: con asunto y cuerpo codificados.
 * Si attendee_id contiene '@', se coloca automáticamente como destinatario;
 * si es un número de documento (sin '@'), se deja el destinatario vacío.
 * @param {{ ticket_id: string, course_id?: string, session_id?: string, attendee_name?: string, attendee_id?: string }} ticket
 * @returns {string}
 */
export function buildEmailShareUrl(ticket) {
  const ticketId = String(ticket?.ticket_id || '').trim();
  const attendeeName = String(ticket?.attendee_name || '').trim();
  const attendeeId = String(ticket?.attendee_id || '').trim();
  const courseId = String(ticket?.course_id || '').trim();
  const sessionId = String(ticket?.session_id || '').trim();
  const passUrl = buildPublicPassUrl(ticketId);

  const isEmail = /^[^\s@?&]+@[^\s@?&]+\.[^\s@?&]+$/.test(attendeeId);
  const recipient = isEmail ? encodeURIComponent(attendeeId).replace('%40', '@') : '';
  const subjectParts = ['Tu pase digital QuickPass Access'];
  if (courseId) subjectParts.push(courseId);
  if (sessionId) subjectParts.push(`(${sessionId})`);
  const subject = subjectParts.join(' — ');

  const greeting = attendeeName ? `Hola ${attendeeName},` : 'Hola,';
  const bodyLines = [
    greeting,
    '',
    'Te compartimos tu pase digital de acceso para presentar en puerta:',
  ];

  if (courseId) bodyLines.push(`- Curso / Evento: ${courseId}`);
  if (sessionId) bodyLines.push(`- Sesión: ${sessionId}`);
  if (ticketId) bodyLines.push(`- Código de pase: ${ticketId}`);

  bodyLines.push(
    '',
    `Consulta y descarga tu código QR en este enlace:`,
    passUrl,
    '',
    'QuickPass Access · Powered by Ziruma Cloud Consulting'
  );

  return `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyLines.join('\n'))}`;
}

/**
 * Copia texto al portapapeles con fallback compatible.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Continuar al fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}
