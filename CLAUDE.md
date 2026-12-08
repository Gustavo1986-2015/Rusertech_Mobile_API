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

- **08/12:** activación por teléfono **en producción** (`f72edcf`):
  - endpoints `POST /api/v1/mobile/activate` y `GET /api/v1/mobile/activate/{requestID}`;
  - SQL `sql/2026-12-07_activacion_F2.sql` aplicado con autorización de Gustavo;
  - CUIT de prueba de `demo`: `30000000007`;
  - el operador aprueba por SQL (`select mobile_approve_activation('<requestID>');`) y rechaza con `mobile_reject_activation`;
  - F3 en producción (`279e051`): Bearer del teléfono en todos los endpoints y métodos 14 a 16 (código por viaje); SQL `sql/2026-12-08_autorizacion_F3.sql` aplicado; códigos con `select * from fn_mobile_generar_codigo_viaje('<tenant>','<driver>','<vehicle>','trip');`;
  - regla de Gustavo: todo endpoint documentado tiene que estar funcionando en producción;
  - reporte en `Rusertech_Auditoriauditorias6-12-08_activate_en_produccion.md`.

- **07/12:** en `origin/main` y desplegado:
  - contrato 1.2.0 (F1, solo docs), con secciones propias en Swagger para la
    activación por teléfono y la autorización por viaje;
  - el email y el webhook avisan la posición vieja (A1);
  - advertencia del email legible (`#8a4b00` sobre `#fff3e0`) y con fecha
    cuando el fix es de otro día (P-22, `2026-12-07_fixes_sos.md`).
  La referencia HTML se regenera con `docs/tools/generar_referencia.py`.
  Auditoría de F1: 5 ⚠️ de diseño abiertos que bloquean F2/F3 (ver
  `Rusertech_Auditoria\auditorias\2026-12-07_F1_contrato.md`).

- En producción hasta `8b836e6`: envío de emails por SMTP propio
  (`src/lib/mailer.ts`, nodemailer). Sin `SMTP_HOST` en Vercel sigue saliendo
  por Resend. El health pide `ALERTS_FROM_EMAIL` y, según el transporte,
  `SMTP_USER`/`SMTP_PASS` o `RESEND_API_KEY`. Login y health ok el 06/12.
- **Rumbo decidido (06/12): dejar Vercel y Supabase**; todo pasa a un
  servidor físico propio. Guía: `docs/SERVIDOR_PROPIO.md`. `src/lib/db.ts`
  ya acepta `DATABASE_SSL` y `DB_POOL_MAX` (sin definirlas, igual que antes).
- **Esquema v2 APLICADO en producción el 06/12** (decisión de Gustavo, en
  una transacción; login verificado después): `tenant_mail_settings`,
  `mobile_alert_log`, `mobile_messages`, `mobile_quick_replies`,
  `mobile_activation_codes.profile`, `tenant_mobile_config.dead_man_*`.
  Ningún endpoint los usa todavía. `docs/ESQUEMA_PROPUESTO.md`.

## PLAN PARA LA PRÓXIMA SESIÓN (dejado el 06/12, sesión al límite)

Al 08/12: la API y la app 1.2.0 (`87cc68d`) están pusheadas; no quedan
commits locales.

1. **API, endpoints sobre el esquema v2.** Cada uno se documenta PRIMERO en
   `docs/openapi.yaml` (Swagger), `METODOS_APP.md` y `referencia_api.html`, y
   después se copia a la app.
   - a. Login: devolver `profile` (camión/custodia) y `deadManIntervalMinutes`
     / `deadManGraceSeconds` en `config`, en una query separada que no tumbe
     el login.
   - b. Notifier: registrar cada envío en `mobile_alert_log` con
     `delay_seconds`. Si la demora es de más de 2 min, el email lo dice
     ("evento de las 14:03, recibido 14:41: el teléfono estuvo sin red").
   - c. Mailer: remitente por cliente desde `tenant_mail_settings`. SMTP del
     cliente con la contraseña cifrada (AES-256-GCM, `MAIL_SECRET_KEY`).
   - d. Mensajes:
     - `GET /api/v1/mobile/messages?since=`;
     - `POST /api/v1/mobile/messages`;
     - `POST /api/v1/mobile/messages/read`.
   - e. Códigos nuevos en `EVENT_LABEL_BY_CODE`: `MOB_DURESS`,
     `MOB_NO_RESPONSE`, `MOB_CHECKIN`, `MOB_SILENCE`.
2. **App:**
   - perfil de custodia: SOS silencioso, notificación discreta, fotos de
     objetivo;
   - mensajes por polling en la sincronización; se responde solo detenido;
   - hombre muerto con `AlarmManager`;
   - PIN de coacción local.
3. **H3, mejor detección de "camina vs. vehículo lento"** (pedido de Gustavo:
   "de la mejor forma posible").
   - Sumar la **Activity Recognition API** de Google Play Services
     (transiciones `WALKING` / `ON_FOOT` / `IN_VEHICLE` / `STILL`). Es
     gratuita, de bajo consumo y usa el acelerómetro, no el GPS.
   - Regla: `IN_VEHICLE` es evidencia de vehículo y cierra la parada aunque el
     avance sea lento (embotellamiento). `WALKING`/`ON_FOOT` confirma
     caminata. El GPS (velocidad y ventana de 200 m) queda como respaldo si la
     actividad no está disponible.
   - Requiere el permiso `ACTIVITY_RECOGNITION` (Android 10+, se pide en
     tiempo de ejecución). Toca `service/`: agentes auditores y prueba de campo
     (embotellamiento real y caminata).
4. Servidor propio (`docs/SERVIDOR_PROPIO.md`): cuando el colega pase IP y
   dominio. Falta `storage.ts` (fotos en disco/MinIO) y el watchdog.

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
2. **Esquema v2** (`docs/ESQUEMA_PROPUESTO.md`): Gustavo lo aprueba y se
   aplica en la base (regla 9: no se crea desde acá). Después: remitente por
   cliente (`tenant_mail_settings`), `mobile_alert_log` con la demora del
   aviso, login con `profile` y `dead_man_*`, endpoints de mensajes.
3. **Servidor propio** (`docs/SERVIDOR_PROPIO.md`): falta el servidor (IP y
   dominio del colega), `src/lib/storage.ts` para fotos en disco o MinIO y
   el script de deploy.
4. **Watchdog de silencio** (vehículo con viaje en curso que deja de
   reportar): el SaaS lo tiene (SIN_REPORTE, `barrerSinReporte`) pero hoy no
   está activo. Decisión de Gustavo: hacerlo también acá, con un interruptor
   por variable de entorno; un aviso duplicado es preferible a ninguno. En el
   servidor propio, un `cron` del sistema que llama a un endpoint interno
   (`MOB_SILENCE`). Va después de las pruebas de salida.
5. Todo código `MOB_` nuevo de la app se agrega a `EVENT_LABEL_BY_CODE` en
   `src/lib/config.ts` (un código sin etiqueta sale crudo en el asunto).
6. `npm audit`: vulnerabilidades de next/postcss en el backlog. No aplicar
   `npm audit fix --force` (sube de versión mayor de Next).
7. Mejora de `verify.sh`: que el paso 9 corte con exit 1 si no recibe 200.

## Servidor propio: dónde se reconfigura

Guía completa: `docs/SERVIDOR_PROPIO.md`. En corto:

- **Base:** la variable `DATABASE_URL` (en Vercel mientras exista y en
  `/etc/rusertech/api.env` en el servidor). Con la base en la misma máquina,
  `DATABASE_SSL=disable` y `DB_POOL_MAX=10`. PostgreSQL con **PostGIS** y el
  **mismo esquema** que el SaaS (la web también apunta ahí).
- **Fotos:** hoy Supabase Storage. Sin Supabase, se reemplaza
  `src/lib/storage.ts` (disco o MinIO); cambio acotado a ese archivo.
- **Correo:** variables `SMTP_*` y `ALERTS_FROM_EMAIL`; el dominio con SPF,
  DKIM, DMARC y PTR.
- **nginx:** `X-Forwarded-For $remote_addr` (no `$proxy_add_x_forwarded_for`),
  o el límite por IP del login se esquiva.
- **App:** `BACKEND_BASE_URL` en `app/build.gradle.kts` y APK nuevo. Durante
  la mudanza, la API de Vercel apunta a la base nueva hasta que no quede
  ningún teléfono viejo.
- Después del cambio: `GET /api/v1/health` con una key válida tiene que dar
  `{"ok":true,"problems":[]}`.

## Auditoría continua

Desde el 07/12/2026 rige `Desktop\Rusertech_Auditoria\PROMPT_AGENTE_AUDITORIA_CONTINUA.md`.
En corto:

- Cada cambio: implementar → `npm run typecheck` y `npm run build` → auditores
  (`.claude/agents/auditor-*`, en paralelo, según los archivos tocados) →
  resolver → reauditar (máximo 3 rondas) → commit y push.
- ❌ se corrige siempre; ⚠️ se corrige o lo acepta Gustavo en
  `docs/DECISIONES.md`; 🟡 va a `docs/PENDIENTES.md` (misma lista en los dos
  repos).
- Reporte por cambio en `Rusertech_Auditoria\auditorias\AAAA-MM-DD_<tema>.md`
  (con el anexo de cada auditor) y `ESTADO_PARA_AUDITOR_EXTERNO.md` al día. El
  commit cita el reporte.
- **Desde el 08/12/2026 no hay auditor externo** (decisión de Gustavo): el
  único auditor es Claude con los agentes `auditor-*`. Sin ❌ abiertos, se
  pushea con el sí de Gustavo.
- Los que eran gates del auditor externo ahora los decide Gustavo, de forma
  explícita y después de la auditoría de los agentes: SQL a aplicar, F3/F4/F5
  y la rotación de claves de F7, el primer APK a un cliente, cambios de
  toolchain o dependencias, aceptar un ⚠️ de seguridad o de pérdida de datos,
  y la mudanza al servidor propio.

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
