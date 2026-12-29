# Scannion Pro en Cloudflare

Este servicio está separado del sitio estático. El directorio `_pro` queda fuera de la publicación de Jekyll con la configuración predeterminada de GitHub Pages. El código no contiene claves de clientes ni credenciales de Cloudflare.

## Estado actual

El Worker [scannion-pro](https://scannion-pro.scannion.workers.dev/health) y su base D1 ya están desplegados. Esta rama conecta el frontend a ese Worker y al producto de Gumroad. Antes de publicarla en GitHub Pages, verifica una licencia comercial válida de extremo a extremo. La publicación de Pages sigue saliendo de `main`.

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

- Ejecuta `node --test _pro/worker.test.mjs` con Node 22.13 o posterior. La prueba usa SQLite local y simula Gumroad. Cubre claves inválidas, producto incorrecto, sesiones falsas y vencidas, reembolsos, limitación de intentos y emisión, lectura y revocación de sesiones.
- La limitación del Worker reduce abuso. Los límites por ubicación de Cloudflare no son cuotas comerciales. La primera versión no impone un saldo de constancias por compra.
- La compra se vuelve a verificar en cada activación. La sesión dura hasta ocho horas. Un reembolso puede tardar hasta el vencimiento de sesiones existentes en reflejarse si no se verifica nuevamente la compra. Revocar una sesión en Scannion invalida ese token, no cancela una compra de Gumroad.
- Para verificar un informe, se introduce su código y se selecciona el PDF. La API devuelve la huella y la fecha de emisión. La comparación se hace localmente. Un código no expone una identidad ni el PDF.
- Las constancias son registros verificables en línea. Define la retención y los términos de la prestación antes del lanzamiento comercial.
