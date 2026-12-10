# Operación de Mundo Sonoro

Estos archivos se ejecutan en el host Docker, fuera de los contenedores que se reemplazan durante despliegues. No contienen credenciales. Requieren Node, Docker y los contenedores de API, PostgreSQL y ClamAV indicados en la configuración.

## Configuración y protección de la clave

Instalar `operations.cjs` en `/opt/mundo-sonoro-ops/`. Crear `/etc/mundo-sonoro/ops.env` con permisos 0600:

```dotenv
OPS_ALERT_EMAIL=correo-operativo-autorizado@example.com
API_BASE_URL=https://api.mundosonoro.com/api/v1
API_CONTAINER=mundo-sonoro-backend-api-1
POSTGRES_CONTAINER=mundo-sonoro-postgres
CLAMAV_CONTAINER=mundo-sonoro-clamav
BACKUP_KEY_FILE=/etc/mundo-sonoro/backup.key
```

La clave debe contener exactamente 32 bytes aleatorios. No regenerarla cuando existan respaldos: las copias anteriores dependen de ella. Guardar una copia privada fuera del servidor y fuera de Git. Los tokens de email y R2 se leen únicamente dentro del contenedor de la API, usando su configuración existente; no se duplican en el archivo de operaciones.

## Respaldos

`node /opt/mundo-sonoro-ops/operations.cjs backup` ejecuta pg_dump en el contenedor de PostgreSQL, cifra con AES-256-GCM y sube a R2. Mantiene la copia local cifrada y un puntero `latest.json` solo después de confirmar la subida del dump y el manifiesto. Los archivos READY se copian a un prefijo separado de R2 por objeto/ETag; posteriores ejecuciones reutilizan las copias existentes. No se borran automáticamente respaldos.

Los directorios locales `/var/backups/mundo-sonoro` y `/var/lib/mundo-sonoro-ops` deben tener permisos 0700. Un fallo del dump, cifrado, objeto faltante o upload hace fallar el servicio; nunca se publica un archivo vacío como respaldo válido. Las copias parciales cifradas se descartan y el último respaldo verificado se conserva.

Instalar las unidades en `/etc/systemd/system/`, verificar con `systemd-analyze verify`, recargar systemd y habilitar `mundo-sonoro-backup.timer` y `mundo-sonoro-monitor.timer`. El respaldo diario corre a las 03:30 UTC; el monitor, cada cinco minutos. El servicio de backup invoca una alerta si falla.

Ejecutar una primera copia con `systemctl start mundo-sonoro-backup.service` y comprobar `Result=success`. No considerar validada la recuperación hasta descargar y restaurar una copia existente de R2 usando `npm run ops:verify-backup` y `BACKUP_VERIFY_SOURCE=r2`; ese comando usa una base local descartable y nunca restaura sobre producción. Se necesitan herramientas PostgreSQL compatibles con la versión productiva.

## Alertas

`probe` revisa la API pública, disco, estado healthy de ClamAV y antigüedad del último respaldo. Los problemas generan correo al destinatario configurado, como máximo una vez por hora; la marca se guarda solo si el proveedor acepta el mensaje. `test-alert` envía una prueba real: usarlo únicamente con autorización del destinatario. `email-status ID` consulta el estado de esa entrega.

Este control corre en el mismo host y no detecta una caída total del Droplet desde fuera. El workflow `.github/workflows/availability.yml` aporta la comprobación externa una vez publicado en la rama por defecto de GitHub. Verificar allí ejecuciones y notificaciones; no basta con que el archivo exista localmente.

## Recuperación y límites

La copia de PostgreSQL y las copias de objetos quedan fuera del Droplet, en el bucket R2 configurado. Se cifra el dump y el manifiesto; los archivos de audio/imagen conservan su contenido original en el prefijo de respaldo. Se validan tamaños y, para objetos con ETag MD5, contenido completo durante el ensayo de recuperación.

Los previews pueden regenerarse a partir de los originales; el respaldo de archivos se concentra en los originales READY. Los assets pendientes o fallidos no se consideran entregables verificados. No se borran ni se cambian de estado para completar un backup.

Para mayor protección ante eliminación del bucket o compromiso de la cuenta de storage, configurar una copia adicional en una cuenta o bucket con credenciales independientes. Definir retención antes de activar borrado automático; vigilar capacidad y costo de almacenamiento.

## Limpieza periódica de caché de compilación

`clean-build-cache.cjs` ejecuta exclusivamente:

```bash
docker builder prune --force --filter until=24h --keep-storage 2GB
```

Docker selecciona la caché sin uso de más de 24 horas y usa 2 GB como objetivo de conservación. El trabajo no ejecuta limpieza de imágenes, contenedores, volúmenes, archivos de aplicación ni respaldos. No admite flags para ampliar el alcance.

El servicio `mundo-sonoro-cache-cleanup.service` toma un bloqueo exclusivo, trabaja con prioridad baja y tiene un límite de duración. Si Docker está detenido, omite la limpieza y no intenta iniciarlo. Una ejecución que encuentra el bloqueo ocupado termina sin limpiar. Un error real del servicio activa `mundo-sonoro-cache-cleanup-alert.service` y usa el destinatario operativo ya configurado.

El timer se ejecuta cada seis horas: aproximadamente a las 01:15, 07:15, 13:15 y 19:15 de Argentina (04:15, 10:15, 16:15 y 22:15 UTC, con hasta un minuto de variación). Queda habilitado después de reinicios y recupera una ejecución pendiente. Cada ejecución registra el espacio disponible antes y después y la cantidad de caché recuperada.

Comandos en el servidor:

```bash
# Inspeccionar la política sin limpiar
node /opt/mundo-sonoro-ops/clean-build-cache.cjs --dry-run

# Ejecutar ahora respetando el bloqueo
systemctl start mundo-sonoro-cache-cleanup.service

# Ver la próxima ejecución y el resultado anterior
systemctl list-timers mundo-sonoro-cache-cleanup.timer
journalctl -u mundo-sonoro-cache-cleanup.service -n 20 --no-pager

# Desactivar la programación si fuera necesario
systemctl disable --now mundo-sonoro-cache-cleanup.timer
```

Instalar el script en `/opt/mundo-sonoro-ops/` y las tres unidades `mundo-sonoro-cache-cleanup*` en `/etc/systemd/system/`. Verificar las unidades, ejecutar `systemctl daemon-reload` y habilitar el timer con `systemctl enable --now mundo-sonoro-cache-cleanup.timer`.

La tarea controla solamente caché elegible; puede recuperar cero bytes si todo es reciente, sigue en uso o se encuentra dentro del objetivo de conservación. El monitoreo de disco sigue siendo necesario para imágenes conservadas, datos y otros consumos.
