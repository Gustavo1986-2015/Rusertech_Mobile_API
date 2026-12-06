# Rusertech Mobile — métodos de la app

Generado de `openapi.yaml` (versión 1.1.0). Si hay diferencias, manda `openapi.yaml`.

| # | Método de la app | HTTP | Ruta |
|---|---|---|---|
| 1 | `AuthApi.login` | POST | `/api/v1/mobile/login` |
| 2 | `TrackingApi.ingest` | POST | `/api/v1/telemetry/ingest` |
| 3 | `TrackingApi.ingestBatch` | POST | `/api/v1/telemetry/ingest/batch` |
| 4 | `TripApi.createTrip` | POST | `/api/v1/trips` |
| 5 | `TripApi.getActiveTrip` | GET | `/api/v1/trips/active` |
| 6 | `TripApi.completeTrip` | POST | `/api/v1/trips/{tripId}/complete` |
| 7 | `AttachmentApi.uploadAttachment` | POST | `/api/v1/trips/attachments` |
| 8 | `MapApi.searchNominatim` | GET | `/search` (externo) |
| 9 | `MapApi.reverseNominatim` | GET | `/reverse` (externo) |
| 10 | `MapApi.getRoute` | GET | `/route/v1/driving/{coordinates}` (externo) |
| 11 | `health` | GET | `/api/v1/health` |

## 1. Registrar al conductor en el teléfono (DNI + patente + código)

`POST https://rusertechmobileapi.vercel.app/api/v1/mobile/login`

**Método Kotlin:** `AuthApi.login(request: LoginRequest): Response<LoginResponse>`

**Autenticación:** Sin credencial

**Cuándo:** el conductor completa la pantalla de registro. Si el primer intento
falla, la app reintenta una vez con el código tal como se tipeó (sin normalizar).

**Qué hace la API:**
1. Busca el código en `mobile_activation_codes` (solo por código).
2. Verifica vigencia (`revoked_at`, `expires_at`), DNI y patente.
3. Devuelve las credenciales del avl_user compartido `Rusertech_Mobile` del tenant
   y la configuración operativa (`tenant_mobile_config`) si existe.
4. Marca `used_at` en el primer uso y registra el intento en `mobile_login_attempts`.

**Normalización:** `documentId` sin espacios al borde, `plate` en mayúsculas,
`activationCode` en mayúsculas.

**Límite:** 5 fallos por DNI + patente, o 20 por IP, en 15 minutos → 429.

**Qué hace la app con la respuesta:**

| Código | Mensaje al conductor | Efecto |
|---|---|---|
| 200 | — | Guarda DNI, patente, `avlUserCode`, `apiKey` y `config` en DataStore |
| 401 | "Código de activación inválido o expirado" | Queda en la pantalla de registro |
| 403 | "Conductor o vehículo no asociado a este operador" | Ídem |
| 404 | "Documento o patente no encontrados" | Ídem |
| 429 | "Demasiados intentos, esperá unos minutos" | Ídem |
| 422 u otro | "El backend rechazó los datos enviados" | Ídem |

### Entrada (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `documentId` | string | sí | DNI del conductor (`drivers.document`). |
| `plate` | string | sí | Patente (`vehicles.plate`). Se pasa a mayúsculas. |
| `activationCode` | string | sí | Código que da el operador (`mobile_activation_codes.activation_code`). Se pasa a mayúsculas. |

**Ejemplo — Registro normal:**

```json
{
  "documentId": "12345678",
  "plate": "FFT540",
  "activationCode": "RUT-7K2P9Q"
}
```

**Ejemplo — Tal como lo tipea el conductor (la API normaliza):**

```json
{
  "documentId": " 12345678 ",
  "plate": "fft540",
  "activationCode": "rut-7k2p9q"
}
```

### Salida

| Código | Significado |
|---|---|
| 200 | Credenciales emitidas. |
| 401 | Código inexistente, revocado o expirado (indistinguibles a propósito). |
| 403 | El avl_user del vehículo, o el `Rusertech_Mobile` del tenant, está desactivado. |
| 404 | El código es válido pero el DNI o la patente no son los de ese código. |
| 422 | Falta un campo o el body no es JSON. |
| 429 | Demasiados intentos fallidos. El header `Retry-After` dice cuántos segundos esperar. |
| 500 | El tenant no tiene el avl_user `Rusertech_Mobile`. **Ojo:** este body no trae `message`. |

**200 — Tenant con configuración operativa:**

```json
{
  "avlUserCode": "Rusertech_Mobile",
  "apiKey": "rtec_xxxxxxxxxxxxxxxxxxxxxxxx",
  "config": {
    "heartbeatIntervalMinutes": 5,
    "stopThresholdMinutes": 5,
    "intervalMovingSeconds": 5,
    "intervalIdleSeconds": 30,
    "minDisplacementMeters": 10,
    "maxAccuracyMeters": 50,
    "autoResumeMinutes": 3
  }
}
```

**200 — Tenant sin fila en tenant_mobile_config (la clave config no viene):**

```json
{
  "avlUserCode": "Rusertech_Mobile",
  "apiKey": "rtec_xxxxxxxxxxxxxxxxxxxxxxxx"
}
```

**401:**

```json
{
  "error": "unauthorized",
  "message": "Código de activación inválido o expirado"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Conductor o vehículo no asociado a este operador"
}
```

**404:**

```json
{
  "error": "not_found",
  "message": "Documento o patente no encontrados"
}
```

**422:**

```json
{
  "error": "unprocessable_entity",
  "message": "activationCode es obligatorio"
}
```

**429:**

```json
{
  "error": "too_many_requests",
  "message": "Demasiados intentos, esperá unos minutos"
}
```

**500:**

```json
{
  "error": "Tenant sin avl_user 'Rusertech_Mobile': contactá al operador"
}
```

### Probar con curl

```bash
curl -X POST https://rusertechmobileapi.vercel.app/api/v1/mobile/login \
  -H "Content-Type: application/json" \
  -d '{"documentId":"12345678","plate":"FFT540","activationCode":"RUT-7K2P9Q"}'
```

## 2. Enviar UN punto GPS o UN evento

`POST https://rusertechmobileapi.vercel.app/api/v1/telemetry/ingest`

**Método Kotlin:** `TrackingApi.ingest(apiKey, payload: HubRawPayload): Response<Unit>`

**Autenticación:** Header `X-Hub-Api-Key: <apiKey>`

**Cuándo:** apenas se guarda en Room un punto (o un evento), la app intenta enviarlo
de inmediato. Si falla, no hace nada más: el ítem queda en Room y lo manda
`ingestBatch` en el próximo ciclo del SyncWorker. Es el camino rápido del SOS.

**Un punto y un evento son el mismo payload:** el evento lleva `Code` (`MOB_*`) y,
opcionalmente, `Meta`. Ver el schema `HubRawPayload` y la tabla `EventCode`.

**Qué hace la API:**
1. Resuelve `Asset` (patente) → vehículo del tenant. Si no existe → 422.
2. Inserta en `telemetry` (con `on conflict do nothing`: un reenvío no duplica).
3. Si trae `Code` y `TripId` de un viaje del tenant: inserta en `trip_events` y,
   si el código cambia el estado, actualiza `trips.driver_state`.
4. Responde, y **después** manda los avisos (email/webhook) configurados.

**Respuesta y app:** 200 → marca sincronizado. Cualquier otra cosa → queda en Room.
La app no lee el body de la respuesta.

### Entrada (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `User_avl` | string | no | `avlUserCode` del login (`Rusertech_Mobile`). La API no lo usa para autenticar. |
| `Asset` | string | sí | **Obligatorio.** Patente. Tiene que existir en el tenant de la key → `telemetry.vehicle_id`. |
| `MobileCode` | string | no | Marca de fila mobile (`avlUserCode`). Si no viene, la API la agrega: es la que activa el índice `telemetry_mobile_dedupe`. |
| `DriverDNI` | string | no | DNI del conductor registrado. |
| `Latitude` | number | sí | **Obligatorio.** → `telemetry.latitude`. |
| `Longitude` | number | sí | **Obligatorio.** → `telemetry.longitude`. |
| `Date` | string (date-time) | sí | **Obligatorio.** ISO-8601 en UTC con milisegundos → `telemetry.timestamp`. Debe estar entre 2020 y 2035. |
| `Speed` | number | null | no | km/h → `telemetry.speed_kmh`. Ver «Valores por tipo de envío». |
| `Course` | number | null | no | Grados. La API lo redondea a 0..359 → `telemetry.heading_degrees`. |
| `Ignition` | integer | null | no | → `telemetry.ignition`. Inferido por la app (ver «Valores por tipo de envío»). También acepta true/false. Valores: 0, 1, null. |
| `Battery` | integer | null | no | Batería del **teléfono** en % → `telemetry.battery_pct`. |
| `Code` | string | null | no | Código de evento (`telemetry.provider_code`, `trip_events.event_type`). null en puntos GPS. Cualquier valor sin prefijo `MOB_` → 422. Valores: MOB_SOS, MOB_COMM, MOB_CHKPT, MOB_INCIDENT, MOB_STOP, MOB_LOWBAT, MOB_WAYPOINT, MOB_STOP_AUTH, MOB_STOP_SANIT, MOB_RESUME, null. |
| `Shipment` | string | null | no | Notas del evento. Hoy la app no lo completa (siempre null). |
| `TripId` | string | null (uuid) | no | Viaje activo, o null en Seguimiento Libre. Si no es un viaje del tenant, el punto se guarda igual pero el evento no va a `trip_events`. |
| `DriverState` | string | null | no | Estado operativo del conductor **al momento del envío** (no de la captura: un punto guardado offline sale con el estado vigente cuando se sincroniza). La API no lo usa para `trips.driver_state`: ese lo cambian solo los eventos de la tabla `EventCode`. Valores: en_route, stopped_waypoint, stopped_authorized, stopped_sanitary, null. |
| `Meta` | object | null | no | Detalle del evento. **Todos los valores son strings.** Claves por evento en `EventCode`. Claves que puede llevar cualquier evento: - `staleLocation: "true"` + `staleAgeSeconds: "<s>"`: no había fix; va la última posición conocida. - `queuedUntilFix: "true"`: no había ninguna posición; se envió recién con el primer fix. |

### Valores por tipo de envío

| Campo | Punto GPS | Heartbeat | Evento |
|---|---|---|---|
| `Speed` | velocidad del GPS × 3,6 (km/h); 0 si el fix no trae velocidad | ídem del último fix | siempre 0 |
| `Course` | rumbo del GPS | ídem | siempre 0 |
| `Ignition` | 1 si `Speed` > 0, si no 0 (inferido, no es el contacto real) | ídem | siempre 1 |
| `Code` | null | null | `MOB_*` |
| `Meta` | null | `{heartbeat, staleLocation, staleAgeSeconds}` | según el evento (ver `EventCode`) |
| `Date` | hora del fix | hora del heartbeat | hora en que se tocó el botón o se detectó |

### Códigos de evento y su Meta

| Code | Qué es | Quién lo genera | Meta | Severidad | Cambia `driver_state` a |
|---|---|---|---|---|---|
| `MOB_SOS` | Pedido de ayuda | Botón SOS | `battery`, `network` (online/offline) | critical | — |
| `MOB_COMM` | Solicitud de contacto | Botón | — | info | — |
| `MOB_CHKPT` | Checkpoint | Botón | `tipo`: control policial / peaje / báscula / otro | info | — |
| `MOB_INCIDENT` | Incidente | Botón | `categoria`: propio / tercero | info | — |
| `MOB_STOP` | Parada **no** declarada (señal de seguridad) | Automático: vehículo detenido más de `stopThresholdMinutes` sin declarar. Caminar no corta la parada: la corta el movimiento de vehículo o alejarse más de 300 m | `stop_duration_seconds`; si el teléfono está a más de 50 m del lugar de la parada: `phone_distance_m`, `vehicle_lat`, `vehicle_lon` | warning | — |
| `MOB_LOWBAT` | Batería baja | Automático: batería ≤ 15 %, como mucho cada 30 min | `battery_level` | info | — |
| `MOB_WAYPOINT` | Destino intermedio | Botón de estado | `referencia` (texto libre, opcional) | info | `stopped_waypoint` |
| `MOB_STOP_AUTH` | Parada autorizada | Botón de estado | — | info | `stopped_authorized` |
| `MOB_STOP_SANIT` | Parada sanitaria | Botón de estado | `lugar`: baño público / estación de servicio / otro | info | `stopped_sanitary` |
| `MOB_RESUME` | Reanudación | Botón "Reanudar", o automático | manual: —; automático: `auto: "true"`, `criterio`: tiempo / distancia; al crear viaje desde una parada: `origen: "creacion_de_viaje"` | info | `en_route` |

Claves que puede llevar cualquier evento:
- `staleLocation: "true"` + `staleAgeSeconds: "<s>"`: no había fix; va la última posición conocida.
- `queuedUntilFix: "true"`: no había ninguna posición; se envió recién con el primer fix.

**Ejemplo — Punto GPS en marcha, con viaje:**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.6107271,
  "Longitude": -58.454102,
  "Date": "2026-12-05T19:02:55.191Z",
  "Speed": 13.48,
  "Course": 222,
  "Ignition": 1,
  "Battery": 85,
  "Code": null,
  "Shipment": null,
  "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "DriverState": "en_route",
  "Meta": null
}
```

**Ejemplo — Punto GPS detenido, Seguimiento Libre (sin viaje):**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.62576,
  "Longitude": -58.484744,
  "Date": "2026-12-05T15:31:18.374Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 0,
  "Battery": 90,
  "Code": null,
  "Shipment": null,
  "TripId": null,
  "DriverState": "en_route",
  "Meta": null
}
```

**Ejemplo — Heartbeat (punto de presencia sin fix nuevo):**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.62576,
  "Longitude": -58.484744,
  "Date": "2026-12-05T15:36:18.000Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 0,
  "Battery": 89,
  "Code": null,
  "Shipment": null,
  "TripId": null,
  "DriverState": "stopped_authorized",
  "Meta": {
    "heartbeat": "true",
    "staleLocation": "true",
    "staleAgeSeconds": "300"
  }
}
```

**Ejemplo — Evento SOS:**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.6107271,
  "Longitude": -58.454102,
  "Date": "2026-12-05T18:52:10.412Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 1,
  "Battery": 85,
  "Code": "MOB_SOS",
  "Shipment": null,
  "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "DriverState": "en_route",
  "Meta": {
    "battery": "85",
    "network": "online"
  }
}
```

**Ejemplo — Evento Checkpoint (peaje):**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.6421,
  "Longitude": -58.4312,
  "Date": "2026-12-05T18:55:02.118Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 1,
  "Battery": 84,
  "Code": "MOB_CHKPT",
  "Shipment": null,
  "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "DriverState": "en_route",
  "Meta": {
    "tipo": "peaje"
  }
}
```

**Ejemplo — Declarar parada sanitaria:**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.6502,
  "Longitude": -58.4455,
  "Date": "2026-12-05T18:46:19.007Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 1,
  "Battery": 86,
  "Code": "MOB_STOP_SANIT",
  "Shipment": null,
  "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "DriverState": "stopped_sanitary",
  "Meta": {
    "lugar": "estación de servicio"
  }
}
```

**Ejemplo — Reanudación automática por distancia:**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.6471,
  "Longitude": -58.4398,
  "Date": "2026-12-05T18:48:32.551Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 1,
  "Battery": 86,
  "Code": "MOB_RESUME",
  "Shipment": null,
  "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "DriverState": "en_route",
  "Meta": {
    "auto": "true",
    "criterio": "distancia"
  }
}
```

**Ejemplo — Parada no declarada (MOB_STOP, señal de seguridad):**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.6612,
  "Longitude": -58.4691,
  "Date": "2026-12-05T19:20:41.300Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 1,
  "Battery": 80,
  "Code": "MOB_STOP",
  "Shipment": null,
  "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "DriverState": "en_route",
  "Meta": {
    "stop_duration_seconds": "305"
  }
}
```

**Ejemplo — Evento sin GPS (última posición conocida):**

```json
{
  "User_avl": "Rusertech_Mobile",
  "Asset": "FFT540",
  "MobileCode": "Rusertech_Mobile",
  "DriverDNI": "12345678",
  "Latitude": -34.6107271,
  "Longitude": -58.454102,
  "Date": "2026-12-05T19:05:12.880Z",
  "Speed": 0,
  "Course": 0,
  "Ignition": 1,
  "Battery": 83,
  "Code": "MOB_INCIDENT",
  "Shipment": null,
  "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "DriverState": "en_route",
  "Meta": {
    "categoria": "tercero",
    "staleLocation": "true",
    "staleAgeSeconds": "137"
  }
}
```

### Salida

| Código | Significado |
|---|---|
| 200 | Recibido. `inserted` = 1 si es nuevo, 0 si ya estaba (duplicado). Ambos son éxito. |
| 401 | Falta la key o no existe. La app sigue trackeando y muestra "Revisá tus credenciales". |
| 403 | La key existe pero el operador la desactivó. La app detiene el tracking. |
| 422 | Payload inválido o patente no registrada. La app no lo reintenta. |
| 500 | Error no previsto. La app reintenta. |

**200 — Punto nuevo:**

```json
{
  "inserted": 1,
  "duplicates": 0
}
```

**200 — Reenvío de un punto que ya estaba:**

```json
{
  "inserted": 0,
  "duplicates": 1
}
```

**401 — Sin header:**

```json
{
  "error": "unauthorized",
  "message": "Falta el header X-Hub-Api-Key"
}
```

**401 — Key desconocida:**

```json
{
  "error": "unauthorized",
  "message": "API Key desconocida"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Credencial revocada por el operador"
}
```

**422 — Patente de otro tenant:**

```json
{
  "error": "unprocessable_entity",
  "message": "Patente no registrada para este operador: ABC123"
}
```

**422 — Código sin prefijo MOB_:**

```json
{
  "error": "unprocessable_entity",
  "message": "Code debe llevar prefijo MOB_: recibido \"SOS\""
}
```

**422 — Fecha inválida:**

```json
{
  "error": "unprocessable_entity",
  "message": "Date no es ISO-8601 válido: 05/12/2026"
}
```

**422 — Latitud fuera de rango:**

```json
{
  "error": "unprocessable_entity",
  "message": "Latitude debe ser un número entre -90 y 90"
}
```

**422 — TripId que no es UUID:**

```json
{
  "error": "unprocessable_entity",
  "message": "TripId debe ser un UUID válido o null"
}
```

**500:**

```json
{
  "error": "server_error",
  "message": "Error del servidor"
}
```

### Probar con curl

```bash
curl -X POST https://rusertechmobileapi.vercel.app/api/v1/telemetry/ingest \
  -H "Content-Type: application/json" -H "X-Hub-Api-Key: rtec_xxx" \
  -d '{"User_avl":"Rusertech_Mobile","Asset":"FFT540","MobileCode":"Rusertech_Mobile",
       "DriverDNI":"12345678","Latitude":-34.6107271,"Longitude":-58.454102,
       "Date":"2026-12-05T19:02:55.191Z","Speed":13.5,"Course":222,"Ignition":1,
       "Battery":85,"Code":null,"Shipment":null,
       "TripId":"41362390-31be-45a3-9a52-e133a5c745ee","DriverState":"en_route","Meta":null}'
```

## 3. Enviar la cola offline (lote de 1 a 50 payloads)

`POST https://rusertechmobileapi.vercel.app/api/v1/telemetry/ingest/batch`

**Método Kotlin:** `TrackingApi.ingestBatch(apiKey, payload: List<HubRawPayload>): Response<Unit>`

**Autenticación:** Header `X-Hub-Api-Key: <apiKey>`

**Cuándo:** SyncWorker (WorkManager), en cada ciclo con red. La app manda **por separado**:
- los puntos pendientes, de a 50 (`LocationRepository.syncPending`);
- los eventos pendientes, de a 30 (`EventRepository.syncPending`).

Los eventos encolados sin posición (`awaitingFix`) no se mandan hasta el primer fix.

**Qué hace la API:** lo mismo que `ingest`, para todo el lote y en **una transacción**.
Si un ítem es inválido, el lote entero se rechaza con 422 y `index` = posición del ítem.
Ítems repetidos dentro del lote se insertan una sola vez.

**Respuesta y app:**

| Código | Qué hace la app |
|---|---|
| 200 | Marca todo el lote como sincronizado (también si `inserted` = 0: ya estaban) |
| 422 | **Descarta el lote entero** (hasta 50 puntos o 30 eventos) y lo registra en el log |
| Otro | Deja el lote en Room; el próximo ciclo lo reintenta |

### Entrada (`application/json`)

Array de 1 a 50 `HubRawPayload`.

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `User_avl` | string | no | `avlUserCode` del login (`Rusertech_Mobile`). La API no lo usa para autenticar. |
| `Asset` | string | sí | **Obligatorio.** Patente. Tiene que existir en el tenant de la key → `telemetry.vehicle_id`. |
| `MobileCode` | string | no | Marca de fila mobile (`avlUserCode`). Si no viene, la API la agrega: es la que activa el índice `telemetry_mobile_dedupe`. |
| `DriverDNI` | string | no | DNI del conductor registrado. |
| `Latitude` | number | sí | **Obligatorio.** → `telemetry.latitude`. |
| `Longitude` | number | sí | **Obligatorio.** → `telemetry.longitude`. |
| `Date` | string (date-time) | sí | **Obligatorio.** ISO-8601 en UTC con milisegundos → `telemetry.timestamp`. Debe estar entre 2020 y 2035. |
| `Speed` | number | null | no | km/h → `telemetry.speed_kmh`. Ver «Valores por tipo de envío». |
| `Course` | number | null | no | Grados. La API lo redondea a 0..359 → `telemetry.heading_degrees`. |
| `Ignition` | integer | null | no | → `telemetry.ignition`. Inferido por la app (ver «Valores por tipo de envío»). También acepta true/false. Valores: 0, 1, null. |
| `Battery` | integer | null | no | Batería del **teléfono** en % → `telemetry.battery_pct`. |
| `Code` | string | null | no | Código de evento (`telemetry.provider_code`, `trip_events.event_type`). null en puntos GPS. Cualquier valor sin prefijo `MOB_` → 422. Valores: MOB_SOS, MOB_COMM, MOB_CHKPT, MOB_INCIDENT, MOB_STOP, MOB_LOWBAT, MOB_WAYPOINT, MOB_STOP_AUTH, MOB_STOP_SANIT, MOB_RESUME, null. |
| `Shipment` | string | null | no | Notas del evento. Hoy la app no lo completa (siempre null). |
| `TripId` | string | null (uuid) | no | Viaje activo, o null en Seguimiento Libre. Si no es un viaje del tenant, el punto se guarda igual pero el evento no va a `trip_events`. |
| `DriverState` | string | null | no | Estado operativo del conductor **al momento del envío** (no de la captura: un punto guardado offline sale con el estado vigente cuando se sincroniza). La API no lo usa para `trips.driver_state`: ese lo cambian solo los eventos de la tabla `EventCode`. Valores: en_route, stopped_waypoint, stopped_authorized, stopped_sanitary, null. |
| `Meta` | object | null | no | Detalle del evento. **Todos los valores son strings.** Claves por evento en `EventCode`. Claves que puede llevar cualquier evento: - `staleLocation: "true"` + `staleAgeSeconds: "<s>"`: no había fix; va la última posición conocida. - `queuedUntilFix: "true"`: no había ninguna posición; se envió recién con el primer fix. |

**Ejemplo — Tres puntos de la cola offline:**

```json
[
  {
    "User_avl": "Rusertech_Mobile",
    "Asset": "FFT540",
    "MobileCode": "Rusertech_Mobile",
    "DriverDNI": "12345678",
    "Latitude": -34.6107271,
    "Longitude": -58.454102,
    "Date": "2026-12-05T19:02:55.191Z",
    "Speed": 13.48,
    "Course": 222,
    "Ignition": 1,
    "Battery": 85,
    "Code": null,
    "Shipment": null,
    "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
    "DriverState": "en_route",
    "Meta": null
  },
  {
    "User_avl": "Rusertech_Mobile",
    "Asset": "FFT540",
    "MobileCode": "Rusertech_Mobile",
    "DriverDNI": "12345678",
    "Latitude": -34.62576,
    "Longitude": -58.484744,
    "Date": "2026-12-05T15:31:18.374Z",
    "Speed": 0,
    "Course": 0,
    "Ignition": 0,
    "Battery": 90,
    "Code": null,
    "Shipment": null,
    "TripId": null,
    "DriverState": "en_route",
    "Meta": null
  },
  {
    "User_avl": "Rusertech_Mobile",
    "Asset": "FFT540",
    "MobileCode": "Rusertech_Mobile",
    "DriverDNI": "12345678",
    "Latitude": -34.62576,
    "Longitude": -58.484744,
    "Date": "2026-12-05T15:36:18.000Z",
    "Speed": 0,
    "Course": 0,
    "Ignition": 0,
    "Battery": 89,
    "Code": null,
    "Shipment": null,
    "TripId": null,
    "DriverState": "stopped_authorized",
    "Meta": {
      "heartbeat": "true",
      "staleLocation": "true",
      "staleAgeSeconds": "300"
    }
  }
]
```

**Ejemplo — Eventos pendientes (parada sanitaria y su reanudación):**

```json
[
  {
    "User_avl": "Rusertech_Mobile",
    "Asset": "FFT540",
    "MobileCode": "Rusertech_Mobile",
    "DriverDNI": "12345678",
    "Latitude": -34.6502,
    "Longitude": -58.4455,
    "Date": "2026-12-05T18:46:19.007Z",
    "Speed": 0,
    "Course": 0,
    "Ignition": 1,
    "Battery": 86,
    "Code": "MOB_STOP_SANIT",
    "Shipment": null,
    "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
    "DriverState": "stopped_sanitary",
    "Meta": {
      "lugar": "estación de servicio"
    }
  },
  {
    "User_avl": "Rusertech_Mobile",
    "Asset": "FFT540",
    "MobileCode": "Rusertech_Mobile",
    "DriverDNI": "12345678",
    "Latitude": -34.6471,
    "Longitude": -58.4398,
    "Date": "2026-12-05T18:48:32.551Z",
    "Speed": 0,
    "Course": 0,
    "Ignition": 1,
    "Battery": 86,
    "Code": "MOB_RESUME",
    "Shipment": null,
    "TripId": "41362390-31be-45a3-9a52-e133a5c745ee",
    "DriverState": "en_route",
    "Meta": {
      "auto": "true",
      "criterio": "distancia"
    }
  }
]
```

### Salida

| Código | Significado |
|---|---|
| 200 | Lote procesado. `received` = ítems enviados; `inserted` + `duplicates` = `received`. |
| 401 | Falta la key o no existe. La app sigue trackeando y muestra "Revisá tus credenciales". |
| 403 | La key existe pero el operador la desactivó. La app detiene el tracking. |
| 422 | Lote rechazado entero. `index` indica el ítem inválido. |
| 500 | Error no previsto. La app reintenta. |

**200 — Todo nuevo:**

```json
{
  "received": 3,
  "inserted": 3,
  "duplicates": 0
}
```

**200 — Lote que ya se había mandado:**

```json
{
  "received": 3,
  "inserted": 0,
  "duplicates": 3
}
```

**401 — Sin header:**

```json
{
  "error": "unauthorized",
  "message": "Falta el header X-Hub-Api-Key"
}
```

**401 — Key desconocida:**

```json
{
  "error": "unauthorized",
  "message": "API Key desconocida"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Credencial revocada por el operador"
}
```

**422 — Un ítem inválido:**

```json
{
  "error": "unprocessable_entity",
  "message": "Latitude debe ser un número entre -90 y 90",
  "index": 7
}
```

**422 — Patente no registrada:**

```json
{
  "error": "unprocessable_entity",
  "message": "Patente no registrada para este operador: ABC123",
  "index": 0
}
```

**422 — Más de 50 ítems:**

```json
{
  "error": "unprocessable_entity",
  "message": "El lote supera el máximo de 50 puntos",
  "max": 50,
  "received": 61
}
```

**422 — El body no es un array:**

```json
{
  "error": "unprocessable_entity",
  "message": "El body debe ser un array de HubRawPayload"
}
```

**500:**

```json
{
  "error": "server_error",
  "message": "Error del servidor"
}
```

### Probar con curl

```bash
curl -X POST https://rusertechmobileapi.vercel.app/api/v1/telemetry/ingest/batch \
  -H "Content-Type: application/json" -H "X-Hub-Api-Key: rtec_xxx" \
  -d '[{...HubRawPayload...},{...HubRawPayload...}]'
```

## 4. Crear un viaje

`POST https://rusertechmobileapi.vercel.app/api/v1/trips`

**Método Kotlin:** `TripApi.createTrip(apiKey, request: CreateTripRequest): Response<TripResponse>`

**Autenticación:** Header `X-Hub-Api-Key: <apiKey>`

**Cuándo:** el conductor toca "Iniciar viaje". **Requiere red**: el viaje se guarda en el
teléfono solo con el `tripId` real que devuelve el servidor (no hay viajes offline).

**Qué hace la API:**
1. Resuelve `vehicleId` (patente) y `driverId` (DNI) del tenant.
2. Inserta en `trips` con `status = EN_CURSO`, `driver_state = en_route`,
   `planned_start = now()`, `planned_end = now() + plannedHours`,
   `name = "Viaje móvil FFT540 05/12 15:45"`. `cargoType` se antepone a `notes`
   ("Carga: Granos. ...").
3. Si el vehículo ya tiene un viaje en curso, no crea otro: devuelve 409 con ese viaje.

**Respuesta y app:**

| Código | Qué hace la app |
|---|---|
| 200 | Guarda el viaje (`tripId`) y pasa a la pantalla de viaje |
| 409 | **Adopta** el viaje existente (`tripId` del body) como si lo hubiera creado |
| 401 | "Credencial inválida. Revisá tu registro." |
| 403 | "El operador bloqueó este vehículo". **Atención:** la app trata todo 403 como revocación y además detiene el tracking |
| 422 | "El backend rechazó los datos del viaje" |

### Entrada (`application/json`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `vehicleId` | string | sí | **Patente**, no UUID (la API resuelve el vehículo). También acepta `plate`. |
| `driverId` | string | sí | **DNI**, no UUID (la API resuelve el conductor). También acepta `driverDocument`. |
| `originAddress` | string | null | no | → `trips.origin_address`. |
| `originLat` | number | null | no | Hoy la app manda null (no geocodifica). |
| `originLng` | number | null | no |  |
| `destinationAddress` | string | null | no | → `trips.destination_address`. |
| `destinationLat` | number | null | no |  |
| `destinationLng` | number | null | no |  |
| `cargoType` | string | null | no | Se guarda al inicio de `trips.notes` como "Carga: X." |
| `notes` | string | null | no | Texto libre (la app corta en 500). |
| `plannedHours` | integer | null | no | Duración estimada en horas (selector de la app; por defecto 12). `planned_end = now() + plannedHours`. Si viene null, la API asume 8 h y lo deja registrado en `trips.metadata_json`. Valores: 2, 4, 6, 10, 12, null. |

**Ejemplo — Lo que manda la app hoy (sin coordenadas: la app no geocodifica):**

```json
{
  "vehicleId": "FFT540",
  "driverId": "12345678",
  "originAddress": "Depósito Lugano",
  "originLat": null,
  "originLng": null,
  "destinationAddress": "Puerto de Buenos Aires, Dársena D",
  "destinationLat": null,
  "destinationLng": null,
  "cargoType": "Contenedor 40",
  "notes": "Turno 16 h",
  "plannedHours": 4
}
```

**Ejemplo — Mínimo aceptado:**

```json
{
  "vehicleId": "FFT540",
  "driverId": "12345678"
}
```

### Salida

| Código | Significado |
|---|---|
| 200 | Viaje creado. |
| 401 | Falta la key o no existe. La app sigue trackeando y muestra "Revisá tus credenciales". |
| 403 | El operador bloqueó el vehículo (`vehicles.is_blocked`). El `message` es el motivo cargado por el operador. |
| 409 | El vehículo ya tiene un viaje en curso. Trae su `tripId` para adoptarlo. |
| 422 | Datos inválidos, o patente/DNI no registrados en el tenant. |
| 500 | Falta el usuario de sistema `mobile@system.rusertech` en el tenant. |

**200:**

```json
{
  "tripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "status": "active"
}
```

**401 — Sin header:**

```json
{
  "error": "unauthorized",
  "message": "Falta el header X-Hub-Api-Key"
}
```

**401 — Key desconocida:**

```json
{
  "error": "unauthorized",
  "message": "API Key desconocida"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Vehículo en taller hasta el 10/12"
}
```

**409:**

```json
{
  "error": "conflict",
  "message": "El vehículo ya tiene un viaje en curso",
  "tripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "status": "active"
}
```

**422 — Patente no registrada:**

```json
{
  "error": "unprocessable_entity",
  "message": "Patente no registrada para este operador: FFT540"
}
```

**422 — DNI no registrado:**

```json
{
  "error": "unprocessable_entity",
  "message": "Conductor no registrado por el operador"
}
```

**422 — plannedHours fuera del selector:**

```json
{
  "error": "unprocessable_entity",
  "message": "plannedHours debe ser uno de 2/4/6/10/12"
}
```

**422 — Falta la patente:**

```json
{
  "error": "unprocessable_entity",
  "message": "vehicleId (patente) es obligatorio"
}
```

**500:**

```json
{
  "error": "server_error",
  "message": "El operador no tiene configurado el usuario de sistema mobile"
}
```

### Probar con curl

```bash
curl -X POST https://rusertechmobileapi.vercel.app/api/v1/trips \
  -H "Content-Type: application/json" -H "X-Hub-Api-Key: rtec_xxx" \
  -d '{"vehicleId":"FFT540","driverId":"12345678","originAddress":"Depósito Lugano",
       "destinationAddress":"Puerto de Buenos Aires, Dársena D","cargoType":"Contenedor 40",
       "notes":"Turno 16 h","plannedHours":4}'
```

## 5. Consultar el viaje en curso de una patente

`GET https://rusertechmobileapi.vercel.app/api/v1/trips/active`

**Método Kotlin:** `TripApi.getActiveTrip(apiKey, plate: String): Response<TripResponse?>`

**Autenticación:** Header `X-Hub-Api-Key: <apiKey>`

**Cuándo:** al abrir la app (Splash), con red, para reconciliar el viaje guardado en el teléfono.

**Respuesta:** 200 siempre que la key sea válida. El body es el viaje o el literal `null`
(no 204: la app espera un body).

**Qué hace la app:**
- servidor `null` y teléfono con viaje → borra el viaje local;
- servidor con viaje y teléfono sin viaje, o con otro `tripId` → adopta el del servidor;
- error o sin red → no toca nada.

Solo cuenta como "en curso" el estado `EN_CURSO` (o el heredado `in_progress`).

### Parámetros

| Nombre | Dónde | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `plate` | query | string | sí | Patente (se normaliza a mayúsculas). |

### Salida

| Código | Significado |
|---|---|
| 200 | El viaje en curso, o `null`. |
| 401 | Falta la key o no existe. La app sigue trackeando y muestra "Revisá tus credenciales". |
| 403 | La key existe pero el operador la desactivó. La app detiene el tracking. |
| 422 | Falta `plate`. |

**200 — Hay viaje en curso:**

```json
{
  "tripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "status": "active"
}
```

**200 — No hay viaje en curso:**

```json
null
```

**401 — Sin header:**

```json
{
  "error": "unauthorized",
  "message": "Falta el header X-Hub-Api-Key"
}
```

**401 — Key desconocida:**

```json
{
  "error": "unauthorized",
  "message": "API Key desconocida"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Credencial revocada por el operador"
}
```

**422:**

```json
{
  "error": "unprocessable_entity",
  "message": "El parámetro plate es obligatorio"
}
```

### Probar con curl

```bash
curl "https://rusertechmobileapi.vercel.app/api/v1/trips/active?plate=FFT540" \
  -H "X-Hub-Api-Key: rtec_xxx"
```

## 6. Finalizar un viaje (idempotente)

`POST https://rusertechmobileapi.vercel.app/api/v1/trips/{tripId}/complete`

**Método Kotlin:** `TripApi.completeTrip(apiKey, tripId: String): Response<TripResponse>`

**Autenticación:** Header `X-Hub-Api-Key: <apiKey>`

**Cuándo:** el conductor toca "Finalizar viaje". Si no hay red o falla, la app guarda el
`tripId` como `PENDING_TRIP_CLOSE` y el SyncWorker lo reintenta al inicio de cada ciclo.

**Qué hace la API:** pasa el viaje a `FINALIZADO`, con `actual_end = now()` y
`driver_state = null`. Llamarlo dos veces es seguro.

**Respuesta y app:** 200, 409 y 404 → la app da el viaje por cerrado y limpia el
pendiente. Otro código → lo reintenta.

No hay body de entrada.

### Parámetros

| Nombre | Dónde | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `tripId` | path | string (uuid) | sí | UUID del viaje (el que devolvió `createTrip`). |

### Salida

| Código | Significado |
|---|---|
| 200 | Cerrado ahora. |
| 401 | Falta la key o no existe. La app sigue trackeando y muestra "Revisá tus credenciales". |
| 403 | La key existe pero el operador la desactivó. La app detiene el tracking. |
| 404 | No existe en este tenant. La app lo da por cerrado. |
| 409 | Ya estaba cerrado (o cancelado). La app lo trata como éxito. |
| 422 | `tripId` no es un UUID. |

**200:**

```json
{
  "tripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "status": "completed"
}
```

**401 — Sin header:**

```json
{
  "error": "unauthorized",
  "message": "Falta el header X-Hub-Api-Key"
}
```

**401 — Key desconocida:**

```json
{
  "error": "unauthorized",
  "message": "API Key desconocida"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Credencial revocada por el operador"
}
```

**404:**

```json
{
  "error": "not_found",
  "message": "Viaje no encontrado"
}
```

**409:**

```json
{
  "error": "conflict",
  "message": "El viaje ya estaba cerrado",
  "tripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "status": "completed"
}
```

**422:**

```json
{
  "error": "unprocessable_entity",
  "message": "tripId debe ser un UUID válido"
}
```

### Probar con curl

```bash
curl -X POST https://rusertechmobileapi.vercel.app/api/v1/trips/41362390-31be-45a3-9a52-e133a5c745ee/complete \
  -H "X-Hub-Api-Key: rtec_xxx"
```

## 7. Subir una foto de carga

`POST https://rusertechmobileapi.vercel.app/api/v1/trips/attachments`

**Método Kotlin:** `AttachmentApi.uploadAttachment(apiKey, plate, type, driverDocument, tripId?, notes?, latitude?, longitude?, file): Response<AttachmentUploadResponse>`

**Autenticación:** Header `X-Hub-Api-Key: <apiKey>`

**Cuándo:** el conductor saca la foto; la app la comprime a ≤ 500 KB (JPEG), la guarda en
Room y AttachmentSyncWorker la sube (hasta 10 por ciclo). Las partes nulas no se envían.

**Qué hace la API:**
1. Sube el archivo al bucket privado `cargo-photos`, en `{tenant}/{PATENTE}/{yyyy-MM}/{uuid}.jpg`.
2. Inserta en `trip_attachments`.
3. Si `tripId` no es de este tenant, guarda la foto **sin** viaje (no falla).

**Respuesta y app:** 200 → marca subida y borra la copia local. 422 → la descarta, no la
reintenta. Otro código → la reintenta en el próximo ciclo.

### Entrada (`multipart/form-data`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `plate` | string | sí | Patente del tenant. También acepta `vehicleId`. |
| `type` | string | sí | Categoría. La app manda una de: CARGO_START (carga, inicio), CARGO_END (carga, entrega), INCIDENT, OTHER. La API acepta cualquier texto. |
| `driverDocument` | string | no | DNI. También acepta `driverDni`. |
| `tripId` | string (uuid) | no | Opcional. Si no es de este tenant, la foto se guarda sin viaje. |
| `notes` | string | no | Opcional (la app corta en 200). |
| `latitude` | string | no | Opcional. Número como texto. La app no lo manda si no conoce la posición. |
| `longitude` | string | no |  |
| `file` | archivo | sí | JPEG, PNG o WEBP, hasta 2 MB. La app siempre manda JPEG ≤ 500 KB. |

**Ejemplo — Foto de inicio de carga, dentro de un viaje:**

```json
{
  "plate": "FFT540",
  "type": "CARGO_START",
  "driverDocument": "12345678",
  "tripId": "41362390-31be-45a3-9a52-e133a5c745ee",
  "notes": "Precinto 004512",
  "latitude": "-34.6612",
  "longitude": "-58.4691",
  "file": "(binario JPEG)"
}
```

**Ejemplo — Foto fuera de un viaje y sin posición:**

```json
{
  "plate": "FFT540",
  "type": "OTHER",
  "driverDocument": "12345678",
  "file": "(binario JPEG)"
}
```

### Salida

| Código | Significado |
|---|---|
| 200 | Subida. `url` es una URL firmada válida 10 minutos (puede ser `null` si la firma falla; la subida igual fue exitosa). |
| 401 | Falta la key o no existe. La app sigue trackeando y muestra "Revisá tus credenciales". |
| 403 | La key existe pero el operador la desactivó. La app detiene el tracking. |
| 422 | Archivo o campos inválidos. La app descarta la foto. |
| 500 | Error no previsto. La app reintenta. |

**200:**

```json
{
  "id": "9b1f0c7e-3a52-4d0b-8f63-2c1e5d7a4b90",
  "url": "https://rudaqsfgjorryuqayqyd.supabase.co/storage/v1/object/sign/cargo-photos/....jpg?token=..."
}
```

**401 — Sin header:**

```json
{
  "error": "unauthorized",
  "message": "Falta el header X-Hub-Api-Key"
}
```

**401 — Key desconocida:**

```json
{
  "error": "unauthorized",
  "message": "API Key desconocida"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Credencial revocada por el operador"
}
```

**422 — Falta la parte file:**

```json
{
  "error": "unprocessable_entity",
  "message": "Falta el archivo en el campo \"file\""
}
```

**422 — Más de 2 MB:**

```json
{
  "error": "unprocessable_entity",
  "message": "El archivo supera el máximo de 2 MB"
}
```

**422 — Formato no soportado:**

```json
{
  "error": "unprocessable_entity",
  "message": "Tipo de imagen no soportado: image/heic"
}
```

**422 — Patente no registrada:**

```json
{
  "error": "unprocessable_entity",
  "message": "Patente no registrada para este operador: FFT540"
}
```

**422 — Falta type:**

```json
{
  "error": "unprocessable_entity",
  "message": "type es obligatorio"
}
```

**500:**

```json
{
  "error": "server_error",
  "message": "Error del servidor"
}
```

### Probar con curl

```bash
curl -X POST https://rusertechmobileapi.vercel.app/api/v1/trips/attachments \
  -H "X-Hub-Api-Key: rtec_xxx" \
  -F "plate=FFT540" -F "type=CARGO_START" -F "driverDocument=12345678" \
  -F "tripId=41362390-31be-45a3-9a52-e133a5c745ee" -F "notes=Precinto 004512" \
  -F "latitude=-34.6612" -F "longitude=-58.4691" \
  -F "file=@foto.jpg;type=image/jpeg"
```

## 8. Buscar direcciones (Nominatim)

`GET https://nominatim.openstreetmap.org/search`  ·  servicio externo

**Método Kotlin:** `MapApi.searchNominatim(query: String, format = "json", limit = 10): List<NominatimResponse>`

**Autenticación:** Sin credencial

**Cuándo:** el conductor escribe en el buscador del mapa.

**No es la API de Rusertech** ni usa la key. La app manda el header
`User-Agent: Rusertech-Mobile/1.0 (operaciones@rusertech.com)` (Nominatim lo exige
y bloquea IPs por encima de ~1 pedido por segundo).

La app solo lee `place_id`, `lat`, `lon` y `display_name`; ignora el resto.

### Parámetros

| Nombre | Dónde | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `q` | query | string | sí |  |
| `format` | query | string | no |  |
| `limit` | query | integer | no |  |

### Salida

| Código | Significado |
|---|---|
| 200 | Lista de lugares (puede venir vacía). |

**200:**

```json
[
  {
    "place_id": 123456789,
    "lat": "-34.5843",
    "lon": "-58.3768",
    "display_name": "Dársena D, Retiro, Buenos Aires, Argentina"
  }
]
```

### Probar con curl

```bash
curl "https://nominatim.openstreetmap.org/search?q=Dársena%20D%20Buenos%20Aires&format=json&limit=10" \
  -H "User-Agent: Rusertech-Mobile/1.0 (operaciones@rusertech.com)"
```

## 9. Dirección de una coordenada (Nominatim)

`GET https://nominatim.openstreetmap.org/reverse`  ·  servicio externo

**Método Kotlin:** `MapApi.reverseNominatim(lat, lon, format = "json"): NominatimReverseResponse`

**Autenticación:** Sin credencial

**Cuándo:** para mostrar la dirección de la posición actual, **solo si falla el Geocoder
de Android**. Limitado por desplazamiento, nunca por cada fix. Mismo `User-Agent`.

### Parámetros

| Nombre | Dónde | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `lat` | query | number | sí |  |
| `lon` | query | number | sí |  |
| `format` | query | string | no |  |

### Salida

| Código | Significado |
|---|---|
| 200 | La app solo lee `display_name`. |

**200:**

```json
{
  "display_name": "Avenida Rivadavia 6200, Flores, Buenos Aires, Argentina"
}
```

### Probar con curl

```bash
curl "https://nominatim.openstreetmap.org/reverse?lat=-34.6107&lon=-58.4541&format=json" \
  -H "User-Agent: Rusertech-Mobile/1.0 (operaciones@rusertech.com)"
```

## 10. Ruta en auto entre dos puntos (OSRM)

`GET https://router.project-osrm.org/route/v1/driving/{coordinates}`  ·  servicio externo

**Método Kotlin:** `MapApi.getRoute(url: String, overview = "full"): OsrmResponse`

**Autenticación:** Sin credencial

**Cuándo:** el conductor elige un destino en el mapa y la app dibuja la ruta.
La app arma la URL completa: `.../route/v1/driving/{lon1},{lat1};{lon2},{lat2}`
(**longitud primero**).

### Parámetros

| Nombre | Dónde | Tipo | Obligatorio | Descripción |
|---|---|---|---|---|
| `coordinates` | path | string | sí | `{lon1},{lat1};{lon2},{lat2}`: origen y destino, longitud primero. |
| `overview` | query | string | no |  |

### Salida

| Código | Significado |
|---|---|
| 200 | `code` = `Ok` si hay ruta. La app usa `routes[0]`. |

**200:**

```json
{
  "code": "Ok",
  "routes": [
    {
      "geometry": "n~lqEzbtcJ...",
      "duration": 1260.4,
      "distance": 9840.7
    }
  ]
}
```

### Probar con curl

```bash
curl "https://router.project-osrm.org/route/v1/driving/-58.4541,-34.6107;-58.3768,-34.5843?overview=full"
```

## 11. Verificación de despliegue (no la usa la app)

`GET https://rusertechmobileapi.vercel.app/api/v1/health`

**Autenticación:** Header `X-Hub-Api-Key: <apiKey>`

Comprueba contra la base real que existan las columnas, índices, usuario de sistema,
avl_user `Rusertech_Mobile` y variables de entorno que la API necesita.
Requiere `X-Hub-Api-Key`: sin key responde 401.

### Salida

| Código | Significado |
|---|---|
| 200 | Todo en orden. |
| 401 | Falta la key o no existe. La app sigue trackeando y muestra "Revisá tus credenciales". |
| 403 | La key existe pero el operador la desactivó. La app detiene el tracking. |
| 503 | Falta algo. `problems` lo detalla. |

**200:**

```json
{
  "ok": true,
  "tenantId": "5f0c2a1e-8d4b-4c7a-9e21-3b6f8a0d1c45",
  "bucket": "cargo-photos",
  "problems": []
}
```

**401 — Sin header:**

```json
{
  "error": "unauthorized",
  "message": "Falta el header X-Hub-Api-Key"
}
```

**401 — Key desconocida:**

```json
{
  "error": "unauthorized",
  "message": "API Key desconocida"
}
```

**403:**

```json
{
  "error": "forbidden",
  "message": "Credencial revocada por el operador"
}
```

**503:**

```json
{
  "ok": false,
  "tenantId": "5f0c2a1e-8d4b-4c7a-9e21-3b6f8a0d1c45",
  "bucket": "cargo-photos",
  "problems": [
    "falta env var SMTP_HOST (o RESEND_API_KEY)"
  ]
}
```

### Probar con curl

```bash
curl https://rusertechmobileapi.vercel.app/api/v1/health -H "X-Hub-Api-Key: rtec_xxx"
```
