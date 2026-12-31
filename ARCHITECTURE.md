# Scannion

Suite estática para GitHub Pages. La raíz de publicación contiene los archivos de aplicación que figuran en este documento. Los documentos y entradas se procesan en memoria y las exportaciones se crean como archivos locales. Para probar la misma configuración de seguridad que en producción, sirve la raíz por HTTP local o HTTPS.

## Archivos y dependencias

| Archivo | Responsabilidad |
| --- | --- |
| `index.html` | Pestañas, formularios, modal, política de contenido y fuentes oficiales. |
| `styles.css` | Interfaz oscura, adaptable y con estados visibles de teclado. |
| `app.js` | Activación, navegación, descarga y generación de PDF compartida. |
| `anonymization.js` | Reglas compartidas de detección y transformación para vista previa y exportación. |
| `file-processing.worker.js` | Lectura, análisis y exportación de archivos en un Web Worker cancelable. |
| `https-audit.worker.js` | Consulta HEAD opcional en un Web Worker separado. |
| `modules-core.js` | Anonimizador, DNS y auditoría de cabeceras, análisis de correos y registros. |
| `modules-extended.js` | Metadatos, plantillas legales, inventario de certificados, contraseñas y auditor de suplantación. |
| `analitica.html`, `analytics.js` | Página informativa de analítica opcional, separada de las herramientas. |
| `filtro-ia.html`, `filtro-ia.js` | Seudonimización reversible de texto, con revisión manual y mapa en memoria. |

La página carga jsPDF con `defer`. El Web Worker de archivos carga SheetJS, EXIF-js y PDF-lib cuando la operación los requiere. El controlador emite `scannion:plan` al inicializar o cambiar de plan. Las funciones de exportación comprueban el estado vigente.

| Dependencia CDN | Uso |
| --- | --- |
| [SheetJS](https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js) | Lectura y escritura de CSV/XLSX. |
| [jsPDF 4.2.1](https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js) | Informes y paquetes PDF de texto, con fuente Helvetica estándar. |
| [EXIF-js](https://cdn.jsdelivr.net/npm/exif-js@2.3.0/exif.min.js) | Etiquetas EXIF JPEG y EXIF embebido en PNG. |
| [PDF-lib](https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js) | Propiedades de PDF y eliminación de bloques de metadatos. Canvas recodifica las imágenes. |

Las bibliotecas usan versiones fijas e integridad SHA-384. La página verifica jsPDF mediante SRI y el Web Worker verifica las demás bibliotecas al descargarlas, antes de ejecutarlas. Registra la versión, la URL y el hash al actualizar. Antes de publicar, comprueba las importaciones y exportaciones en el navegador.

La CSP de la portada limita las conexiones a Google DNS, crt.sh y la API de licencias y constancias. El Web Worker de archivos contacta los CDN para descargar las bibliotecas. El Web Worker de HTTPS contacta únicamente el dominio solicitado para una consulta HEAD iniciada por el usuario, sin credenciales ni redirecciones. CORS puede impedir la lectura y, en ese caso, se pueden pegar las cabeceras. Microsoft Clarity solo se carga con consentimiento en `analitica.html`. GitHub Pages entrega la CSP de las páginas mediante HTML. La protección contra incrustación con `frame-ancestors` se configura mediante una cabecera de respuesta del alojamiento.

El botón de compra solo admite URLs HTTPS de producto de `ionec.gumroad.com` sin parámetros ni fragmentos. La tarjeta se ingresa en Gumroad. Esta verificación protege de errores de configuración mientras el código publicado es confiable. La protección de las cuentas y de la rama de publicación se configura por separado.

El filtro reversible se sirve como una página independiente. Su CSP bloquea las conexiones de red y no carga analítica ni bibliotecas externas. El texto original, las etiquetas y sus correspondencias se conservan en memoria. Una segunda generación reemplaza la correspondencia anterior. El resultado es seudonimizado, por lo que debes revisar también el contexto antes de copiarlo.

## Planes

| Módulo | Gratis | Pro |
| --- | --- | --- |
| Anonimizador | Máscara y primeras 20 filas de la hoja seleccionada. | Sustitución sintética, CSV completo de la hoja activa o XLSX completo con todas las hojas. |
| Seguridad web | SPF, MX, DMARC y puntaje orientativo. | Evaluación de cabeceras por HTTPS cuando CORS lo permite, evaluación de cabeceras pegadas y PDF. |
| Correos y logs | Hasta 100 líneas. | Todas las líneas disponibles en memoria y PDF técnico. |
| Metadatos | Inspección de JPG, PNG y PDF. | Copia recodificada en imágenes y limpieza de propiedades, bloques de metadatos y adjuntos declarados en PDF. |
| Textos legales | Vista previa del borrador de aviso. | Aviso, consentimiento y confidencialidad en PDF y TXT. |
| Certificados | Hasta 10 nombres únicos observados. | Inventario completo de nombres observados con certificados vigentes, en CSV/PDF. |
| Contraseñas | Evaluación básica y generación de claves y frases. | Hasta 50 claves temporales por lote y exportación local CSV. |
| Suplantación | Autoevaluación local y hallazgos en pantalla. | Plan de acción en PDF con responsables sugeridos y evidencia a reunir. |

## Activación comercial

La nueva integración usa Cloudflare Worker y D1 en [_pro](_pro). El navegador envía la clave al Worker, que verifica con Gumroad el producto y el estado de la compra. D1 conserva el identificador de venta, la fecha de verificación y sesiones temporales con el token almacenado como huella. No se guardan claves de Gumroad, correos ni documentos. La sesión se mantiene en memoria del navegador y vence en un máximo de ocho horas.

La emisión de constancias es la prestación controlada por el servidor. El navegador genera el PDF y envía su huella SHA-256 si el usuario pide emitir una constancia. D1 registra la huella y un código aleatorio. Un tercero puede usar ese código y comparar el PDF localmente. El resultado acredita coincidencia con una huella registrada en línea, sin avalar el contenido del informe. El resto de las herramientas sigue ejecutándose en el navegador y su interfaz no constituye un control de acceso del servidor.

Los planes nuevos aplican 30 o 180 días exactos desde la compra de Gumroad. Las compras del plan largo anteriores a `GUMROAD_PRO180_START_AT` conservan su vencimiento original. D1 vincula cada compra nueva a la huella de un perfil de navegador a la vez. La IP se usa para limitar intentos de activación. Una transferencia autorizada desde el navegador anterior libera el registro y revoca la sesión. El producto de 30 días reutiliza el ID anterior. Cloudflare conserva las condiciones de las compras anteriores al 30 de diciembre de 2026 a las 00:00 en Ecuador y asigna 30 días a las compras desde esa fecha.

Consulta [el procedimiento de despliegue](_pro/README.md). El frontend ignora las activaciones de prueba antiguas y elimina su preferencia local al cargar.

## Límites operativos

- Los Web Workers ofrecen cancelación y un tiempo máximo de 25 segundos por operación. Los límites de entrada son 8 MiB para hojas de cálculo, 4 MiB para correos y logs y 16 MiB para PDF e imágenes. Las imágenes admiten hasta 24 megapíxeles. El XLSX admite hasta 32 hojas, 300 000 celdas y 48 MiB descomprimidos. La vista previa de metadatos PNG y XMP tiene un presupuesto de 2 MiB por archivo y de 1 MiB por bloque de texto. El límite XMP se aplica a la inspección de metadatos, mientras PDF-lib analiza internamente otros objetos del PDF en el Web Worker.

- Los resultados DNS parciales y NXDOMAIN quedan sin puntaje final. HSTS, CSP y X-Frame-Options ocultos por CORS requieren evidencia manual. La herramienta no enumera versiones TLS ni información del certificado mediante JavaScript.
- crt.sh puede limitar consultas o no compartir sus respuestas con otros orígenes. Se admite pegar su JSON. Las fechas se evalúan en UTC; el inventario excluye patrones comodín y no comprueba que existan sitios activos.
- Revisar el resultado de anonimizar. Las reglas son heurísticas y los reemplazos sintéticos no son identificadores oficiales. CSV exportado neutraliza prefijos de fórmula.
- La limpieza de archivos conserva su contenido. Los PDF pueden contener información sensible en texto, formularios, anotaciones u objetos dentro de su contenido. Se eliminan propiedades y referencias de metadatos detectables, sin aplanar páginas. Las imágenes se recodifican, lo que puede cambiar su apariencia.
- Las plantillas legales requieren revisión y completar los datos aplicables antes de usar. [LOPDP, fuente oficial](https://www.spdp.gob.ec/docs/normativa/lopdp/lopdp/)
- El tiempo de adivinación es un modelo para claves generadas uniformemente, con una tasa fija ilustrativa. El evaluador incluye la referencia de longitud para factor único de [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html). Los CSV de contraseñas contienen texto claro. Usa un gestor autorizado para transferir y almacenar estas credenciales.
