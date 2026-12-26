# Prueba CITHELA de 20 días — candidato de relanzamiento

## Alcance
Nuevas agendas autorizadas desde bootstrap reciben 20 días sin tarjeta ni renovación automática. Se aceptan duraciones históricas de 7/15 días y se preservan exactamente sus vencimientos, condiciones y transacciones. Las invitaciones siguen teniendo su vigencia separada (no se renuevan). Se mantiene el control de identidad, cupos, CAPTCHA y consentimiento. Los permisos de módulos y las condiciones de contratación no cambian en este bloque. No se promete acceso a módulos todavía en piloto ni se habilitan cobros.

## Orden de lanzamiento (NO ejecutar desde CI)
1. Comparar la definición productiva de bootstrap y el constraint con la versión del PR; revisar backup/restore y el estado de admisión. Verificar test PostgreSQL aislado y UI.
2. En una ventana coordinada, aplicar únicamente el SQL revisado `supabase/commercial-trial-20-days-20261226.sql` con mecanismo de migración autorizado. Comprobar de solo lectura duración y versión de condiciones, que entitlements anteriores y vigencias de onboarding no cambian, sin modificar cupos.
3. Publicar el alta y las condiciones del mismo PR después de confirmar el servidor. La nueva interfaz exige la versión de términos esperada; un servidor viejo no autoriza el inicio bajo el texto de 20 días. Las autorizaciones ya vigentes conservan reanudación. Verificar nuevo alta ficticia QA, reserva, fecha exacta, no cobro ni cambio de cuenta existente.
4. Sólo después publicar web comercial 20 días. Los precios y la activación general de Calendar no forman parte de este bloque.

Si hay discrepancias, detener publicación comercial; no quitar el nuevo valor del constraint si ya existe una prueba de 20 días. Ante rollback, mantener vencimientos existentes y permitir el valor 20. Nunca editar ni borrar entitlements existentes para revertir.
