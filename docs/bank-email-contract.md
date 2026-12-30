# Contrato de correo bancario

Qué necesita un banco para funcionar en Luca Plan, y qué cubren hoy Banco de Chile, Banco BICE y
MACHBANK.

El sistema no lee saldos: reconstruye el movimiento desde las **notificaciones por correo**. Un
banco se soporta cuando sus correos permiten extraer, sin adivinar, cuatro cosas: **cuánto**,
**cuándo**, **a qué instrumento** y **qué efecto** tiene. Si falta cualquiera, el correo se omite
— nunca se infiere.

El parser es **fail-closed**: solo remitentes y asuntos de la allowlist producen eventos.
Cualquier otro correo se descarta con un motivo sin contenido sensible.

## Gastos y ajustes internos

**Un correo bancario nunca crea una entrada de dinero.** Vale para Banco de Chile y para cualquier
banco que se integre después. Del correo salen exactamente dos efectos:

- **Gasto** — entra al presupuesto y se categoriza.
- **Ajuste de saldo interno** — mueve saldo o cupo entre bolsillos propios y nada más: fuera de
  ingresos, gastos, presupuesto, categorización y notificaciones push. Incluye pagos de tarjeta,
  pagos de línea de crédito y traspasos entre cuentas propias.

Los avisos de abono admitidos quedan por revisar. Los ingresos esperados se declaran en **Ingresos** y los
abonos reales se incorporan al conciliar la cartola. El [plan de ingresos](plugin-luca-plan.md#ingresos-para-el-ajuste-del-plan)
distingue lo programado, lo recibido y los reembolsos.

El motivo es que el correo no alcanza para decidirlo: un abono de $500.000 puede ser un sueldo, la
devolución de un préstamo entre amigos o plata que alguien te pidió guardar, y el aviso del banco se
ve idéntico en los tres casos —mismo remitente, misma plantilla—. Adivinar infla el presupuesto con
plata que no es para gastar, y sumarlo al saldo lo duplica cuando el mismo dinero ya se declaró como
ingreso.

El [contrato del evento](../arch/v1/application/finance-use-cases/bank-email-map.ts)
solo admite `expense` e `internal_payment`. La importación inicial y la sincronización
usan `isInternalEvent` para identificar los pagos internos. Los avisos de abono
se representan aparte. El escaneo inicial los separa con `abono_ignorado` para
que no alteren el saldo al conectar. En la sincronización y en la recuperación
se muestran como avisos, sin crear una transacción. Los movimientos internos
llevan la etiqueta **Ajuste de saldo** y quedan fuera del total del día.

### Permisos y lectura de avisos

En **Cuentas → Conectar banco → Lectura de avisos**, cada buzón controla qué se lee y cómo se interpreta.

- **Lector.** Comienza solo con reglas. Si se activa Luna, el servidor envía a OpenAI el banco, palabras
  de un vocabulario cerrado y fichas identificadas por etiquetas. Las fichas indican tipo de dato,
  moneda y si pertenece al origen o al destino. El texto completo, los montos, las fechas, las cuentas,
  los comercios y los nombres permanecen locales. El servidor reconstruye la propuesta con datos
  existentes en el aviso. Esta opción es independiente de la categorización habitual de movimientos.
- **Frase de la operación.** El permiso adicional empieza apagado, también para quienes ya usan Luna.
  Conserva el orden de la frase y sus negaciones. Los valores se sustituyen por etiquetas, los términos
  ajenos al vocabulario se ocultan y se omiten los comentarios y el pie. Por ejemplo, «te devolvimos
  [monto e0] por la compra» protege el importe sin confundir la devolución con un cargo. Si no se
  puede preparar un fragmento seguro, solo se usan las fichas. Apagar Luna también retira este permiso.
- **Otros emisores.** La autorización permite reconocer comprobantes que un banco envía por una
  transferencia a otro. El [catálogo](../arch/v1/application/finance-use-cases/transfer-notice.ts)
  admite Banco de Chile, MACHBANK, BICE, BCI, Banco Falabella, Santander y Tapp de Caja Los Andes.
  Verifica dirección de correo y asunto. Agregar un emisor de comprobantes no habilita importar
  sus gastos. Un formato nuevo necesita evidencia de prueba y un alta explícita en el catálogo.

Cada opción se aplica desde su activación. La recuperación o un reintento explícito permiten
usar el lector y los emisores autorizados con mensajes anteriores. Para un buzón vigente siguen
sirviendo los permisos de lectura [Mail.Read](https://learn.microsoft.com/en-us/graph/permissions-reference#mailread)
o [gmail.readonly](https://developers.google.com/workspace/gmail/api/auth/scopes).
Si se revocó el acceso al proveedor, hay que reconectar el correo en **Correos y permisos**.

| Lectores | Qué se hace con un aviso admitido |
| --- | --- |
| Reglas | Se reconoce el formato del banco. No se llama a Luna. |
| Luna | Se usa la propuesta validada. Un fallo del proveedor deja el aviso por revisar. |
| Ambos | Las reglas leen primero y Luna revisa independientemente. Si uno no puede leerlo, se usa el resultado válido del otro. Si discrepan en sus efectos, queda pendiente. |

Se contrasta banco y número completo del destino con las cuentas activas del mismo buzón.
Los últimos cuatro dígitos de una tarjeta no prueban el destino. Para una cuenta MACH puede
usarse su número ya asociado en **Traspasos propios**. Una orden se distingue de un aviso de
abono, aunque el asunto diga «recibida». Ninguno modifica el saldo. Marcar revisado oculta el
aviso, sin conciliar ni cerrar el período. Solo se conserva una huella del identificador del
mensaje, el banco avisador y la fecha de recepción para no repetir lecturas correctas. Los
pendientes guardan el motivo y, si se verificó el destino, también el banco receptor, la
terminación de la cuenta, la fecha, la moneda y el monto. Al retirar el buzón se borran estas
referencias. Las transacciones permanecen.

Cada aviso nuevo conserva si el remitente y el asunto correspondían a una transferencia
recibida. Al desconectar un banco, el permiso de otros emisores solo mantiene visibles por
MCP sus comprobantes de transferencia. En los avisos antiguos se exige evidencia de ese origen
en el emisor, el tipo de aviso o el motivo registrado. Una compra antigua no hereda el permiso.

En **Por revisar**, cada aviso indica qué dato falta o difiere entre lectores cuando hay evidencia.
Cuando faltaban datos o hubo una discrepancia, **Revisar aviso** busca exclusivamente el original por
emisor, instante de recepción y huella. Se aplican las reglas actuales sin usar créditos. Una
diferencia antigua entre lectores no se atribuye a un campo que no quedó registrado. Las copias
contradictorias, duplicados, correcciones guardadas y transferencias ya identificadas conservan su
detalle. Al editar se conserva la versión del aviso y del permiso que se abrió. Una actualización
simultánea exige volver a revisar antes de guardar u ocultar.

Los [asistentes conectados](plugin-luca-plan.md#interpretación-y-gestión-de-avisos) pueden consultar
las evidencias de esos mismos emisores con su propio permiso. El consentimiento para un asistente no
activa Luna ni autoriza el acceso general al correo.

**Reintentar con Luna** requiere que esté activa para ese buzón y que la persona confirme el
uso de créditos para ese aviso. La propuesta no se guarda automáticamente. El permiso se
comprueba durante la búsqueda, justo antes de pedir la lectura y antes de devolver el resultado.
Si no se encuentra el mensaje,
se puede completar a mano con la cartola.

**Guardar corrección** conserva la referencia a la cuenta vinculada elegida, fecha, moneda y
monto solo en ese aviso. La persona puede volver a editarlo. Una corrección no modifica saldos
ni movimientos y queda protegida frente a relecturas, incluso una recuperación ya iniciada.
El motivo original se conserva. Una orden sigue sin confirmar un abono.

### Conteo de lecturas

Cada sincronización o recuperación escribe en los logs del servidor cuántas lecturas hubo, con una
línea por combinación de modo, origen y causa. Por ejemplo:
`{"message":"mailbox_readers","mode":"both","origin":"both","review":true,"cause":"reader_amount","count":2}`.

- `origin` indica quién reconoció el aviso: `rules`, `luna`, `both` o `none`.
- `review` indica si los lectores lo dejaron por revisar.
- `cause` usa los [motivos de revisión](../lib/mailbox-reading-schemas.ts) unidos con `+`. Si el aviso
  se resolvió con un solo lector, indica por qué falló el otro. Sin problemas es `ok`, y un motivo fuera
  de esa lista se escribe como `other`.

No incluye persona, buzón, banco, monto, cuenta ni texto. Cuenta lecturas, no avisos: un pendiente
que se vuelve a leer o una sincronización que se repite suman otra vez, y una que se interrumpe durante
la lectura no suma. No relee avisos para completar el conteo. **Reintentar con Luna** no suma. Tampoco
los descartes previos a los lectores, como una copia o un descuento.

Solo los miembros del proyecto en Railway pueden consultarlo, durante la retención de sus logs (hoy 7 días):

```text
logs{service=lucaplan message=mailbox_readers} rollup sum(@count) by @origin, @review, @cause
```

Los rechazos por exceso de solicitudes ya están en los registros HTTP de Railway, por ruta:

```text
http{service=lucaplan http_status=429 (path=/api/auth/* OR path=/api/mcp)} rollup count by path
```

### Recuperación sin reiniciar la cuenta

1. En **Conectar banco → Revisar configuración**, revisa las cuentas vinculadas y crea o edita categorías.
   Este recorrido no repone las categorías iniciales ni cambia el estado de la bienvenida.
2. En **Avisos**, selecciona uno, tres o doce meses, o elige el mes de inicio. Se consulta por mes,
   del más antiguo al más reciente. La búsqueda exclusiva de transferencias de otros emisores está
   en **Lectura de avisos** y se limita a doce meses, sin importar gastos ni pagos.
3. Cada bloque consulta un intervalo con inicio incluido y fin excluido. La recuperación respeta los
   cortes de saldo y añade solo los gastos y pagos faltantes. No reescribe ediciones, no adelanta el
   cursor de correo ni envía alertas de compras antiguas. La misma pestaña permite retomar una consulta
   interrumpida durante 24 horas. Al repetirla se reintentan avisos incompletos, sin cuenta o con
   el lector caído, incluso si se ocultaron. Una nueva revisión conserva la decisión de ocultarlos.
4. El mes de inicio comienza en la primera hora local del día 1 en Santiago. Cada bloque conserva el
   lector y los emisores autorizados al iniciar. Si cambian los permisos, la búsqueda se detiene.
   Si se confirmó el uso de reglas porque Luna estaba caída, la búsqueda no la usa aunque vuelva.

Gmail incluye avisos archivados y recupera el texto cuando el proveedor lo entrega como una
[parte separada](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages.attachments).
Se excluyen papelera, spam, borradores, enviados y chats. La próxima sincronización o renovación
actualiza las [suscripciones](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/watch)
que antes solo notificaban Recibidos. En Outlook la búsqueda histórica recorre también mensajes
movidos de carpeta, fuera de borradores, correo no deseado y papelera.
Cada tanda solicita hasta cuatro mensajes a la vez por buzón, según el
[límite de Outlook](https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits).

### Traspasos propios

En **Cuentas → Conectar banco → Traspasos propios** o en el detalle de una cuenta se registra cada destino una vez. La clave es el banco y el
número completo de la cuenta CLP, normalizado sin separadores ni ceros iniciales. Una cuenta
conectada con número completo ya identifica su destino. En MACH la terminación de la tarjeta
Visa Débito sirve para reconocer las compras, y el número de cuenta se vincula por separado.

- Un comprobante saliente puede aportar el destino. Si corresponde a una sola cuenta propia,
  el débito queda como ajuste interno. Si el destino está conectado, recibe un único abono interno
  con la identidad del comprobante y banco de origen. Los saldos respetan sus cortes
  de conciliación y el saldo informado al conectar. Ese abono deducido del comprobante de
  salida aumenta la caja sin dar por pagada la línea de crédito. El aviso entrante no genera un segundo movimiento.
- El RUT es opcional. Una coincidencia por sí sola solo sugiere el destino. Si el RUT contradice
  al registrado, se conserva el gasto. Dos sugerencias indistinguibles por banco y terminación
  requieren ingresar el número completo. La decisión se toma sin IA.
- Un destino registrado sin conectar queda fuera del gasto en los próximos traspasos.
  Al agregar un banco se pueden revisar cargos anteriores, reclasificarlos u omitirlos.
  Reclasificar conserva el débito y aplica el abono pendiente solo cuando corresponde.
  Si la cartola ya contiene un traspaso del mismo día e importe o una compra posterior pudo
  usar la línea de crédito, se pide conciliar el destino con un corte posterior antes de continuar.
  La búsqueda explícita relee meses con cargos ya importados, respeta la conciliación
  y conserva el cursor del buzón. No importa movimientos nuevos.
- Los datos nuevos del destino guardan banco, terminación y verificadores HMAC por usuario
  para la cuenta y el RUT. El número completo y el RUT del destinatario no se incluyen en
  la descripción ni se devuelven en las sugerencias.

## Catálogo Banco de Chile

Remitentes permitidos (catálogo, clave `bancochile`): `enviodigital@bancochile.cl` (avisos) y
`serviciodetransferencias@bancochile.cl` (comprobantes).

| Asunto | `source` | Efecto | Instrumento | Qué se extrae |
| --- | --- | --- | --- | --- |
| Cargo en cuenta | `cargo_cuenta` | Gasto | Cuenta corriente | Monto CLP y motivo del cargo. Sin cuenta identificada se omite. |
| Compra con tarjeta de crédito | `compra_tarjeta` | Gasto | Tarjeta (últimos 4) | Monto CLP o USD y el comercio. |
| Transferencia a terceros | `transferencia` | Gasto o traspaso propio | Cuenta corriente | Monto CLP, destinatario, destino e ID TEF. |
| Transferencias de fondos a *(comercio)* | `transferencia_fondos` | Gasto | Cuenta corriente | Igual que la anterior; el comercio sale del **asunto**, que es más estable que el cuerpo. |
| Comprobante pago crédito consumo | `pago_credito_consumo` | Gasto | Cuenta corriente (origen) | Monto pagado, fecha y N° de cuota. Es gasto real: el consumo financiado nunca entró a la app, así que la cuota es la única vez que ese dinero aparece. |
| Pago de tarjeta de crédito nacional / internacional | `pago_tarjeta` | Interno (dos patas) | Tarjeta + cuenta de origen | Monto de la deuda (CLP o USD) y monto en caja. Baja el utilizado de la tarjeta y descuenta de la cuenta corriente. Ni gasto ni ingreso. |
| Pago de línea de crédito | `pago_linea` | Interno | Cuenta corriente | Monto CLP; ajusta el sobregiro. |
| Aviso de transferencia de fondos / Notificación de abono | — | Por revisar | Cuenta de destino | El abono se registra al conciliar la cartola. |

**Gasto** entra al presupuesto y se categoriza (con IA si no lo reclama una plantilla recurrente).
**Interno** solo mueve saldos: fuera del presupuesto, fuera de la categorización.

También se puede consultar un aviso de abono desde el plugin.
[Avisos del banco](plugin-luca-plan.md#avisos-del-banco).

### Motivos de omisión

| Motivo | Cuándo |
| --- | --- |
| `remitente_desconocido` | El remitente no está en la allowlist. |
| `asunto_desconocido` | Remitente válido, asunto no catalogado. |
| `sin_monto` | La plantilla no expone el monto en el formato esperado. |
| `sin_instrumento` | No se identifica la cuenta o la tarjeta. |
| `plantilla_desconocida` | Asunto correcto pero el cuerpo no coincide con la plantilla conocida. |
| `abono_ignorado` | El escaneo inicial separa el abono de los gastos. |

Los conteos por motivo se muestran en el escaneo inicial: son el termómetro de cuánto está
quedando fuera.

## Catálogo Banco BICE

Remitente permitido (catálogo, clave `bice`): `reply@info.bice.cl`. Es el único que notifica
movimientos; `beneficiosbice@info.bice.cl`, `newsletter-bicestore@bicestore.cl`,
`experiencia@bancobice.cl` y el resto son marketing o servicio y no entran al catálogo.

Sus plantillas son tablas de **etiqueta | valor** (`Monto`, `Número de cuenta`, `Cupo`, `Medio de
pago`, `Número de operación`), así que el monto sale siempre de su etiqueta: la letra chica de las
promociones va al pie de varias plantillas y trae cifras en pesos que un `$` suelto confundiría con
el movimiento.

| Asunto | `source` | Efecto | Instrumento | Qué se extrae |
| --- | --- | --- | --- | --- |
| Hicimos la transferencia | `transferencia` | Gasto o traspaso propio | Cuenta corriente | Monto CLP, cuenta de origen, nombre, destino y N° de operación. |
| Enviamos tu pago a *(comercio)* | `transferencia_fondos` | Gasto | Cuenta corriente | Igual que la anterior; el comercio sale del **asunto**, que es más estable que el cuerpo. |
| Confirmación del pago de tarjeta de crédito | `pago_tarjeta` | Interno (dos patas) | Tarjeta + cuenta del medio de pago | Nacional e internacional comparten asunto: los distingue la etiqueta `Cupo`. Nacional cobra en pesos; internacional informa la deuda en dólares (`Monto`) y lo cargado en pesos (`Monto pagado`). Sin `Cupo` se omite por `plantilla_desconocida`. |
| Recibiste una transferencia / Aviso de transferencia de fondos | — | Por revisar | Cuenta de destino | El abono se registra al conciliar la cartola. |

La identidad idempotente es el **N° de operación**, que BICE emite alfanumérico
(`EXP0067420260790738557`) o numérico (`239167263`). La fecha viene al pie con el mes abreviado
(`28 Jul 2026, 17:12`); cuando la plantilla no la trae se usa la de recepción.

**Falta:** los cargos en cuenta y las compras con tarjeta (crédito y débito). No aparecieron
ejemplos en una revisión de tres meses del buzón, así que hasta tenerlos se omiten como
`asunto_desconocido` — inventar la plantilla sería peor que no cubrirla.

## Catálogo MACHBANK — solo débito

Remitentes permitidos (catálogo, clave `machbank`): `no-reply@mail.machbank.cl` (transferencias),
`contacto@mail.machbank.cl` (compras y pagos, **también marketing**), `contacto@mail.somosmach.com`
(compras antiguas) y `noreply@somosmach.com` (giros en cajero y abonos). Que uno de ellos mande promociones no debilita nada: cada plantilla
exige asunto de la allowlist **y** confirmación en el cuerpo.

MACHBANK se modela como **una cuenta principal CLP con su tarjeta Visa Débito**. No hay tarjeta de
crédito, cupos, cuotas, pago de tarjeta ni sobregiro: ninguna plantilla los produce, así que el
único bucket que nace de este banco es `cash`.

| Asunto | `source` | Efecto | Instrumento | Qué se extrae |
| --- | --- | --- | --- | --- |
| Realizaste una transferencia a *(destinatario)* | `transferencia` | Gasto o traspaso propio | Cuenta principal | Monto CLP (etiqueta `Monto`), destinatario del **asunto**, destino y `Código de confirmación`. |
| Tu compra con MACHBANK 📲 o Tu compra con MACH 📲 | `cargo_cuenta` | Gasto | Cuenta corriente (últimos 4 de la Visa Débito) | `Comercio`, `Monto CLP`, últimos 4 e `Identificador Visa`. |
| Tu compra con MACH, pagada desde la app | `cargo_cuenta` | Gasto | Cuenta principal | `Total`, `Comercio`, fecha y `Código de transaccion MACH`. No trae tarjeta. |
| Recarga bip!QR con MACHBANK | `cargo_cuenta` | Gasto | Cuenta principal | `Monto`, `Fecha de Recarga` y `Código de transacción MACHBANK`. |
| Realizaste un giro con tarjeta | `cargo_cuenta` | Gasto | Cuenta principal | `Monto` y `Fecha`. El `Código de retiro` no se guarda: la identidad es el `Message-ID`. |
| Le pagaste a *(destinatario)* | `transferencia` | Gasto | Cuenta principal | Monto CLP de la frase `Le pagaste <monto> a <destinatario>` y el destinatario del asunto. Sin fecha ni ID propios: recepción y `Message-ID`. |
| Recibiste una transferencia de *(remitente)* | — | Por revisar | Cuenta de destino | El abono se registra al conciliar la cartola. |

Dos cosas que esta plantilla obliga a hacer bien:

- **El monto sale de su etiqueta.** La compra informa `Monto (moneda original) $ 1 USD` **antes** que
  `Monto CLP $ 943`, y al pie menciona "un cargo de $500 a $1.500 para validar tu tarjeta". Una
  compra en dólares con débito se cobra en pesos: el gasto es el `Monto CLP`, nunca un cargo USD.
- **El aviso de la plata que entra usa la misma maqueta que el saliente.** Lo único que los separa
  es el verbo (`Acabas de hacer` vs `Acabas de recibir`), así que la transferencia saliente exige esa
  frase en el cuerpo además del asunto.

### La cuenta principal, un instrumento sin número

La transferencia, el pago directo y el giro nombran el origen solo como "tu cuenta principal"; la
recarga bip!QR y la compra desde la app, solo como "MACH". Ninguno trae número. El
parser lo refiere tal cual (`primary_checking`) en vez de inventar dígitos, y la resolución contra
los instrumentos confirmados exige que el vínculo tenga **exactamente una** cuenta corriente. Con
cero o varias el movimiento se omite y suma a los omitidos del vínculo: elegir una escribiría el
gasto en la cuenta equivocada.

Como esa referencia no numera nada, tampoco propone candidatos en el escaneo: la cuenta sale de las
compras con débito —que sí traen los últimos 4— o la agrega el usuario al confirmar.

## Qué debe aportar un banco nuevo

1. **Remitentes fijos.** Uno o varios, estables. Sin esto no hay allowlist y no hay fail-closed.
2. **Asuntos reconocibles por tipo de operación**, idealmente exactos o por prefijo. Un asunto
   genérico para todo obliga a clasificar por cuerpo, que es mucho más frágil.
3. **Cobertura de los dos efectos:** gasto y pago interno. Si el banco no notifica los pagos de
   tarjeta, los saldos se desalinean y hay que reconciliar a mano. Los avisos de dinero entrante
   se separan para revisión y nunca generan un ingreso automático.
4. **Monto con moneda inequívoca.** Hoy se soportan CLP (`$ 1.234.567`, puntos de miles) y USD
   (`US$ 12,34`, `USD 1.234,56`). Cuando la plantilla trae varias cifras (interés, utilizado, tipo
   de cambio), el monto **debe** salir de una etiqueta concreta, nunca del primer `$` del texto.
5. **Instrumento identificable:** cuenta por número completo o últimos 4; tarjeta por últimos 4.
   Si la plantilla solo dice "tu cuenta principal", existe la referencia sin número, que se resuelve
   cuando el vínculo tiene una sola cuenta corriente (ver MACHBANK). Lo que no se hace nunca es
   inventar el número ni tomar los últimos 4 de otro dato del correo.
6. **Identidad estable por operación**, para que reprocesar un correo no duplique el movimiento.
   Orden de preferencia: ID de transacción del banco → ID TEF → `Message-ID` → id del proveedor de
   correo. Los tres primeros sobreviven a que el correo se reenvíe o se reindexe; el último no.
7. **Fecha del movimiento en el cuerpo.** Si no viene, se usa la de recepción, que se corre cuando
   el banco notifica con retraso.

Lo que **no** se necesita: API del banco, credenciales, scraping. Solo lectura del correo.

## Cómo se agrega un banco

Los bancos soportados viven en un catálogo (`bank-email-registry.ts`), una entrada por banco:

```ts
{ key: "bancochile", name: "Banco de Chile", senders: [...], parse: (msg) => ParsedEmail }
```

Un banco que solo tiene cuenta con débito lleva `debitOnly: true`: su configuración no ofrece ni acepta
sobregiro o tarjetas de crédito (MACHBANK).

Agregar un banco es agregar su entrada y su archivo de parseo. Los use-cases no se tocan: piden el
parser por clave y enrutan cada correo **por remitente** antes de parsearlo. Ese enrutado es lo que
permite que un mismo buzón alimente varios bancos sin que los correos de uno cuenten como omitidos
del otro.

Los tipos de evento viven en `domain/finance/mailbox-reading.ts` y las utilidades de lectura compartidas en `bank-email-map.ts`. Cada parser importa de ahí y
**nunca** del parser de otro banco: lo propio de cada uno son sus remitentes, sus asuntos y las
regex de sus plantillas.

Variantes de la misma institución (por ejemplo, los avisos de una cuenta empresa) van como
remitentes adicionales de la **misma** clave: el efecto financiero es idéntico. Lo que distingue
"personal" de "empresa" es la etiqueta del vínculo, no el parser.

El catálogo se inyecta como dependencia, así que los tests pueden registrar un banco de prueba sin
esperar a que exista uno real.

## Cómo se conecta: buzón y vínculos

- Un **buzón** es un correo autorizado: un token, un estado delta y una suscripción, sin importar
  cuántos bancos alimente. Su estado de autorización lo comparten todos sus bancos, y una sola
  reconexión los restablece.
- Al conectar un banco se escanean **los últimos 3 meses** desde el día 1
  (`SCAN_LOOKBACK_MONTHS`). Si esa ventana no trae movimientos, se retrocede hasta 6 meses hasta
  el mes de la última notificación con movimientos, saltando los meses cuyos correos no producen
  movimientos (marketing, abonos) y sin descargar cuerpos para ubicarlos. Sin nada en ese plazo,
  la ventana es el mes en curso y los instrumentos los agrega el usuario.
- Un **vínculo** es lo que ese buzón alimenta en un banco concreto: su snapshot, sus instrumentos y
  sus mensajes omitidos. Se agrega sin pasar de nuevo por OAuth.
- Un banco puede venir de varios correos (personal y empresa) y se distinguen por una etiqueta, que
  el usuario elige y es obligatoria desde el segundo. Lo que **no** se puede es repetir un banco
  dentro del mismo correo: el enrutado por remitente no tendría cómo decidir a cuál imputar el
  movimiento.
- La identidad externa de las cuentas importadas incluye el banco
  (`email:<bankKey>:acct:<ref>`): dos bancos pueden tener el mismo número de cuenta o los mismos
  últimos 4.
