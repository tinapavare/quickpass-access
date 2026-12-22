# QuickPass Access (v2.1 — Multi-Tenant SaaS)

**Powered by Ziruma Cloud Consulting · Grupo 5**

Plataforma **100% Serverless (AWS Free Tier — $0 USD en reposo)** para registro de asistentes, emisión de pases digitales QR, validación atómica en puerta (`< 200 ms`) y generación en cliente de informes **PDF** y exportaciones **CSV** estructurados por **organización (`org_id`)** y **sesiones (`course_id + session_id`)**.

---

## Características principales

- **Arquitectura SaaS Multi-Tenant (Pool Model):** Aislamiento criptográfico por organización mediante el claim inmutable `custom:org_id` firmado en el ID Token de Amazon Cognito y clave compuesta `org_course_pk = "<org_id>#<course_id>"` en DynamoDB, con bloqueo anti-IDOR (`403 FORBIDDEN_ORG`).
- **Auto-registro y perfil editable de organizadores:** Cualquier docente particular (clases de cocina, estética, idiomas), academia o gestor de reuniones puede registrar su organización en `staff.html` (`POST /orgs/register`), editar su perfil (`PATCH /orgs/profile`) y crear su catálogo privado de eventos y sesiones (`GET/POST /courses`).
- **Control de acceso por roles (RBAC / Habeas Data):**
  - **Asistente (Público):** Consulta su pase digital (`index.html?ticket=QP-XXXX-XXXX`) sin instalar aplicaciones y sin exponer correos ni metadatos internos (`RN-03`).
  - **Operador en puerta (`Operador`):** Interfaz dedicada exclusivamente al escáner QR y métrica de aforo en vivo de su organización, sin permiso para exportar correos ni anular inscripciones.
  - **Organizador (`Organizador`):** Gestión completa de eventos, registro, envío directo a costo `$0` (WhatsApp `wa.me` y `mailto:`), anulación irreversible y descarga de **Informe PDF** (con bloque de firma) y **Datos CSV** (UTF-8 BOM + protección contra *CSV Formula Injection*).
- **Web App Móvil + PWA Instalable (Android / iOS):** Incluye `manifest.webmanifest` y Service Worker (`sw.js`) para instalar el ícono de QuickPass en la pantalla de inicio del celular a pantalla completa (`standalone`).

## Estado del proyecto

| Fase | Estado |
| :--- | :--- |
| 1. Interfaz gráfica (maqueta con datos simulados) | En curso |
| 2. Contrato API y especificación | v2.1.0 definida; se ajustará al cerrar la interfaz |
| 3. Backend (Lambda Python 3.12 + DynamoDB) | Pendiente |
| 4. Terraform, CloudWatch y GitHub Actions | Pendiente |

> **Límite de la maqueta:** los datos viven en el navegador donde se crean. Un pase enviado por WhatsApp no abre en otro teléfono hasta conectar el backend.

---

## Estructura del repositorio

```text
quickpass-access/
├── .antigravity/
│   └── rules.md                     # Reglas arquitectónicas y de diseño del proyecto
├── docs/
│   └── openapi.yaml                 # Contrato oficial REST OpenAPI 3.0.3 (v2.1.0)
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
├── backend/                         # (Pendiente) Funciones AWS Lambda y pruebas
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
