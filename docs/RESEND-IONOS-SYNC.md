# Copias de Resend en IONOS

La tarea `imperio-resend-ionos-sync` descubre cada minuto los mensajes enviados y recibidos por Resend. Copia los enviados en la carpeta IMAP con atributo `\Sent` y los recibidos en `INBOX` de la cuenta corporativa. No cambia los MX del dominio ni envía o reenvía mensajes a destinatarios.

La migración `062_resend_ionos_sync.sql` crea una cola privada y una configuración inicialmente desactivada. El endpoint `POST /api/resend-ionos-maintenance` exige el secreto de mantenimiento existente. Reutiliza la clave de Resend y la contraseña de IONOS guardada en Vault; no hay credenciales nuevas en el repositorio.

El descubrimiento recorre todas las páginas disponibles y vuelve a consultar los mensajes recientes durante la recuperación histórica. El historial recuperable depende de lo que conserve Resend. Los recibidos utilizan su MIME original cuando está disponible; los enviados se reconstruyen a partir de los cuerpos, direcciones, fecha, Message-ID y todos los adjuntos recuperados. Un mensaje incompleto no se da por copiado.

Cada trabajo tiene una clave única por dirección e ID de Resend y un claim temporal. Antes de añadir una copia, se comprueban las cabeceras exactas para detectar mensajes existentes. Se conserva la fecha y los recibidos nuevos quedan sin leer. Solo se confirma la copia después de localizarla en IONOS con UID y UIDVALIDITY válidos. Un fallo después de añadirla se recupera comprobando si ya existe, sin volver a enviarla al destinatario.

La cola almacena identificadores y justificantes de copia, sin cuerpos, destinatarios ni contraseñas. `copied` acredita una copia en IONOS; no acredita la entrega ni la lectura por el destinatario original. `unavailable` indica contenido que Resend ya no permite recuperar; `skipped` conserva los mensajes cancelados; `failed` se reintenta con espera progresiva hasta una hora.

Para consultar el estado con acceso de servicio:

```sql
select direction,status,count(*) from public.resend_ionos_copies group by direction,status;
select enabled,sent_discovered_at,received_discovered_at from public.resend_ionos_sync_runtime;
```

Para activar o detener únicamente estas copias:

```sql
update public.resend_ionos_sync_runtime set enabled=true where id=true;
-- Para detenerlas, cambiar true por false. No borra mensajes ni envía correos.
```

Validación: `tsx --test tests/resend-ionos-*.test.ts`; después de compilar, `node scripts/verify-resend-ionos-sync.mjs`. Las pruebas usan servicios sintéticos, cubren la recuperación de adjuntos, duplicados, interrupciones, permisos, estados y confirmación de la copia.
