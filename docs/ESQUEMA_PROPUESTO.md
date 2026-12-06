# Esquema propuesto v2: correo por cliente, mensajes, perfiles y custodia

**Estado: APLICADO en la base de producción el 06/12/2026** (Supabase `rudaqsfgjorryuqayqyd`, en una transacción; login verificado después). Todavía no lo usa ningún endpoint. El script es
[`sql/propuesta_esquema_v2.sql`](../sql/propuesta_esquema_v2.sql). La base es
del SaaS y la comparte con la web: la API no crea tablas (regla 9). Gustavo
aprueba y quien administra la base lo aplica, en la base real y en
`sql/schema_local.sql`.

Todo es **aditivo**: tablas nuevas y columnas nuevas, con valor por defecto o
nulas. La API y la app actuales siguen funcionando igual con el script
aplicado o sin él. No hay borrados en cascada: mensajes y avisos son
evidencia, así que borrar un cliente o un vehículo con historial falla a
propósito.

## Resumen

| Necesidad | Qué se agrega | Tipo |
|---|---|---|
| Correo que sale con el nombre y dominio de cada cliente | `tenant_mail_settings` | tabla nueva |
| Saber si cada aviso salió y con cuánta demora | `mobile_alert_log` | tabla nueva |
| Mensajes operador ↔ conductor | `mobile_messages` | tabla nueva |
| Respuestas de un toque | `mobile_quick_replies` | tabla nueva |
| Camión o custodia | `mobile_activation_codes.profile` | columna nueva |
| Hombre muerto (custodia) | `tenant_mobile_config.dead_man_*` | 2 columnas nuevas |
| PIN de coacción | nada en la base: vive en el teléfono | — |
| Watchdog de silencio | nada en la base: usa `telemetry` y `mobile_alert_log` | — |

## 1. Correo por cliente

**`tenant_mail_settings`**, una fila por cliente:

- `from_name`, `from_email`, `reply_to`: con qué nombre y dirección sale el
  aviso, por ejemplo "Logística Pérez - Alertas" con
  `alertas@logisticaperez.com`.
- `smtp_*`: opcional. Si el cliente quiere que salga de **su** servidor de
  correo. Si queda vacío, sale del servidor de correo de Rusertech.
- La contraseña SMTP se guarda **cifrada** (`smtp_pass_encrypted`, AES-256-GCM
  con la clave `MAIL_SECRET_KEY`, que solo tiene el servidor).
- **Sin fila, todo sigue como hoy:** remitente y SMTP globales del servidor.

Para que un remitente de dominio ajeno no caiga en spam, ese dominio necesita
SPF y DKIM que autoricen a nuestro servidor de correo. Si el cliente no puede
configurarlos, la alternativa sin trámite es un subdominio nuestro, por
ejemplo `logisticaperez@alertas.rusertech.com`.

Los **destinatarios** por cliente ya existen: `mobile_alert_channels`.

**`mobile_alert_log`**: una fila por aviso enviado o fallido. Guarda:

- el código y la hora del evento;
- el canal y el destinatario;
- el resultado;
- `delay_seconds`, la demora entre la hora del evento y el envío.

Responde "¿le llegó el email al operador?" sin buscar en los logs. Si el
teléfono estuvo sin red, la demora queda registrada y el email la menciona.

## 2. Mensajes del operador al teléfono (chat)

**Sin pagar nada:**

1. **Fase 1, polling.** La app pregunta "¿hay mensajes nuevos?" en cada
   sincronización, más o menos cada minuto mientras rastrea. Usa la conexión
   que ya abre. Costo cero; demora de hasta un minuto.
2. **Fase 2, opcional.** Firebase Cloud Messaging, gratuito, para que el
   mensaje llegue al instante. Es un servicio de Google, pero no se paga.

**`mobile_messages`**, un mensaje por fila:

- `direction`: `to_driver` (del operador al conductor) o `to_operator` (del
  conductor al operador);
- `sender_user_id`: quién escribió en la web;
- `body`: hasta 1000 caracteres;
- `delivered_at` y `read_at`: para mostrar "entregado" y "leído";
- `client_message_id`: evita duplicados si la app reenvía sin red.

**`mobile_quick_replies`**: botones de respuesta rápida por cliente, por
ejemplo "Llegando", "Demorado" o "Llamame".

**Seguridad vial (regla de la app):** el conductor **lee** siempre, pero
**responde** solo con el vehículo detenido. Con el vehículo en marcha, la
pantalla de respuesta no se abre; un mensaje nuevo se anuncia con un sonido.

Endpoints nuevos (a definir en `openapi.yaml` cuando se implemente):

| Método | Ruta | Uso |
|---|---|---|
| GET | `/api/v1/mobile/messages?since=` | la app trae los mensajes nuevos |
| POST | `/api/v1/mobile/messages` | el conductor responde |
| POST | `/api/v1/mobile/messages/read` | la app marca leídos |

El lado del operador (enviar y ver la conversación) va en la web de
administración del cliente, con sus usuarios y subusuarios (tabla `users`,
roles existentes).

## 3. Camión o custodia: dos mundos

**`mobile_activation_codes.profile`**: `truck` (por defecto) o `custody`.

Lo define el **código de activación**, no la persona: el mismo conductor
puede hacer un turno de camión y otro de custodia con códigos distintos. El
login devuelve el perfil y la app arma la pantalla según él.

| | Camión | Custodia |
|---|---|---|
| SOS | vibra y confirma en pantalla | **silencioso**: sin vibración ni cartel |
| Notificación del servicio | "Seguimiento activo" | discreta, sin la palabra "seguimiento" |
| Fotos | de carga | de carga y **de objetivos**: tipo `objetivo` |
| Hombre muerto | no | **sí**, si el cliente lo activa |
| PIN de coacción | no | **sí** |
| Estados de parada | los actuales | los actuales |

## 4. Custodia: hombre muerto

En **`tenant_mobile_config`** se agregan:

- `dead_man_interval_minutes`: cada cuánto pide la app "¿estás bien?". Null
  significa desactivado.
- `dead_man_grace_seconds`: cuánto espera la respuesta. Por defecto, 120 s.

Funcionamiento:

1. Cada N minutos el teléfono vibra y muestra un botón grande "Estoy bien".
2. Si no se toca dentro de la gracia, sale `MOB_NO_RESPONSE` con la posición.
   Para el operador es una alarma, como el SOS.
3. El temporizador va por `AlarmManager.setExactAndAllowWhileIdle` (regla 7 de
   la app): funciona con el teléfono quieto y la pantalla apagada.

## 5. Custodia: PIN de coacción

**Qué es:** el custodio tiene **dos** PIN, que elige él mismo en el primer
login de custodia:

- **PIN normal:** lo pide la app para acciones sensibles, como finalizar el
  viaje, detener el seguimiento o cerrar sesión.
- **PIN de coacción:** si lo obligan (robo, secuestro) a finalizar o apagar,
  pone este. La app **parece obedecer**: muestra "Viaje finalizado". Pero en
  secreto manda `MOB_DURESS` (coacción) al operador y **sigue rastreando** sin
  mostrarlo.

**Sin tabla en la base:** el PIN se guarda en el teléfono como hash y no
viaja. Tiene que funcionar sin red, que es justo cuando más se necesita. Si
el custodio lo olvida, se resetea entrando de nuevo con el código de
activación.

## Códigos de evento nuevos

Cada uno se agrega a `EVENT_LABEL_BY_CODE` en `src/lib/config.ts`.

| Código | Qué es | Origen |
|---|---|---|
| `MOB_DURESS` | Coacción: se ingresó el PIN de coacción | app (custodia) |
| `MOB_NO_RESPONSE` | Hombre muerto: no respondió el check-in | app (custodia) |
| `MOB_CHECKIN` | Check-in respondido (trazabilidad) | app (custodia) |
| `MOB_SILENCE` | Vehículo con viaje en curso sin reportar | servidor (watchdog) |

## Orden sugerido

1. Aplicar el script (todo junto: es aditivo).
2. API:
   - correo por cliente;
   - `mobile_alert_log` con demora;
   - login con `profile` y `dead_man_*`.
3. App: perfil de custodia (SOS silencioso, fotos de objetivo).
4. Mensajes, fase 1 (polling): API más app, y la pantalla del operador en la
   web.
5. Custodia: hombre muerto y PIN de coacción.
