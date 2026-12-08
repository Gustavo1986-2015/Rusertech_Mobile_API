# Pendientes (app y API)

Lista única de mejoras (🟡) y pendientes que dejaron las auditorías. La misma
lista vive en los dos repos (`Rusertech_Mobile\docs\PENDIENTES.md` y
`Rusertech_Mobile_API\docs\PENDIENTES.md`); se actualizan juntas.

Cada entrada tiene número fijo (P-n), origen (reporte de auditoría y
auditor) y el lugar del código. Al resolver una, se marca **Hecho** con el
commit; no se borra ni se renumera.

Reportes: `Desktop\Rusertech_Auditoria\auditorias\`.

## Abiertos

### SOS y posición (A1/A2)

| N.º | Qué | Dónde | Origen |
|---|---|---|---|
| P-1 | Mostrar el GPS en ámbar en la pantalla principal cuando el último fix tiene más de 2 min (hoy el conductor se entera recién al apretar SOS). | `ui/tracking/TrackingScreen.kt` | A1 · ux-conductor |
| P-2 | Texto "SOS activo" en la pantalla mientras corre la ventana de 30 s del SOS repetido, y aviso fijo "SOS en cola · sin GPS" mientras haya un SOS esperando posición (`countAwaitingFix() > 0`): hoy el aviso del botón dura 8 s. | `ui/common/SosHoldButton.kt`, `ui/tracking/TrackingScreen.kt` | A1 · ux-conductor (r1 y r3) |
| P-3 | En la lista de Eventos, sufijo "posición vieja" en los eventos que salieron con `staleLocation`. | `ui/events/EventsScreen.kt` | A1 · ux-conductor |
| P-4 | Pedir un fix único (`getCurrentLocation`) después de guardar cualquier SOS sin fix reciente, también con el seguimiento activo, y mandar la posición actualizada como evento complementario. Hoy solo se pide con el seguimiento detenido y el SOS sin ninguna posición. Va con el Bloque 2 (custodia). | `data/repository/SosRepository.kt` | A1 · tracking-gps, ux-conductor |
| P-5 | Fotos: usar `freshLocation()` en vez del último fix sin límite, y marcar la posición vieja en el adjunto (requiere Room v7 y el contrato de attachments). | `ui/attachments/AttachmentsViewModel.kt:71` | A1 · offline-sync, servicio-oem |
| P-6 | `hadFreshFix` del SOS repetido tomado del resultado real del guardado (`SavedPosition`) y no de si había fix en memoria. Hoy un SOS guardado como CURRENT por la gracia de 2 min y una segunda pulsación con fix nuevo generan dos avisos (de más, nunca de menos). | `data/repository/SosRepository.kt` | A1 · tracking-gps |
| P-7 | Tests de integración de `EventRepository.createEvent` (rama Room con heartbeat) y de `SosRepository` (ventana, reconfirm, fix único), con DAO en memoria. Incluye un `EventDaoTest` que fije que `getUnsynced` trae el SOS primero y excluye los `awaitingFix`. | `app/src/test/` | A1 · offline-sync (r2 y r3) |
| P-18 | El SOS liberado por el fix único no informa la precisión ni pasa el filtro de `maxAccuracyMeters`: agregar `accuracyM` (y la demora del fix, `fixDelaySeconds`) al Meta del SOS resuelto, y que el email de "ubicación posterior" diga cuánto después del aviso. Requiere ampliar el contrato. | `data/repository/SosRepository.kt`, `EventRepository.onFixAvailable`, API `notifier.ts` | A1 · tracking-gps, ux-conductor (r3) |
| P-19 | Con el seguimiento detenido, un SOS guardado con posición vieja (`SAVED_STALE`) no recibe nunca la posición actual. Pedir el fix único también en ese caso y mandar un segundo SOS con la posición actual (uno de más, nunca uno de menos). Va con P-4. | `data/repository/SosRepository.kt` | A1 · tracking-gps, servicio-oem (r2 y r3) |
| P-21 | Test de la rama Room de `emitHeartbeat` (`takeIf { it >= 0 }`), sacando el cálculo a una función pura. | `service/TrackingService.kt` | A1 · tracking-gps (r3) |
| P-23 | Cerrar la gracia de 2 min frente al reloj atrasado: guardar el último desfase observado (`location.time − System.currentTimeMillis()`) y sumarlo a la antigüedad de Room. Toca `service/`. | `service/`, `EventRepository` | A1 · seguridad (r3) |
| P-27 | Contrato 1.2.0 (F1): resolver en el texto del contrato los 🟡 6 a 12 de su auditoría (canje reintentado tras el vencimiento, `completeTrip` con Bearer limitado al teléfono, 422 por patente con Bearer, límite por IP en activaciones masivas, 1.1.x con códigos nuevos entre F2 y F3, inconsistencias de documentación, health sin credencial para el monitoreo). Los ⚠️ 1 a 5 de F1 bloquean F2/F3 y son gate del auditor externo. | API `docs/openapi.yaml`, `docs/METODOS_APP.md` | F1 · api-contrato |
| P-28 | "Detener" desde la notificación corta el seguimiento con el teléfono bloqueado y sin avisar al operador: que abra la app con confirmación, emitir un `MOB_` de detención manual y `setAuthenticationRequired(true)` en Android 12+. Va con el Bloque 2 (alertas de manipulación). | `service/TrackingService.kt` | APK 1.1.1 · seguridad |
| P-29 | TalkBack no anuncia el resultado del SOS: `liveRegion = Polite` (o `stateDescription`) sobre el texto del botón. | `ui/common/SosHoldButton.kt` | fixes SOS · ux-conductor |
| P-30 | Fuera de la pantalla principal (Eventos, Mapa, Adjuntos) no se reintenta el fix único (ni al volver ni cada 150 s), no se mantiene la pantalla encendida y el botón SOS de Eventos no muestra "En cola" persistente: llevarlo a un nivel común (NavHost o Activity). | `ui/events/EventsScreen.kt` | fixes SOS · ux-conductor |
| P-31 | `pushQueue` y `requestFixForQueuedSos` usan la identidad capturada al primer toque: leer `prefs.snapshot()` en cada vuelta (logout + login de otro conductor en medio, muy improbable). | `data/repository/SosRepository.kt` | fixes SOS · offline-sync |
| P-32 | Logout: cancelar los trabajos de WorkManager antes de la purga, no después. | `data/repository/UserRepository.kt` | fixes SOS · seguridad |
| P-33 | `Mutex` también en `LocationRepository.syncPending` (hoy dos envíos simultáneos suben el mismo lote de puntos; el servidor lo descarta). | `data/repository/LocationRepository.kt` | fixes SOS · servicio-oem |
| P-35 | Email: antigüedades absurdas (más de 30 días) pasan al texto genérico. | API `src/lib/notifier.ts` | fixes SOS · api-contrato |
| P-36 | Email: la línea "Fecha/hora" (`7/12/2026, 00:05:12`) y la advertencia (`del 6/12 a las 23:50`) usan formatos distintos; unificar en dd/mm HH:mm. | API `src/lib/notifier.ts` | fixes SOS · ux-conductor (r2) |
| P-37 | Cuando el fix libera un SOS en cola, el botón pasa de "En cola" a reposo sin aviso: mostrar "Guardado · enviando" durante `sosFeedbackMs` en la transición. | `ui/tracking/TrackingViewModel.kt` | fixes SOS · ux-conductor (r3) |
| P-38 | Perfil de custodia (SOS silencioso): el "En cola" persistente y la pantalla encendida no pueden aplicarse; no derivar la UI de `observeAwaitingSos` en ese perfil. Va con el Bloque 2. | `ui/tracking/TrackingScreen.kt` | fixes SOS · ux-conductor (r3) |
| P-39 | El servicio llama en línea `onFixAvailable` → `syncPending` y `createEvent` → envío inmediato (MOB_STOP, MOB_RESUME, LOW_BATTERY), y ambos pueden esperar el candado de la sincronización (peor caso ~3 min con mala señal; el buffer de 64 fixes lo absorbe). Lanzarlo en el scope de aplicación. Toca `service/`. | `data/repository/EventRepository.kt`, `service/TrackingService.kt` | fixes SOS · servicio-oem (r2) |
| P-40 | Tests de la sincronización: `EventDaoTest` (SOS primero, exclusión de `awaitingFix`, `countAwaitingSos`), decisión por código HTTP como función pura, y `SyncWorker` con `work-testing` (dependencia nueva: gate del auditor externo). | `app/src/test/` | fixes SOS · offline-sync (r2) |
| P-41 | El tope de 15 min de pantalla encendida se reinicia al rotar el teléfono o al volver de otra pantalla: guardar el inicio en el ViewModel (`elapsedRealtime`) y calcular el resto. | `ui/tracking/TrackingScreen.kt`, `TrackingViewModel.kt` | fixes SOS · servicio-oem (r3) |
| P-42 | Dentro del candado, saltear el envío inmediato si la fila ya quedó enviada por el trabajo único (doble subida rara; el servidor la descarta). | `data/repository/EventRepository.kt` | fixes SOS · servicio-oem (r3) |
| P-43 | Android 12+ con ubicación "Aproximada": el fix único exige ubicación precisa y no se pide nunca; el SOS en cola sin posición no se libera con el seguimiento detenido. Pedirlo con COARSE y `PRIORITY_BALANCED_POWER_ACCURACY`. | `data/repository/SosRepository.kt` | fixes SOS · servicio-oem (r3) |
| P-44 | Indicador en memoria de eventos sin GPS: `AtomicReference<Boolean?>` con `compareAndSet(null, …)` para que una relectura nunca pise el `true` de un evento recién encolado (ventana de milisegundos). | `data/repository/EventRepository.kt` | fixes SOS · offline-sync (r3) |
| P-45 | El REPLACE que drena la cola tras un envío inmediato exitoso puede cortar un lote del worker en curso (se reenvía; el servidor lo descarta): usar REPLACE solo si el trabajo único no está corriendo. | `data/repository/EventRepository.kt` | fixes SOS · offline-sync (r3) |
| P-46 | La pantalla encendida con un SOS esperando el GPS deja el teléfono entero desbloqueado (hasta 15 min, más con P-41): bajar el tope, o advertir en el diálogo de cerrar sesión si hay un SOS en cola (el logout lo borra). Aceptar el trade-off en `DECISIONES.md` si se mantiene. | `ui/tracking/TrackingScreen.kt` | APK 1.1.2 · seguridad |
| P-47 | La API key del tenant está en texto plano en DataStore (P7 del estado del auditor): cifrarla con Keystore AES-GCM o usar la credencial por instalación de 1.2.0 antes del primer APK a un cliente. El APK de debug no sale del Redmi de pruebas. | `data/local/prefs/UserPreferences.kt` | APK 1.1.2 · seguridad |
| P-48 | El aviso "Hay avisos guardados sin enviar" (P-34) no se puede cerrar y no sabe si el ajuste ya está hecho: no mostrarlo si `isIgnoringBatteryOptimizations` ya da true (marcas que no son Xiaomi), "Entendido" por evento más viejo, y sin red decir que sale solo cuando vuelva la señal. | `ui/tracking/TrackingScreen.kt`, `strings.xml` | P-34 · ux-conductor (r1, r3), servicio-oem (r2) |
| P-49 | Con 401/403 y el seguimiento detenido (o tras un cierre del sistema) no hay ningún aviso de clave: guardar el último código (401 o 403) y mostrar el banner de credencial con esa marca persistida; texto sin "API Key" ("El servidor no reconoce este teléfono…"). | `ui/tracking/TrackingScreen.kt`, `EventRepository.kt` | P-34 · ux-conductor (r3), offline-sync (r3) |
| P-50 | Tests: `EventDaoTest` (`MIN` vacío da null, excluye `awaitingFix` e `isSynced`, `resolveAwaitingFix` no cambia `timestamp`) y la condición de entrega atrasada como función pura (`isLateDelivery`, límites de 3 y 2 min, importancia 100/125/300). | `app/src/test/` | P-34 · offline-sync (r2, r3) |
| P-51 | "Salió con demora" puede culpar al cierre del sistema sin serlo (actualización de la app, cierre por error, red que vuelve en los primeros 2 min): en Android 11+ mirar `getHistoricalProcessExitReasons` y no marcar si el último cierre fue un crash, un ANR o la instalación. | `data/repository/EventRepository.kt` | P-34 · servicio-oem (r3), offline-sync (r3) |
| P-52 | Texto por marca para Huawei/Honor («Inicio de aplicaciones → Gestionar manualmente») y Transsion (Phone Master); hoy el genérico solo nombra la batería. Verificar los nombres en One UI, EMUI y HiOS. | `strings.xml`, `util/OemUtil.kt` | P-34 · ux-conductor (r2) |
| P-53 | Con fuente grande pueden convivir tres banners largos (ubicación, P-34 y "Permitir todo el tiempo") y los dos ámbar llevan a Ajustes: acortarlos y, a futuro, unir los ámbar en uno "Configurá el teléfono". | `ui/tracking/TrackingScreen.kt` | P-34 · ux-conductor (r3) |
| P-54 | Un SOS que esperó el GPS más de 3 min muestra el aviso de P-34 un instante al recibir la posición (conserva la hora de creación): exigir que el estado dure un tick. | `ui/tracking/TrackingScreen.kt` | P-34 · ux-conductor (r2), offline-sync (r2) |
| P-55 | Un envío lento en curso durante el logout puede escribir las marcas de P-34 (`event_sync_auth_failed`, `late_delivery_at`) después de `prefs.clear()` y el conductor siguiente las hereda: borrarlas también al guardar la identidad en el login, o escribirlas solo si la sesión sigue siendo la misma. | `data/repository/UserRepository.kt`, `EventRepository.kt` | P-34 · offline-sync (r3), seguridad |
| P-56 | En el Splash, la consulta `hasUnsentEvents()` del envío al abrir (P-34) no tiene `try/catch`: un error de base cancelaría el Splash. Envolverla dejando pasar `CancellationException`. | `ui/splash/SplashRoute.kt` | APK 1.1.3 · release |
| P-57 | Con 403, si falla escribir la marca de clave rechazada en DataStore se pierde `AccessRevokedException` y el worker reintenta en vez de cortar: escribir la marca en `runCatching` y lanzar siempre la excepción. | `data/repository/EventRepository.kt` | APK 1.1.3 · release |

### Robustez general (previos a A1, detectados en su auditoría)

| N.º | Qué | Dónde | Origen |
|---|---|---|---|
| P-8 | `CoroutineExceptionHandler` global en el `@ApplicationScope` que registre el error: hoy una excepción no capturada en un `appScope.launch` cierra la app (el SOS ya está protegido). | `di/AppModule.kt` | A1 · offline-sync |
| P-11 | Un 422 descarta el lote entero de eventos (hasta 30), no solo el inválido: un SOS en el mismo lote que un evento mal formado se perdería. Enviar de a uno el lote rechazado, o separar los SOS. | `data/repository/EventRepository.kt` (`syncPending`) | A1 · offline-sync |
| P-12 | `toHubPayload` arma `driverState`, patente y batería con el estado del momento del envío, no con el de la fila. Guardarlos en el evento al crearlo. | `data/repository/EventRepository.kt` | A1 · offline-sync |

### API

| N.º | Qué | Dónde | Origen |
|---|---|---|---|
| P-14 | `verify.sh`: que el paso 9 corte con `exit 1` si no recibe 200. | `verify/verify.sh` | CLAUDE.md de la API |
| P-15 | `npm audit`: vulnerabilidades de next/postcss. Sin `npm audit fix --force` (sube de versión mayor de Next). | `package.json` | CLAUDE.md de la API |

### Activación por teléfono (en producción desde el 08/12/2026)

Reporte: `2026-12-08_activate_en_produccion.md`. Los ⚠️ marcados "antes de Bearer" bloquean F3/F4 (aceptar el `deviceToken` en los demás endpoints).

| N.º | Qué | Dónde | Origen |
|---|---|---|---|
| P-58 | ⚠️ antes de Bearer: código corto de verificación (por ejemplo 6 caracteres) que la pantalla de espera muestra y que `mobile_approve_activation` exija, confirmado por teléfono con el conductor. Hoy cualquiera con DNI, nombre y CUIT puede pedir el alta; la función ya no reemplaza un teléfono activo sin `p_reemplazar => true`. | `sql/`, `src/lib/activation.ts`, app F4 | activate · seguridad ⚠️ 3 |
| P-59 | ⚠️ antes de Bearer: escribir en el contrato el ⚠️ 1 de F1 (la app guarda `requestID` hasta el primer 2xx con Bearer y, si la credencial nunca funcionó y da 401, vuelve a consultar o a la activación). | `docs/openapi.yaml` | activate · contrato ⚠️ 3 y seguridad 🟡 6 |
| P-60 | ⚠️ a decidir por Gustavo (y el auditor externo): "CUIT no registrado" (422) confirma qué empresas son clientes. Mitigado con un límite de 5 CUIT no registrados por IP por hora; la alternativa es un mensaje único ("Revisá el CUIT o consultá a tu empresa"). | `src/app/api/v1/mobile/activate/route.ts` | activate · seguridad ⚠️ 4 |
| P-61 | `config` de la activación aprobada (y del login) sin `deadManIntervalMinutes` ni `deadManGraceSeconds`: sumarlos antes de F4. | `src/lib/operationalConfig.ts` | activate · contrato 🟡 4 |
| P-62 | Spam a la bandeja de un cliente con su CUIT público rotando `fcmUser` (hoy solo frena el límite por IP): tope de pendientes por tenant, o atestación de la app, para F6. | `src/lib/activation.ts` | activate · contrato 🟡 8 |
| P-63 | Límite por IP: agrupar IPv6 por /64; con CGNAT o el Wi-Fi de un depósito muchos conductores comparten 20 intentos cada 15 min. | `src/lib/auth.ts`, `src/lib/activation.ts` | activate · seguridad 🟡 8 |
| P-64 | Retención: borrar los intentos de `mobile_login_attempts` de más de 90 días (guardan DNI e IP). Tarea programada en el servidor propio. | servidor propio | activate · seguridad 🟡 9 |
| P-65 | App F4: `redactHeader("Authorization")` y `redactHeader("X-Installation-Id")` en el log HTTP de debug. | `di/NetworkModule.kt` (app) | activate · seguridad 🟡 5 |
| P-66 | Base: `mobile_devices.driver_id` restringe borrar un conductor con teléfono (sin `on delete`); avisar al equipo web. FK compuesta `(tenant_id, driver_id)` opcional. | `sql/` | activate · base 🟡 6 y 7 |
| P-67 | Las solicitudes pendientes vencidas siguen en `pending` hasta que alguien consulta: la bandeja de F6 filtra por `expires_at > now()`. | web F6 | activate · base 🟡 14 |
| P-68 | Canje: el límite de 404 se consulta antes de registrar el intento; pedidos en paralelo pueden pasarlo por pocos. Impacto bajo (solo sirven códigos del mismo conductor). | `src/app/api/v1/mobile/trip-authorizations/route.ts` | F3 · seguridad 🟡 1 |
| P-69 | Código ya canjeado y vencido: el código mira el canje antes que la vigencia (200 al mismo teléfono, 409 a otro); el paso 3 del contrato dice 404. Alinear el contrato: la autorización abierta no se corta al vencer. | `docs/openapi.yaml` método 14 | F3 · contrato 🟡 2 |
| P-70 | `revoked_at` en un código ya canjeado no cierra la autorización abierta: definir si la revocación del operador corta el viaje (F6). | `src/lib/tripAuthorizations.ts` | F3 · base 🟡 |
| P-71 | `fn_mobile_generar_codigo_viaje` no rechaza un vehículo bloqueado al generar (el canje sí da 423); los códigos de viaje quedan en claro como los de login (aceptar o hashear en F6). | `sql/2026-12-08_autorizacion_F3.sql` | F3 · base 🟡 |
| P-72 | `uq_activation_code_por_tenant` existe en producción pero ningún SQL del repo lo crea (`schema_local.sql` tiene un unique global): sumarlo a la réplica local. | `sql/schema_local.sql` | F3 · contrato 🟡 5 |
| P-73 | ⚠️ Aplicar `sql/2026-12-08_autorizacion_F3b.sql` (código de viaje solo sobre viajes programados o en curso del conductor; `mobile_close_authorization` para el operador). Después, sumar `mobile_close_authorization` a `REQUIRED_FUNCTIONS` del health. | `sql/` | revisión externa F2/F3 · base ⚠️ 1 y 2 |
| P-74 | ⚠️ Código de verificación en la activación (era P-58, "antes de Bearer"): sin él, quien conozca DNI, nombre y CUIT de un chofer sin teléfono activo puede pedir el alta. Corregir (pantalla de espera muestra el código, la aprobación lo exige) o lo acepta Gustavo en `DECISIONES.md` antes del primer APK 1.2.0 a un cliente. | API + app + web admin | revisión externa F2/F3 · seguridad ⚠️ 2 |
| P-75 | Autorización huérfana si se BORRA un teléfono (el trigger mira solo el update); pgcrypto en `extensions` (servidor propio); aprobación con `p_driver_id` no exige conductor activo; `schema.prisma` del SaaS sin las columnas nuevas; un barrido de autorizaciones abiertas sin puntos por N horas. | `sql/`, SaaS | revisión externa F2/F3 · base 🟡 |
| P-76 | Tests de la v7: `MigrationTestHelper` 6→7 con filas reales en cola (androidTest, en el Redmi) y fila → payload (`Asset`, `AuthorizationId`, `TripId`, `DriverDNI`, `DriverState` y `Date` desde la fila). | app 1.2.0 | auditoría 1.2.0 · offline ⚠️ 7 |
| P-77 | Cola 1.2.0: fila sin patente con el teléfono activado no debería salir con la de la autorización actual (cuarentena con log); un evento que espera GPS (`resolveAwaitingFix`) no debería tomar la posición de otra autorización ni una de días después. | app 1.2.0 | auditoría 1.2.0 · offline 🟡 8 y 9 |
| P-78 | El 403 no dice el motivo (teléfono dado de baja, conductor o avl_user inactivo). La app solo borra la credencial cuando el canje del código da 403; con un `reason` en el cuerpo podría distinguir la baja de una suspensión temporal. | API + app | auditoría 1.2.0 · servicio ⚠️ 2 |
| P-79 | Fotos con Bearer: la app guarda `authorizationId` en la fila pero no lo manda, y `trips/attachments` no anota `DeviceId`/`AuthWarning` (acepta cualquier patente del tenant). | API + app | auditoría 1.2.0 · contrato 🟡 4 |
| P-80 | UX 1.2.0 pendiente: textos nuevos fuera de `strings.xml`; tarjeta del viaje con "Origen:"/"Destino:" vacíos cuando lo asigna el operador; "Reanudar seguimiento" en un viaje que nunca arrancó; aviso "El operador dio de baja este teléfono" en la activación; SOS sin identidad sin aviso; logo e indicador en el Splash; acción "Listo" y fuente grande en el campo del código; tono del método 13 ("Aguarde… su cuenta", lo decide Gustavo); número de WhatsApp por empresa y no por marca. | app | auditoría 1.2.0 · UX ⚠️ 10 y 🟡 |
| P-81 | Docs: método 4 sin las filas de Bearer (404, 423, 409 sin `tripId`, texto del 401); `PENDING_TRIP_CLOSE` en los métodos 15 y 16 (la app usa `PENDING_AUTH_CLOSE`); firma de `active()` (la app lee `ResponseBody`); `openapi.yaml:66` dice que los métodos 2 a 7 pierden `apiKey` (la app lo conserva opcional para 1.1.x). | `docs/` | auditoría 1.2.0 · contrato 🟡 5 |
| P-82 | 1.2.0, ronda 2: el aviso de cierre pendiente del ingreso de código no se actualiza si el cierre sale con la pantalla abierta; `lastCloseCode` compartido entre llamadas (mensaje equivocado si el SyncWorker cierra a la vez); el WhatsApp de la espera sale sin nombre ni DNI si la app se reabrió (guardarlos con la solicitud); el seguimiento se detiene sin explicar por qué cuando el servidor trae otra autorización; `requestIdForgotten` vale por proceso; un conductor suspendido que canjea un código pierde la credencial (anotar en `DECISIONES.md`). | app | auditoría 1.2.0 · ronda 2 🟡 |
| P-83 | 1.2.0, prueba en el Redmi: al finalizar el viaje salen dos `POST .../close` casi juntos (uno 200, otro 409, que la app toma como cerrado). Sin efecto, pero conviene que el cierre local y el reintento del SyncWorker no corran a la vez. Arreglo del teclado (pantallas con formulario) sin probar en Activación ni en Crear viaje. | app | prueba 08/12 |

## Hechos

| N.º | Qué se hizo | Versión / reporte |
|---|---|---|
| P-9 | sin la dirección buscada ni el id del viaje en release | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-10 | ordenado por `id`, con test | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-13 | para eventos: trabajo único `rusertech_sync_now` agendado antes del envío inmediato (los puntos siguen con el periódico) | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-16 | escala máxima 1,3 y una línea por texto; falta la captura en el Redmi a fuente máxima | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-17 | `reconfirm` mira `countAwaitingSos()` | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-20 | `pushQueue` con marca `rerun` | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-22 | color con fondo propio (también en modo oscuro) y fecha cuando el fix es de otro día | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-24 | 5xx, 401 y 429 salen como falla y el `SyncWorker` reintenta (trabajo único: backoff lineal de 3 min, 12 reintentos); 403 termina sin reintentar | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-25 | `onFixAvailable` agenda el trabajo único antes de enviar | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-26 | reintento cada 150 s; pantalla encendida con el seguimiento detenido (tope 15 min, con la ubicación activada, permiso de ubicación precisa y batería > 20 % o cargando); botón en "En cola" mientras haya un SOS esperando el GPS | app 1.1.2 / API · `2026-12-07_fixes_sos.md` |
| P-34 | mitigado: aviso ámbar en la pantalla de seguimiento mientras haya eventos sin enviar (1 min sin red, 3 min con red) y "salió con demora" al abrir la app tras un cierre del sistema; texto por marca; envío urgente al abrir la app desde cualquier pantalla. Falta la prueba de campo (ver `DECISIONES.md`) | app 1.1.3 · `2026-12-07_P34_version.md` |

## Para la planilla de campo

- SOS sin ninguna posición con el seguimiento detenido: con la pantalla
  encendida, con el teléfono bloqueado enseguida, y con la ubicación apagada
  que se activa después desde el banner. Con y sin permiso "todo el tiempo".
  Esperado: `MOB_SOS` con `queuedUntilFix` en la base en menos de 2 min (o al
  activar la ubicación / volver a la app).
- T7 (posición vieja): SOS sin red y, a los 15 s con red, SOS de nuevo; y
  `intervalIdleSeconds` remoto alto con el vehículo quieto. El email del
  operador cuenta solo con la API del aviso desplegada (commit `1a984fc`);
  antes, T7 se evalúa en la base y en la pantalla del teléfono.
- Botón SOS con la fuente del sistema al máximo: capturas en SAVED_STALE y
  QUEUED_NO_POSITION, en la pantalla principal y en Eventos (P-16).
- SOS sin red con el seguimiento nunca iniciado, app cerrada: al volver la
  red, ¿sale solo? Con y sin inicio automático de MIUI (P-34). Mirar
  `adb logcat SyncWorker:I *:S` y `dumpsys jobscheduler | findstr rusertech`.
  Con el inicio automático apagado, al abrir la app tiene que salir el SOS y
  aparecer "Un aviso salió con demora…" en la pantalla de seguimiento (también
  si se abre en "Elegir modo" y se entra después). Sin red, con la app
  abierta, el aviso "Hay avisos guardados sin enviar…" al minuto; tocarlo
  abre los ajustes de la app con «Inicio automático» a la vista.
- Redmi: activar el inicio automático de la app (Seguridad → Permisos →
  Inicio automático) antes de B1 (Doze) y C1 (reinicio). Hoy está denegado.
