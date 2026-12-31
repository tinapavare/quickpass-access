# Guía de usuario – QuickPass Access

**Versión:** 2.3.1  
**Proyecto:** QuickPass Access  
**Tipo de aplicación:** Plataforma web para gestión de eventos y control de asistencia.

## 1. Introducción

QuickPass Access es una plataforma web que permite gestionar eventos, registrar asistentes, generar pases digitales con códigos QR y validar el ingreso de participantes.

La plataforma cuenta con tres perfiles de usuario: asistente, organizador y operador. Cada perfil dispone de funcionalidades específicas según sus responsabilidades.

## 2. Acceso a la plataforma

Para ejecutar la maqueta localmente:

1. Abrir una terminal en la carpeta raíz del proyecto.
2. Ejecutar el siguiente comando:

   ```bash
   python -m http.server 8080 --directory frontend
   ```

3. Abrir el navegador e ingresar a:

   `http://localhost:8080`

4. Para acceder al panel de personal, ingresar a:

   `http://localhost:8080/staff.html`

> Nota: La maqueta utiliza datos de demostración almacenados localmente en el navegador. No representa todavía una conexión completa con el backend desplegado.

## 3. Perfil de asistente

### 3.1. Consultar un pase digital

El asistente puede consultar su pase sin necesidad de crear una cuenta o instalar una aplicación.

Pasos:

1. Ingresar al portal público de QuickPass Access.
2. Ubicar el campo **Código de pase**.
3. Escribir el código proporcionado por el organizador.
4. Seleccionar **Consultar pase**.
5. Visualizar el pase digital y su código QR.

Para realizar una prueba rápida se puede utilizar el código:

`QP-9F4A-8C12`

### 3.2. Visualizar y descargar el código QR

Una vez consultado el pase, el asistente puede:

- Visualizar su código QR.
- Consultar el nombre del asistente.
- Verificar el estado del pase.
- Consultar el código de acceso y la sesión.
- Descargar el código QR en formato PNG.
- Consultar otro pase.

**Captura 1. Portal de consulta del asistente**

![Portal público del asistente](capturas/asistente-portal.png)

**Captura 2. Pase digital y código QR**

![Pase digital del asistente](capturas/asistente-pase.png)

## 4. Perfil de organizador

El organizador administra los eventos, sesiones y asistentes de su organización.

### 4.1. Iniciar sesión

1. Ingresar a `http://localhost:8080/staff.html`.
2. Seleccionar el perfil de demostración **Academia Nails Studio**.
3. Ingresar con las credenciales:

   - Correo: `admin@nails.demo`
   - Contraseña: `Demo2026!`

4. Seleccionar **Iniciar sesión**.

### 4.2. Gestionar eventos y sesiones

Desde el panel del organizador se pueden administrar los eventos y sus sesiones.

Entre las operaciones disponibles se encuentran:

- Consultar los eventos de la organización.
- Crear nuevos eventos.
- Administrar las sesiones.
- Editar información de eventos.
- Archivar eventos cuando corresponda.

### 4.3. Registrar asistentes

El organizador puede registrar participantes para sus eventos.

El proceso permite:

1. Seleccionar el evento correspondiente.
2. Seleccionar la sesión.
3. Ingresar los datos solicitados del asistente.
4. Aceptar el aviso de privacidad cuando corresponda.
5. Completar el registro.
6. Generar el pase digital con su código QR.

### 4.4. Compartir pases

Después del registro, el organizador puede distribuir los pases mediante:

- WhatsApp.
- Correo electrónico.

El asistente recibe un enlace para consultar su pase digital.

### 4.5. Consultar informes

El organizador puede acceder al resumen de asistencia y consultar indicadores de sus eventos.

También puede:

- Descargar informes en PDF.
- Exportar los datos en formato CSV.
- Consultar información por sesión o consolidada.
- Consultar el estado de los asistentes.

**Captura 3. Panel principal del organizador**

![Panel del organizador](capturas/organizador-panel.png)

**Captura 4. Registro de asistentes**

![Registro de asistentes](capturas/organizador-registro.png)

**Captura 5. Resumen e informes**

![Informes del organizador](capturas/organizador-informes.png)

## 5. Perfil de operador

El operador es el usuario encargado de validar los pases digitales en el punto de ingreso del evento.

Su interfaz está diseñada para facilitar el control de acceso y limitar las operaciones a las necesarias para validar entradas.

### 5.1. Iniciar sesión

1. Ingresar a `http://localhost:8080/staff.html`.
2. Seleccionar el perfil de demostración correspondiente al operador.
3. Utilizar las siguientes credenciales:

   - Correo: `puerta@nails.demo`
   - Contraseña: `Demo2026!`

4. Seleccionar **Iniciar sesión**.

### 5.2. Validar códigos QR

1. Acceder a la sección **Escáner en puerta**.
2. Permitir el acceso a la cámara del dispositivo.
3. Enfocar el código QR del pase presentado por el asistente.
4. Esperar la respuesta del sistema.
5. Verificar el resultado de la validación.

El sistema informa si el pase es válido o si presenta alguna condición que impida el ingreso.

### 5.3. Consultar el aforo

El operador también puede consultar la métrica de aforo en vivo de su organización, facilitando el seguimiento de los ingresos.

**Captura 6. Panel de acceso del operador**

![Panel del operador](capturas/operador-panel.png)

**Captura 7. Validación de código QR**

![Escáner QR del operador](capturas/operador-escaner.png)

## 6. Recomendaciones de uso

- Verificar que el código QR corresponda al evento y sesión adecuados.
- No compartir las credenciales de acceso.
- Mantener el dispositivo con batería suficiente durante la validación.
- Permitir el acceso a la cámara para utilizar el escáner.
- Los organizadores deben descargar sus informes cuando necesiten conservar registros históricos.
- Cada organización tiene acceso únicamente a sus propios datos.

## 7. Consideraciones sobre la maqueta

La versión de demostración utiliza almacenamiento local del navegador para simular las operaciones de la plataforma.

Por esta razón:

- Los datos creados se almacenan en el navegador donde se realizan las operaciones.
- Los datos no se sincronizan entre dispositivos.
- Un pase compartido por WhatsApp no podrá consultarse desde otro dispositivo hasta que el backend esté desplegado y conectado.
- Las funcionalidades de autenticación y persistencia reales dependen de la integración con los servicios de AWS.

## 8. Soporte

Para reportar inconvenientes durante el uso de QuickPass Access, contactar al equipo responsable del proyecto.