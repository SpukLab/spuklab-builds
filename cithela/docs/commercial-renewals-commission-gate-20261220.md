# CITHELA — cierre del circuito comercial (2026-12-20)
## Evidencia productiva, solo lectura
- El autoservicio y alta de vendedor están activos. 1 vendedor vinculado, 0 referidos al momento de la auditoría.
- Precio interno seleccionado: ARS 15.000/mes; no publicado. No confundir selección con habilitación de checkout.
- Existen en Supabase los endpoints real-checkout v5, real-status v8, production-readiness v8 y webhook v51. El checkout sigue limitado por flag y scope de piloto; la tabla real_intents es única por establecimiento.
- Existe 1 pago real registrado, 0 asociados a referidos. La tabla real_payments tiene UNIQUE(intent_id), y real_activate rechaza un segundo pago distinto con renewal_or_conflict_pending. No quitar esa restricción sin sustituir worker, activación y pruebas conjuntamente.
- Parte del código Edge productivo no está versionado en main. Antes de cambios funcionales, recuperar su fuente exacta y verificar el historial y los permisos, sin exportar secretos o datos de clientes.
## Entrega de esta rama
Política pura y tests para primer pago, renovación, intervalos contiguos, deduplicación, identidad del contrato, frescura de verificación y reversión. Preview de comisión 30% en las primeras tres mensualidades acreditadas; no equivale a saldo exigible ni orden de pago. Base propuesta: importe bruto acreditado antes de comisiones MP, sujeta a aprobación; una devolución no se sustituye automáticamente por una cuarta mensualidad.
## Siguiente gate: backend real
1. Migrar ledger de pagos a múltiples períodos por intent, con índices únicos de invoice/payment/event y período. Conservar pago piloto y prueba de rollback. Bloqueo transaccional por intent; no extender acceso si no hay evidencia acreditada. No deducir período de la fecha de recepción del evento.
2. Reconciliar cada factura y su pago contra el contrato y el webhook firmado; renovar acceso solo por intervalo verificado. Relectura de devoluciones, contracargos, cancelaciones, reintentos y estados fuera de orden. La política nueva necesita adaptador que normalice los hechos y confirme historial completo. No alimentar flags de verificación desde navegador.
3. Separar oferta comercial publicada, aceptación versionada, snapshot inmutable y creación idempotente. El alcance público requiere identidad de titular, precio servidor, prueba de consentimiento, cancelación verificable y flag independiente del piloto. No habilitar el piloto para todos.
4. Comisiones: almacenar evidencia y estados de revisión, liquidación y reversión de forma durable; panel del vendedor solo de su atribución. No pagos automáticos en esta etapa. Probar dos vendedores, alta real por enlace (incluido retorno email/OAuth con ref), primera contratación y renovaciones simuladas.
5. Tras validar todo: publicar tarifa y CTA; cobrar únicamente tras consentimiento expreso. Mantener el trial de 15 días sin tarjeta ni renovación automática.
## Referencias
https://www.mercadopago.com.ar/developers/es/docs/subscriptions/subscription-notifications
https://www.mercadopago.com.ar/developers/es/docs/subscriptions/subscription-management
## No se cambia producción
No se ejecuta SQL, no se crean suscripciones, ni se publican precios, ni se habilitan cargos o liquidaciones.
