# Scannion Pro en Cloudflare

Este servicio está separado del sitio estático. El directorio `_pro` queda fuera de la publicación de Jekyll con la configuración predeterminada de GitHub Pages. El código no contiene claves de clientes ni credenciales de Cloudflare.

## Estado actual

El Worker [scannion-pro](https://scannion-pro.scannion.workers.dev/health) y su base D1 ya están desplegados. El frontend en `main` conecta con ese Worker y el producto de Gumroad. Verifica una licencia comercial válida de extremo a extremo para completar la prueba de compra.

## Configurar los nuevos planes

- Gumroad tiene dos productos de pago único: [Pro 30 días ($9)](https://ionec.gumroad.com/l/pro-30-dias) y [Pro 180 días ($39)](https://ionec.gumroad.com/l/pro-180-dias). Sus IDs están en `GUMROAD_PRODUCT_30_ID` y `GUMROAD_PRODUCT_6_ID`. El producto de 180 días tiene un ID propio. [Licencias de Gumroad](https://gumroad.com/help/article/76-license-keys)
- El producto de 30 días reutiliza el ID anterior, que también se conserva en `GUMROAD_PRODUCT_ID`. El Worker decide el plazo para ese ID usando la fecha de compra verificada. Antes del 30 de diciembre de 2026 a las 00:00 en Ecuador se mantienen las condiciones originales. Desde ese momento se aplica Pro 30 días. Cambiar la opción del modal no cambia las condiciones.
- Las metas `scannion-pro-purchase-pro30` y `scannion-pro-purchase-pro6` enlazan las dos fichas. Usa una compra de prueba por producto para confirmar que Gumroad genera una clave que el Worker puede verificar. No uses una tarjeta ni compartas esas claves. [Compra de prueba](https://gumroad.com/help/article/62-testing-a-purchase)
- Para los planes nuevos, el plazo se cuenta desde `sale_timestamp` de Gumroad. Son 30 o 180 días exactos. El producto de 180 días conserva los seis meses naturales en UTC para compras anteriores a `GUMROAD_PRO180_START_AT`. La sesión de hasta ocho horas no puede extenderse más allá del vencimiento del plan.
- Cada compra nueva se vincula a un perfil de navegador en la primera activación. En otro perfil se rechaza aunque ambos compartan IP. Para transferir desde un navegador accesible, activa allí y usa **Gestionar Licencia Pro → Liberar este navegador**. El cierre de sesión habitual mantiene la vinculación. Si se pierde el perfil original, el vendedor debe verificar la compra antes de liberar el registro y revocar sus sesiones en D1.
- El Worker limita intentos por IP y por huella de clave. La IP no identifica el navegador, no impide usar la licencia desde otra red en el mismo perfil y no se guarda en D1. El navegador guarda un identificador aleatorio de vinculación y D1 conserva su huella. No se registran huellas del hardware.

## Preparar la publicación

1. Abre el producto Pro en Gumroad. Habilita el bloque **License key**, confirma su ID y copia la URL pública del producto. La portada de Gumroad no sirve como enlace de compra. [Licencias de Gumroad](https://gumroad.com/help/article/76-license-keys)
2. Autoriza Wrangler con `npx wrangler@4.177.0 login --device --browser=false --scopes account:read user:read workers:write workers_scripts:write workers_routes:write d1:write`. Comprueba cuál es la cuenta con `npx wrangler@4.177.0 whoami`. No copies credenciales al repositorio.
3. Si despliegas en otra cuenta, crea una base con `npx wrangler@4.177.0 d1 create scannion-pro --config _pro/wrangler.toml` y configura su UUID en `database_id`. La base actual ya está asociada. Confirma el ID de producto en `GUMROAD_PRODUCT_ID`; ambos son identificadores de configuración.
4. Aplica el esquema y despliega:
   ```sh
   npx wrangler@4.177.0 d1 migrations apply scannion-pro --remote --config _pro/wrangler.toml
   npx wrangler@4.177.0 deploy --config _pro/wrangler.toml
   ```
5. Verifica que la URL HTTPS del Worker responde `{"status":"ok"}` en `/health`. Desde un entorno de pruebas del frontend, facilita temporalmente su origen en un Worker de pruebas o prueba con respuestas simuladas. En la cuenta de Gumroad, usa una licencia comercial autorizada para confirmar la compra, la emisión y la verificación. No publiques claves en commits ni en el chat.
6. Para conectar producción, completa en `index.html` los metadatos `scannion-pro-api` (la URL HTTPS del Worker, sin ruta) y `scannion-pro-purchase` (la URL pública del producto en Gumroad). Publica ese HTML y los scripts juntos. Con la URL de compra vacía, se oculta el botón en lugar de abrir la portada de Gumroad.

## Pruebas y operación

- Ejecuta `node --test _pro/worker.test.mjs` con Node 22.13 o posterior. La prueba usa SQLite local y simula Gumroad. Cubre claves inválidas, producto incorrecto, vencimiento de ambos plazos, navegador distinto con la misma IP, mismo navegador desde otra red, liberación, reembolsos, limitación de intentos y constancias.
- La limitación del Worker reduce abuso. Los límites por ubicación de Cloudflare no son cuotas comerciales. La primera versión no impone un saldo de constancias por compra.
- La compra se vuelve a verificar en cada activación. La sesión dura hasta ocho horas. Un reembolso puede tardar hasta el vencimiento de sesiones existentes en reflejarse si no se verifica nuevamente la compra. Revocar una sesión en Scannion invalida ese token, no cancela una compra de Gumroad.
- Para verificar un informe, se introduce su código y se selecciona el PDF. La API devuelve la huella y la fecha de emisión. La comparación se hace localmente. Un código no expone una identidad ni el PDF.
- Las constancias son registros verificables en línea. Define la retención y los términos de la prestación antes del lanzamiento comercial.
