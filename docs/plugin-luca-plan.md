# Plugin Luca Plan

El plugin expone las operaciones financieras de Luca Plan como herramientas MCP. Un host como
Claude, ChatGPT o Codex interpreta lo que pide la persona y llama al servidor; Luca Plan autentica,
autoriza y ejecuta cada operación sobre el usuario de la conexión.

El asistente puede comparar los movimientos con avisos, interpretar los mismos datos protegidos
que usa Luna y gestionar los pendientes si la persona lo autoriza. Las consultas no utilizan
créditos de Luna. Solo un reintento confirmado le pide otra lectura a OpenAI.

## Paquete

El paquete portable vive en [`plugins/luca-plan`](../plugins/luca-plan):

- `plugin.json` identifica el plugin con el esquema Agent Plugins.
- `mcp.json` declara el transporte `streamable-http`, OAuth y los scopes requeridos.
- El modelo del chat lo aporta el host. El paquete no incluye claves ni secretos.

El `mcp.json` versionado apunta al servidor público `https://lucaplan.cl/api/mcp`.
El despliegue debe incluir estas rutas antes de registrar la conexión. La carpeta por sí sola no
instala una integración disponible mediante `@`: hace falta crear e instalar la conexión personal.

Para preparar una copia del manifiesto para el entorno local de pruebas, sin cambiar el paquete
de producción ni guardar secretos, genera otro archivo:

```bash
APP_ORIGIN=http://localhost:3117
jq --arg origin "$APP_ORIGIN" '
  .mcpServers["luca-plan"].url = ($origin + "/api/mcp")
  | .mcpServers["luca-plan"].extensions["com.openai"].auth.authorizationServerBase = ($origin + "/api/auth")
  | .mcpServers["luca-plan"].extensions["com.openai"].auth.resource = ($origin + "/api/mcp")
' plugins/luca-plan/mcp.json > /tmp/luca-plan-mcp.json
```

`APP_ORIGIN` debe ser exactamente el `BETTER_AUTH_URL` canónico del entorno, sin una barra
final (HTTPS en producción). El servidor deriva de ahí el emisor OAuth (`/api/auth`) y el recurso MCP (`/api/mcp`); no
acepta que el encabezado `Host` de una solicitud cambie esas identidades.

## Identidad y permisos

Desde Luca Plan se inicia sesión con un código por correo, pero la autoridad es el identificador
interno del usuario que entrega OAuth. Las herramientas no reciben `email`, `userId` ni `scopes`:
los esquemas rechazan esas claves y cada caso de uso comprueba que los recursos pedidos pertenecen
al usuario autenticado.

Los scopes son:

| Scope             | Uso                                                                |
| ----------------- | ------------------------------------------------------------------ |
| `openid`, `email` | Identificar la cuenta que aprueba la conexión.                     |
| `offline_access`  | Renovar el acceso sin pedir inicio de sesión en cada llamada.      |
| `finance:read`    | Consultar cuentas, categorías, movimientos, planes y resúmenes.    |
| `finance:write`   | Crear, corregir o eliminar datos dentro de las reglas del dominio. |
| `bank_notices:read` | Consultar avisos reconocidos con importe y cuenta vinculada. |
| `bank_notices:evidence` | Interpretar avisos del último año con valores ocultos. |
| `bank_notices:manage` | Revisar, corregir, reintentar con Luna y marcar revisados los pendientes. |

Los tres permisos de avisos son independientes y empiezan apagados. Las conexiones anteriores
mantienen sus permisos actuales. Para agregar uno, vuelve a conectar el asistente, marca la opción
correspondiente y autoriza. Si el cliente conserva el catálogo en caché, actualiza las herramientas.
No hace falta conectar Outlook ni Gmail al asistente para consultar avisos desde Luca Plan.
Un asistente que solo solicita interpretar avisos puede conectarse sin permisos de lectura
ni escritura sobre el resto de las finanzas. Debe quedar al menos un permiso de Luca Plan activo.

La autorización muestra el consentimiento en `/plugin/consent`. Cada usuario puede revisar sus
conexiones en `/plugin`; la API equivalente es `GET /api/plugin/connections`, y
`DELETE /api/plugin/connections/[id]` revoca una conexión propia. Los modelos OAuth, consentimientos,
revocaciones y operaciones se agregan con una migración independiente: no reescriben las tablas
financieras existentes.

## Pantallas en el chat

`lucaplan_mostrar` responde con una pantalla dentro de ChatGPT, Claude y otros chats compatibles con
[MCP Apps](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp). El agente elige una `vista` ya armada o mezcla
`bloques` a pedido de la persona. En los dos casos Luca Plan calcula las cifras y las dibuja. Un chat sin pantallas, como una consola, recibe las mismas cifras en texto.

| Vista | Responde | Piezas |
| --- | --- | --- |
| `mes` | cómo voy | disponible y días, categorías, pagos |
| `presupuesto` | cuál es mi tope | tope y reparto, categorías |
| `compra` | si alcanza para un `monto` | lo libre antes y después |
| `categoria` | cómo voy en una | lo que queda, ritmo y gráfico si está encendido, movimientos |
| `exceso` | en cuánto me pasé | total, categorías, movimientos de la peor |
| `cuotas` | cómo van todas | planes, carga por mes |
| `credito` | cuánto falta de uno | deuda y cuotas |
| `recurrentes` | qué se cobró | pagado, por pagar y atrasado |
| `cuenta` | cuánto tengo en una | saldo o cupo, en qué se usó |
| `ingresos` | si llegó todo | recibido y por recibir |
| `comparar` | en qué gasté más | categorías contra el mes anterior, hasta el mismo día si el mes sigue abierto |
| `pagos` | qué falta pagar | todo lo del período y lo atrasado de antes |
| `cuentas` | cuánta plata tengo | tarjetas con saldo o cupo |

### Pantallas a medida

Con `bloques` el agente envía de 1 a 8 partes, en el orden en que se verán, y un `titulo` opcional sin cifras, salvo un año:

```json
{ "titulo": "Mi mes y la comida", "bloques": [
  { "bloque": "disponible" }, { "bloque": "cuotas" }, { "bloque": "categoria", "nombre": "Comida" } ] }
```

| Bloque | Muestra |
| --- | --- |
| `disponible`, `presupuesto`, `categorias` | lo que queda y el gasto por día, el tope y su reparto, todas las categorías |
| `categoria`, `movimientos` | una categoría con su ritmo y gráfico si está encendido, los últimos gastos de todo o de una categoría |
| `compra` | si alcanza para un `monto` |
| `exceso`, `sobre_tope` | en cuánto se pasó y en qué categorías |
| `pagos`, `atrasados`, `recurrentes` | lo del período, lo pendiente de antes, los cobros recurrentes |
| `cuotas`, `cuotas_por_mes`, `credito` | todos los planes, lo que vence cada mes, uno solo |
| `cuentas`, `cuenta`, `uso_cuenta` | todos los saldos, uno solo, en qué se usó |
| `ingresos`, `comparar`, `mayor_alza` | lo recibido y por recibir, contra el mes anterior, los movimientos de lo que más subió |
| `terceros` | plata ajena apartada |

- `categoria`, `credito`, `cuenta` y `uso_cuenta` exigen `nombre`; `movimientos` lo acepta. Un bloque se repite con otro nombre.
- `categoria` respeta el «Ritmo de gasto» de cada una. Encendido, muestra la misma cifra que el Inicio
  ([`paceFigure`](../lib/category-pace.ts)), semanal o diaria según Ajustes, y el gasto por semana o por día. Apagado, no sugiere cuánto
  gastar ni dibuja ese gráfico: quedan lo disponible, el tope, lo gastado y lo por pagar.
- El ritmo sale siempre de Luca Plan. `ver_presupuesto`, `planificar_periodo` y cada categoría de `mostrar` entregan `pace`
  (periodicidad, `start`, `end`, `budget`, `spent`, `left`) y la etiqueta de la app. La periodicidad es una por perfil
  (`paceFrequency`: `daily` o `weekly`); cada categoría solo la enciende o la apaga. Un tipo nuevo se agrega en
  [`pace.domain.ts`](../arch/v1/domain/finance/pace.domain.ts) y el compilador exige su etiqueta y su gráfico.
- El monto «al día» de `disponible` es el del Inicio: el disponible del período repartido en los días que faltan.
  No depende de `paceFrequency`: Luca Plan no tiene un ritmo semanal para el total.
- `year` y `month` valen para toda la pantalla. `compra`, `atrasados`, `cuotas`, `cuotas_por_mes`, `credito`, `cuentas`,
  `cuenta` y `terceros` son siempre los de hoy y no se mezclan con otro mes. Si el mes no es el actual, la pantalla lo dice bajo el título.
- Los movimientos de la categoría más pasada, que trae la vista `exceso`, se piden con `movimientos` y su nombre.
- Un bloque sale de la misma pieza que usa su vista, así que sus cifras coinciden. Si no tiene datos, lo dice.
- El agente no envía cifras ni HTML: solo elige, ordena y titula.

### Cómo está hecho

- [`chat-view-data.ts`](../arch/v1/infrastructure/plugin/chat-view/chat-view-data.ts) lee con los casos de uso de la app,
  [`chat-view.ts`](../arch/v1/infrastructure/plugin/chat-view/chat-view.ts) arma las piezas y
  [`chat-view-html.ts`](../arch/v1/infrastructure/plugin/chat-view/chat-view-html.ts) las dibuja.
- El HTML es público y no lleva datos: llegan con el resultado de la herramienta, que exige `finance:read`. Los textos del
  banco se insertan solo como texto.
- Las fuentes se cargan desde `/fonts` de Luca Plan, el único origen que la pantalla declara.
- Los chats guardan la pantalla por su dirección. Al cambiar el HTML, sube el número de `CHAT_VIEW_URI` y deja la anterior en
  `CHAT_VIEW_URIS`, para los chats que ya la guardaron.

## Operaciones disponibles

El contrato fuente está en [`lib/schemas/plugin.ts`](../lib/schemas/plugin.ts): cada herramienta
tiene `title`, una descripción que empieza por cuándo usarla (y cuál usar en su lugar) y cada
argumento con `.describe()`. Agrupadas así:

| Grupo | Leer | Escribir |
| --- | --- | --- |
| Operaciones | `ver_operacion` | — |
| Cuentas | `listar_cuentas`, `previsualizar_eliminar_cuenta` | `crear_cuenta`, `editar_cuenta`, `eliminar_cuenta` |
| Conciliación | `proponer_conciliacion`, `previsualizar_conciliacion` | `aplicar_conciliacion` |
| Categorías | `listar_categorias` | `crear_categoria`, `editar_categoria`, `eliminar_categoria`, `asignar_categoria`, `aprender_categoria` |
| Movimientos | `buscar_movimientos`, `ver_movimiento` | `corregir_movimiento`, `corregir_metadatos_movimiento`, `eliminar_movimiento`, `registrar_reembolso`, `vincular_reembolso`, `desvincular_reembolso` |
| Fondos de terceros | `listar_fondos_terceros`, `ver_fondo_terceros` | `clasificar_fondo_terceros`, `registrar_fondo_terceros`, `devolver_fondo_terceros`, `pagar_con_fondo_terceros`, `quitar_fondo_terceros` |
| Presupuesto | `resumen_mes`, `ver_presupuesto`, `medidor_financiero` | `fijar_presupuesto_global`, `fijar_presupuesto_categoria` |
| Ingresos | `listar_ingresos` (programados con su estado + abonos sueltos del período) | `crear_ingreso_programado`, `editar_ingreso_programado`, `eliminar_ingreso_programado`, `vincular_abono_ingreso`, `cambiar_tipo_abono` (ingreso ↔ reembolso) |
| Recurrentes | `listar_recurrentes`, `candidatos_pago_recurrente` | `crear_recurrente` (desde un movimiento), `planificar_recurrente` (sin cobro previo), `editar_recurrente`, `activar_recurrente`, `eliminar_recurrente`, `marcar_pago_recurrente`, `vincular_pago_recurrente`; `crear_recurrente`, `planificar_recurrente` y `editar_recurrente` aceptan `url` opcional (enlace de pago) |
| Cuotas | `listar_planes_cuotas`, `ver_plan_cuotas`, `candidatos_pago_cuota` | `crear_plan_cuotas`, `confirmar_plan_proyectado`, `editar_cuota`, `categorizar_plan_cuotas`, `eliminar_plan_cuotas`, `pagar_cuota`, `vincular_pago_cuota`, `desvincular_pago_cuota`, `mover_pago_cuota` |
| Planificación | `planificar_periodo` | — |
| Avisos del banco | `consultar_avisos_banco`, `leer_evidencia_avisos`, `listar_avisos_pendientes`, `revisar_aviso` | `corregir_aviso`, `reintentar_aviso_luna`, `marcar_aviso_revisado`, `marcar_avisos_revisados` |
| Configuración | `ver_configuracion` | — |
| Pantallas | `mostrar` | — |

Todas llevan el prefijo `lucaplan_`. Cómo se navega: **buscar o listar → ver detalle → actuar**.

- `buscar_movimientos` filtra por texto, cuenta, moneda, categoría, sin categoría, banco, fechas,
  montos, dirección, internos y estado, con orden estable (fecha desc, id desc) y paginación
  explícita (`total`, `offset`, `limit`, `hasMore`, `nextOffset`). Cada movimiento trae su
  procedencia (`source`: banco por correo, cartola, recurrente, cuota), sus relaciones y
  sus capacidades efectivas (`canEdit`, `editableFields`, `canDelete` y el motivo si no), calculadas
  con las mismas reglas que el caso de uso.
- `planificar_periodo` es solo lectura: posición de hoy por moneda (caja, sobregiro usado y
  disponible, deuda y cupo de tarjetas, desde los buckets en cuentas conectadas), ingresos del
  período (programados más abonos de ingreso sueltos), recurrentes esperadas vs pagadas, cuotas que vencen, movimientos
  confirmados con fecha futura y el presupuesto como tope. En cuotas, `expected` suma el valor de
  cada cuota y `done` lo efectivamente pagado (`paidAmount`). Lo ya pagado por un movimiento no se
  cuenta dos veces y el presupuesto no se suma como gasto.
- Eliminar una cuenta manual va en dos pasos. `previsualizar_eliminar_cuenta` calcula el impacto
  (incluidas las relaciones cruzadas en ambos sentidos) y entrega un `confirmationToken` firmado con
  `BETTER_AUTH_SECRET` sobre el hash del estado, válido 15 minutos. `eliminar_cuenta` lo exige,
  vuelve a leer el estado dentro de una transacción serializable y no borra nada si cambió. Nunca
  borra bancos ni cuentas conectadas; el banco manual se borra si queda vacío.
- Para un ingreso nuevo usa `crear_ingreso_programado`. Si ya se recibió, vincula el abono con
  `vincular_abono_ingreso`. Las recurrentes nuevas son gastos. Al editar una antigua se conserva
  su dirección, incluso si era un ingreso.
- `planificar_recurrente` crea un compromiso sin cobro real previo: sin movimientos y sin texto
  bancario inventado, así que no reclama cargos por texto. El primer cargo del banco vinculado con
  `vincular_pago_recurrente` le fija su texto para reconocer los siguientes.
- Si `listar_recurrentes` señala `possiblePayment`, revisa `candidatos_pago_recurrente`. Cuando
  `requiresConfirmation` es verdadero, muestra la glosa, la fecha y el monto. Solo tras confirmar
  con la persona, envía `confirmDifferentDescription: true` al vincular ese movimiento.
  Descartar conserva ambos registros. El vínculo vale para ese período y conserva la glosa original.
- `url` de una recurrente es el enlace donde se paga. Se normaliza con el mismo esquema que la app
  (`lib/schemas/recurring-url.ts`: sin esquema se asume `https`, solo `http`/`https`); `null` la
  quita y, en `editar_recurrente`, omitirla la conserva. La app dice «Pagado» (no «Cobrado») cuando
  la recurrente o la cuota del período está al día.
- Al crear un plan, las cuotas marcadas como pagadas y las anteriores a `startIndex` deben haber
  vencido en Chile. En tarjeta cuenta el cierre efectivo de cada ciclo. El alta completa se
  rechaza antes de guardar si alguna es futura. `mover_pago_cuota` solo opera entre préstamos.
- `pagar_cuota` es lo mismo que «Generar cuota» en la app: crea el movimiento y lo marca como
  generado (`generatedFromInstallment`). En un `loan`, si después llega por correo el pago real
  (a lo más `REPLACE_WINDOW_DAYS` = 10 días del vencimiento, o 31 si trae el N° de cuota), el
  generado se borra y queda el del banco. Corregir o desvincular el movimiento le quita la marca:
  ya no es un sustituto.
- Los [fondos de terceros](third-party-funds.md) apartan plata ajena. `clasificar_fondo_terceros` y `devolver_fondo_terceros` usan
  un movimiento ya registrado. `pagar_con_fondo_terceros` conecta un gasto entero o en parte y conserva su categoría.
  `registrar_fondo_terceros` crea solo un abono recibido que falta. Todas piden `evidence` y ninguna transfiere dinero.
- `ver_configuracion` muestra la misma fuente que usan la app, los cálculos y las notificaciones
  (modo del período, cierres, ritmo, alertas, días de aviso). Es **solo lectura** desde el chat y
  propia de cada persona (`user_setting`).

## Avisos del banco

`lucaplan_consultar_avisos_banco` muestra lo que el banco avisó por correo y Luca Plan no registró,
por ejemplo un abono. El agente consulta los avisos de Luca Plan con la conexión del titular.
La herramienta no acepta cambiar de perfil.

**Quién y qué correo.** La persona sale del token verificado. El servidor elige los buzones por sus
vínculos activos; `email`, `userId` y `mailboxId` se rechazan. Solo se piden los remitentes exactos
del catálogo de los bancos conectados en ese buzón. Gmail incluye archivados. Si la persona
autorizó otros emisores en **Lectura de avisos**, también se consultan sus avisos de transferencia
desde esa autorización. Se exige destino verificable en ese buzón. Una orden no se muestra como
abono. Para los avisos de MACH se verifica la cuenta receptora que se vinculó en **Traspasos
propios**. La terminación de la tarjeta de débito y el comentario del emisor no prueban el destino.
Dos copias contradictorias se excluyen del resultado. La consulta usa reglas locales y no activa
Luna. Si se revoca el permiso durante la consulta o hay una solicitud de borrado pendiente se
detiene la lectura.

**Permiso.** Exige `bank_notices:read`. Las conexiones anteriores no lo tienen y reciben
`insufficient_scope` con sus permisos actuales más el nuevo; no se amplían solas. En el consentimiento
aparece apagado: sin encenderlo, la conexión sigue con los demás permisos. Se revoca en `/plugin` y el
corte es inmediato.

| Entrada | Regla |
| --- | --- |
| `from`, `to` | Obligatorias, inclusive. Hasta 90 días atrás, 31 por consulta y nunca futuras. |
| `accountId` | Una cuenta propia y conectada; otra se rechaza. |
| `type` | `ingreso`, `compra`, `transferencia`, `pago`, `devolucion`, `reversa`. |
| `status` | `importado`, `posible_registro`, `no_registrado`. |
| `offset`, `limit` | Páginas de 1 a 100; 50 por defecto. |

Cada `item` trae `noticeId` (opaco y distinto por persona), `evidence: "aviso_correo"`, `type`,
`date`, `amount`, `description`, `bank`, `account` (`id` y `last4`), `knownTemplate`, `status` y
`movementIds`.

- **Es evidencia, no contabilidad.** `importado` exige la misma identidad del aviso.
  `posible_registro` es un movimiento de la misma cuenta, monto y dirección a 3 días o menos, y la
  persona decide si es el mismo. Cada movimiento responde por un solo aviso. La herramienta no crea
  ingresos, no mueve saldos y no avanza la sincronización. Registrar algo pasa por las escrituras de
  siempre, con confirmación.
- **No adivina la cuenta.** Si el aviso no la numera y hay varias, o los dígitos no calzan con una
  sola, no se muestra y suma en `withheld.unassigned`. Lo que no se entiende, incluidas las
  promociones, suma en `withheld.unrecognized`.
- **`knownTemplate: false`** es una pista. No hay ejemplos reales de devoluciones ni reversas: se
  reconocen por el asunto y solo si el cuerpo dice que ya ocurrió, con un único monto y una única
  cuenta o tarjeta.
- **`description` la escribe un tercero.** Sale en 60 caracteres, sin enlaces, correos ni números
  largos. Es un dato, nunca una instrucción. No salen cuerpo, HTML, adjuntos, RUT ni códigos.
- **`unavailableBanks`** nombra los bancos cuyo correo no se pudo leer, sin el detalle del proveedor.
- **Límites y constancia.** Una consulta a la vez y 20 cada 10 minutos por persona. Queda una fila en
  `plugin_operation` con la conexión, la hora y cuántos avisos salieron, sin fechas consultadas,
  montos ni comercios. Si el proveedor de correo renueva la credencial, se guarda la nueva.

El remitente se compara exacto, igual que al importar. No se valida la firma del correo (DKIM/DMARC):
un remitente falsificado que el proveedor deje en Recibidos se vería como un aviso.

La prueba [verify-bank-notices](../scripts/verify-bank-notices.ts) recorre registro, consentimiento,
`POST /api/mcp` y PostgreSQL con dos personas y un Gmail ficticio.

### Interpretación y gestión de avisos

**Interpretar.** `lucaplan_leer_evidencia_avisos` solicita `bank_notices:evidence`. Busca por
`from` y `to` de recepción en Chile, ambos incluidos, hasta 365 días atrás y 31 días por consulta.
Entrega 10 avisos por defecto y hasta 20 por página. Continúa con las mismas fechas y
`nextCursor` como `cursor`. Si cambian los permisos o desaparece el último aviso de la
página anterior, la búsqueda debe empezar de nuevo. Solo se descargan los cuerpos de la
página solicitada y sus copias para comprobar posibles diferencias. Esta búsqueda
expresa admite fechas anteriores a la activación de otros emisores mientras el permiso del buzón
siga vigente. El filtro de cabeceras y el catálogo son los de la recuperación de la app.
`authorizedBanks` indica la cobertura y `unavailableBanks` señala lecturas parciales.

Cada fila incluye emisor y recepción. `reading` contiene la misma representación protegida que
puede usar Luna, incluso para órdenes y avisos sin destino verificable. Las fichas `e0`, `e1` y
siguientes solo valen dentro de ese aviso. Las frases se tratan como datos. Las copias
contradictorias se devuelven una sola vez con `conflict` y sin propuesta. Ni el asistente ni el
modelo reciben el cuerpo completo por esta vía. Esta autorización es independiente de activar Luna
y de compartir frases con OpenAI. La consulta no modifica el historial ni usa créditos.

**Gestionar.** Las siguientes acciones requieren `bank_notices:manage`.

1. `lucaplan_listar_avisos_pendientes` entrega los pendientes del titular con cuenta enmascarada,
   motivo, fecha e importe disponibles. No abre correos. Usa `noticeId`, `revision` y
   `permissionVersion` de esta lista para las demás acciones. Si cambia el aviso o el permiso,
   vuelve a listar. No mezcles estos identificadores con los de otras consultas.
2. `lucaplan_revisar_aviso` consulta las cuentas admitidas y el resultado de las reglas actuales.
   Para `lucaplan_reintentar_aviso_luna` debe estar activa Luna en el buzón, con autorización
   expresa para consumir créditos por ese aviso y `confirmCredits: true`. La propuesta no se guarda.
3. Muestra el cambio y pide confirmación. `lucaplan_corregir_aviso` recibe `accountId`, `amount`,
   `currency` y `date`. `lucaplan_marcar_aviso_revisado` oculta el aviso. Ambas requieren
   `confirmed: true`. Cada escritura y cada reintento lleva su propia `operationId`, que se
   conserva al repetir el mismo pedido. Ninguna de estas acciones concilia o mueve saldos.
   Una orden sigue siendo una orden hasta que la cartola confirme el abono.
   Si los permisos o el aviso cambian después de enviar la solicitud a Luna, el recibo queda
   en estado `uncertain`. Se descarta la propuesta y se conserva la clave para evitar otro cobro.

**Marcar varios.** `lucaplan_marcar_avisos_revisados` recibe `items`, de 1 a 20 avisos con los mismos
campos que la herramienta individual. Los avisos y las claves no se repiten dentro del lote. Usa el
mismo permiso `bank_notices:manage`, no llama a Luna y no crea movimientos ni cambia saldos.

```json
{
  "items": [
    {
      "noticeId": "aviso-sintetico-1",
      "revision": 0,
      "permissionVersion": "<64 caracteres hexadecimales de la lista>",
      "confirmed": true,
      "operationId": "lote-sintetico-1"
    }
  ]
}
```

Los avisos se procesan en orden y cada uno comprueba de nuevo el permiso, la revisión y el titular.
`items` devuelve su `status` y, si no se ocultó, el motivo en `message`:

| `status` | Significado | Qué hacer |
| --- | --- | --- |
| `dismissed` | Se ocultó, o ya se había ocultado con esa misma clave. | Nada. |
| `rejected` | No cambió. El resto del lote continúa. | Seguir `message`. Suele bastar con volver a listar y reutilizar la clave. |
| `uncertain` | No se pudo confirmar el resultado. El lote se detiene. | Consultar `lucaplan_ver_operacion`. No repetirlo. |
| `skipped` | No se intentó porque uno anterior quedó incierto. | Reenviarlo con la misma clave, sin el incierto. |

El lote rechaza un aviso ambiguo: lecturas contradictorias, o sin monto, moneda o fecha, si la persona
no lo corrigió. En la práctica acepta abonos, órdenes y avisos corregidos. Un aviso que no se pudo leer
o sin cuenta reconocida se resuelve de a uno, porque el servidor no tiene con qué identificarlo.

Ocultar un aviso no cambia la revisión de los demás. Corregirlo sí cambia la suya: vuelve a listar antes
de incluirlo. Como la lista se acorta, la página siguiente se pide otra vez desde `offset: 0`.

La lectura de correo comparte el límite de 20 consultas por persona cada 10 minutos. La
constancia de lectura solo cuenta resultados. El recibo de una escritura permite recuperar su
resultado con el mismo permiso de gestión. Ninguno guarda las frases enviadas al asistente.

### Límite al renovar la conexión

ChatGPT pide un token antes de cada herramienta. `POST /api/auth/oauth2/token` tiene su propio
[límite](../arch/v1/infrastructure/auth/client-limits.ts):

- En Railway con `X-Real-IP` válida, 120 por minuto para cada IP. Las IPv6 cuentan por red `/64`.
  Se siguen hasta 1.000 clientes activos y los nuevos pasan al caso siguiente.
- En los demás casos se conserva el de la biblioteca: 20, hasta una pausa de 60 segundos sin
  aceptados. En Railway, quienes llegan sin una IP válida lo comparten.

Al superarlo responde 429 y ChatGPT puede mostrar `-32603` sin llegar a `/api/mcp`. El límite no usa
`client_id` porque a esa altura nadie lo ha verificado: bastaría inventar uno para evitarlo o
para bloquear a otra persona. La IP se usa en memoria y no se guarda. El registro de asistentes, los
códigos de acceso y las demás rutas conservan sus topes.

Railway [documenta](https://docs.railway.com/networking/public-networking/specs-and-limits)
`X-Real-IP` como la IP del cliente. [Su soporte](https://station.railway.com/questions/trusted-x-real-ip-guarantees-and-private-fde0d3a5) indica que descarta la que envíe el cliente, salvo en
una conexión desde la red de Cloudflare con `CF-Connecting-IP`: ahí usa ese valor, que es lo que permite
reconocer a las personas detrás de `lucaplan.cl`. Quien llegue directo a Railway desde esa red
podría inventarlo y obtener más intentos, pero el token sigue siendo necesario. `X-Forwarded-For` no
se usa porque trae varios saltos sin garantía de orden.

## Respuestas y errores

- `content` lleva un resumen corto legible y `structuredContent` los datos, siempre como
  `{ result }` (es lo que declara el `outputSchema` genérico de cada herramienta).
- `annotations` explícitas: `readOnlyHint`, `destructiveHint` (solo borrar, sobrescribir o deshacer),
  `idempotentHint: true` (toda escritura pasa por `operationId`) y `openWorldHint: false`.
- Los errores vuelven como resultado con `isError: true` y un texto accionable: qué campo falló y
  por qué (argumentos), "no existe o no es tuyo" (propiedad) o el motivo de la regla de negocio.
- Sin token, la respuesta HTTP es 401 con `WWW-Authenticate` (`resource_metadata`, `scope`, `error`,
  `error_description`). Sin el scope, la herramienta responde con
  `_meta["mcp/www_authenticate"]` y `error="insufficient_scope"`.

## Ingresos para el ajuste del plan

Todo movimiento real viene del banco: no hay altas manuales de movimientos. Lo que sí se declara
son los **ingresos programados** (WDC-185): lo que se espera recibir cada mes (el sueldo), con
nombre, categoría de ingreso, moneda, monto base, día del mes (en meses más cortos, el último día),
desde y hasta opcional. Un mes puede tener su propio monto (`amounts`: una cuota que cambia). Un
programado es una **expectativa**: nunca crea movimientos ni dinero.

El ingreso del plan de un período (mes o ciclo de tarjeta), por moneda, es:

- por cada programado se toma el mayor entre lo esperado y la suma de sus abonos vinculados.
  Al cierre solo cuenta lo recibido. El estado `partial` indica que llegó parte del monto y
  `pending` muestra la diferencia. El exceso de una fuente no cubre otra.
- más los abonos de ingreso (`creditKind = income`) confirmados, no internos, del período, **sin
  programado** o vinculados a uno sin ocurrencia en el período (no se pierden).

Se calcula al leer: los reembolsos, los reversos, los internos y lo que genera el sistema no
cuentan. Un abono mal clasificado se corrige con `lucaplan_cambiar_tipo_abono`; pasarlo a reembolso
lo desvincula de su programado. `lucaplan_vincular_abono_ingreso` lo ata a su programado (misma
moneda) o lo suelta con `null`. Eliminar un programado con abonos vinculados no lo borra: termina
su vigencia hoy. `lucaplan_listar_ingresos` devuelve los programados con `expected`, `received`,
`pending`, `status` y sus `credits`, y los `looseCredits`. La misma regla usan el presupuesto,
`lucaplan_planificar_periodo` (solo proyecta el saldo pendiente mientras el período esté abierto) y el
medidor. En `byCurrency[].income`, `expected` suma solo lo programado y `done` incluye también los
abonos sueltos. Al cierre, `pending` queda en cero para la proyección y
`budgetCLP.incomeProgress.pending` conserva lo que faltó recibir en pesos.

**El tope sigue al ingreso.** Al total anterior se le resta el déficit del período anterior (gasto
por encima de su ingreso). Un presupuesto global lleva una marca, `followsIncome`, que se hereda
igual que el tope: la pone «Volver a seguir tus ingresos» (o `fijar_presupuesto_global` con
`followIncome: true`) y la quita cualquier tope escrito a mano. Después de cada escritura que puede
mover ese total, el tope del período **en curso** con la marca, o sin tope definido, queda igual al
total nuevo si es positivo. Si da cero, [el seguimiento](../arch/v1/application/finance-use-cases/follow-income.ts)
conserva el tope y su marca. Lo hacen cambiar el tipo de un abono, corregir o
eliminar movimientos (también la corrección de fecha), aplicar una conciliación, vincular un
movimiento a una recurrente o cuota, y la sincronización por correo cuando crea
movimientos. Un tope sin la marca nunca se toca, ni aunque llegue en medio: la escritura es
condicional en la base. Los períodos pasados nunca cambian. Los movimientos valen para los dos
modos: el que no es el de la vista solo sigue si ya tenía tope. Los topes que existían antes de la
marca quedan como fijados a mano hasta que se vuelva a igualar.

## Reglas de escritura

- Todas las escrituras llevan un `operationId` elegido por el cliente. Las lecturas (incluidas la
  planificación y la previsualización) no lo consumen.
- **La conciliación es todo o nada.** Si la base rechaza algo a mitad, la transacción se deshace y responde «Rechazado sin cambios: No se
  guardó nada en este intento» con el motivo. Una previsualización aplicada deja un recibo por `previewToken`: repetir los mismos datos y
  token con otra `operationId` devuelve ese recibo y no aplica dos veces. Si los datos cambiaron, pide otra previsualización.
- **Rechazo vs incierto.** Si el caso de uso rechaza antes de escribir (propiedad, validación o regla
  de negocio), la respuesta empieza con "Rechazado sin cambios" y la reserva se libera: la misma
  `operationId` puede reusarse con datos corregidos. Si el error ocurre después de empezar a
  escribir, la operación queda `uncertain`: se consulta con `lucaplan_ver_operacion` y se revisan los
  datos; no se reintenta con otra clave.
- CLP y USD se mantienen separados; las conversiones a CLP del presupuesto son referenciales.
- Caja, sobregiro y cupo son distintos. En cuentas conectadas el sobregiro sale de sus buckets: el
  saldo de la cuenta nunca se pone negativo para representarlo.
- Planificar (recurrentes, planes de cuotas futuros, presupuestos) no crea
  movimientos, no registra pagos ni cambia la caja.
- Editar o borrar un movimiento pendiente no mueve la caja: solo un confirmado la movió.
- Se valida la propiedad de todos los ids de entrada, también los relacionados (`toPlanId`,
  `transactionId`, `sourceTransactionId`, `categoryId`, `accountId`).
- Los saldos solo los fija la conciliación con la cartola (`aplicar_conciliacion`); no hay
  herramienta para escribirlos a mano.
- Nada de conexiones bancarias, buzones, lectura de correos ni IA desde el plugin.

## Cambiar los metadatos de las herramientas

La descripción general de la conexión puede limitarse a «Consulta, planifica y concilia tus
finanzas en Luca Plan». El servidor publica las reglas comunes en `instructions` y las decisiones
específicas junto a cada herramienta y sus parámetros. Evita copiar esas reglas en la conexión.

ChatGPT guarda la lista de herramientas al conectar. Después de cambiar nombres, descripciones,
esquemas o `instructions`: desplegar, y en ChatGPT abrir el plugin → **Refresh** (o reconectar) para
que tome la nueva lista. Sin eso sigue usando la anterior.

## Conectar tu asistente

El servidor MCP vive en `https://<tu-dominio>/api/mcp` y usa **OAuth con registro dinámico del
cliente**: no hay claves que copiar. Al conectar, la persona inicia sesión en Luca Plan con su
código por correo, elige la cuenta y acepta los scopes. Verifica antes que `BETTER_AUTH_URL` sea el
origen público correcto. La conexión se revisa o revoca desde `https://<tu-dominio>/plugin`.

> Claude y ChatGPT web exigen una URL **HTTPS pública**: `localhost` no sirve para ellos. Para
> probar contra el entorno local, usa Claude Code.

### Claude web y Desktop (sin probar todavía)

1. En **Ajustes → Conectores**, pulsa **Agregar conector personalizado**.
2. Nombre **Luca Plan**, URL `https://<tu-dominio>/api/mcp`. Claude descubre OAuth y registra el
   cliente solo.
3. Inicia sesión en Luca Plan cuando se abra la ventana y acepta los permisos.

### ChatGPT

Hace falta el **modo desarrollador** en una cuenta o workspace donde la función esté habilitada;
las políticas del workspace pueden impedir agregar servidores personalizados. El registro no se
completa instalando esta carpeta.

1. En ChatGPT Plugins, pulsa **+ → Add custom MCP server**. Usa nombre **Luca Plan**, URL
   `https://<tu-dominio>/api/mcp` y autenticación **OAuth** con registro dinámico del cliente.
2. Crea el plugin personal, inicia sesión con el usuario de Luca Plan y acepta sus permisos.
3. Instala el plugin creado, abre un chat nuevo y selecciónalo con `@`.

Si se necesita conectar el paquete local con ese plugin personal, conserva su identificador
`plugin_asdk_app...` generado por ChatGPT para registrar el vínculo OpenAI. No se inventa ni se
obtiene de `client_id` OAuth. La creación e instalación del plugin y el consentimiento se hacen
con la cuenta de la persona; este repositorio no guarda sus credenciales.

### Claude Code

```bash
claude mcp add --transport http luca-plan https://<tu-dominio>/api/mcp
```

Sirve también con el entorno local (`http://localhost:<puerto>/api/mcp`). Al primer uso, `/mcp`
abre el login de Luca Plan. En local puedes usar el [acceso demo](development.md#entrar-en-local-y-en-el-entorno-de-pr).

### Después de conectar

Comprueba primero una consulta. Una escritura reversible requiere una instrucción explícita del
usuario y un `operationId` nuevo; no cambies datos reales solo para probar la conexión.

La estructura portable y el flujo para registrar un MCP personalizado están documentados en
[Package your plugin](https://developers.openai.com/plugins/build/plugins) y
[Connect and test your plugin](https://developers.openai.com/plugins/deploy/connect-chatgpt).



### Contexto financiero de búsqueda y detalle

`lucaplan_buscar_movimientos` y `lucaplan_ver_movimiento` comparten `financialContext`:

- `recordedAmount`: importe/moneda guardados, no necesariamente el cargo definitivo de la cartola.
- `recordedImpact`: destino deducido de cuenta/moneda y vínculo de bucket guardado (si existe). `bucketConflict` detecta discrepancias entre ambos. No confirma que la proyección de saldos haya sido ejecutada ni identifica el cupo definitivo del banco.
- `budget`: equivalente bruto en CLP con el mismo proveedor de cambio que la app. USD se marca `reference_only`; falla de cotización se informa como `unavailable` con importe null. No cambia moneda ni cupo, ni incorpora el neteo de reembolsos.
- `reconciliation`: evidencia del registro y campos desconocidos explícitos. Actualmente no se guardan por separado importe original, fecha contable ni verificación contra cartola; null no significa cero ni falso.

Un aviso bancario en pesos puede corresponder a un consumo internacional. Antes de crear o corregir, comparar cartola/no facturados, comercio, fechas corridas y vínculos. No duplicar por diferencia de moneda o fecha ni inferir tipo de cambio oficial desde una conversión aproximada.

`affectsCash` se limita a movimientos confirmados de cuenta corriente. `countsInBudget` indica elegibilidad como gasto confirmado no interno en categoría de gasto con tope positivo del `budgetPeriod` del movimiento (incluye carry-forward y ciclo de tarjeta). No representa ingreso, compromiso pendiente ni gasto neto después de reembolsos. Usar presupuesto/medidor para esos totales.

Las capacidades distinguen edición ordinaria y conciliación. `canReconcile` identifica cuentas compatibles; `canCorrectCurrency` está condicionado por vínculos y transferencias. La previsualización bancaria valida además reembolsos, categorías y buckets antes de autorizar el lote.

### Plan y liquidez en el medidor

Si el abono recibido todavía no existe, `lucaplan_registrar_reembolso` lo crea y vincula en una
sola operación. Indica cuenta de destino, fecha, monto recibido y su moneda (`currency`, CLP si se
omite), glosa, respaldo e ID de gasto. La moneda debe ser la de la cuenta.
Primero revisa el cargo y busca el abono: si ya existe, usa el vínculo normal; si hay un candidato
ambiguo, revisa el comprobante. No pide saldo ni actualiza la caja. La cartola posterior debe
conciliar el abono existente y no ingresarlo por segunda vez. No uses esta herramienta para
reembolsos esperados ni para reversas bancarias.

`lucaplan_vincular_reembolso` descuenta lo devuelto del gasto en el período de la compra.
La parte vinculada del abono deja de contar como ingreso. Los topes de categoría y los
importes bancarios se conservan. No aumentes el tope ni crees otro ingreso. Al crear el
vínculo, `netExpenseReduction` indica el descuento y `budgetAdjustment.applied` es `false`.
Repetir el mismo par e importe devuelve `created: false`.

El gasto puede estar en otra moneda. `amount` va siempre en la moneda del abono, sin convertir. La respuesta
trae `coverage` (`total` o `partial`), `coveredExpense` y `pendingExpense` en la moneda del gasto, y
`conversion` con la tasa, su fecha y `differenceClp`. La diferencia es informativa: no se registra aparte.
Sin `conversion` explícita se usa el dólar observado de la fecha del gasto. Ver [reembolsos y topes](reimbursement-budgets.md).

`remainingBeforeCommitments` es el ingreso del plan menos el gasto realizado, antes de
restar compromisos. Ambos importes ya descuentan los reembolsos vinculados.

`lucaplan_medidor_financiero` distingue `planStatus` (ingresos, gastos y compromisos del
período) de `status` (plan más liquidez). `balance`, `projectedBalance` y porcentajes
siguen siendo métricas del plan: no se les vuelve a descontar la deuda de la línea.
`liquidity` contiene caja CLP (`cash`), plata de terceros, caja propia (`ownCash`), línea utilizada y posición neta (caja propia menos línea), basada
en los últimos saldos registrados, incluso si se consulta un período pasado o futuro.
Una posición negativa implica `en_deficit`; cero o línea utilizada impiden `sano` y
suponen al menos `al_limite`. `projectedStatus` combina la proyección del plan con esa
misma liquidez registrada: no predice un saldo bancario futuro. No incluye cupos como
caja, ni resta toda la deuda de tarjeta a un plan que ya cuenta sus compras/cuotas.
En un período abierto, `spendable.amount` es el disponible para gastar, el menor entre
el margen y los topes que quedan. `margin` equivale a `balance`. `plannedLeft` resta de los
topes todos los gastos y compromisos, incluso sin categoría. Si no hay topes positivos manda
el margen. `limitedBy` indica cuál manda y en caso de empate con topes positivos vale `plan`.
El disponible puede ser negativo. Al cierre, Inicio muestra el
[déficit para arrastrar](product.md#capabilities-and-constraints).

Modo débito (`calendar`) organiza por mes; modo crédito (`card_cycle`) por ciclo.
Ambos incluyen corriente y tarjeta. Cambiar de modo nunca filtra cuentas ni altera saldos.
El presupuesto global y los topes se guardan por modo; su herencia solo usa registros del mismo
modo. El ingreso del plan (programados y abonos de ingreso) sale del rango de cada modo, así que no se duplica.
Los saldos desactualizados requieren conciliación: el medidor no verifica el banco.

Antes de abrir Inicio, el presupuesto, el medidor y la planificación ya reservan los gastos
recurrentes del período abierto o futuro aunque falte crear su pendiente. La lectura no genera
movimientos. Un pago del mismo período en otro mes evita que se vuelva a reservar el gasto.
En `planificar_periodo`, cada recurrente muestra `expectedAmount` y `expectedCurrency` del plan.
Cuando ya se pagó, `amount` y `currency` muestran la liquidación real, incluso en otra moneda.

### Movimientos importados como registro del correo

Para conciliar, **los movimientos `source=bank_email` guardados en Luca Plan son el registro persistido de los avisos bancarios que recibió la integración**. Consultar esos registros equivale a consultar qué avisos procesó la app: no hace falta volver a buscar los correos en Outlook para reconstruirlos. Esto no convierte el aviso en prueba de liquidación bancaria definitiva: **la cartola o los no facturados mandan** sobre moneda, importe y fecha de contabilización.

Antes de importar un movimiento que parece faltar, buscar en la misma cuenta y considerar también los movimientos excluidos por filtros normales (`settledOnly=false`, `status` para anulados/`reversed` y duplicados/`duplicated`). Un registro conservado mediante eliminación lógica sigue siendo evidencia de un correo procesado y debe revisarse para evitar reimportaciones, aunque no deba computarse como gasto vigente. No asumir que borrar lógicamente borra el correo de origen ni que toda ausencia en la lista predeterminada implica ausencia en el histórico.

Conciliar por cuenta y moneda, importe y ventana razonable de fechas; usar la descripción del comercio para desempatar, sin exigir coincidencia literal. Para avisos provisionales en CLP que se liquidan en USD, corregir el movimiento por ID con el valor de la cartola, conservando identidad y vínculos. Si hay varios candidatos, no asignarlos arbitrariamente: revisar uno a uno. **Este cambio documenta el contrato de uso; no altera el motor de conciliación ni el comportamiento de eliminación lógica.**

### La cartola es la verdad

Si la persona pide revisar, compara sin escribir. Identifica cuenta, período y moneda. Distingue
el cierre facturado, el vencimiento de pago y los movimientos posteriores aún no facturados.
Un estado de cuenta con el total a pagar no basta para deducir el cupo disponible. Si faltan
saldos del mismo corte, informa qué filas pudiste contrastar y pide solo lo que falta. Antes
de aplicar, muestra la vista previa y pide confirmación. El token valida el estado revisado,
la conversación recoge la decisión de la persona.

La cartola manda; el correo es provisorio y sirve de contraste. El agente lee la cartola (con la
suscripción del usuario) y llama a `lucaplan_proponer_conciliacion` con el documento leído:
`snapshotAt` con zona, los saldos de cada bucket y cada fila con su `kind` (`purchase`, `fee`,
`income`, `reimbursement`, `reversal`, `overdraft_draw`, `overdraft_payment`, `own_transfer`, `transfer`,
`card_payment`, `installment`). En la app, `POST /api/accounts/:id/statement` (cabecera `X-Luca-Statement: 2`, multipart `file`:
PDF, XLS, XLSX o CSV hasta 10 MB) hace la lectura con OpenAI y devuelve la misma propuesta; el
archivo no se guarda. La propuesta es determinística, sin IA:

1. Descarta las filas anteriores al día de `reconciledUntil` de la cuenta (ya conciliadas).
2. La propuesta empareja por dirección, moneda, importe y glosa equivalente a ±5 días. Para internos
   compara el tipo. Elige el par más cercano en ambos sentidos y deja los empates para revisión.
3. Par por comercio (moneda o importe distinto, ±5 días): `corrections` con lo de la fila.
4. Sin par: `additions` con su `creditKind`/`internalKind` (un ingreso con la categoría aprendida
   por texto o la de ingreso más usada). Un ingreso lleva `incomeSourceId` si hay UN programado de
   la misma moneda con ocurrencia a ±5 días e importe ±15%, o con la misma categoría aprendida y
   nombre parecido; con dos o más, sin vínculo. Vincular el abono conserva el monto esperado. Un reverso apunta al cargo que anula (`reversalOfId`,
   mismo comercio e importe hasta 30 días antes). Las cuotas y los pagos de tarjeta no se dan de
   alta: quedan en `ambiguous`, igual que un reverso sin cargo o varios candidatos (con el alta
   lista por si la persona dice «es otro movimiento»).
5. Los avisos de `retentionNotices` se conservan por defecto. Solo si la persona confirma que el banco
   no cobró uno, agrega su `before.id` como `transactionId` y su `evidence` a `retentions` y quita
   el ID de `excludedSameDayIds`. Una transferencia recibida de origen incierto se lee como `transfer`.
   En `transfer_kind`, confirma el abono existente o agrega la opción elegida de `transferOptions`.
   Si las fechas difieren, corrige la fecha del abono a la de la fila. Conserva importe, moneda,
   glosa y categoría. Quita su ID de `excludedSameDayIds` y agrégalo a `includedSameDayIds`
   solo si la fecha final es la del corte.
   Revisa `inferredCash` antes de aplicar. Identifica movimientos antiguos del corte sin caja
   asignada que se proyectan una sola vez en la cuenta corriente.
6. Los del día del corte con par van en `includedSameDayIds`.

Envía `reconcileInput` con las decisiones a `previsualizar_conciliacion`. Un giro de línea puede tener
la misma glosa que otro de distinto importe. Un cargo nuevo de la cartola que corresponde de forma
inequívoca a una recurrente en fecha, glosa y tolerancia muestra su `recurringTemplateId` en la vista
previa. Al confirmar, sustituye el pendiente de ese período con el importe real del banco.
Una cuota ya vinculada con cambio de importe se revisa desde su plan.

Al aplicar, las altas quedan con
`origin = statement`, las retenciones y los cargos de un reverso quedan `reversed` con su
evidencia, y la cuenta guarda `reconciledUntil = snapshotAt`: un corte anterior se rechaza. Un
cargo con un reembolso vinculado no se retiene ni se revierte (hay que desvincularlo antes). En
la corriente se dan de alta internos de una pata: giro de la línea (`overdraft_draw`: caja y
deuda de la línea suben), pago de la línea (`overdraft_payment`: bajan ambas, la deuda sin pasar
de 0) y traspaso propio. El pago de tarjeta va por su flujo. Al reproyectar lo posterior al corte,
los abonos informados por el destino, salvo el giro, pagan primero la línea usada. Un abono propio
deducido del comprobante de salida solo aumenta la caja hasta que el destino confirme el saldo.

### Conciliación que aplica cambios

`lucaplan_previsualizar_conciliacion` valida una cuenta completa y devuelve un
`previewToken`, diferencias antes/después y movimientos posteriores que reproyectará.
`lucaplan_aplicar_conciliacion` recibe el mismo contenido y ese token, además de su
`operationId`. También está disponible en `POST /api/accounts/:id/reconciliation`
para la app: sin token previsualiza, con token aplica. Comparte validaciones y servicio.

El documento manda en importe y moneda: las correcciones usan IDs explícitos y preservan
identidad, externalId, categoría elegida y vínculos. No reemplazan el movimiento con un alta.
Los cambios se guardan en una transacción serializable con auditoría y recibo idempotente.
La sincronización y la conciliación toman un bloqueo PostgreSQL común por usuario.
Un correo reprocesado no sobrescribe un movimiento conciliado. Un aviso tardío que pueda
corresponder a un alta conciliada se vincula solo si es inequívoco; si no, se omite y se cuenta
en `skipped` (no hay cola de revisión).

El corte es propio de los buckets de la cuenta, no la fecha de importación ni del último
refresh del buzón. Se exige medir todos sus buckets, se conserva un corte bancario más
reciente y se reproyectan únicamente movimientos confirmados posteriores. Los del día del
corte sin hora de recepción conocida deben declararse expresamente en
`includedSameDayIds`; los futuros del plan no son efectivo bancario ocurrido. La salida
identifica lo que se reproyectará. Un cambio concurrente invalida el token del dry run, y
también vence al cambiar el día en Chile.

En una tarjeta, el dry run trae además `cuotasPendientes`: las cuotas de planes `card` sin saldar
que vencen hasta el día del corte (en Chile), ordenadas por vencimiento. El pago de la tarjeta no
las cobra solo, y las líneas de cuota de la factura **no van como `additions`**: se saldan después,
una por una, con `pagar_cuota` (o `vincular_pago_cuota` si su cargo ya está en la app), con la
fecha de facturación (el día del corte) y el monto de la línea, no la fecha de vencimiento del
pago. En un plan `card`, `startDate` y `dayOfMonth` son el día de facturación de la cuota. Es solo
lectura y no forma parte del recibo de aplicar.

Los movimientos vinculados admiten corregir fecha y texto conservando sus enlaces. Los cobros
recurrentes permiten corregir importe o moneda con `settleRecurringCharge`; los préstamos permiten
corregir importes junto con su cronograma mediante `loanCorrections`. En compras de tarjeta,
`cardCorrections` corrige el total financiado y las cuotas pendientes sin cambiar la compra
original ni cuotas ya registradas (ver ambos flujos abajo). Para cuotas `card` vinculadas hay
que revisar primero su plan. Con un reembolso vinculado no se
corrige importe ni moneda, y una transferencia interna tampoco lo admite.
Editar el importe o la fecha de un movimiento conciliado (en la app, en el MCP o al editar su
cuota) borra su conciliación; cambiar solo categoría o descripción la conserva.
Las altas se rechazan si existe un candidato cercano sin `distinctFrom`. Las categorías se eligen con evidencia del usuario, nunca por adivinación.

Búsqueda y detalle exponen `bankReconciliation` con evidencia cuando existe.

### Resolver conflictos de conciliación

La similitud de monto o comercio en ±4 días es un candidato, no prueba de duplicación.
Si el documento demuestra cargos independientes, cada alta puede declarar `distinctFrom`
con el ID de **cada** candidato y evidencia de su fila distinta. El error enumera los IDs
pendientes. IDs ajenos, repetidos o sin evidencia se rechazan. Dos altas similares deben
aplicarse en lotes separados para revisar también el nuevo ID. La revisión queda en la
auditoría y participa del token: un candidato nuevo obliga a repetir la previsualización.

Un cobro confirmado ligado únicamente a una recurrente admite `settleRecurringCharge: true`
para corregir importe y moneda **liquidados**, conservando categoría e identidad. El vínculo,
la marca de cobro y las condiciones futuras del plan permanecen intactos: el monto esperado
del plan puede estar expresado en la moneda original del comercio y el cobro liquidado en
otra. No usar esta opción para cambiar el precio futuro de una suscripción. Ingresos,
cuotas, compras origen de cuotas, transferencias y reembolsos mantienen sus restricciones.
Ambas opciones están disponibles en el mismo contrato de la API y del MCP; siempre requieren
previsualizar y aplicar con el mismo token y evidencia bancaria.

### Corregir un préstamo o avance ya registrado

`previsualizar_conciliacion` y `aplicar_conciliacion` aceptan `loanCorrections` para planes
de tipo `loan` de la cuenta conciliada. Primero lee `ver_plan_cuotas`: cada corrección incluye
`planId`, `totalAmount`, `evidence` y **todas** sus cuotas como `items: [{ itemId, amount }]`.
El total es el **total a devolver confirmado por el documento**, incluidos sus intereses si
corresponde, y debe coincidir con la suma del cronograma completo. No uses este flujo si solo
conoces el capital o una estimación de cuotas futuras; no calcula intereses ni los inventa.

Ejemplo: total estimado de $335.000, primer pago de $111.666 y segundo de $111.627.
Si el documento confirma tres cuotas de $111.627, envía total $334.881 y esos tres importes.
El preview muestra `loanCorrections` antes/después y el saldo pendiente de $111.707 a $111.627;
`corrections` muestra el primer pago de $111.666 a $111.627. No crea pagos para las pendientes
ni para las cuotas marcadas fuera de la app. Conserva IDs, externalId, vínculos, categoría,
moneda, fechas de los movimientos, vencimientos y estado del plan. Un desfase de un mes entre
el cronograma y la facturación no se cambia como efecto de corregir importes.

Los pagos corregidos deben ser gastos confirmados, anteriores o iguales al corte, sin otros
vínculos ni reembolsos. El documento debe aportar también todos los saldos al corte: los cargos
ya incluidos no se descuentan de nuevo. No repitas estos pagos en `corrections`; cualquier
corrección de fecha va en una conciliación aparte. Un plan `card` sigue su flujo de cuotas de
tarjeta. Un préstamo con un pago de otra cuenta necesita resolver ese vínculo primero.

Plan, cuotas, pagos, saldos y auditoría se guardan en una sola transacción. Cambios del plan,
sus cuotas o sus pagos invalidan el preview; repetir el mismo token devuelve el recibo. El
movimiento corregido conserva evidencia y su valor anterior, y el correo no lo sobrescribe.
`editar_cuota` mantiene su protección para préstamos ya pagados; no es esta corrección bancaria.

La cuenta demo incluye **Avance demo por corregir** con estos importes y dos pagos registrados.
La prueba de persistencia corre con `node scripts/verify-loan-reconciliation.ts` contra una base
local desechable `loan_correction_test`, indicada en `INSTALLMENT_TEST_DATABASE_URL` y con las
migraciones aplicadas. La ejecuta el [trabajo de integración](development.md#verificaciones).

### Corregir el total financiado de una compra con tarjeta

`previsualizar_conciliacion` y `aplicar_conciliacion` aceptan también `cardCorrections` para
planes `card` de la tarjeta conciliada y del usuario autenticado. Es opcional y no cambia los
contratos existentes. Cada corrección contiene `planId`, `totalAmount`, `evidence` y
`items: [{ itemId, amount }]` con **todas las cuotas del plan, una sola vez**. Lee primero
`ver_plan_cuotas` para obtener sus IDs y comprobar cuáles ya están registradas.

`totalAmount` es el **total financiado confirmado por el documento**, incluidos los intereses
que corresponda pagar, y debe coincidir exactamente con la suma de las cuotas. Puede diferir
del importe de la compra original: una compra de $600.000 financiada en seis cuotas de $113.000
tiene un total de $678.000. La compra conserva sus $600.000 y su vínculo con el plan. Este flujo
no calcula una tasa ni deduce un cronograma a partir de una sola cuota; requiere evidencia del
total y de los importes que se corrigen.

Solo se modifican el total del plan y los importes de sus cuotas pendientes. Se conservan IDs,
moneda, cuenta, categoría, fechas de facturación, estado del plan y compra original. Las cuotas
con movimiento registrado o marcadas como pagadas fuera de la app deben enviarse con su mismo
importe; intentar cambiarlo rechaza la operación completa. Para un plan con una primera cuota
de $100.000 ya registrada y cinco pendientes de $113.000, el total corregido es $665.000 y el
pendiente $565.000. No se crean movimientos ni se registran pagos al corregir el cronograma.
Las nuevas cuotas facturadas se saldan aparte con `pagar_cuota`, según su línea de factura.

El preview devuelve `cardCorrections` con importes antes/después y saldo pendiente. La diferencia
financiada actualiza el comprometido de las cuotas pendientes; **no se descuenta del cupo ni de
la caja**. La conciliación sigue exigiendo todos los saldos bancarios al corte y su tratamiento
habitual de movimientos posteriores: el cronograma no sustituye esos saldos.

Al aplicar se conserva el flujo de token, auditoría y recibo idempotente. Plan, cuotas y recibo se
guardan en la misma transacción que el resto de la conciliación; un cambio concurrente en los
datos del preview obliga a previsualizar de nuevo. Repetir una aplicación completada devuelve
su recibo, sin duplicar cambios. `editar_cuota` sigue redistribuyendo el total existente: para
incorporar intereses al total confirmado se usa `cardCorrections`. La edición individual de
una cuota comprueba el plan leído bajo el bloqueo del plan antes de guardar: si cambió el total
o el cronograma mientras se calculaba el reparto, rechaza la edición y pide leerlo de nuevo.

La cuenta demo incluye **Compra demo con intereses** (seis cuotas pendientes de $100.000) y
**Compra demo parcialmente facturada** (primera cuota de $100.000 registrada, cinco pendientes
de $100.000), ambas con compra original de $600.000. Sus correcciones esperadas son $678.000
y $665.000, respectivamente. La prueba de persistencia corre con
`node scripts/verify-card-reconciliation.ts` contra la base local desechable
`card_correction_test`, indicada en `INSTALLMENT_TEST_DATABASE_URL` y con las migraciones
aplicadas. El [trabajo de integración](development.md#verificaciones) ejecuta el seed demo y verifica ambos escenarios con
`VERIFY_CARD_DEMO_SEED=1`.


### Cuotas proyectadas

`crear_plan_cuotas` acepta `kind: "card", projected: true` sin compra origen, sin cuotas pagadas y con primer cierre actual o futuro. Reserva el cronograma en comprometido; no registra gastos ni cambia caja/cupo. Si reemplaza una recurrente, indica su ID y fecha exacta de ocurrencia: solo esa reserva se sustituye, no las demás. Antes de confirmar la compra no se pueden saldar cuotas. Cuando el cargo real esté disponible, `confirmar_plan_proyectado` lo vincula de forma atómica; si es una recurrente, primero vincula su ocurrencia al cargo. El total y reparto reales se actualizan al confirmar, conservando el movimiento original y sin volver a consumir cupo. La pantalla distingue una proyección de una deuda pendiente.
