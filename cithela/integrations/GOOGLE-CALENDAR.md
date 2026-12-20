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
