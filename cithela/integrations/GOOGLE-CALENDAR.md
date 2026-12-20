# Google Calendar — fase 1 (propuesta, no activa)

- CITHELA mantiene la autoridad sobre disponibilidad, turnos y bloqueos. Integración opcional, por establecimiento y recurso/profesional, independiente de Google Sign-In y sin cambiar altas.
- Permiso mínimo: calendar.app.created, calendario secundario privado creado por CITHELA; no leer otros calendarios. Solo salida CITHELA → Calendar.
- OAuth servidor: autorización explícita, state de un solo uso vinculado a identidad y establecimiento, PKCE, callback validado, offline access; guardar refresh tokens cifrados en backend, nunca en navegador ni logs. Verificar permisos, titularidad y rol en cada operación. No usar tokens del login.
- Crear conexión única por tenant/recurso; elegir profesional mediante autorización comprobada por servidor. Guardar calendar ID, estado, último éxito y errores sanitizados. Desconectar revocando tokens; informar al titular sobre eventos ya exportados. Sin borrados masivos automáticos.
- Proyectar únicamente identificador opaco, horario y título genérico. Sin datos de pacientes, servicio, motivo, notas ni invitados. No habilitar exportación clínica sin revisión de privacidad.
- La proyección requiere tenant_id y resource_id de la fila obtenida por backend; nunca confiar en JSON del cliente. IDs estables según formato de Google.
- Cola transaccional duradera posterior al cambio de turno; serializar por conexión/turno, releer estado actual, resolver cambios de recurso eliminando evento anterior; reintentos con backoff y reconciliación. Insert con ID estable; en conflicto comprobar propiedad y actualizar; DELETE 404/410 tratar como ausente tras validar conexión. No afectar la reserva si Google falla.
- Interfaz futura: Configuración > Integraciones > Google Calendar: conectar, estado, última sincronización, desconectar. Por defecto desactivada. Sin calendario compartido entre establecimientos.
- Antes de activar: habilitar API, configurar OAuth y consentimiento/verificación si corresponde; revisar política de datos Google y privacidad; implementar backend, cola y UI; probar reprogramación, cancelación, reasignación, revocación, duplicados, caída de Google, cambio de huso y aislamiento. No hay sincronización real en este PR.
- Fase posterior: consultar disponibilidad externa con autorización adicional y definir reglas de bloqueos; no asumir que Calendar modifica CITHELA.
- Prueba unitaria: node --test cithela/integrations/google-calendar-projection.test.mjs

Referencias:
https://developers.google.com/workspace/calendar/api/auth
https://developers.google.com/workspace/calendar/api/v3/reference/events
https://developers.google.com/identity/protocols/oauth2/web-server

## Continuidad 20/12/2026
Recuperada la base del PR #292 sobre main actual. Estructura de appointments, resources, membresías y estados comprobada en Supabase en solo lectura. El transporte usa calendario secundario creado por la aplicación, marca privada de propiedad por conexión/evento, ETag/If-Match, creación idempotente, reprogramación y cancelación. No se envían invitados, datos clínicos ni recordatorios por defecto. Ante conflicto ajeno o credenciales vencidas, se detiene; no escribe en el calendario principal. La autorización OAuth, almacenamiento cifrado, cola/worker y pantalla de conexión siguen pendientes; ninguna integración activa todavía. Esta fase solo exporta CITHELA a Google; los eventos personales de Google no bloquean disponibilidad hasta una autorización separada.

## Piloto de conexión (20/12/2026)
Interfaz integrada en Ajustes → Integraciones → Google Calendar, solo titulares cloud. Consulta explícita de estado, inicio OAuth y confirmación al volver en la misma pestaña/sesión. Callback fijo retorna por fragmento y se elimina antes del SDK; código solo en memoria. RPC verifica el mismo actor, membresía y recurso. El token de renovación se cifra y persiste antes de crear el calendario; resultados ambiguos quedan para revisión, no se reintentan a ciegas. Los dos endpoints están preparados pero NO desplegados. La conexión no exporta turnos aún.
### Configuración Google Cloud (solo cuando se habilite el piloto)
1. Crear un cliente OAuth web separado del login de CITHELA; habilitar Google Calendar API. En Google Auth Platform → Clients → cliente web, agregar URI de redirección exacta: https://mcqknmqhtmihegmifuka.supabase.co/functions/v1/cithela-google-calendar-callback . No modificar el callback de Google Sign-In.
2. En Audience, configurar usuario de prueba y en Data Access solicitar exclusivamente https://www.googleapis.com/auth/calendar.app.created . Revisar branding, privacidad y verificación antes de ofrecer a todos. En modo Testing externo los refresh tokens para este permiso normalmente caducan a los siete días.
3. Configurar únicamente en secretos Edge: CITHELA_GOOGLE_CALENDAR_CLIENT_ID, CITHELA_GOOGLE_CALENDAR_CLIENT_SECRET, CITHELA_GOOGLE_CALENDAR_ENCRYPTION_KEY (32 bytes aleatorios base64url sin padding), CITHELA_GOOGLE_CALENDAR_PILOT_OWNER_ID (UUID del titular autorizado). CITHELA_GOOGLE_CALENDAR_PILOT_ENABLED permanece false hasta completar revocación/desconexión y comprobar entorno de prueba. No introducir secretos en HTML, GitHub o chat.
4. Desplegar migración y funciones con JWT en cithela-google-calendar; callback público sin JWT porque únicamente redirige a URL fija y no accede al backend. Probar autorización, cancelación, reintento, revocación y sesión distinta con cuenta piloto autorizada. Falta el worker, renovación del token, desconexión/revocación y pruebas reales de turnos. No anunciar sincronización comercial hasta completar estos controles.
Referencias oficiales: https://developers.google.com/workspace/calendar/api/auth ; https://developers.google.com/identity/protocols/oauth2/web-server ; https://developers.google.com/identity/protocols/oauth2/ ; https://developers.google.com/workspace/calendar/api/v3/reference/calendars/insert .
