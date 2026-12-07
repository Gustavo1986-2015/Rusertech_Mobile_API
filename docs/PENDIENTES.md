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
| P-16 | Con la fuente del sistema al 150 %, "Guardado" y "posición vieja" (12 sp negrita) pueden no entrar en el botón SOS de 116 dp. Limitar la escala de fuente del contenido del botón a 1,3 y confirmarlo con una captura en el Redmi a fuente máxima. | `ui/common/SosHoldButton.kt` | A1 · ux-conductor (r3) |
| P-17 | Una pulsación repetida dice "En cola · sin GPS" aunque el fix único ya liberó y envió el SOS. En `reconfirm`, con `QUEUED_NO_POSITION`, consultar `countAwaitingFix()`: si es 0, devolver SAVED / SAVED_OFFLINE. | `data/repository/SosRepository.kt` | A1 · ux-conductor (r3) |
| P-18 | El SOS liberado por el fix único no informa la precisión ni pasa el filtro de `maxAccuracyMeters`: agregar `accuracyM` (y la demora del fix, `fixDelaySeconds`) al Meta del SOS resuelto, y que el email de "ubicación posterior" diga cuánto después del aviso. Requiere ampliar el contrato. | `data/repository/SosRepository.kt`, `EventRepository.onFixAvailable`, API `notifier.ts` | A1 · tracking-gps, ux-conductor (r3) |
| P-19 | Con el seguimiento detenido, un SOS guardado con posición vieja (`SAVED_STALE`) no recibe nunca la posición actual. Pedir el fix único también en ese caso y mandar un segundo SOS con la posición actual (uno de más, nunca uno de menos). Va con P-4. | `data/repository/SosRepository.kt` | A1 · tracking-gps, servicio-oem (r2 y r3) |
| P-20 | `reconfirm` coalescido puede saltear un SOS creado después de que empezó la sincronización en curso: marca `rerun` que vuelva a correr `syncPending` una vez al terminar. | `data/repository/SosRepository.kt` | A1 · offline-sync (r3) |
| P-21 | Test de la rama Room de `emitHeartbeat` (`takeIf { it >= 0 }`), sacando el cálculo a una función pura. | `service/TrackingService.kt` | A1 · tracking-gps (r3) |
| P-22 | Email: color de la advertencia `#b26a00` → `#8a4b00` (contraste 4,5:1) y, con antigüedades de 24 h o más, sumar el día a la hora estimada del fix. | API `src/lib/notifier.ts` | A1 · ux-conductor, api-contrato (r3) |
| P-23 | Cerrar la gracia de 2 min frente al reloj atrasado: guardar el último desfase observado (`location.time − System.currentTimeMillis()`) y sumarlo a la antigüedad de Room. Toca `service/`. | `service/`, `EventRepository` | A1 · seguridad (r3) |
| P-25 | Un SOS liberado por el fix único que no se pudo enviar (sin red en ese momento) no tiene quién lo envíe si el seguimiento no corrió desde el login (no hay `SyncWorker` agendado). Al resolver filas en `onFixAvailable`, encolar un `OneTimeWorkRequest<SyncWorker>` único con red requerida. Va con P-13. | `data/repository/EventRepository.kt`, `worker/` | A1 · offline-sync (verificación r3) |
| P-26 | Con la app abierta sin interrupción no hay reintento del fix único después de los 2 min: bucle cada ~150 s con `repeatOnLifecycle(RESUMED)` en la pantalla principal mientras haya un SOS en cola. | `ui/tracking/TrackingScreen.kt` | A1 · offline-sync (verificación r3) |
| P-27 | Contrato 1.2.0 (F1): resolver en el texto del contrato los 🟡 6 a 12 de su auditoría (canje reintentado tras el vencimiento, `completeTrip` con Bearer limitado al teléfono, 422 por patente con Bearer, límite por IP en activaciones masivas, 1.1.x con códigos nuevos entre F2 y F3, inconsistencias de documentación, health sin credencial para el monitoreo). Los ⚠️ 1 a 5 de F1 bloquean F2/F3 y son gate del auditor externo. | API `docs/openapi.yaml`, `docs/METODOS_APP.md` | F1 · api-contrato |
| P-28 | "Detener" desde la notificación corta el seguimiento con el teléfono bloqueado y sin avisar al operador: que abra la app con confirmación, emitir un `MOB_` de detención manual y `setAuthenticationRequired(true)` en Android 12+. Va con el Bloque 2 (alertas de manipulación). | `service/TrackingService.kt` | APK 1.1.1 · seguridad |

### Robustez general (previos a A1, detectados en su auditoría)

| N.º | Qué | Dónde | Origen |
|---|---|---|---|
| P-8 | `CoroutineExceptionHandler` global en el `@ApplicationScope` que registre el error: hoy una excepción no capturada en un `appScope.launch` cierra la app (el SOS ya está protegido). | `di/AppModule.kt` | A1 · offline-sync |
| P-9 | Logs de release: quitar o bajar a debug el log con la consulta de geocodificación y el de `UserRepository` con datos de la sesión. | `ui/map/MapViewModel.kt:171`, `data/repository/UserRepository.kt:135` | A1 · seguridad |
| P-10 | `LocationDao.getMostRecent()` ordenado por `id` (orden de inserción) en vez de `timestamp`, que mezcla hora GPS (puntos) y hora del teléfono (heartbeats). | `data/local/db/LocationDao.kt:28` | A1 · offline-sync |
| P-11 | Un 422 descarta el lote entero de eventos (hasta 30), no solo el inválido: un SOS en el mismo lote que un evento mal formado se perdería. Enviar de a uno el lote rechazado, o separar los SOS. | `data/repository/EventRepository.kt` (`syncPending`) | A1 · offline-sync |
| P-12 | `toHubPayload` arma `driverState`, patente y batería con el estado del momento del envío, no con el de la fila. Guardarlos en el evento al crearlo. | `data/repository/EventRepository.kt` | A1 · offline-sync |
| P-24 | `EventRepository.syncPending` con 5xx no lanza: el `SyncWorker` devuelve éxito sin backoff y los eventos esperan al siguiente período (los puntos sí lanzan). | `data/repository/EventRepository.kt`, `SyncWorker` | A1 · offline-sync (r3) |
| P-13 | Sincronizar apenas vuelve la red (`NetworkCallback` o trabajo único inmediato). Hoy, sin una pulsación nueva, un SOS guardado sin red espera al `SyncWorker` periódico (15 min). | `data/`, `worker/` | A1 · offline-sync |

### API

| N.º | Qué | Dónde | Origen |
|---|---|---|---|
| P-14 | `verify.sh`: que el paso 9 corte con `exit 1` si no recibe 200. | `verify/verify.sh` | CLAUDE.md de la API |
| P-15 | `npm audit`: vulnerabilidades de next/postcss. Sin `npm audit fix --force` (sube de versión mayor de Next). | `package.json` | CLAUDE.md de la API |

## Hechos

(Todavía ninguno.)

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
- Redmi: activar el inicio automático de la app (Seguridad → Permisos →
  Inicio automático) antes de B1 (Doze) y C1 (reinicio). Hoy está denegado.
