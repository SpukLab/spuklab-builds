# CITHELA Partners — piloto comercial
- Primera etapa: autorización administrativa por correo, sesión independiente, enlace personal, atribución voluntaria antes del alta, consulta de referidos y pruebas.
- Sin membresía profesional, acceso a pacientes, agenda, teléfonos, correos de referidos ni información clínica.
- Alta del vendedor: administrador registra correo normalizado y nombre mediante operación privilegiada revisada; el vendedor recibe enlace de acceso usando Auth, con CAPTCHA. No enviar claves ni abrir permisos públicos.
- El enlace lleva a alta-autoservicio con ref UUID. No evita CAPTCHA, cupo, términos ni verificación. No se cambia la titularidad de una atribución ya registrada.
- Comisión acordada: 30% de las primeras tres mensualidades del Básico efectivamente acreditadas. No contar prueba, cobros de prueba, duplicados, cancelaciones o devoluciones. Fase 2: conciliar identificador de pago, importe real, moneda, período, reversión, liquidación e idempotencia; no pagar ni mostrar saldo antes de verificar estas fuentes.
- Pendiente validar redirect allowlist para partners.html y conservación de ref en email y Google; probar iPhone, dos vendedores, acceso denegado, sesión de agenda separada y atribución. SQL en sql-review; no ejecutar en producción hasta pasar CI/QA. El frontend depende de la migración y no debe publicarse antes.
