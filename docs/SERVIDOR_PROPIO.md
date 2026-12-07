# Pasar todo a un servidor propio: sin Vercel y sin Supabase

**Objetivo:** que la API, la base de datos, las fotos y el correo corran en un
servidor físico de Rusertech, sin servicios de terceros pagos.

**Estado:** la API ya está preparada para correr fuera de Vercel. Falta:

- el servidor;
- el almacenamiento de fotos (cambio acotado en `src/lib/storage.ts`);
- el watchdog (cron).

## Qué hay hoy y adónde va

| Pieza | Hoy | En el servidor propio | ¿Cambia código? |
|---|---|---|---|
| API (Next.js) | Vercel, región `gru1` | Node.js 20 LTS + `systemd`, detrás de nginx | No |
| HTTPS | lo pone Vercel | nginx + certificado Let's Encrypt, gratis | No |
| Base de datos | Supabase (us-west-2) | PostgreSQL 17 + PostGIS | No: solo `DATABASE_URL` |
| Fotos de carga | Supabase Storage | disco del servidor o MinIO | **Sí**: `storage.ts` |
| Correo | Resend; SMTP propio listo | servidor de correo propio (Postfix) | No: variables `SMTP_*` |
| Variables secretas | panel de Vercel | `/etc/rusertech/api.env` (permisos 600) | No |
| Deploy | push a `main` | `git pull` + build + reinicio (script) | No |
| Logs | `npx vercel logs` | `journalctl -u rusertech-api` | No |
| Avisos después de responder | `waitUntil()` de Vercel | el proceso sigue vivo y los manda igual | No |
| Watchdog de silencio | no existe | `cron` del sistema | Sí: endpoint nuevo |

**Avisos después de responder:** fuera de Vercel, `waitUntil()` no hace nada,
y `after()` en `src/lib/notifier.ts` ya lo contempla. En un servidor el
proceso de Node no se apaga al responder, así que los emails salen igual,
después de la respuesta.

## Qué tiene que tener el servidor

Esto es lo que hay que pedirle al colega que lo prepara.

1. **Sistema operativo:** Linux, por ejemplo Ubuntu Server 24.04 LTS.
2. **IP pública fija** y un **dominio** apuntando a ella, por ejemplo
   `api.rusertech.com`.
3. **Puertos abiertos hacia internet:**
   - 80 y 443: web y API;
   - 25, para recibir correo, solo si el servidor de correo también recibe;
   - 587 o 465, para enviar.
   - La base (5432) **no** se abre a internet: solo a la red local o a la IP
     de la web. Única excepción: durante la mudanza, con TLS (paso 4 del
     orden de abajo).
4. **DNS inverso (PTR)** de la IP apuntando al nombre del servidor de correo.
   Lo configura el proveedor de internet, no nosotros. Sin PTR, el correo va
   a spam.
5. **Acceso SSH** con clave, no con contraseña, para el deploy.
6. **Respaldo:** disco aparte o copia diaria fuera del servidor.

## Instalación (resumen, en el servidor)

```bash
# Node 20 LTS, nginx, certbot, PostgreSQL 17 + PostGIS (la misma versión mayor
# que Supabase: un dump de la 17 no se restaura limpio en la 16). Si Ubuntu no
# trae la 17, se agrega antes el repositorio oficial de PostgreSQL (apt.postgresql.org).
sudo apt install -y nginx certbot python3-certbot-nginx postgresql-17 postgresql-17-postgis-3
# (Node 20: desde el repositorio oficial de NodeSource)

# Firewall: solo SSH y web hacia afuera
sudo ufw default deny incoming && sudo ufw allow 22 && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable

# Usuario del servicio (sin login) y código
sudo useradd --system --home /opt/rusertech --shell /usr/sbin/nologin rusertech
sudo mkdir -p /opt/rusertech && sudo chown rusertech: /opt/rusertech
sudo -u rusertech git clone https://github.com/Gustavo1986-2015/Rusertech_Mobile_API.git /opt/rusertech/api
cd /opt/rusertech/api && sudo -u rusertech npm ci && sudo -u rusertech npm run build
```

### Variables: `/etc/rusertech/api.env`

Mismas variables que en Vercel; ver `.env.example`. Con la base en la misma
máquina:

```
DATABASE_URL=postgresql://rusertech_api:CLAVE@127.0.0.1:5432/rusertech
DATABASE_SSL=disable
DB_POOL_MAX=10
SMTP_HOST=127.0.0.1
SMTP_PORT=587
...
```

`sudo chmod 600 /etc/rusertech/api.env`. Nunca se versiona. Formato de
systemd: una variable por línea, `NOMBRE=valor`, **sin comillas** ni
espacios alrededor del `=`.

**Pool y PgBouncer:** en Vercel cada instancia abría su pool, y por eso hacían
falta el pooler y `max: 3`. En el servidor hay un solo proceso, así que
`DB_POOL_MAX=10` alcanza y PgBouncer deja de ser obligatorio. Conviene
mantenerlo si la web del SaaS también se conecta a esta base.

### Servicio: `/etc/systemd/system/rusertech-api.service`

```ini
[Unit]
Description=Rusertech Mobile API
After=network.target postgresql.service

[Service]
WorkingDirectory=/opt/rusertech/api
EnvironmentFile=/etc/rusertech/api.env
ExecStart=/opt/rusertech/api/node_modules/.bin/next start -H 127.0.0.1 -p 3000
Restart=always
User=rusertech

[Install]
WantedBy=multi-user.target
```

`-H 127.0.0.1` es obligatorio: la API escucha **solo** dentro del servidor y
se llega únicamente a través de nginx. Si el puerto 3000 quedara accesible
desde afuera, cualquiera podría mandar su propio `X-Forwarded-For` y esquivar
el límite por IP del login, además de hablar por HTTP sin cifrar. El
firewall también lo bloquea: son dos barreras.

Un reinicio del servicio corta los emails que estén saliendo en ese momento.
Por eso los deploys se hacen fuera de horario operativo.

### nginx (HTTPS)

```nginx
server {
    server_name api.rusertech.com;
    client_max_body_size 10m;          # fotos de carga
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        # IMPORTANTE: $remote_addr, NO $proxy_add_x_forwarded_for.
        # El rate limit del login toma el PRIMER valor de X-Forwarded-For:
        # si nginx agrega en vez de reemplazar, un atacante pone una IP
        # falsa adelante y esquiva el límite por IP.
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Después: `sudo certbot --nginx -d api.rusertech.com`. Instala y renueva el
certificado solo, gratis.

### Deploy (cada vez que hay cambios)

Se para el servicio antes de compilar: compilar encima de `.next` con la API
corriendo puede dar errores durante la compilación.

```bash
cd /opt/rusertech/api && sudo -u rusertech git pull && sudo -u rusertech npm ci \
  && sudo systemctl stop rusertech-api && sudo -u rusertech npm run build \
  && sudo systemctl start rusertech-api
curl -s -H "X-Hub-Api-Key: <API_KEY>" https://api.rusertech.com/api/v1/health
# Esperado: {"ok":true,...,"problems":[]}
```

## Base de datos

- PostgreSQL **17** con **PostGIS** y el **mismo esquema** que la base actual.
  La base de Supabase es PostgreSQL 17.6 con PostGIS 3.3.7 (verificado por el
  auditor el 07/12): el servidor tiene que tener la misma versión mayor o una
  más nueva. La web del SaaS también tiene que apuntar ahí.
- **Hasta la mudanza, Supabase en el plan pago**, para que la base no se pause
  sola por inactividad.
- **Mudanza de datos:** `pg_dump` de Supabase y `pg_restore` en el servidor,
  en una ventana sin tráfico.
- Un usuario `rusertech_api` con permisos solo sobre las tablas que usa la
  API. No usar `postgres`.
- **Respaldo diario:** `pg_dump` por `cron`, con copia fuera del servidor.

## Fotos de carga

Hoy se suben a Supabase Storage (`src/lib/storage.ts`). Hay dos opciones en el
servidor propio:

1. **Disco del servidor.** La más simple:
   - los archivos van a `/var/lib/rusertech/fotos/`;
   - la "URL firmada" pasa a ser un enlace de la API con firma HMAC y
     vencimiento de 10 minutos.
2. **MinIO.** Compatible con S3, se instala en el mismo servidor y sirve si
   más adelante se reparten las fotos en varios discos o servidores.

En los dos casos el cambio vive en `storage.ts`, y `trip_attachments` no
cambia. La app no se toca. Se implementa cuando esté el servidor.

## Correo propio

- **Servidor:**
  - Postfix + OpenDKIM en el mismo servidor, o un servidor de correo que ya
    tenga el colega.
  - La API solo necesita `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y
    `ALERTS_FROM_EMAIL`.
- **DNS del dominio:** sin estos registros, los avisos caen en spam.
  - **SPF**: autoriza la IP del servidor a enviar por el dominio.
  - **DKIM**: firma cada email; la clave la genera OpenDKIM.
  - **DMARC**: le dice a Gmail y Outlook qué hacer con los que fallan.
  - **PTR** (DNS inverso de la IP): lo configura el proveedor de internet.
- **Correo por cliente:** ver `docs/ESQUEMA_PROPUESTO.md`, tabla
  `tenant_mail_settings`.
- Al salir de Vercel deja de existir su bloqueo del puerto 25, pero igual se
  envía por 587 o 465 con usuario y contraseña.
- **El SOS no depende del correo propio hasta probarlo.** Un servidor de
  correo nuevo o mal configurado manda a spam. Hasta verificar la entrega real
  (Gmail, Outlook y el correo de cada cliente), el envío principal sigue por
  Resend o por el SMTP de un proveedor; el servidor propio entra después.

## Watchdog de silencio

Detecta un vehículo con viaje en curso que deja de reportar.

- Un `cron` del sistema llama cada 5 minutos a un endpoint interno de la API.
  El endpoint busca viajes `EN_CURSO` sin puntos recientes y avisa
  (`MOB_SILENCE`).
- Lleva un interruptor por variable de entorno: un aviso duplicado con el SaaS
  es preferible a ninguno.
- Pendiente de implementar.

## La app

La app solo conoce la dirección de la API: `BACKEND_BASE_URL` en
`app/build.gradle.kts` del repo de la app.

1. Cambiar `BACKEND_BASE_URL` a `https://api.rusertech.com/`. Tiene que ser
   **HTTPS**: Android bloquea HTTP por defecto.
2. Compilar e instalar un APK nuevo en todos los teléfonos.

## Orden de la mudanza, sin cortar el servicio

**Cuándo:** después de terminar la activación por teléfono (fases F2 a F5 del
plan de activación) y su prueba de campo, sobre Vercel + Supabase. No se mudan
a la vez la infraestructura y la forma en que se identifica cada teléfono: si
algo falla, no se sabría cuál de los dos cambios lo causó.

1. Servidor listo: Node, nginx con HTTPS, PostgreSQL + PostGIS, correo con
   SPF, DKIM, DMARC y PTR.
2. API corriendo en el servidor contra una copia de prueba de la base; health
   en `ok`.
3. **Ventana de corte**, de pocos minutos y fuera de horario. Lo que entre a
   Supabase entre el `pg_dump` y el paso 5 se perdería, así que se hace todo
   seguido:
   - `pg_dump` de Supabase y `pg_restore` en el servidor;
   - copia de las fotos.
   Los teléfonos sin respuesta guardan todo en Room y lo reenvían después:
   no pierden datos.
4. **Abrir la base a internet, solo durante la transición.** La API de Vercel
   no tiene IPs fijas, así que el puerto de PostgreSQL (o de PgBouncer) se
   abre con estas condiciones:
   - TLS con certificado válido y `DATABASE_SSL=verify` en Vercel;
   - en `pg_hba.conf`, solo `hostssl` con `scram-sha-256`;
   - un usuario con clave fuerte.
   Se cierra de nuevo en el paso 7.
5. **La API de Vercel pasa a la base nueva:** se cambia `DATABASE_URL` en
   Vercel apenas termina el restore. Así, los teléfonos viejos y los nuevos
   escriben en el mismo lugar.
6. APK nuevo con `BACKEND_BASE_URL` del servidor; se instala en todos los
   teléfonos.
7. Cuando ningún teléfono le habla a Vercel (se ve en `npx vercel logs`):
   - se apaga el proyecto de Vercel;
   - se **cierra el puerto de la base** a internet;
   - después se da de baja Supabase.

## Lo que se pierde al salir de Vercel, y cómo se cubre

| Vercel daba | En el servidor propio |
|---|---|
| Deploy automático en cada push | script de deploy manual. Más adelante, GitHub Actions por SSH, gratis |
| Escala sola ante picos | un servidor tiene techo; para la flota actual sobra |
| Sin mantenimiento del sistema | actualizaciones de Ubuntu, certificados (certbot lo renueva solo), respaldo |
| Alta disponibilidad | un solo servidor es un solo punto de falla: si se cae, los teléfonos guardan todo en Room pero **ningún SOS sale por email**. Respaldo diario fuera del servidor y un **monitoreo externo** (un servicio fuera del servidor que consulte el health cada minuto y avise por otro canal si no responde) |
