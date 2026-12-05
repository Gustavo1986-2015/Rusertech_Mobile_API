# CLAUDE.md — Rusertech Mobile API (backend de la app)

Contexto para Claude Code. Leelo completo antes de tocar nada.

## Cómo trabajar con Gustavo (OBLIGATORIO)

- Respondé siempre en español. Comentarios en el código en español.
- Gustavo retoma el proyecto después de meses: **en cada paso indicale el
  comando exacto para copiar y pegar** (PowerShell en Windows), dónde
  correrlo y qué tiene que ver si salió bien.
- Antes de un cambio, decí qué vas a tocar y por qué; después, cómo
  verificarlo (curl, health, suite).
- Commits y deploys: proponé y ejecutá solo si Gustavo dice que sí. Nunca
  `push --force`.
- Nunca imprimas ni commitees secretos (`DATABASE_URL`, service role key,
  API keys). Van en `.env.local` (ignorado) y en las env vars de Vercel.
- Declarar siempre qué NO pudiste verificar.

## Qué es

Backend de ingesta de la app Android `..\Rusertech_Mobile`. Next.js 14 (App
Router) en Vercel, contra la base Supabase **compartida con el SaaS
Rusertech Web**. Los endpoints y su contrato están en `README.md`.

- Repo: `https://github.com/Gustavo1986-2015/Rusertech_Mobile_API` (rama `main`)
- Deploy: `https://rusertechmobileapi.vercel.app` · proyecto Vercel
  `rusertechmobileapi` (ya vinculado en `.vercel/`) · región `gru1`
- Base: proyecto Supabase `rudaqsfgjorryuqayqyd` ("Rusertech Seguridad &
  Logistica"), región `us-west-2`. La base vieja `ilhwapmhjzkmaxwwcdbn` se
  ABANDONÓ: no usarla.

## Estado al retomar (actualizado el 05/12/2026)

- Último commit: `d52a611 feat: asuntos de email legibles en español`
  (05/12), pusheado y **desplegado en producción** el 05/12 13:09 por el
  deploy automático del push. Login 200 (config de 7 campos) y health ok con
  `problems: []` contra ese deploy. Antes: `4b40268` CLAUDE.md,
  `2cbb261` forzar deploy (21/08), `95fb0db` reapunte a la base del SaaS
  (incluye el cierre de viajes con `'FINALIZADO'`) y `7a7c6ae` config
  operativa en el login.
- 05/12 noche: `995cad4` docs del HUB (`docs/openapi.yaml` OpenAPI 3.1,
  `docs/BASE_DE_DATOS.md` con las 12 tablas del flujo mobile y la
  compatibilidad con el HUB, `docs/referencia_api.html` con Swagger UI
  navegable). Deploy Ready; login y health ok a las 22:33 UTC. **Este repo
  es la fuente de verdad del contrato**: si cambia un endpoint, se
  actualiza primero `docs/openapi.yaml` acá y después la copia de la app.
- Revisión del auditor de la corrección de la app (H1–H6) en
  `Rusertech_Auditoria\REVISION_AUDITOR_1c66d14.md`. Limitación conocida
  (H4): el teléfono acompaña al conductor, no al camión; un `MOB_RESUME`
  con `criterio: "distancia"` y el camión en el depósito significa que el
  conductor se fue en otro vehículo.
- Árbol limpio, sincronizado con origin/main (verificado el 05/12).
  `core.autocrlf=true` a nivel sistema y local.
- El CLI de Vercel quedó con sesión iniciada en la PC de Gustavo (05/12):
  `npx vercel ls rusertechmobileapi` y `npx vercel logs ...` funcionan sin
  volver a pedir login.
- La base Supabase está **ACTIVA**. Si vuelve a pausarse (los proyectos
  gratuitos se pausan solos por inactividad), el login y la ingesta fallan;
  se restaura desde el dashboard de Supabase → proyecto → "Restore project".
- Verificado el 04/12: `npm install`, typecheck y build en verde; login 200
  con la config operativa de 7 campos; health ok con `problems: []`. El 04 y
  el 05/12 la app del Redmi cargó puntos, eventos, una foto y dos viajes
  completos (FINALIZADO), verificados en la base por el auditor.
- Reauditoría por fases: estado y evidencia en `Desktop\Rusertech_Auditoria\`
  (`RETOMADA_DIC_2026.md`).
- La suite `verify.sh` nunca se corrió contra staging después del reapunte,
  y no se corre contra producción (ver más abajo).

### Pendientes de la API

- Asuntos legibles: HECHO en `d52a611`. `EVENT_LABEL_BY_CODE` y
  `alertSubject()` en `src/lib/config.ts`, con 🚨 solo para lo crítico
  (MOB_SOS). Un código sin etiqueta sale crudo. **Todo código `MOB_` nuevo
  que agregue la app (Bloque 2: GPS falso, manipulación, hombre muerto) se
  agrega ahí.** Todavía no se vio un email real con el asunto nuevo. Cada
  evento escuchado genera 2 emails: operaciones + canal.
- Asuntos nuevos verificados el 05/12 con emails reales: "🚨 Pedido de ayuda
  (SOS) — FFT540" y "Destino intermedio — FFT540".
- Watchdog de silencio (vehículo con viaje en curso que deja de reportar):
  el SaaS lo tiene (SIN_REPORTE, `barrerSinReporte`), pero hoy el SaaS NO
  está activo. **Decisión de Gustavo (05/12): hacerlo también acá**, con un
  interruptor por variable de entorno para apagarlo cuando el SaaS funcione;
  un aviso duplicado es preferible a ninguno. Probablemente un cron de
  Vercel; si necesita esquema nuevo, se reporta (regla 9). Va después de
  cerrar las pruebas de salida de la app.
- Los links de los emails pasan por awstrack.me: es el seguimiento de clics
  de Resend, que se desactiva en el panel de Resend (no es código).
- Remitente: los emails llegan como "onboarding". Si `ALERTS_FROM_EMAIL` es
  `onboarding@resend.dev`, Resend solo entrega al dueño de la cuenta y a
  cualquier otro destinatario responde 403. Se resuelve verificando un
  dominio propio en Resend y cambiando `ALERTS_FROM_EMAIL` en Vercel; no se
  toca el código.
- `npm audit`: 3 vulnerabilidades (next/postcss) en el backlog. No aplicar
  `npm audit fix --force` (sube de versión mayor de Next).

## Primer arranque (checklist)

```powershell
cd C:\Users\gustavogomez\Desktop\Rusertech_Mobile_API

# 1. ¿El "modificado" es solo CRLF? Si da 0 insertions/0 deletions, sí.
git diff --ignore-cr-at-eol --stat
git config core.autocrlf true
git status          # debería quedar limpio o casi; si no, investigar antes de tocar

# 2. Dependencias
npm install

# 3. Tipos
npm run typecheck
```

4. Restaurar la base en Supabase (dashboard). Confirmar en Vercel →
   Settings → Environment Variables que estén `DATABASE_URL` (pooler
   **:6543** de `rudaqsfgjorryuqayqyd`), `SUPABASE_URL`,
   `SUPABASE_SERVICE_ROLE_KEY`, `ATTACHMENTS_BUCKET=cargo-photos`,
   `RESEND_API_KEY`, `ALERTS_FROM_EMAIL`, `RUSERTECH_OPS_EMAIL`.
5. Confirmar que el bucket privado `cargo-photos` exista en el Storage del
   proyecto nuevo (se crea a mano).
6. Health contra producción (la API key es la del avl_user
   `Rusertech_Mobile`; sale de la tabla `avl_users`, nunca pegarla en un commit):

```powershell
curl.exe -s -H "X-Hub-Api-Key: <API_KEY>" https://rusertechmobileapi.vercel.app/api/v1/health
# Esperado: {"ok":true,...,"problems":[]}. Si no, "problems" dice qué falta por nombre.
```

7. Login de prueba:

```powershell
$body = @{ documentId = "12345678"; plate = "FFT540"; activationCode = "RUTA2648" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri https://rusertechmobileapi.vercel.app/api/v1/mobile/login -ContentType "application/json" -Body $body
# Esperado: 200 con avlUserCode "Rusertech_Mobile", apiKey y config.
```

## Comandos habituales

```powershell
# Desarrollo local (necesita .env.local con las mismas variables que Vercel)
npm run dev                      # http://localhost:3000

npm run typecheck
npm run build                    # lo mismo que compila Vercel

# Deploy: push a main (si el repo está conectado a Vercel) o manual:
git push origin main
npx vercel --prod

# Logs de producción
npx vercel logs rusertechmobileapi.vercel.app
```

### Suite VERIFY (`verify/verify.sh`, 102 assertions al 21/08)

Es bash + `curl` + `jq`. En PowerShell, `bash` abre el bash de WSL (sin jq):
invocar Git Bash por ruta completa, `& "C:\Program Files\Git\bin\bash.exe" ...`
(jq está en `~/bin/jq`, visible solo desde Git Bash).

**Decisión 04/12: NO correrla contra producción.** Escribe 11 puntos falsos
de FFT540 en el Obelisco (pisan la "última posición" en la web), 2 viajes,
4 eventos, una foto basura en Storage, ~10 intentos de login (consume el
rate limit por IP) y dispara ~3 emails reales (el canal del tenant escucha
MOB_SOS, MOB_INCIDENT, MOB_STOP_AUTH, MOB_STOP_SANIT y MOB_WAYPOINT).
Además, si FFT540 tiene un viaje EN_CURSO, el paso 9 lo adopta por el 409 y
lo cierra. Usarla solo contra la réplica local. Mejora pendiente: que el
paso 9 corte con exit 1 si no recibe 200.

```bash
# Contra producción (sin PSQL: los pasos destructivos se saltean solos)
BASE_URL=https://rusertechmobileapi.vercel.app PLATE=FFT540 bash verify/verify.sh
# OJO: el default del script es AB123CD, que NO es la patente de RUTA2648 → daría 404.
```

⚠️ Correrla varias veces en menos de 15 min contra producción puede dar 429
por IP: es el rate limit funcionando, no un bug. La réplica local
(`sql/schema_local.sql` + `seed_staging.sql`, Postgres 16 + PostGIS) es
**inferida** del esquema real: si difiere, manda la base real y se corrige
la réplica.

## Reglas del proyecto (no romperlas)

1. **Acceso a datos con `pg` directo** vía el Transaction Pooler de Supavisor
   **puerto 6543**: pool a nivel de módulo, `max: 3`, idle 10 s, **sin
   prepared statements con nombre**, sin ORM. `supabase-js` solo para Storage.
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
7. Eventos del Tracking Libre (sin viaje) van SOLO a `telemetry`
   (`trip_events.trip_id` es NOT NULL). Correcto, no es bug.
8. La API garantiza `MobileCode` en `raw_payload`: sin esa clave el índice
   parcial de dedupe `telemetry_mobile_dedupe` no aplica.
9. **No tocar el esquema de la base desde acá.** Si algo no alcanza, se
   reporta: la base es del SaaS y la comparte con la web.

## Nota para más adelante (no urgente)

La función corre en `gru1` (São Paulo) porque la base VIEJA estaba ahí. La
base nueva está en `us-west-2` (Oregon): cada query cruza el continente.
Mover la región de Vercel a `pdx1` probablemente baje la latencia de forma
notable. Medir antes de decidir; no cambiarlo sin que Gustavo lo pida.

## Datos de prueba (staging)

Verificado contra la base el 03/12: el código RUTA2648 pertenece a documento
12345678 + patente FFT540 (vence 2027-08-21). Último punto mobile recibido:
05/12/2026 (pruebas de la reauditoría). avl_user Rusertech_Mobile activo, bucket cargo-photos existe,
config operativa con 1 fila.

Documento `12345678` · patente `FFT540` · código `RUTA2648` · tenant `demo`.
