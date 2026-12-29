# Scannion

Suite estática para GitHub Pages. La raíz de publicación contiene los cinco archivos de aplicación que figuran en este documento. Los documentos y entradas se procesan en memoria y las exportaciones se crean como archivos locales. Para probar la misma configuración de seguridad que en producción, sirve la raíz por HTTP local o HTTPS.

## Archivos y dependencias

| Archivo | Responsabilidad |
| --- | --- |
| `index.html` | Pestañas, formularios, modal, política de contenido y fuentes oficiales. |
| `styles.css` | Interfaz oscura, adaptable y con estados visibles de teclado. |
| `app.js` | Activación, navegación, descarga y generación de PDF compartida. |
| `modules-core.js` | Anonimizador, DNS y auditoría de cabeceras, análisis de correos y registros. |
| `modules-extended.js` | Metadatos, plantillas legales, inventario de certificados y contraseñas. |

Las dependencias se cargan con `defer` antes de los módulos. El controlador emite `scannion:plan` al inicializar o cambiar de plan. Las funciones de exportación comprueban el estado vigente.

| Dependencia CDN | Uso |
| --- | --- |
| [SheetJS](https://cdn.sheetjs.com/xlsx-latest/package/dist/xlsx.full.min.js) | Lectura y escritura de CSV/XLSX. |
| [jsPDF 2.5.1](https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js) | Informes y paquetes PDF de texto, con fuente Helvetica estándar. |
| [EXIF-js](https://cdn.jsdelivr.net/npm/exif-js) | Etiquetas EXIF JPEG y EXIF embebido en PNG. |
| [PDF-lib](https://unpkg.com/pdf-lib/dist/pdf-lib.min.js) | Propiedades de PDF y eliminación de bloques de metadatos. Canvas recodifica las imágenes. |

Los scripts CDN se ejecutan en el origen de la página. Revisa estas dependencias antes de actualizarlas o introducir otras. Los únicos destinos previstos de consultas son los CDN al cargar, Gumroad al verificar una clave comercial, Google DNS y crt.sh al buscar un dominio y el dominio solicitado si se ejecuta la auditoría HTTPS. Microsoft Clarity recibe analítica de uso solo si el visitante la activa desde el pie de página. La preferencia se guarda localmente, se enmascaran las herramientas y el modal de licencia, y el consentimiento de publicidad se mantiene denegado. No hay intermediario CORS.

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

## Activación comercial

El botón abre la [ficha de Scannion Pro](https://ionec.gumroad.com/l/pro). Para dirigir compras a un producto concreto, configura su enlace en `GUMROAD_PRODUCT_URL` y verifica que `GUMROAD_PRODUCT_ID` corresponda al mismo producto en `app.js`. En Gumroad, habilita las claves de licencia y mantén el texto del botón alineado con el precio del producto. La verificación usa POST con `product_id`, `license_key` e `increment_uses_count=false`. El navegador guarda la fuente de activación, el producto y, si viene informado, el vencimiento. Una activación guardada no se revalida en segundo plano porque la clave no se guarda. [Documentación de Gumroad](https://gumroad.com/help/article/76-license-keys)

`SCAN-PRO-2026` activa la demostración solicitada y está disponible en el código estático. Los controles Free/Pro se ejecutan en el navegador y pueden modificarse en él. Para vender acceso exclusivo, la demo y el control comercial deben revisarse antes del lanzamiento.

## Límites operativos

- Los resultados DNS parciales y NXDOMAIN quedan sin puntaje final. HSTS, CSP y X-Frame-Options ocultos por CORS requieren evidencia manual. La herramienta no enumera versiones TLS ni información del certificado mediante JavaScript.
- crt.sh puede limitar consultas o no compartir sus respuestas con otros orígenes. Se admite pegar su JSON. Las fechas se evalúan en UTC; el inventario excluye patrones comodín y no comprueba que existan sitios activos.
- Revisar el resultado de anonimizar. Las reglas son heurísticas y los reemplazos sintéticos no son identificadores oficiales. CSV exportado neutraliza prefijos de fórmula.
- La limpieza de archivos conserva su contenido. Los PDF pueden contener información sensible en texto, formularios, anotaciones u objetos dentro de su contenido. Se eliminan propiedades y referencias de metadatos detectables, sin aplanar páginas. Las imágenes se recodifican, lo que puede cambiar su apariencia.
- Las plantillas legales requieren revisión y completar los datos aplicables antes de usar. [LOPDP, fuente oficial](https://www.spdp.gob.ec/docs/normativa/lopdp/lopdp/)
- El tiempo de adivinación es un modelo para claves generadas uniformemente, con una tasa fija ilustrativa. El evaluador incluye la referencia de longitud para factor único de [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html). Los CSV de contraseñas contienen texto claro. Usa un gestor autorizado para transferir y almacenar estas credenciales.
