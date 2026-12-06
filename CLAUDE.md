# CLAUDE.md — Rusertech Mobile API (backend de la app)

Contexto para Claude Code. Leelo completo antes de tocar nada.

## Cómo trabajar con Gustavo (OBLIGATORIO)

- Respondé siempre en español, claro y sin jerga. Comentarios en el código en
  español.
- **En cada paso, el comando exacto para copiar y pegar** (PowerShell en
  Windows), dónde correrlo y qué tiene que ver si salió bien.
- Antes de un cambio, decí qué vas a tocar y por qué; después, cómo
  verificarlo (curl, health).
- Commits y deploys: proponé y ejecutá solo si Gustavo dice que sí. Nunca
  `push --force`, nunca `git add .` ni `-A`. Todo commit termina con la línea
  `Rusertech® by Gustavo D. Gómez y equipo agente dev` y **sin**
  `Co-Authored-By`.
- Nunca imprimas ni commitees secretos (`DATABASE_URL`, service role key,
  API keys, `SMTP_PASS`). Van en `.env.local` (ignorado) y en las env vars de
  Vercel.
- Declarar siempre qué NO pudiste verificar.

## Qué es

Backend de ingesta de la app Android `..\Rusertech_Mobile`. Next.js 14 (App
Router) en Vercel, contra la base PostgreSQL **compartida con el SaaS
Rusertech Web**. Endpoints y contrato en `README.md` y `docs/`.

- Repo: `https://github.com/Gustavo1986-2015/Rusertech_Mobile_API` (rama `main`)
- Deploy: `https://rusertechmobileapi.vercel.app` · proyecto Vercel
  `rusertechmobileapi` (vinculado en `.vercel/`) · región `gru1`. Cada push a
  `main` despliega solo. El CLI de Vercel tiene sesión iniciada en la PC de
  Gustavo (`npx vercel ls rusertechmobileapi`, `npx vercel logs ...`).
- Base actual: Supabase `rudaqsfgjorryuqayqyd`, región `us-west-2`. La base
  vieja `ilhwapmhjzkmaxwwcdbn` se abandonó. **Los proyectos gratuitos de
  Supabase se pausan solos por inactividad:** si el login y la ingesta
  fallan, se restaura desde el dashboard de Supabase → proyecto → "Restore
  project".
- El SaaS web no está activo: por ahora los avisos al operador son solo los
  emails de esta API.
- **`docs/` es la fuente de verdad del contrato.** Si cambia un endpoint, se
  actualiza primero `docs/openapi.yaml` acá y después la copia de la app.
- `core.autocrlf=true`.

## Estado (06/12/2026)

- En producción hasta `389e513` (docs). Login y health ok el 05/12.
- Hecho el 06/12, **sin desplegar**: envío de emails por SMTP propio
  (`src/lib/mailer.ts`, nodemailer). Con `SMTP_HOST` en Vercel usa SMTP; si
  no, sigue con Resend como hasta ahora. El health pide `ALERTS_FROM_EMAIL`
  y, según el transporte, `SMTP_USER`/`SMTP_PASS` o `RESEND_API_KEY`.

## Pendientes

1. **Servidor de correo propio:** cargar en Vercel `SMTP_HOST`, `SMTP_PORT`,
   `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` y un `ALERTS_FROM_EMAIL` del
   dominio propio. El dominio necesita SPF, DKIM, DMARC y DNS inverso (PTR)
   del servidor, o los emails van a spam. Vercel bloquea el puerto 25: usar
   587 o 465.
   Mientras siga Resend: con `ALERTS_FROM_EMAIL=onboarding@resend.dev`,
   Resend solo entrega al dueño de la cuenta (a cualquier otro responde 403),
   y los links pasan por awstrack.me (seguimiento de clics de Resend; se
   apaga en su panel). Cada evento escuchado genera 2 emails: operaciones +
   el canal del cliente.
2. **Remitente por cliente (tenant):** requiere una columna o tabla nueva en
   la base del SaaS (regla 9: se reporta, no se crea desde acá). Los
   destinatarios por cliente ya existen en `mobile_alert_channels`.
3. **Base de datos en servidor propio:** ver la sección de abajo.
4. **Watchdog de silencio** (vehículo con viaje en curso que deja de
   reportar): el SaaS lo tiene (SIN_REPORTE, `barrerSinReporte`) pero hoy no
   está activo. Decisión de Gustavo: hacerlo también acá, con un interruptor
   por variable de entorno; un aviso duplicado es preferible a ninguno.
   Probablemente un cron de Vercel. Va después de las pruebas de salida.
5. Todo código `MOB_` nuevo de la app se agrega a `EVENT_LABEL_BY_CODE` en
   `src/lib/config.ts` (un código sin etiqueta sale crudo en el asunto).
6. `npm audit`: vulnerabilidades de next/postcss en el backlog. No aplicar
   `npm audit fix --force` (sube de versión mayor de Next).
7. Mejora de `verify.sh`: que el paso 9 corte con exit 1 si no recibe 200.

## Base de datos en servidor propio: dónde se reconfigura

- **Conexión:** solo la variable `DATABASE_URL` en Vercel (Settings →
  Environment Variables) y en `.env.local`. El código no se toca.
- Requisitos del servidor:
  - PostgreSQL con **PostGIS** y el **mismo esquema** que el SaaS (es la base
    compartida: la web también tiene que apuntar ahí).
  - Un pooler en modo transacción (PgBouncer) delante. Vercel abre muchas
    conexiones cortas; sin pooler se agotan las conexiones.
  - Accesible desde Vercel (región `gru1`) por internet, con TLS.
  - Hoy `src/lib/db.ts` usa `ssl: { rejectUnauthorized: false }`; con un
    certificado propio conviene validarlo.
- **Fotos:** hoy van a Supabase Storage (`SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, bucket `cargo-photos`). Si Supabase se deja del
  todo, hay que reemplazar `src/lib/storage.ts` por otro almacenamiento
  (S3 compatible, por ejemplo MinIO en el mismo servidor). Es un cambio de
  código acotado a ese archivo.
- Después del cambio: `GET /api/v1/health` con una key válida tiene que dar
  `{"ok":true,"problems":[]}`.
- La app no se toca: habla con la API, no con la base.

## Comandos

```powershell
cd C:\Users\gustavogomez\Desktop\Rusertech_Mobile_API

git status
npm install
npm run typecheck
npm run build                    # lo mismo que compila Vercel
npm run dev                      # http://localhost:3000 (necesita .env.local)

# Deploy: push a main (Vercel despliega solo) o manual
git push origin main
npx vercel --prod

# Logs de producción
npx vercel logs rusertechmobileapi.vercel.app
```

Health (la API key sale de la tabla `avl_users`, avl_user `Rusertech_Mobile`;
nunca pegarla en un commit):

```powershell
curl.exe -s -H "X-Hub-Api-Key: <API_KEY>" https://rusertechmobileapi.vercel.app/api/v1/health
# Esperado: {"ok":true,...,"problems":[]}. Sin key responde 401 (es el contrato).
```

Login de prueba:

```powershell
$body = @{ documentId = "12345678"; plate = "FFT540"; activationCode = "RUTA2648" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri https://rusertechmobileapi.vercel.app/api/v1/mobile/login -ContentType "application/json" -Body $body
# Esperado: 200 con avlUserCode "Rusertech_Mobile", apiKey y config.
```

### Suite VERIFY (`verify/verify.sh`)

Bash + `curl` + `jq`. En PowerShell, `bash` abre el de WSL (sin jq): usar
Git Bash por ruta completa, `& "C:\Program Files\Git\bin\bash.exe" ...`
(jq está en `~/bin/jq`, visible solo desde Git Bash).

**NO correrla contra producción.** Escribe puntos falsos de FFT540 (pisan la
"última posición" en la web), viajes, eventos y una foto basura, consume el
rate limit del login y dispara emails reales; si FFT540 tiene un viaje en
curso, lo adopta y lo cierra. Usarla solo contra la réplica local
(`sql/schema_local.sql` + `sql/seed_staging.sql`, Postgres 16 + PostGIS). La
réplica es **inferida** del esquema real: si difiere, manda la base real.

```bash
BASE_URL=http://localhost:3000 PLATE=FFT540 bash verify/verify.sh
# OJO: el default del script es AB123CD, que NO es la patente de RUTA2648 → 404.
```

Correrla varias veces en menos de 15 min puede dar 429 por IP: es el rate
limit funcionando, no un bug.

## Reglas del proyecto (no romperlas)

1. **Acceso a datos con `pg` directo** vía un pooler en modo transacción
   (puerto 6543): pool a nivel de módulo, `max: 3`, idle 10 s, **sin
   prepared statements con nombre**, sin ORM. `supabase-js` solo para
   Storage.
2. **Contrato de status — no negociable**: 401 = key inexistente/ausente (la
   app sigue trackeando); 403 = key que existe pero revocada (la app detiene
   el tracking); 404 = código válido con documento/patente que no
   coinciden; 409 = conflicto idempotente (la app lo trata como éxito); 422 =
   payload inválido (la app no reintenta); 429 = rate limit.
3. **Login** (`mobile_activation_codes`): se busca SOLO por código (filtrar
   documento/patente en el JOIN colapsaría 401 y 404). Vigencia:
   `revoked_at is null and expires_at > now()`. `used_at` se marca en el
   primer login y no bloquea reusos. Credenciales: siempre las del avl_user
   compartido `Rusertech_Mobile` del tenant. Config operativa
   (`tenant_mobile_config`) en query separada: si falla o no hay fila, la
   clave `config` se omite y el login sale igual.
4. **Rate limit** en `mobile_login_attempts` (5 fallos documento+patente o
   20 por IP en 15 min). Cada intento se registra. El registro jamás tumba el
   login y el chequeo es fail-open.
5. **Vocabulario de `trips.status` = el de la web, en español**:
   PROGRAMADO / EN_CURSO / FINALIZADO / CANCELADO. Se escribe en español; las
   lecturas toleran también `'in_progress'`. Todo vive en `src/lib/config.ts`.
6. Viaje sin duración declarada → 8 h asumidas, registradas en
   `trips.metadata_json`.
7. Eventos del Seguimiento Libre (sin viaje) van SOLO a `telemetry`
   (`trip_events.trip_id` es NOT NULL). Correcto, no es bug.
8. La API garantiza `MobileCode` en `raw_payload`: sin esa clave el índice
   parcial de dedupe `telemetry_mobile_dedupe` no aplica.
9. **No tocar el esquema de la base desde acá.** Si algo no alcanza, se
   reporta: la base es del SaaS y la comparte con la web.
10. El aviso por email/webhook **nunca** retrasa la respuesta del ingest: va
    con `waitUntil()` después de responder.

## Nota para más adelante (no urgente)

La función corre en `gru1` (São Paulo) y la base de Supabase está en
`us-west-2` (Oregon): cada query cruza el continente. Con el servidor propio,
elegir la región de Vercel más cercana a él. Medir antes de decidir.

## Datos de prueba (staging)

Documento `12345678` · patente `FFT540` · código `RUTA2648` (vence
2027-08-21) · tenant `demo`.
