# Reglas del Proyecto — QuickPass Access (Ziruma Cloud Consulting / Grupo 5)

## Fuente de verdad obligatoria
- Contrato API: `docs/openapi.yaml` (v2.1.0 — Arquitectura SaaS Multi-Tenant Pool Model). Respeta literalmente rutas, métodos HTTP, nombres de campos JSON y `error_code`.
- Identidad visual: `frontend/css/tokens.css`. No reemplaces la paleta ni uses verdes/rojos para botones decorativos.
- Arquitectura objetivo: AWS Serverless Free Tier Multi-Tenant (CloudFront + OAC -> S3 privado, API Gateway REST + Cognito ID Token JWT con `custom:org_id` inmutable y grupos `Organizador` / `Operador`, 6 Lambdas Python 3.12, 2 tablas DynamoDB On-Demand: `quickpass_courses` (`PK=org_id, SK=course_id`) y `quickpass_tickets` (`PK=ticket_id`, GSI `org-course-session-index` con `PK=org_course_pk` `<org_id>#<course_id>` y `SK=session_id`), CloudWatch). Sin AWS WAF ni Route 53.

## Aislamiento Multi-Tenant, Onboarding y RBAC
- Auto-registro y perfil de organizaciones (`POST /orgs/register` y `PATCH /orgs/profile`): permite que un docente particular, academia u organizador cree su cuenta desde `staff.html?mode=signup` y edite los datos descriptivos de su perfil (nombre de la entidad, responsable, tipo de actividad y teléfono), manteniendo `org_id` inmutable (`ORG-XXXX-XXXX`) generado en servidor bajo el grupo `Organizador` en Cognito.
- El frontend nunca envía `org_id` como parámetro de confianza; el backend extrae `org_id` exclusivamente del claim firmado `custom:org_id` del ID Token de Cognito (`write_attributes` bloqueado en el App Client para impedir escalación horizontal).
- Ninguna organización puede listar, registrar, validar, anular ni exportar cursos o pases de otra organización (`403 FORBIDDEN_ORG` / aislamiento por clave compuesta `<org_id>#<course_id>`).
- Roles por grupo de Cognito (`cognito:groups`):
  - `Organizador`: acceso completo a **Mis eventos** (`GET/POST /courses`), **Escáner en puerta**, **Registrar asistente**, **Resumen e Informes** (PDF/CSV) y anulación.
  - `Operador`: acceso exclusivo a **Escáner en puerta** (`GET /courses` de su organización + `POST /tickets/{id}/validate` + métrica de aforo sin PII); bloqueado con `403 FORBIDDEN_ROLE` ante escritura de cursos, registro, anulación o exportación de datos personales.

## Stack y convenciones del Frontend
- Usa únicamente **HTML5 + Tailwind CSS (CDN) + JavaScript ES6 modular**. No inicialices proyectos React, Vite, Angular ni `npm` para esta fase.
- Solo 2 páginas principales: `frontend/index.html` (portal público de consulta del pase) y `frontend/staff.html` (login Multi-Tenant + panel adaptativo por rol: Mis eventos, Escáner, Registrar, Informes).
- En `api.js` mantén el interruptor `USE_MOCK_API = true` mientras no exista el backend desplegado. Todas las llamadas simuladas deben devolver exactamente la misma estructura JSON y errores (`400`, `401`, `403`, `404`, `409`, `429`) definidos en `docs/openapi.yaml`.
- Generación y lectura QR en cliente: `qrcodejs` (render + descarga PNG) y `html5-qrcode` (cámara con pausa de 2 s tras cada lectura + entrada manual de respaldo) y envío directo a costo $0 (`wa.me` y `mailto:`).
- Reportes en cliente a partir del mismo JSON de `GET /courses/{course_id}/summary`:
  - **Descargar Informe (PDF):** `jsPDF` + `jspdf-autotable`, usando Navy `#0B1F3A`, Primary `#1D4ED8` y logo si existe (si no carga la imagen, usa texto limpio `QuickPass Access`).
  - **Exportar Datos (CSV):** JavaScript nativo con prefijo UTF-8 BOM (`\uFEFF`), escape de comillas y saneamiento contra CSV Formula Injection (prefijar `'` si una celda inicia con `=`, `+`, `-`, `@`, tab o salto de línea, también después de un separador interno `;`, `,` o `|`), todas las celdas entre comillas y separador `;` cuando el decimal regional es coma.
- Zona horaria: almacenar y simular timestamps en **UTC ISO-8601**; formatear a hora local del navegador en pantalla, PDF y CSV.
- Ergonomía mobile-first y PWA instalable: inputs con tamaño mínimo `16px` (`1rem`), controles interactivos de mínimo `44px` (`48px` en CTAs de puerta), navegación inferior fija en móvil en `staff.html` y soporte **PWA instalable en Android/iOS** (`manifest.webmanifest` + Service Worker `sw.js` Network-First) sin pasar por tiendas de aplicaciones.

- Responsive: verificar cada vista a 320, 360, 390, 768, 1024 y 1366 px y en celular horizontal (844×390), sin desplazamiento horizontal de la página. Los ajustes van en `frontend/css/app.css`, que solo usa variables de `tokens.css`.
- Escáner (modo puerta): resultado a pantalla completa en celular; no releer el mismo código mientras siga frente a la cámara; nunca descartar una lectura en silencio ni dejar visible el resultado del asistente anterior; el refresco de aforo no bloquea la siguiente validación.
- Estados de interfaz: un error de red nunca se muestra como lista vacía; siempre ofrece Reintentar. Los modales y confirmaciones usan `frontend/js/ui.js`.
- Al cambiar archivos JS o CSS, subir la versión `?v=` en todas las importaciones y `CACHE_NAME` en `sw.js`.

## Modo de trabajo
- Antes de crear o editar varios archivos, presenta un plan corto de cambios para revisión.
- No agregues credenciales ni claves reales en el código.
- Al terminar cada hito, indica cómo probarlo paso a paso y qué archivos cambiaste.
