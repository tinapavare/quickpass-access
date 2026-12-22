# Reglas del Proyecto — QuickPass Access (Ziruma Cloud Consulting / Grupo 5)

## Fuente de verdad obligatoria
- Contrato API: `docs/openapi.yaml` (v2.2.0 — Arquitectura SaaS Multi-Tenant Pool Model, 14 operaciones sobre 11 rutas). Respeta literalmente rutas, métodos HTTP, nombres de campos JSON y `error_code`.
- Identidad visual: `frontend/css/tokens.css`. No reemplaces la paleta ni uses verdes/rojos para botones decorativos.
- Arquitectura objetivo: AWS Serverless Multi-Tenant (**USD 0 en reposo y centavos por evento**): CloudFront + OAC -> S3 privado y `/api/*` -> API Gateway REST (mismo origen, sin preflight CORS) + Cognito ID Token JWT con `custom:org_id` inmutable (`write_attributes` bloqueado) y grupos `Organizador` / `Operador`, **7 Lambdas Python 3.12** (`qp-orgs`, `qp-courses`, `qp-register-ticket`, `qp-get-ticket`, `qp-validate-ticket`, `qp-cancel-ticket`, `qp-course-summary`), 2 tablas DynamoDB On-Demand: `quickpass_courses` (`PK=org_id, SK=course_id`, más `#PROFILE` y `#OPERATOR#*`) y `quickpass_tickets` (`PK=ticket_id` + ítems candado `ENR#<hash>`, GSI `org-course-session-index` con `PK=org_course_pk` `<org_id>#<course_id>` y `SK=session_id`), CloudWatch (alarmas por tasa). Sin AWS WAF ni Route 53.

## Aislamiento Multi-Tenant, Onboarding y RBAC
- Auto-registro, perfil y equipo de organizaciones (`POST /orgs/register`, `GET/PATCH /orgs/profile`, `GET/POST /orgs/operators`): permite que un docente particular, academia u organizador cree su cuenta desde `staff.html?mode=signup` (contraseña mínimo 8 caracteres y aceptación de aviso de privacidad Habeas Data), edite su perfil y dé de alta cuentas de `Operador` de puerta bajo su mismo `org_id` inmutable (`ORG-XXXX-XXXX`).
- El frontend nunca envía `org_id` como parámetro de confianza; el backend extrae `org_id` exclusivamente del claim firmado `custom:org_id` del ID Token de Cognito (`write_attributes` bloqueado en el App Client para impedir escalación horizontal).
- Ninguna organización puede listar, registrar, validar, anular ni exportar cursos o pases de otra organización (`403 FORBIDDEN_ORG` / aislamiento por clave compuesta `<org_id>#<course_id>`).
- Unicidad de inscripción y códigos seguros: `TransactWriteItems` con candado `ENR#<hash>` al crear y borrado al anular; códigos `QP-XXXX-XXXX` de 40 bits (32 símbolos sin I, L, O, U); `scan_id` idempotente en `/validate`; `cancelled_at` y `cancelled_by` separados de `operator_id`.
- Roles por grupo de Cognito (`cognito:groups`):
  - `Organizador`: acceso completo a **Mis eventos** (`GET/POST /courses`, `PATCH /courses/{id}`, `POST /courses/{id}/sessions`), **Escáner en puerta**, **Registrar asistente**, **Resumen e Informes** (PDF/CSV), **Equipo de operadores** (`GET/POST /orgs/operators`), perfil y anulación.
  - `Operador`: acceso exclusivo a **Escáner en puerta** (`GET /courses` de su organización + `POST /tickets/{id}/validate` + métrica de aforo sin PII); bloqueado con `403 FORBIDDEN_ROLE` ante escritura de cursos, registro, gestión de operadores, anulación o exportación de datos personales.

## Stack y convenciones del Frontend
- Usa únicamente **HTML5 + Tailwind CSS + JavaScript ES6 modular**. No inicialices proyectos React, Vite, Angular ni `npm` para el frontend. En desarrollo local se usa Tailwind CDN; al conectar el pipeline CI/CD se compila el CSS con el binario standalone de Tailwind y las librerías cliente se sirven desde `frontend/vendor/` con CSP en CloudFront.
- Solo 2 páginas principales: `frontend/index.html` (portal público de consulta del pase con respaldo local del último pase consultado) y `frontend/staff.html` (login Multi-Tenant + recuperación de contraseña + panel adaptativo por rol: Mis eventos, Escáner, Registrar, Informes, Perfil y Operadores).
- En `api.js` mantén el interruptor `USE_MOCK_API = true` mientras no exista el backend desplegado. Todas las llamadas simuladas deben devolver exactamente la misma estructura JSON y errores (`400`, `401`, `403`, `404`, `409`, `429`, `500`) definidos en `docs/openapi.yaml`. Cuando `USE_MOCK_API = false`, ocultar toda UI/pista demo y traducir respuestas HTTP (`401` devuelve al login preservando evento y sesión activos).
- Generación y lectura QR en cliente: `qrcodejs` (render + descarga PNG) y `html5-qrcode` (cámara con pausa de 2 s entre códigos distintos, sin releer el mismo código frente a cámara + entrada manual de respaldo) y envío directo a costo $0 (`wa.me` y `mailto:`).
- Reportes en cliente a partir del mismo JSON de `GET /courses/{course_id}/summary`:
  - **Descargar Informe (PDF):** `jsPDF` + `jspdf-autotable`, usando Navy `#0B1F3A`, Primary `#1D4ED8` y logo si existe (si no carga la imagen, usa texto limpio `QuickPass Access`).
  - **Exportar Datos (CSV):** JavaScript nativo con prefijo UTF-8 BOM (`\uFEFF`), escape de comillas y saneamiento contra CSV Formula Injection (prefijar `'` si una celda inicia con `=`, `+`, `-`, `@`, tab o salto de línea, también después de un separador interno `;`, `,` o `|`), todas las celdas entre comillas y separador `;` cuando el decimal regional es coma.
- Zona horaria: almacenar y simular timestamps en **UTC ISO-8601**; formatear a hora local del navegador en pantalla, PDF y CSV.
- Ergonomía mobile-first y PWA instalable: inputs con tamaño mínimo `16px` (`1rem`), controles interactivos de mínimo `44px` (`48px` en CTAs de puerta), navegación inferior fija en móvil en `staff.html` y soporte **PWA instalable en Android/iOS** (`manifest.webmanifest`, `manifest-staff.webmanifest` + Service Worker `sw.js` Network-First) sin pasar por tiendas de aplicaciones.
- Responsive: verificar cada vista a 320, 360, 390, 768, 1024 y 1366 px y en celular horizontal (844×390), sin desplazamiento horizontal ni botones recortados. Los ajustes van en `frontend/css/app.css`, que solo usa variables de `tokens.css`.
- Escáner (modo puerta): resultado a pantalla completa en celular; no releer el mismo código mientras siga frente a la cámara; nunca descartar una lectura en silencio ni dejar visible el resultado del asistente anterior; el refresco de aforo no bloquea la siguiente validación.
- Estados de interfaz: un error de red nunca se muestra como lista vacía; siempre ofrece Reintentar. Los modales y confirmaciones usan `frontend/js/ui.js`.
- Al cambiar archivos JS o CSS, subir la versión `?v=` en todas las importaciones y `CACHE_NAME` en `sw.js`.

## Modo de trabajo
- Antes de crear o editar varios archivos, presenta un plan corto de cambios para revisión.
- No agregues credenciales ni claves reales en el código.
- Al terminar cada hito, indica cómo probarlo paso a paso y qué archivos cambiaste.
