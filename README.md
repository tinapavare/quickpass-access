# QuickPass Access (v2.3.1 — Multi-Tenant SaaS)

**Powered by Ziruma Cloud Consulting · Grupo 5**

Plataforma **100% Serverless en AWS (USD 0 en reposo y centavos por evento)** para registro de asistentes, emisión de pases digitales QR, validación atómica en puerta (`< 200 ms`, idempotente con `scan_id`) y generación en cliente de informes **PDF** y exportaciones **CSV** estructurados por **organización (`org_id`)** y **sesiones (`course_id + session_id`)**.

---

## Características principales

- **Arquitectura SaaS Multi-Tenant (Pool Model):** Aislamiento lógico estricto con token firmado mediante los claims inmutables `custom:org_id` y `custom:operator_id` en el ID Token de Amazon Cognito (`write_attributes` bloqueado, `allow_admin_create_user_only = true`, ID Token 60 min + Refresh Token 12 h sin rotación) y clave compuesta `org_course_pk = "<org_id>#<course_id>"` en DynamoDB (Sparse GSI + TTL automático de 12 meses en `expires_at`), con bloqueo anti-IDOR (`403 FORBIDDEN_ORG`).
- **Auto-registro, perfil editable y gestión de operadores (`qp-orgs`):** Cualquier docente particular (clases de cocina, estética, idiomas), academia o gestor de reuniones puede registrar su organización en `staff.html` (`POST /orgs/register`, confirmación doble de correo, política de contraseña de 8+ caracteres con mayúscula, minúscula y número), recuperar su contraseña, editar su perfil (`GET/PATCH /orgs/profile`, con respuesta reducida sin PII para `Operador`), crear operadores en puerta (`GET/POST /orgs/operators`) y administrar eventos, sesiones y archivado (`GET/POST /courses`, `PATCH /courses/{id}`, `POST /courses/{id}/sessions`).
- **Control de acceso por roles (RBAC / Habeas Data):**
  - **Asistente (Público):** Consulta su pase digital (`index.html?ticket=QP-XXXX-XXXX`, códigos de 40 bits anti-enumeración) sin instalar aplicaciones, con respaldo local sin conexión y sin exponer correos ni metadatos internos (`RN-03`).
  - **Operador en puerta (`Operador`, opcional):** Interfaz dedicada exclusivamente al escáner QR en modo puerta (resultado a pantalla completa, sin relectura del mismo pase, validación previa de formato QR, idempotencia con `scan_id`, respuesta `ValidatedTicket` sin `attendee_id`) y métrica de aforo en vivo de su organización, sin permiso para exportar correos ni anular inscripciones. Si el organizador trabaja solo, no necesita crear ningún operador.
  - **Organizador (`Organizador`):** Gestión completa de eventos, sesiones, archivado, operadores opcionales, escáner QR en puerta, registro con aviso de privacidad Habeas Data obligatorio (retención TTL de 12 meses), envío directo a costo `$0` (WhatsApp `wa.me` y `mailto:`), anulación con trazabilidad (`cancelled_at`, `cancelled_by`) y descarga de **Informe PDF** (con bloque de firma) y **Datos CSV** (UTF-8 BOM + protección contra *CSV Formula Injection*).
- **Web App Móvil + PWA Instalable (Android / iOS):** Incluye manifiestos separados (`manifest.webmanifest` y `manifest-staff.webmanifest`) y Service Worker (`sw.js`) Network-First que excluye explícitamente `/api/*` para nunca cachear datos privados ni cruzar sesiones.

## Estado del proyecto

| Fase | Estado |
| :--- | :--- |
| 1. Interfaz gráfica v2.9 (auditoría + pantallas + operadores opcionales + parche pre-backend + responsive 320–1366 px) | Completa en modo maqueta |
| 2. Contrato API (`docs/openapi.yaml`) | v2.3.1 definida (14 operaciones, 11 rutas, 7 Lambdas) |
| 3. Backend (7 Lambdas Python 3.12 + DynamoDB + `pytest`/`moto`) | Completo: 7 Lambdas y 14 operaciones probadas con AWS simulado; falta desplegarlo |
| 4. Terraform, CloudWatch, CI/CD GitHub Actions y conexión AWS | Pendiente |

> **Límite de la maqueta:** los datos viven en el navegador donde se crean. Un pase enviado por WhatsApp no abre en otro teléfono hasta conectar el backend.

---

## Arquitectura Serverless AWS (v2.3.1)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/arquitectura-quickpass-v2.3-dark.jpg">
  <source media="(prefers-color-scheme: light)" srcset="docs/arquitectura-quickpass-v2.3.png">
  <img alt="Arquitectura Serverless AWS Multi-Tenant de QuickPass Access v2.3.1" src="docs/arquitectura-quickpass-v2.3.png">
</picture>

*Editable en Draw.io: [`docs/arquitectura-quickpass-v2.3.drawio`](docs/arquitectura-quickpass-v2.3.drawio).*

---

## Estructura del repositorio

```text
quickpass-access/
├── docs/
│   ├── openapi.yaml                        # Contrato oficial REST OpenAPI 3.0.3 (v2.3.1)
│   ├── arquitectura-quickpass-v2.3.drawio  # Diagrama editable nativo en Draw.io (íconos AWS4)
│   ├── arquitectura-quickpass-v2.3.png     # Diagrama oficial v2.3.1 (tema claro / SDD)
│   └── arquitectura-quickpass-v2.3-dark.jpg # Diagrama oficial v2.3.1 (tema oscuro / GitHub)
├── frontend/
│   ├── assets/                      # Íconos optimizados (icon-*.png), logo del informe y originales
│   ├── css/tokens.css               # Sistema de diseño (--qp-*) WCAG 2.1 AA/AAA
│   ├── css/app.css                  # Responsive, modo puerta, modales y zonas seguras (usa tokens.css)
│   ├── js/
│   │   ├── config.js                # Configuración global, perfiles demo y sesiones Multi-Tenant
│   │   ├── mockData.js              # Seed Multi-Tenant (ORG-NAILS-CO y ORG-ZIRUMA) en localStorage
│   │   ├── api.js                   # Cliente dual (Mock localStorage / Fetch API Gateway + JWT)
│   │   ├── qr.js                    # Generación QR (qrcodejs), cámara (html5-qrcode, cooldown 2 s) y audio
│   │   ├── ui.js                    # Escape HTML, modales accesibles y confirmaciones
│   │   ├── share.js                 # Envío directo $0 por WhatsApp (wa.me) y correo (mailto:)
│   │   ├── pwa.js                   # Instalación nativa PWA en Android/Chrome
│   │   ├── publicPass.js            # Controlador del portal público del asistente
│   │   ├── staffApp.js              # Controlador principal Staff (Auth, Registro, Perfil editable y RBAC)
│   │   ├── coursesView.js           # Pestaña "Mis eventos" (catálogo aislado por organización)
│   │   ├── scannerView.js           # Pestaña "Escáner en puerta" (cámara + manual + alertas semánticas)
│   │   ├── registerView.js          # Pestaña "Registrar asistente" + distribución inmediata
│   │   ├── reportsView.js           # Pestaña "Resumen e Informes" (5 KPIs, barra apilada, sesión y consolidado)
│   │   └── reportExporter.js        # Generador de Informe PDF (jsPDF) y Exportación CSV nativa
│   ├── index.html                   # Portal público del asistente
│   ├── staff.html                   # Acceso, registro y panel operativo del personal
│   ├── manifest.webmanifest         # PWA del portal del asistente
│   ├── manifest-staff.webmanifest   # PWA del panel del personal
│   └── sw.js                        # Service Worker Network-First
├── backend/
│   ├── shared/                      # Identidad, validación, errores, logs, HTTP y DynamoDB comunes
│   ├── lambdas/qp_orgs/             # Registro, perfil y operadores (Cognito)
│   ├── lambdas/qp_courses/          # GET/POST /courses, PATCH /courses/{id} y sesiones
│   ├── lambdas/qp_course_summary/   # GET /courses/{id}/summary
│   ├── lambdas/qp_register_ticket/  # POST /tickets
│   ├── lambdas/qp_get_ticket/       # GET /tickets/{ticket_id} (público)
│   ├── lambdas/qp_validate_ticket/  # POST /tickets/{ticket_id}/validate
│   ├── lambdas/qp_cancel_ticket/    # PATCH /tickets/{ticket_id}/cancel
│   ├── tests/                       # unit, integration (moto), contract (openapi.yaml), e2e y packaging
│   ├── pyproject.toml               # Configuración de pytest, cobertura y ruff
│   └── requirements-dev.txt         # Solo desarrollo; las Lambdas usan únicamente boto3
├── terraform/                       # (Pendiente) Infraestructura como Código modular
└── Documento de Especificación y Diseño de Sistema_quickAccess.docx
```

---

## Ejecución local del Frontend (Modo Demo Multi-Tenant)

No requiere `npm` ni compiladores. Sirve la carpeta `frontend/` desde cualquier servidor estático:

```bash
python -m http.server 8080 --directory frontend
```

Luego abre en el navegador:
- **Portal del asistente:** `http://localhost:8080/index.html` (prueba rápida: `http://localhost:8080/index.html?ticket=QP-9F4A-8C12`)
- **Panel de organizadores y operadores:** `http://localhost:8080/staff.html`

### Perfiles de demostración precargados (`Contraseña común: Demo2026!`)

| Perfil | Correo | `org_id` | Rol | Qué permite demostrar |
| :--- | :--- | :--- | :--- | :--- |
| **Academia Nails Studio** | `admin@nails.demo` | `ORG-NAILS-CO` | `Organizador` | Gestión completa de sus cursos (`CURSO-MANICURA-DIC`), registro, anulación, PDF/CSV y bloqueo `403` si escanea pases de otra empresa (`QP-A1B2-C3D4`). |
| **Puerta Nails Studio** | `puerta@nails.demo` | `ORG-NAILS-CO` | `Operador` | Mínimo privilegio (Habeas Data): ve los eventos de `ORG-NAILS-CO`, pero solo accede al **Escáner en puerta**. |
| **Ziruma Tech Events** | `eventos@ziruma.demo` | `ORG-ZIRUMA` | `Organizador` | Segunda empresa 100% aislada (`CHARLA-AWS-01`); jamás cruza eventos ni asistentes con `ORG-NAILS-CO`. |

También puedes usar la pestaña **Registrarse** en `staff.html` para crear una organización nueva desde cero.

---

## Pruebas del backend

Requiere **Python 3.12**. No necesita cuenta de AWS: `moto` simula DynamoDB y Cognito. Desde la raíz del repositorio, en PowerShell:

```powershell
cd backend
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest --cov
.venv\Scripts\python -m ruff check .
```

En Linux o macOS usa `python3.12` y `.venv/bin/python`.

`backend/tests/golden/summary.json` guarda los resultados del `getCourseSummary` real de `frontend/js/api.js`. Si esa función cambia, regenera el archivo con Node 22 o superior (sin npm) y vuelve a correr las pruebas:

```powershell
node backend/tests/golden/generate.mjs
```

---

## Operación en MVP: Revocar un operador en puerta

La desactivación de operadores desde la interfaz gráfica está planificada para la siguiente iteración (post-MVP). Mientras tanto, si necesitas revocar el acceso de un operador en producción AWS, ejecuta:

```bash
aws cognito-idp admin-disable-user \
  --user-pool-id <USER_POOL_ID> \
  --username <correo_del_operador>
```

Esto impide nuevos inicios de sesión y revoca los access tokens inmediatamente; un ID Token ya emitido puede seguir vigente hasta su expiración natural (máximo 60 minutos).
