# Captacion y preferencias de correo

## Puntos de entrada

- `/newsletter`: correo unico, solicitud expresa de newsletter y PDF, alternativa de descarga directa sin suscripcion. Admite formulario nativo sin JavaScript.
- Registro Piquero: dos acciones de envío expresas, «Crear cuenta PIQUERO y recibir novedades» y «Crear cuenta PIQUERO sin newsletter», con un único control de aceptación de condiciones. Solo la acción comercial conserva el consentimiento y su versión; ambas crean la misma cuenta gratuita.
- Manifiesto y reserva/compra: opcion comercial separada de la solicitud principal.
- Footer y recurso de lectura: enlace a la newsletter.
- `/cuenta#comunicaciones`: activar o retirar comunicaciones con identidad de servidor y correo confirmado.

El PDF se entrega con Resend desde contacto@imperioes.com. El consentimiento se registra con la version aplicable; registro, newsletter y preferencias conservan ademas el texto. Un POST de registro requiere `registration_mode=newsletter|basic` y rechaza valores ausentes o desconocidos; la elección nunca se infiere del registro ni de la aceptación de términos. La peticion aceptada por el proveedor no equivale a una entrega o una apertura verificadas. Los reintentos de una misma solicitud no reenvian un recurso ya aceptado.

## Audiencias y automatizaciones

El editor de newsletter incluye `community` (cuentas verificadas con consentimiento) y `newsletter` (solicitudes expresas de newsletter/PDF aceptadas por el proveedor). La audiencia se normaliza, deduplica y comprueba contra las bajas al preparar y enviar. Los destinatarios anonimos del PDF no se presentan como cuentas verificadas.

La captacion del PDF no activa por si sola las series automaticas para contactos anonimos: estas siguen exigiendo cuenta verificada, consentimiento vinculado a la cuenta y los controles de aprobacion existentes. Las cuentas anteriores al corte solo entran en automatizaciones tras una nueva eleccion expresa desde Mi cuenta. No se habilita un envio masivo retrospectivo.

`marketing_suppressed_contacts` centraliza las bajas. Un nuevo consentimiento del titular verificado puede revocar una baja voluntaria anterior, conservando su historial. Nunca levanta bloqueos por rebote, queja o bloqueo manual. La baja persiste aunque se borre posteriormente la cuenta y suprime trabajos comerciales pendientes, no los avisos transaccionales de pedidos y pagos.

El embudo separa newsletter/PDF del manifiesto. Las visitas y etapas del navegador solo se registran con consentimiento de analitica y sin datos de formularios. Las solicitudes al proveedor son resultados de servidor distintos de esas sesiones.

## Medición de carritos desde el 5 de diciembre de 2026

El panel Embudo incluye «Carritos de camisetas» dentro del almacén privado `funnel_runs`. Distingue carrito observado, carrito con productos, clic en Finalizar compra, datos aceptados, Stripe preparado y pago confirmado al volver. También mide invitados sin identificar cuando aceptan analítica; un identificador aleatorio por pestaña no es una dirección de correo ni una persona única. La compra directa sigue en el recorrido Camisetas y no fabrica una adición al carrito.

La captura propia no depende de la carga de Google Analytics o Tag Manager. Las URL normales de reserva con `size` y `quantity` son medibles; nunca se envían los parámetros, datos del formulario, credenciales ni identificadores de pedido. Cada observación se guarda como pendiente en la pestaña y se envía en un lote `keepalive` inmediato. Solo se retira de la cola después de una respuesta correcta; las páginas siguientes reenvían las observaciones pendientes. El servidor deduplica las etapas por sesión. La retirada del permiso elimina los recorridos locales y detiene nuevas capturas; el borrado privado de `funnel_runs` mantiene los 90 días de retención existentes.

La recuperación identificada requiere una sesión de servidor con correo confirmado y los consentimientos vigentes comprobados por SQL. El inicio de checkout se captura por la acción explícita de compra. `cart_observed` permite observar el carrito tras iniciar sesión sin reanclar la secuencia al refrescar; vaciarlo suprime las recuperaciones pendientes. Ni una dirección escrita en el formulario ni un contacto histórico confirmado prueban por sí solos quién navega. Los invitados sin sesión permanecen anónimos y no reciben recordatorios por esta instrumentación.

La migración `066_ordered_commerce_intents.sql` ordena las intenciones de carrito, vaciado e inicio de pago con un cursor acotado en la fila privada ya existente. El navegador envía inmediatamente un identificador aleatorio de pestaña, secuencia y hora lógica; no espera a una petición anterior. SQL bloquea por usuario, descarta duplicados e intenciones antiguas y conserva la marca de vaciado, de modo que un vaciado antiguo no borra un checkout posterior ni un checkout antiguo lo resucita. Se aceptan como máximo cinco minutos de demora y treinta segundos de adelanto; este reloj no acredita identidad ni pago y los tiempos de actividad siguen siendo del servidor. Las observaciones no avanzan ese cursor. El cursor local caduca a los treinta minutos y se elimina al retirar analítica.

La API exige el cursor completo para las intenciones; un cuerpo antiguo `{kind}` no puede activar la llamada interna de servidor usada tras preparar Stripe. Durante la transición, el recorder heredado deja de modificar intenciones cuando ya existe un cursor ordenado: una página cacheada puede perder medición hasta recargarse, pero no borrar un estado posterior. Aplicar 065 y 066 antes de publicar el código, cada una en transacción y con checksum. `supabase/tests/066_ordered_commerce_intents.sql` comprueba ambas entregas invertidas, duplicados, legado, observaciones, permisos y ausencia de nuevos trabajos, pagos o correos dentro de una transacción reversible.

Los datos de analítica no demuestran una venta ni habilitan una campaña. El pago terminal se observa únicamente cuando la consulta privada del pedido devuelve `CONVERTED_TO_ORDER` para el pedido asociado al carrito local; la URL de éxito por sí sola no cuenta. Un pago sin retorno al sitio puede faltar en esa etapa. Por eso «Stripe preparado» no se clasifica como abandono y los cobros reales de Stripe se muestran por separado. Los recorridos recientes continúan en curso; los incompletos no se rellenan con etapas inventadas.

La migración `065_cart_funnel.sql` amplía el flujo y conserva permisos exclusivos de servidor. `supabase/tests/065_cart_funnel.sql` comprueba persistencia, duplicados, rutas privadas, privilegios y que medir no encola correos, dentro de una transacción reversible. `supabase/tests/065_cart_recovery_guards.sql` comprueba las exclusiones de recuperación con datos de pruebas. Ejecutar solo en el proyecto Test, con automatizaciones y tareas programadas desactivadas; este cambio no modifica su aprobación ni envía una campaña retrospectiva.

Pruebas dirigidas: `node --import tsx --test tests/cart-tracking.test.ts tests/funnel.test.ts tests/google-tag-manager.test.ts tests/email-automations.test.ts tests/automation-worker.test.ts tests/commercial-mail-coordinator.test.ts`. Incluyen consentimiento, navegador sin Google, navegación con una solicitud previa lenta, reenvío tras fallo, deduplicación, cohortes maduras y exclusiones comerciales. Estas pruebas no sustituyen una compra móvil completa con Stripe Test, pedido, inventario, webhook y correo acreditados.

## Verificacion y migracion

Usar Node 22.19 o superior. Ejecutar `npm run verify`, `npm run lint`, `npm run lint:admin`, `npm run test:integration` y `npm run test:email-preferences`.

La migracion es `supabase/migrations/040_email_marketing_preferences.sql`. Primero ejecutar `node scripts/verify-email-preferences-db.mjs` con `SUPABASE_TEST_WORKDIR` enlazado exclusivamente a `joicpkgvggfxzrdazisx`; las pruebas se revierten en transaccion. Aplicar con `node scripts/migrate-email-preferences.mjs --test --apply` y despues `node scripts/migrate-email-preferences.mjs --apply` desde el proyecto de produccion, tras verificar sus comprobaciones de entorno y datos.

No usar cuentas reales para simular consentimientos. `node scripts/verify-email-preferences.mjs --serve` abre una interfaz local aislada en el puerto 4328, con servicios simulados y sin correo ni pagos reales.
