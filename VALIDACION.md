# Continuidad de Scannion

Sitio publicado: [scannion.github.io](https://scannion.github.io/). Repositorio: [scannion/scannion.github.io](https://github.com/scannion/scannion.github.io). GitHub Pages publica desde la raíz de `main`. La estructura de la aplicación y la configuración de Gumroad están en [ARCHITECTURE.md](ARCHITECTURE.md).

## Abrir en otra computadora

Con Git y VS Code instalados, ejecuta desde la carpeta donde quieras guardar el proyecto:

```sh
git clone https://github.com/scannion/scannion.github.io.git
cd scannion.github.io
code .
```

Si ya tienes el repositorio, revisa `git status --short --branch` para conservar tus cambios locales y usa `git pull --ff-only origin main` desde `main`. Si el comando `code` no está disponible, abre la carpeta desde el menú de VS Code.

Para probar cambios antes de publicarlos, sirve la carpeta por HTTP:

```sh
python -m http.server 8000
```

Abre [localhost:8000](http://localhost:8000/) o usa `python3` si ese es el nombre de Python en tu equipo. Para distinguir problemas locales de problemas de despliegue, repite la prueba afectada en el sitio publicado. Usa una ventana privada, abre **Consola** y **Red** en las herramientas del navegador, y anota fecha, navegador, URL, resultado esperado y error observado. Usa archivos sintéticos y oculta claves o datos privados al guardar evidencias.

## Prioridades de validación y corrección

- [ ] **Google DNS y crt.sh desde otra red.** Google DNS reinició la conexión y crt.sh agotó el tiempo de espera durante las pruebas anteriores. Las respuestas simuladas verificaron el comportamiento de la aplicación. Las consultas reales siguen pendientes de confirmar. Usa `scannion.github.io` en Seguridad web y `example.com` en Subdominios. En **Red** observa el estado HTTP, si hay respuesta JSON y si el navegador señala CORS. Un dominio sin registros puede devolver una respuesta válida sin coincidencias. Si **crt.sh** abre en una pestaña aparte pero la app no puede leer su respuesta, comprueba que la importación JSON funcione antes de cambiar el código. Si DNS vuelve a fallar, conserva el diagnóstico y confirma si la aplicación indica «Evaluación incompleta» sin inventar un puntaje. Si el error se reproduce en más de una red, revisa `dnsQuery` en `modules-core.js` y `runCt` en `modules-extended.js`.
- [ ] **Aviso de consola al inspeccionar PDF con XMP malformado.** El PDF de prueba contenía un flujo XMP con el texto `synthetic-xmp` en lugar de un documento XML. Al cargarlo, Chromium registró avisos de Content Security Policy en la llamada a `DOMParser.parseFromString` de `pdfMetadata`, en [modules-extended.js](modules-extended.js). El inspector y la limpieza completaron el flujo. Un PDF con XMP XML válido mostró sus campos sin esos avisos. Reproduce con ambos archivos. Corrige el manejo del XMP ilegible y mantén la política de seguridad actual. El resultado esperado es que el inspector indique que el bloque ilegible existe, muestre los campos del XMP válido y permita descargar una copia que se pueda reabrir, sin avisos ni errores de consola en ninguno de los dos casos.
- [ ] **Enlace y verificación comercial de Gumroad.** El botón «Obtener Licencia Pro (desde $9)» abre la portada de Gumroad. Cuando tengas la URL oficial del producto, actualiza `GUMROAD_PRODUCT_URL` en [app.js](app.js) y el `href` de respaldo de `buyLicense` en [index.html](index.html). Confirma que `GUMROAD_PRODUCT_ID` corresponda al mismo producto y que la oferta de la tienda sea la indicada. El entorno de prueba confirmó el rechazo de una clave inválida. Falta comprobar una licencia comercial válida con una clave autorizada, ingresada directamente en el modal. Evita usar una compra real solo para verificar el enlace. El código público `SCAN-PRO-2026` activa la demo local. Si la intención es reservar Pro a clientes de pago, revisa ese modelo antes del lanzamiento comercial.
- [ ] **Indexación y verificación de propiedad.** Comprueba en Google Search Console el estado de **la portada** `https://scannion.github.io/` y por separado el procesamiento de `sitemap.txt` o `sitemap.xml`. En Bing Webmaster Tools, confirma el estado de verificación desde la cuenta de Scannion. Conserva `googleea122ba6fda5efe8.html` y `BingSiteAuth.xml` en la raíz. Ambos archivos se comprobaron por HTTP 200. La disponibilidad del archivo y la confirmación de propiedad se comprueban por separado.

## Pruebas de regresión en producción

Estas pruebas se ejecutaron en Chromium sobre la versión publicada. Las consultas DNS y de certificados se simularon para validar sus resultados y exportaciones. Repite las filas afectadas después de cada corrección.

| Módulo | Prueba y resultado esperado |
| --- | --- |
| Anonimización | Carga un CSV sintético de 24 filas con nombre, cédula, RUC, correo, teléfono y una celda de ejemplo `=1+1`. Gratis exporta 20 filas y neutraliza la fórmula en CSV. Pro permite sustitución ficticia y exporta 24 filas. Con un XLSX de dos hojas, la salida Pro conserva las dos hojas con datos protegidos. |
| Seguridad web | Revisa SPF, DMARC y MX. Valida el puntaje cuando las consultas son concluyentes. En Pro, prueba una consulta HTTPS, luego pega HSTS, CSP y X-Frame-Options de ejemplo. Abre el PDF exportado y confirma dominio y hallazgos. |
| Correos y logs | Carga un EML de prueba con cabeceras `Received`, `Authentication-Results`, remitentes con dominios distintos y un enlace cuyo texto oculta el destino. Confirma los hallazgos. Con un log sintético de 120 líneas, Gratis procesa 100 y Pro procesa las 120. Abre el PDF técnico. |
| Metadatos | Usa un JPG con EXIF, un PNG con un campo de software y un PDF con autor y XMP. Confirma los campos visibles. En Pro, descarga la copia de PNG y PDF y reábrela para comprobar que conserva el contenido y ya no muestra esos metadatos. Repite también la prueba con XMP malformado. |
| Textos LOPDP | Completa el formulario con una empresa ficticia. Gratis muestra el aviso de privacidad. En Pro, abre los archivos TXT y PDF y revisa el aviso, el consentimiento y el acuerdo de confidencialidad. |
| Subdominios | Importa JSON sintético con nombres únicos, duplicados, un comodín y un certificado expirado. Gratis muestra hasta 10 nombres. Pro lista nombres válidos, excluye los expirados y permite abrir ambos formatos de exportación, CSV y PDF. |
| Contraseñas | Genera una contraseña y una frase de paso. En Pro, genera un lote de 50 y comprueba el número de filas y que no haya duplicados en el CSV. Usa el lote únicamente para la prueba. |
| Licencia y navegación | Activa `SCAN-PRO-2026`, verifica **PRO ACTIVO** después de recargar y pulsa **Desactivar** para volver al plan gratuito. Revisa el selector de módulos con teclado y a 390 px de ancho. |

Al preparar una corrección, revisa `git diff --check`, prueba el flujo modificado y, después de desplegarlo, verifica que GitHub Pages sirve el commit correcto. No dependas de guiones ni archivos de prueba que solo existan en otra computadora.
