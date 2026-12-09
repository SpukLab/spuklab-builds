# CITHELA — condiciones comerciales por servicio (etapa 2 de #281)

## Alcance del PR
Motor puro de cálculo candidato, no conectado a producción ni a los precios visibles. Reutiliza la identidad del servicio, no crea otro catálogo. Los convenios, membresías, promociones y cupones comparten una estructura de regla; cobertura de salud continúa separada en el backend actual.

## Política inicial propuesta (pendiente de aprobación)
- Una sola condición comercial explícita por servicio; no acumulación ni descuentos automáticos. Precio especial fijo, descuento fijo o porcentaje.
- Moneda de la tarifa base, importes enteros en unidad menor, porcentaje en puntos básicos. Nunca un total negativo. Descuento de 100% permitido técnicamente (no equivale a permitir reservas gratuitas: sujeto a controles del producto).
- Vigencia inicio inclusivo, fin exclusivo, reloj de servidor. Cualquier condición exige elegibilidad resuelta en servidor, incluso una promoción pública.
- Snapshot conserva identidad/versiones de servicio y regla, moneda, precio base, descuento, total e instante. Cambios posteriores no recalculan reservas ni presupuestos históricos.

## Próximas integraciones antes de habilitar
1. Definir fuente única de tarifa base y revisión, migración compatible con catálogo de presupuestos y servicios. No alterar tarifas históricas.
2. Tablas privadas y autorización por establecimiento, RPC por rol, revisión optimista y auditoría; condiciones/códigos y validación de pertenencia resueltos en backend. No confiar en precios, identidad ni elegibilidad enviados por navegador.
3. Para cupones: código no público en listados, normalización, límites y consumo transaccional/idempotente por reserva, prevención de abuso y regla de cancelación. Validar promociones con vigencia y elegibilidad.
4. Editor desde Servicios con simulación previa. No mostrar condiciones a perfiles no habilitados. Integrar presupuestos y reservas usando cálculo autoritativo, snapshot y controles de revisión.
5. Verificar aislamiento, simultaneidad, expiración, revocación y persistencia. Mantener tarifas sanitarias y permisos existentes. Aprobación del piloto y de políticas antes de publicación.

Sin datos reales, nuevas tablas, cambios de permisos o cobros en esta etapa. No anunciar cupones como función disponible en la web.
