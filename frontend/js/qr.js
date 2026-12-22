/**
 * QuickPass Access — Módulo QR reutilizable y controlador de cámara (Iteración 2)
 * - Generación QR en cliente con qrcodejs (fondo #FFFFFF + quiet zone >= 16px)
 * - Descarga PNG con quiet zone blanca preservada
 * - Lectura de cámara trasera con html5-qrcode + cooldown automático de 2 s
 * - Tonos diferenciados con Web Audio API
 */

let sharedAudioCtx = null;

/**
 * Obtiene o crea el AudioContext del navegador de forma segura.
 * @returns {AudioContext | null}
 */
function getAudioContext() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Activa el audio dentro de un gesto del usuario. iOS silencia los tonos
 * si el AudioContext se crea por primera vez al leer un QR.
 */
export function unlockAudio() {
  getAudioContext();
}

/**
 * Vibra si el dispositivo lo permite (Android). En iOS no hace nada.
 * @param {number | number[]} pattern
 */
export function vibrate(pattern) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // La vibración es solo un refuerzo
  }
}

/**
 * Emite un tono agudo corto para acceso permitido (200 OK).
 */
export function playSuccessTone() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(1174.66, now + 0.06);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  } catch {
    // Ignorar si el navegador bloquea audio sin gesto previo
  }
}

/**
 * Emite un tono grave doble para rechazo o error (409 / 404).
 */
export function playErrorTone() {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const pulses = [0, 0.16];

    for (const offset of pulses) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now + offset);
      osc.frequency.exponentialRampToValueAtTime(180, now + offset + 0.11);

      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.22, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.12);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.13);
    }
  } catch {
    // Ignorar si el navegador bloquea audio
  }
}

/**
 * Dibuja un código QR con qrcodejs sobre fondo blanco puro (#FFFFFF)
 * garantizando una quiet zone mínima de 16 px.
 *
 * @param {HTMLElement} containerEl - Contenedor destino del QR
 * @param {string} text - Texto o código a codificar (ej. ticket_id o URL)
 * @param {number} [size=220] - Tamaño en píxeles del QR interno
 * @returns {boolean} true si se renderizó correctamente
 */
export function renderQr(containerEl, text, size = 220) {
  if (!containerEl) return false;
  const payload = String(text || '').trim();
  if (!payload) return false;

  containerEl.innerHTML = '';
  containerEl.style.backgroundColor = '#FFFFFF';
  containerEl.style.padding = '16px';
  containerEl.style.display = 'inline-flex';
  containerEl.style.alignItems = 'center';
  containerEl.style.justifyContent = 'center';
  containerEl.style.borderRadius = '12px';

  if (typeof window.QRCode !== 'function') {
    const fallback = document.createElement('p');
    fallback.className = 'text-xs text-qp-danger-text text-center max-w-[200px]';
    fallback.textContent = 'No se pudo cargar la librería QR. Verifica tu conexión.';
    containerEl.appendChild(fallback);
    return false;
  }

  const inner = document.createElement('div');
  inner.setAttribute('data-qr-inner', 'true');
  containerEl.appendChild(inner);

  // eslint-disable-next-line no-new
  new window.QRCode(inner, {
    text: payload,
    width: size,
    height: size,
    colorDark: '#000000',
    colorLight: '#FFFFFF',
    correctLevel: window.QRCode.CorrectLevel
      ? window.QRCode.CorrectLevel.M
      : 0,
  });

  // Asegurar estilo limpio sobre canvas/img generados por qrcodejs
  const img = inner.querySelector('img');
  if (img) {
    img.alt = `Código QR ${payload}`;
    img.style.display = 'block';
  }
  const canvas = inner.querySelector('canvas');
  if (canvas) {
    canvas.style.display = 'block';
  }

  return true;
}

/**
 * Descarga el QR contenido en containerEl como imagen PNG con quiet zone blanca (16 px).
 *
 * @param {HTMLElement} containerEl - Contenedor previamente renderizado con renderQr()
 * @param {string} [filename='quickpass-qr.png'] - Nombre del archivo de descarga
 * @returns {boolean} true si se inició la descarga
 */
export function downloadQrPng(containerEl, filename = 'quickpass-qr.png') {
  if (!containerEl) return false;

  const safeName = String(filename || 'quickpass-qr.png')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '_');
  const finalName = safeName.toLowerCase().endsWith('.png')
    ? safeName
    : `${safeName}.png`;

  const sourceCanvas = containerEl.querySelector('canvas');
  const sourceImg = containerEl.querySelector('img');
  const quietZone = 16;

  const triggerDownload = (dataUrl) => {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = finalName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  if (sourceCanvas) {
    const out = document.createElement('canvas');
    out.width = sourceCanvas.width + quietZone * 2;
    out.height = sourceCanvas.height + quietZone * 2;
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(sourceCanvas, quietZone, quietZone);
      triggerDownload(out.toDataURL('image/png'));
      return true;
    }
    triggerDownload(sourceCanvas.toDataURL('image/png'));
    return true;
  }

  if (sourceImg && sourceImg.src) {
    const width = sourceImg.naturalWidth || sourceImg.width || 220;
    const height = sourceImg.naturalHeight || sourceImg.height || 220;
    const out = document.createElement('canvas');
    out.width = width + quietZone * 2;
    out.height = height + quietZone * 2;
    const ctx = out.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(sourceImg, quietZone, quietZone, width, height);
      triggerDownload(out.toDataURL('image/png'));
      return true;
    }
    triggerDownload(sourceImg.src);
    return true;
  }

  return false;
}

/**
 * Traduce errores técnicos de cámara/permisos a mensajes claros en español.
 * @param {unknown} err
 * @returns {string}
 */
function mapCameraErrorMessage(err) {
  const name = err?.name || '';
  const msg = String(err?.message || err || '');

  if (name === 'NotAllowedError' || /permission|denied|notallowed/i.test(msg)) {
    return 'Permiso de cámara denegado. Habilita el acceso a la cámara en tu navegador o usa la entrada manual.';
  }
  if (name === 'NotFoundError' || /no camera|notfound|requested device not found/i.test(msg)) {
    return 'No se detectó ninguna cámara disponible en este dispositivo. Usa la entrada manual de respaldo.';
  }
  if (name === 'NotReadableError' || /in use|notreadable/i.test(msg)) {
    return 'La cámara está siendo utilizada por otra aplicación. Ciérrala e intenta nuevamente.';
  }
  if (/secure|https/i.test(msg)) {
    return 'El acceso a la cámara requiere HTTPS (o localhost). Usa la entrada manual mientras tanto.';
  }
  return 'No fue posible iniciar la cámara QR. Puedes validar ingresando el código manualmente.';
}

/**
 * Crea un controlador reutilizable de cámara trasera con html5-qrcode.
 * - Pausa de `cooldownMs` entre lecturas de códigos distintos.
 * - Ignora el mismo código mientras siga frente a la cámara (hasta `sameCodeGapMs` sin verlo),
 *   para que un ingreso correcto no se convierta en "Pase ya ingresado".
 *
 * @param {{
 *   elementId: string,
 *   onScan: (decodedText: string) => void | Promise<void>,
 *   onStatusChange?: (state: { status: 'idle' | 'starting' | 'scanning' | 'cooldown' | 'error', message?: string }) => void,
 *   cooldownMs?: number,
 *   sameCodeGapMs?: number
 * }} options
 */
export function createQrScannerController({
  elementId,
  onScan,
  onStatusChange = () => {},
  cooldownMs = 2000,
  sameCodeGapMs = 3000,
}) {
  let html5QrCode = null;
  let running = false;
  let starting = false;
  let stopRequested = false;
  let cooldownUntil = 0;
  let cooldownTimer = null;
  let lastCode = '';
  let lastSeenAt = 0;
  let wakeLock = null;
  let torchOn = false;

  const notify = (status, message = '') => {
    try {
      onStatusChange({ status, message });
    } catch {
      // Evitar propagar errores de UI
    }
  };

  const SCANNING_MESSAGE = 'Cámara activa. Apunta al código QR del asistente.';

  async function acquireWakeLock() {
    try {
      wakeLock = (await navigator.wakeLock?.request('screen')) || null;
    } catch {
      wakeLock = null;
    }
  }

  function releaseWakeLock() {
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
  }

  function handleDecoded(decodedText) {
    if (!running) return;
    const code = String(decodedText || '').trim();
    const now = Date.now();
    if (!code) return;

    if (code === lastCode && now - lastSeenAt < sameCodeGapMs) {
      lastSeenAt = now;
      return;
    }
    if (now < cooldownUntil) return;

    lastCode = code;
    lastSeenAt = now;
    cooldownUntil = now + cooldownMs;
    notify('cooldown', 'Lectura recibida. Prepara el siguiente pase.');

    clearTimeout(cooldownTimer);
    cooldownTimer = setTimeout(() => {
      if (running) notify('scanning', SCANNING_MESSAGE);
    }, cooldownMs);

    Promise.resolve(onScan(code)).catch(() => {});
  }

  async function shutdown() {
    try {
      await html5QrCode.stop();
      html5QrCode.clear();
    } catch {
      // La sesión de cámara ya estaba cerrada
    }
    running = false;
    torchOn = false;
    lastCode = '';
    releaseWakeLock();
  }

  async function start() {
    if (running || starting) return true;

    const isLocalhost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';

    if (!window.isSecureContext && !isLocalhost) {
      notify(
        'error',
        'La cámara requiere conexión segura HTTPS (o localhost). Usa el campo manual para validar pases.'
      );
      return false;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      notify(
        'error',
        'Este navegador no permite usar la cámara. Usa la entrada manual de código.'
      );
      return false;
    }

    if (typeof window.Html5Qrcode !== 'function') {
      notify(
        'error',
        'No se pudo cargar el lector QR. Verifica tu conexión o usa la entrada manual.'
      );
      return false;
    }

    starting = true;
    stopRequested = false;
    notify('starting', 'Iniciando cámara trasera…');

    try {
      if (!html5QrCode) {
        const qrFormat = window.Html5QrcodeSupportedFormats?.QR_CODE;
        html5QrCode = new window.Html5Qrcode(elementId, {
          verbose: false,
          ...(qrFormat === undefined ? {} : { formatsToSupport: [qrFormat] }),
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        });
      }

      const config = {
        fps: 12,
        qrbox: (width, height) => {
          const side = Math.max(120, Math.floor(Math.min(width, height) * 0.72));
          return { width: side, height: side };
        },
        aspectRatio: 1.0,
      };

      try {
        await html5QrCode.start({ facingMode: 'environment' }, config, handleDecoded, () => {});
      } catch (envErr) {
        // Portátiles sin cámara trasera: usar la primera disponible
        const cameras = await window.Html5Qrcode.getCameras();
        if (!cameras || cameras.length === 0) throw envErr;
        await html5QrCode.start(cameras[0].id, config, handleDecoded, () => {});
      }

      // El usuario salió de la pestaña mientras la cámara todavía iniciaba
      if (stopRequested) {
        await shutdown();
        notify('idle', 'Cámara detenida.');
        return false;
      }

      running = true;
      acquireWakeLock();
      notify('scanning', SCANNING_MESSAGE);
      return true;
    } catch (err) {
      running = false;
      notify('error', mapCameraErrorMessage(err));
      return false;
    } finally {
      starting = false;
    }
  }

  async function stop() {
    clearTimeout(cooldownTimer);
    cooldownUntil = 0;

    if (starting) {
      stopRequested = true;
      return;
    }
    if (!running) return;

    running = false;
    await shutdown();
    notify('idle', 'Cámara detenida.');
  }

  function supportsTorch() {
    try {
      return running && html5QrCode.getRunningTrackCapabilities().torch === true;
    } catch {
      return false;
    }
  }

  async function toggleTorch() {
    if (!supportsTorch()) return false;
    try {
      await html5QrCode.applyVideoConstraints({ advanced: [{ torch: !torchOn }] });
      torchOn = !torchOn;
    } catch {
      // Algunos equipos anuncian linterna pero no permiten activarla
    }
    return torchOn;
  }

  return {
    start,
    stop,
    supportsTorch,
    toggleTorch,
    isRunning: () => running,
    isActive: () => running || starting,
  };
}

/**
 * Formatea una marca de tiempo UTC ISO-8601 a hora local legible del navegador (RN-08).
 * @param {string | null | undefined} isoString
 * @returns {string}
 */
export function formatLocalDateTime(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

/**
 * Formatea una marca de tiempo UTC ISO-8601 a hora local corta (ej. 09:04 a. m.).
 * @param {string | null | undefined} isoString
 * @returns {string}
 */
export function formatLocalTime(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return new Intl.DateTimeFormat('es-CO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}
