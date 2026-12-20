# Reglas del Proyecto — QuickPass Access (Ziruma Cloud Consulting / Grupo 5)

## Fuente de verdad obligatoria
- Contrato API: `docs/openapi.yaml` (v2.0.0). Respeta literalmente rutas, métodos HTTP, nombres de campos JSON y `error_code`.
- Identidad visual: `frontend/css/tokens.css`. No reemplaces la paleta ni uses verdes/rojos para botones decorativos.
- Arquitectura objetivo: AWS Serverless Free Tier (CloudFront + OAC -> S3 privado, API Gateway REST + Cognito JWT, 5 Lambdas Python 3.12, DynamoDB `quickpass_tickets` + GSI `course-session-index`, CloudWatch). Sin AWS WAF ni Route 53.

## Stack y convenciones del Frontend
- Usa únicamente **HTML5 + Tailwind CSS (CDN) + JavaScript ES6 modular**. No inicialices proyectos React, Vite, Angular ni `npm` para esta fase.
- Solo 2 páginas principales: `frontend/index.html` (vista pública del pase) y `frontend/staff.html` (login + 3 pestañas: Escáner, Registrar, Reportes).
- En `api.js` mantén el interruptor `USE_MOCK_API = true` mientras no exista el backend desplegado. Todas las llamadas simuladas deben devolver exactamente la misma estructura JSON y errores (`400`, `401`, `404`, `409`, `429`) definidos en `docs/openapi.yaml`.
- Generación y lectura QR en cliente: `qrcodejs` (render + descarga PNG) y `html5-qrcode` (cámara con pausa de 2 s tras cada lectura + entrada manual de respaldo).
- Reportes en cliente a partir del mismo JSON de `GET /courses/{course_id}/summary`:
  - **Descargar Informe (PDF):** `jsPDF` + `jspdf-autotable`, usando Navy `#0B1F3A`, Primary `#1D4ED8` y logo si existe (si no carga la imagen, usa texto limpio `QuickPass Access`).
  - **Exportar Datos (CSV):** JavaScript nativo con prefijo UTF-8 BOM (`\uFEFF`), escape de comillas y saneamiento contra CSV Formula Injection (prefijar `'` si una celda inicia con `=`, `+`, `-`, `@`, tab o salto de línea).
- Zona horaria: almacenar y simular timestamps en **UTC ISO-8601**; formatear a hora local del navegador en pantalla, PDF y CSV.
- Ergonomía mobile-first: inputs con tamaño mínimo `16px` (`1rem`), controles interactivos de mínimo `44px` (`48px` en CTAs de puerta) y navegación inferior fija en móvil en `staff.html`.

## Modo de trabajo
- Antes de crear o editar varios archivos, presenta un plan corto de cambios para revisión.
- No agregues credenciales ni claves reales en el código.
- Al terminar cada hito, indica cómo probarlo paso a paso y qué archivos cambiaste.
