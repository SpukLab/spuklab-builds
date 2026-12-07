# Piloto aislado de ChronoMed en Cloudflare

Solo para tres avisos ficticios. No importar perfiles, medicación ni horarios reales. No modificar GitHub Pages, Render ni CITHELA.

## Publicación en un espacio autorizado

Usar una cuenta de SpukLab y confirmar Workers Free antes de desplegar. No activar un plan pago. Desplegar este directorio de la rama de staging con Wrangler autenticado y **sin** `--temporary`, usando el nombre aislado definido en `wrangler.jsonc`. Confirmar antes que el nombre no exista en esa cuenta o que pertenezca al piloto. El primer despliegue sin variables devuelve 503 y no habilita suscripciones.

Ejecutar `npm ci` y `npm test`. Una vez conocida la URL estable, cargar mediante un archivo temporal privado con `wrangler deploy --secrets-file <archivo>`:

- `PILOT_ORIGIN`: origen HTTPS exacto, sin barra final.
- `PILOT_CODE`: código aleatorio de al menos 20 caracteres, para compartir solo en privado.
- `VAPID_SUBJECT`: correo de contacto autorizado o URL HTTPS del proyecto.
- `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`: par exclusivo del piloto. Generar una sola vez con `web-push`; mantener el mismo par al actualizar el código. No registrar ni enviar la clave privada.

Borrar el archivo temporal. No poner secretos en GitHub, el navegador ni los registros. Verificar que carguen /, /manifest.json, /sw.js y /key; esto no constituye confirmación de entrega.

## Validación en iPhone

1. Instalar el nuevo origen desde Safari y abrir su ícono. Ingresar el código privado y activar notificaciones con el botón visible.
2. Programar A, B y C (+2, +3, +4 min), cancelar B y bloquear el iPhone. Confirmar en pantalla bloqueada exactamente un A y un C y ningún B.
3. Volver a abrir el piloto y consultar A, B y C. La aceptación del proveedor no reemplaza la verificación visual. Repetir en otro momento, sin reinstalar el ícono.
4. No trasladar esto a tomas reales en base a este piloto. Los avisos tienen un horizonte de 10 minutos, y ante un resultado incierto no se reintenta automáticamente para evitar duplicados.

El servidor recibe la hora, el identificador ficticio y la suscripción Web Push. El estado se conserva durante la prueba y la suscripción se borra de la cola al cancelar, expirar o iniciar el envío. No verificar con suscripciones ajenas.
