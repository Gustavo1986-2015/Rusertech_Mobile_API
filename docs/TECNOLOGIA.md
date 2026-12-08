# Rusertech Mobile — tecnología

Relevado de los archivos de build y del código el 06/12/2026:

- **App Android:** repo `Rusertech_Mobile`, commit `25acbb2`, versión 1.1.1 (versionCode 3).
- **Backend:** repo `Rusertech_Mobile_API`, commit `70a9d13`.

## Vista general

| Capa | Tecnología |
|---|---|
| App | Android nativo en **Kotlin 1.9.24**, UI con **Jetpack Compose** (Material 3) |
| Backend | **Next.js 14** (App Router, solo route handlers) en **TypeScript 5**, sobre **Node.js** en **Vercel** |
| Base de datos | **PostgreSQL 17** en **Supabase** (proyecto `rudaqsfgjorryuqayqyd`, compartido con el SaaS Rusertech Web), con PostGIS |
| Archivos | **Supabase Storage**, bucket privado `cargo-photos` |
| Email | **SMTP propio** con nodemailer; **Resend** (API HTTP) como respaldo |
| Mapas | **OpenStreetMap**: osmdroid (mapa), Nominatim (direcciones), OSRM (rutas) |
| GPS | **Google Play Services**: FusedLocationProvider |

Flujo: la app guarda todo primero en el teléfono (Room) y después lo manda por HTTPS a la API. La API escribe en PostgreSQL y, después de responder, envía los avisos por email y por webhook.

## App Android

### Lenguaje, SDK y herramientas de build

| Ítem | Valor |
|---|---|
| Lenguaje | Kotlin 1.9.24 (JVM target 17) |
| Paquete | `com.rusertech.mobile` |
| minSdk | 26 (Android 8.0) |
| compileSdk / targetSdk | 36 (Android 16) |
| Build | Gradle 8.11.1 (Kotlin DSL), Android Gradle Plugin 8.9.1 |
| JDK del build | 17 para compilar; daemon de Gradle con JetBrains JDK 21 |
| Procesador de anotaciones | KSP 1.9.24-1.0.20 (Room y Hilt) |
| Compilador de Compose | 1.5.14 |
| Release | R8 con minify y shrink de recursos; firma con `keystore.properties` (no versionado). Sin ese archivo, el build release falla a propósito. |
| URL del backend | `BuildConfig.BACKEND_BASE_URL` = `https://rusertechmobileapi.vercel.app/` (en `app/build.gradle.kts`) |
| Tamaño | 70 archivos Kotlin, unas 7.200 líneas |

**Toolchain congelada:** Compose 1.8 o superior exige Kotlin 2.0. Ese salto es una decisión pendiente; por eso el BOM de Compose está en 2025.02.00, el último de la línea 1.7.

### Librerías

| Área | Librería | Versión | Para qué |
|---|---|---|---|
| Base | androidx.core:core-ktx | 1.13.1 | Extensiones de Kotlin para Android |
| Base | androidx.lifecycle (runtime-ktx, runtime-compose) | 2.8.4 | Ciclo de vida y flows en la UI |
| Base | androidx.activity:activity-compose | 1.9.1 | Activity con Compose |
| UI | Compose BOM | 2025.02.00 (Compose UI 1.7.8) | ui, ui-graphics, material3, material-icons-extended |
| UI | androidx.navigation:navigation-compose | 2.7.7 | Navegación entre pantallas |
| Inyección de dependencias | Hilt (com.google.dagger:hilt-android) | 2.51.1 | DI |
| Inyección de dependencias | androidx.hilt (navigation-compose, work) | 1.2.0 | ViewModels y Workers con Hilt |
| Persistencia | Room (runtime, ktx) | 2.6.1 | Cola offline (base `rusertech_db`, versión 6) |
| Persistencia | DataStore Preferences | 1.1.1 | Identidad, viaje activo y configuración (`rusertech_prefs`) |
| Tareas en segundo plano | WorkManager (work-runtime-ktx) | 2.9.1 | Sincronización periódica |
| GPS | play-services-location | 21.3.0 | FusedLocationProvider |
| Red | Retrofit | 2.11.0 | Cliente HTTP declarativo |
| Red | OkHttp + logging-interceptor | 4.12.0 | HTTP; el log solo se activa en debug |
| Red | kotlinx-serialization-json | 1.6.3 | JSON (`ignoreUnknownKeys = true`) |
| Red | retrofit2-kotlinx-serialization-converter | 1.0.0 | Conversor de Retrofit para kotlinx-serialization |
| Concurrencia | kotlinx-coroutines-android y -play-services | 1.8.1 | Corrutinas; `await()` de las tareas de Play Services |
| Mapa | osmdroid-android | 6.1.18 | Mapa OpenStreetMap |
| Tests | JUnit 4.13.2, MockK 1.13.12, Turbine 1.1.0, Robolectric 4.11.1, kotlinx-coroutines-test 1.8.1, androidx.test (core 1.5.0, ext-junit 1.2.1), Espresso 3.6.1, room-testing 2.6.1 | — | Hoy hay 48 tests unitarios en 8 clases (LocationDao, validadores, hora del fix, antigüedad, SOS repetido, marca de posición vieja) |

**No usa:** Firebase, Google Maps, analytics ni librerías de crash reporting.

### Arquitectura

MVVM con repositorios. Cada pantalla tiene su ViewModel; los repositorios hablan con Room, DataStore y la red.

```
ui/          Pantallas Compose + ViewModels: splash, registration, mode (crear viaje),
             tracking, events, map, attachments, navigation, theme, common
domain/      Modelos: EventType, DriverState, AttachmentType, TrackingEvent
data/local   Room (db/), DataStore (prefs/)
data/remote  Interfaces Retrofit (api/), AuthInterceptor, Workers (sync/)
data/repository  UserRepository, LocationRepository, EventRepository,
                 TripRepository, AttachmentRepository, SosRepository
service/     TrackingService (foreground service), LocationManager (GPS),
             MotionWindow, BootReceiver
di/          Módulos Hilt: AppModule, DatabaseModule, NetworkModule
util/        Batería, red, compresión de imágenes, validadores, ajustes por fabricante (OEM)
```

### Componentes de Android

| Componente | Detalle |
|---|---|
| `TrackingService` | Foreground service de tipo `location` con notificación persistente. Recibe los fixes, decide qué guardar y detecta las paradas y los eventos automáticos. |
| `LocationManager` | FusedLocationProvider con `PRIORITY_HIGH_ACCURACY` e intervalo adaptativo: 5 s en movimiento y 30 s detenido, configurables por tenant. Descarta los fixes con precisión peor que 50 m. |
| Heartbeat | AlarmManager con `setExactAndAllowWhileIdle`, que despierta el equipo aun en Doze. No usa `delay()`. |
| `SyncWorker` | WorkManager periódico cada 15 min con red. Manda puntos, eventos y el cierre de viaje pendiente. |
| `AttachmentSyncWorker` | WorkManager para subir las fotos de a una (multipart no admite lotes). Antes, la app intenta subir cada foto apenas se saca. |
| `BootReceiver` | Al reiniciar el teléfono o actualizar la app, retoma el tracking si estaba activo. Sin permiso de ubicación "todo el tiempo" no arranca: muestra una notificación para reanudar a mano. |
| `FileProvider` | La cámara del sistema escribe ahí las fotos de carga. |
| Geocoder de Android | Direcciones. Nominatim solo como respaldo. |

### Almacenamiento local

| Dónde | Qué guarda |
|---|---|
| Room `rusertech_db` (v6) | `pending_locations` (puntos y heartbeats), `tracking_events` (eventos), `pending_attachments` (fotos pendientes) |
| DataStore `rusertech_prefs` | DNI, patente, código de activación, `avlUserCode`, `apiKey`, viaje activo, cierre de viaje pendiente, estado del conductor y la configuración operativa del login |

### Permisos

`INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`, `VIBRATE`, `CAMERA`.

### Red

| Ítem | Valor |
|---|---|
| Transporte | Solo HTTPS (`network_security_config` prohíbe el tráfico sin cifrar) |
| Timeouts | 30 s con la API; 15 s con los servicios de mapas |
| Autenticación | Header `X-Hub-Api-Key`. Un interceptor distingue 401 (aviso) de 403 (detiene el tracking). |
| Servicios externos | Nominatim (con `User-Agent` identificable) y OSRM público |

## Backend: Rusertech Mobile API

| Ítem | Valor |
|---|---|
| Lenguaje | TypeScript 5.9.3 (`strict`, target ES2022) |
| Framework | Next.js 14.2.35, App Router, solo route handlers (sin páginas). `runtime = 'nodejs'` y `dynamic = 'force-dynamic'` en todas las rutas. |
| Hosting | Vercel, región `gru1` (São Paulo). Cada push a `main` despliega. |
| Tamaño | Unas 2.160 líneas en `src/` |

### Librerías

| Librería | Versión instalada | Para qué |
|---|---|---|
| next | 14.2.35 | Framework y router HTTP |
| pg (node-postgres) | 8.23.0 | Conexión a PostgreSQL con SQL directo, sin ORM |
| @supabase/supabase-js | 2.112.3 | Solo para Storage: subir fotos y firmar URLs |
| @vercel/functions | 1.6.0 | `waitUntil()`: enviar los avisos después de responder |
| nodemailer | 10.6.3 | Envío de emails por SMTP propio |
| react, react-dom | 18.3.1 | Requeridas por Next; no se usan |
| typescript, @types/node, @types/pg, @types/react | 5.9.3 / 22.20.1 / 8.x / 18.x | Desarrollo |

**Email:** `src/lib/mailer.ts`. Con `SMTP_HOST` definido envía por SMTP (nodemailer 10); si no, por la API HTTP de Resend (`fetch`, sin SDK).

### Base de datos

- **Conexión:**
  - PostgreSQL de Supabase por el **Transaction pooler (Supavisor), puerto 6543**.
  - Pool a nivel de módulo: máximo 3 conexiones, `idleTimeout` de 10 s y `connectionTimeout` de 8 s.
  - Sin prepared statements con nombre: el pooler en modo transacción no los admite.
- **Escritura:** consultas SQL parametrizadas, con transacciones donde hace falta (ingesta y cierre de viaje).
- **Esquema:** ver `BASE_DE_DATOS.md`.

### Variables de entorno (Vercel)

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Base de datos (pooler, puerto 6543) |
| `DATABASE_SSL`, `DB_POOL_MAX` | Opcionales, para un servidor propio: TLS hacia la base (`disable` / `verify` / `no-verify`) y conexiones del pool (por defecto 3). Ver `docs/SERVIDOR_PROPIO.md` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Storage |
| `ATTACHMENTS_BUCKET` | Bucket de fotos (por defecto `cargo-photos`) |
| `ALERTS_FROM_EMAIL` | Remitente de los emails |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | Servidor de correo propio (587 con STARTTLS, o 465 con `SMTP_SECURE=true`) |
| `RESEND_API_KEY` | Respaldo: solo se usa si no hay `SMTP_HOST` |
| `RUSERTECH_OPS_EMAIL` | Copia a operaciones |
| `RESEND_BASE_URL` | Solo para tests locales |

### Estructura

```
src/app/api/v1/     Rutas: mobile/login, telemetry/ingest, telemetry/ingest/batch,
                    trips, trips/active, trips/[tripId]/complete, trips/attachments, health
src/middleware.ts   CORS para Swagger "Try it out" (todas las rutas menos login y activación;
                    en el servidor propio no repetirlo en nginx: el encabezado saldría duplicado)
src/lib/            auth (key + rate limit), db (pool), payload (validación),
                    telemetry (ingesta), trips, storage, notifier (avisos), mailer (SMTP/Resend),
                    http (respuestas), config (constantes del contrato)
sql/                schema_local.sql, seed_staging.sql
verify/             verify.sh + mock-services.mjs (verificación local)
docs/               openapi.yaml, METODOS_APP.md, TECNOLOGIA.md, BASE_DE_DATOS.md, referencia_api.html
```

### Comandos

```powershell
npm install
npm run dev        # http://localhost:3000
npm run typecheck
npm run build
```

## Observaciones de auditoría (no bloquean)

- 🟡 **`apiKey` sin cifrar:** se guarda en texto plano en DataStore. En un teléfono rooteado se puede leer. Como es la key compartida de todo el tenant, conviene cifrarla con Android Keystore cuando se haga el endurecimiento de seguridad.
- 🟡 **Certificado de la base sin verificar:** la conexión usa `ssl: { rejectUnauthorized: false }`. El tráfico va cifrado, pero no se valida el certificado de Supabase. Se puede cargar el certificado raíz de Supabase y poner `true`.
- 🟡 **Pocos tests:** hay 48 tests unitarios, pero solo de funciones puras: ninguno cubre el cableado de `TrackingService`, que tiene la lógica de paradas y auto-resume. Hoy esa lógica se valida con pruebas de campo.
