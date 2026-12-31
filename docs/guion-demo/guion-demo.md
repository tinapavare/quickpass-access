# Guion de demostración — QuickPass Access

**Duración:** 5 minutos  
**Proyecto:** QuickPass Access  
**Modalidad:** Demostración de los tres perfiles de usuario.

## 1. Introducción (0:00 – 0:35)

**Responsable:** Presentador 1

**Qué mostrar:** Página principal de QuickPass Access.

**Qué decir:**

"Buenos días. Hoy vamos a presentar QuickPass Access, una plataforma web diseñada para gestionar pases digitales y controlar el acceso a eventos mediante códigos QR.

La solución cuenta con tres perfiles principales: asistente, organizador y operador. Cada uno tiene funcionalidades específicas para facilitar el proceso de registro y validación de ingresos."

## 2. Perfil asistente (0:35 – 1:25)

**Responsable:** Presentador 1

**Qué mostrar:**
- Portal de consulta.
- Campo para ingresar el código del pase.
- Pase digital y código QR.

**Qué decir:**

"Comenzamos con el perfil del asistente. Desde este portal, una persona puede consultar su pase digital utilizando el código que recibió.

Una vez realizada la consulta, la plataforma presenta la información del pase, el nombre del asistente, la sesión correspondiente y un código QR.

Este código puede descargarse y presentarse en la entrada del evento para realizar la validación."

## 3. Perfil organizador (1:25 – 2:55)

**Responsable:** Presentador 2

**Qué mostrar:**
- Panel de eventos.
- Formulario de registro.
- Resumen e informes.

**Qué decir:**

"Ahora observamos el perfil del organizador, que permite administrar los eventos de su organización.

Desde la sección Mis eventos podemos consultar los eventos disponibles y crear nuevos eventos o sesiones.

En Registrar asistente podemos ingresar los datos de una persona, confirmar la autorización correspondiente y generar su pase digital con código QR.

Finalmente, en Resumen e Informes encontramos indicadores de pases emitidos, ingresos, pendientes y anulados. También podemos descargar informes en PDF y exportar los datos en formato CSV."

## 4. Perfil operador (2:55 – 4:15)

**Responsable:** Presentador 3

**Qué mostrar:**
- Panel del operador.
- Selección de evento y sesión.
- Interfaz del escáner.
- Alternativa de validación manual.

**Qué decir:**

"El tercer perfil corresponde al operador, quien se encarga de controlar el ingreso de los asistentes.

Desde su panel puede seleccionar el evento y la sesión que está atendiendo. Después puede utilizar la cámara para escanear el código QR del pase.

Si no es posible leer el código con la cámara, también dispone de una opción para ingresar el código manualmente.

De esta manera, QuickPass Access facilita la validación de los pases y permite llevar el control de los asistentes que ingresan."

## 5. Cierre (4:15 – 5:00)

**Responsable:** Presentador 1

**Qué decir:**

"Como hemos observado, QuickPass Access integra en una sola solución la consulta de pases, la administración de eventos, el registro de asistentes y el control de acceso.

A nivel de arquitectura, la plataforma opera bajo un modelo serverless y multi-tenant en AWS con costo $0 en reposo, aislando estrictamente los datos de cada organización y validando los códigos QR de forma atómica en menos de 200 milisegundos para impedir su reutilización. Además, aplica Habeas Data desde el diseño: exige consentimiento explícito en el registro y garantiza que el operador en puerta nunca tenga acceso a correos ni documentos personales.

La plataforma busca reducir los procesos manuales, facilitar la gestión de información y mejorar la experiencia tanto de los organizadores como de los asistentes.

Muchas gracias."

---

## 6. Plan B: demostración sin conexión a internet

En caso de que falle la conexión o el entorno desplegado no esté disponible, se utilizará la maqueta local.

**Procedimiento:**

1. Ejecutar desde la raíz del proyecto:

   ```bash
   python -m http.server 8080 --directory frontend
   ```

2. Abrir el portal del asistente:

   `http://localhost:8080/index.html`

3. Abrir el acceso del personal:

   `http://localhost:8080/staff.html`

4. Utilizar las credenciales de demostración documentadas en la guía de usuario.

5. Si la cámara no funciona, mostrar la alternativa de validación manual del código.

6. Si alguna pantalla no carga o falla la demostración interactiva, utilizar las capturas guardadas en `docs/guia-usuario/capturas/` y explicar el flujo correspondiente.

**Consideración:** la maqueta local utiliza datos almacenados en el navegador. La sincronización entre dispositivos requiere el backend desplegado y conectado.

## 7. Recomendaciones para la presentación

- Ensayar la presentación con un cronómetro.
- Evitar explicaciones demasiado extensas.
- Cada responsable debe conocer su sección.
- Tener abiertas las pantallas antes de comenzar.
- Verificar previamente las credenciales y los códigos de prueba.
- Mantener las capturas disponibles como respaldo.