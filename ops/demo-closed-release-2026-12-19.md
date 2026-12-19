# Despliegue para demo cerrada — 19 de diciembre de 2026

## Versión desplegada

| Componente | Commit | Producción | Staging |
| --- | --- | --- | --- |
| Frontend | `751281b` | Sí | Sí |
| Backoffice | `649a29a` | Sí | Sí |
| Backend de aplicación | `9091d4c` | Sí | Sí |
| Monitor externo | `d716856` | Workflow publicado en GitHub | No aplica |

Las migraciones `20261218120000`, `20261219100000`, `20261219110000`, `20261219120000` y `20261219130000_add_user_country_code` se aplicaron en ambos entornos. La última agrega el país de registro a `users`; se comprobó en staging y producción. La primera ejecución en staging apuntó por error al nombre lógico `User`, falló sin modificar tablas y se marcó como revertida; la migración corregida usa el nombre físico `users` y se aplicó correctamente. `READY_PROD=false` permanece establecido en producción y staging para dejar pagos fuera de la demo. Producción sirve el backoffice en `admin.mundosonoro.com`; staging lo sirve bajo `/admin` en su host.

El registro ahora solicita un país y permite una sugerencia de región basada en headers del proveedor de red o el idioma/región del navegador; el usuario puede cambiarla. El superadmin ve estadísticas agregadas por país. La política de privacidad explica este dato y su uso en los seis idiomas.

## Salud tras el despliegue

El 19 de diciembre, los checks HTTP de la landing, el backoffice y la API de producción y staging respondieron 200. La API reportó database, Redis, storage, worker de escaneo, antivirus y disco como `ok`.

## Reintentos y trazabilidad

El registro ahora reintenta conflictos serializables/transitorios de Prisma y conflictos de username/referral con un límite acotado. Los errores 5xx incluyen request ID, método, ruta, status y frames del stack en el log, sin registrar el cuerpo de la petición. La prueba unitaria del retry pasa; el registro concurrente real sigue pendiente de una prueba de aceptación.

## Datos de ensayo y recuperación

Antes de borrar datos se generó el respaldo cifrado `mundo-sonoro-20261219T194412Z.dump.enc`; su manifiesto cubre 1.748 archivos listos y se verificó la subida a R2. Después de la limpieza se creó `mundo-sonoro-20261219T201534Z.dump.enc` con cero archivos de aplicación. Tras añadir la nueva columna y desplegar el release final se creó otro backup verificado: `mundo-sonoro-20261219T212517Z.dump.enc`, también con cero archivos de aplicación.

Se dejaron en producción únicamente la cuenta `estudioaws9@gmail.com` con rol `SUPERADMIN`, sus identidades de acceso, configuración global de lanzamiento/suscripción e historial de migraciones. Usuarios, beats, kits, tickets, sesiones, reportes, logs operativos y otros registros de ensayo quedaron vacíos. Se eliminaron 3.292 objetos fuera de `operations-backups/`, y se conservaron 1.778 objetos de respaldo. Redis se vació para quitar sesiones, colas y caché obsoletas; sus claves de salud y limitación de tasa se regeneraron con el tráfico posterior.

Después de validar los despliegues se quitaron 26 contenedores detenidos y tags antiguos sin uso en producción, además de 2 contenedores detenidos y 6 imágenes huérfanas en staging. Se recuperaron aproximadamente 1,62 GiB entre ambos servidores. Se conservaron las imágenes inmediatamente anteriores de frontend/backoffice como rollback; se quitó el contenedor canary que no recibía tráfico.

## Prueba de concurrencia

La primera prueba pública k6 de 100 VUs, solo lectura, cerró sin interrupciones pero falló thresholds porque el límite compartido era 120 lecturas/minuto por IP; devolvió 6.054 respuestas 429. Se elevó únicamente el límite de lectura pública a 1.800/minuto y se repitió.

La repetición alcanzó 100 VUs, duró 8m04s y terminó automáticamente con los thresholds aprobados: 10.455 solicitudes/checks, 100% de checks correctos, 0% de solicitudes fallidas, p95 de 535,8 ms y máximo de 1,38 s. El monitoreo del servidor tomó 33 muestras durante ~10m30s: load average máximo 1,35, memoria disponible mínima 2.710 MiB, CPU máxima de API 21,65% y PostgreSQL 11,94%.

Esta prueba no representa las sesiones autenticadas de productores, compradores o administración, ni altas concurrentes, subidas de archivos o flujos de pago. El informe anterior de productores ya registrados sigue siendo inconcluso (`thresholds:false` y ejecuciones interrumpidas) y no debe atribuirse a estos commits. Para la demo cerrada, dejar cuentas precreadas evita depender de altas simultáneas; el flujo concurrente aún necesita prueba.

## Monitor externo

El workflow de GitHub Actions comprueba la API y los sitios fuera del Droplet. Se añadió creación/actualización de un issue con mención al propietario ante fallos y cierre del issue tras recuperar. El repositorio tiene Issues habilitado y el YAML valida; el último run público consultado finalizó correctamente sobre el commit `8fad4be`. No se provocó una caída para verificar la entrega de la alerta de issue.

La consulta de GitHub Actions del 19 de diciembre a las 21:34 UTC seguía mostrando como última ejecución programada una corrida exitosa de las 20:28 UTC; hay huecos de más de una hora pese al cron de cinco minutos. La rama de fallo tampoco se probó y no se simuló una caída para comprobar el issue y la notificación al propietario. Por eso el workflow queda como respaldo externo configurado, pero no como alarma continua confirmada para el evento; falta activar y verificar un monitor externo con intervalo estable y su aviso de caída/recuperación.
