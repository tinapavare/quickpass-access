# Librerías locales - QuickPass Access

Este directorio contiene las dependencias JavaScript de terceros utilizadas por QuickPass Access. Las librerías se almacenan localmente para evitar depender de CDN externos durante la ejecución del frontend.

## 1. QRCode.js

- **Archivo:** `qrcode.min.js`
- **Versión:** 1.0.0
- **Origen oficial:** https://github.com/davidshimjs/qrcodejs
- **Licencia:** MIT

Biblioteca JavaScript utilizada para generar códigos QR directamente en el navegador.

## 2. HTML5-QRCode

- **Archivo:** `html5-qrcode.min.js`
- **Versión:** 2.3.8
- **Origen oficial:** https://github.com/mebjas/html5-qrcode
- **Licencia:** Apache License 2.0

Biblioteca utilizada para escanear códigos QR y códigos de barras mediante la cámara del dispositivo.

## 3. jsPDF

- **Archivo:** `jspdf.umd.min.js`
- **Versión:** 2.5.1
- **Origen oficial:** https://github.com/parallax/jsPDF
- **Licencia:** MIT

Biblioteca JavaScript utilizada para generar y descargar documentos PDF desde el navegador.

## 4. jsPDF-AutoTable

- **Archivo:** `jspdf.plugin.autotable.min.js`
- **Versión:** 3.8.2
- **Origen oficial:** https://github.com/simonbengtsson/jsPDF-AutoTable
- **Licencia:** MIT

Complemento de jsPDF que permite generar tablas dentro de documentos PDF.

## Consideraciones

- Las versiones indicadas corresponden a las dependencias requeridas por el proyecto.
- Los archivos JavaScript se distribuyen localmente dentro de `frontend/vendor/`.
- Se deben conservar los avisos de copyright y las condiciones de las licencias originales.
- Estas dependencias no requieren instalar Node.js para ejecutar el frontend.

## Resumen de dependencias

| Librería | Versión | Licencia |
|---|---|---|
| QRCode.js | 1.0.0 | MIT |
| HTML5-QRCode | 2.3.8 | Apache 2.0 |
| jsPDF | 2.5.1 | MIT |
| jsPDF-AutoTable | 3.8.2 | MIT |