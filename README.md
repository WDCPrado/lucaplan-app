<div align="center">

# Luca Plan

**Este mes sí tiene un plan.**

Finanzas personales, un mes a la vez. Conecta tu correo, deja que la IA categorice tus
gastos y cuadra tu presupuesto mensual, sin entregarle tus claves bancarias a nadie.

[![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61dafb?logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![Prisma](https://img.shields.io/badge/Prisma-7-2d3748?logo=prisma)](https://www.prisma.io)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-4169e1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

</div>

---

![Luca Plan · ¿Cuánto te queda para gastar?](public/og-lucaplan.png)

## Qué es

Luca Plan es una app **open source** de planificación financiera personal, pensada para Chile.
Reúne tus cuentas, tarjetas y movimientos, los categoriza con IA y arma un plan mensual:
cuánto entra, cuánto reservaste y cuánto te queda para gastar.

**Cada período tiene su plan.** Puedes organizarte por mes calendario o por ciclo de tarjeta.
Cada modo conserva sus topes y descuenta del nuevo reparto el déficit del período anterior.

**Se conecta a tu correo, no a tu banco.** Tu banco ya te avisa cada compra por email. Luca Plan
filtra por remitente con un permiso de lectura revocable y convierte cada aviso en un movimiento
categorizado. Nunca conoce tus claves bancarias ni puede mover tu plata.

## Cómo funciona

![Plan del mes: movimientos, presupuestos y tarjetas](docs/images/app-components.png)

Así llega la plata al plan:

```
aviso del banco → Outlook o Gmail → adaptador del banco → movimiento → IA categoriza → plan del mes
```

1. **El banco avisa.** Cada compra o transferencia llega por correo a tu buzón de Outlook o Gmail.
2. **Luca Plan se entera.** Microsoft Graph o Google Pub/Sub le avisan por webhook (si tu servidor tiene HTTPS
   público) o traes lo nuevo con el botón **Sincronizar**. El acceso es de solo lectura.
3. **Cada buzón empieza con reglas.** En **Cuentas → Conectar banco → Lectura de avisos** se
   puede activar Luna por separado o junto con las reglas. Los desacuerdos quedan por revisar.
   Del correo salen **gastos** y ajustes internos de tarjeta, línea o cuentas propias.
   Un aviso de abono puede venir del banco del pagador. Se verifica el banco y número de la
   cuenta que recibe y se deja el aviso para revisar, sin agregar un ingreso.
   En **Cuentas → Conectar banco → Traspasos propios** puedes confirmar tus destinos y revisar gastos anteriores.
   El comprobante saliente basta para reconocer el traspaso por banco y número de cuenta.
   En **Ingresos** declaras lo que esperas recibir. Los abonos se registran al conciliar la cartola; un reembolso recibido también se puede registrar
   y vincular desde el MCP, sin fijar los saldos.
4. **Se crea el movimiento.** Se guarda el movimiento y su referencia para evitar duplicados. El cuerpo del correo se
   procesa en memoria y se descarta.
5. **La IA lo categoriza.** Lo que una recurrente o una cuota de préstamo ya reclama queda
   categorizado sin IA. El resto lo clasifica OpenAI con la descripción de tus categorías y tus correcciones
   anteriores.
6. **El gasto entra al plan.** Reduce lo disponible incluso si aún no tiene categoría o tope.
   Los pagos internos solo ajustan saldos y cupos.

### Bancos y buzones

![Conexión de correo y bancos disponibles](docs/images/email-connection.png)

| Banco | Estado |
| --- | --- |
| Banco de Chile, Banco BICE, MACHBANK (solo débito) | Disponible, vía **Outlook o Gmail** |
| Santander, BCI, Banco Estado, Itaú, Banco Falabella, Scotiabank | Próximamente |

Un mismo buzón puede alimentar varios bancos. Los pendientes están en
[`lib/coming-soon-banks.ts`](lib/coming-soon-banks.ts); qué debe aportar un banco nuevo, en
[docs/bank-email-contract.md](docs/bank-email-contract.md).

- **Permiso mínimo.** OAuth 2.0 con PKCE y `Mail.Read` o `gmail.readonly`. Luca Plan no puede enviar, mover ni borrar
  correos.
- **Emisores.** El correo queda asociado a sus bancos vinculados. Puedes autorizar por separado
  transferencias de otros emisores conocidos y buscar las anteriores. El listado y el permiso
  se muestran por buzón en **Lectura de avisos**.
- **Recuperación.** Desde **Conectar banco → Revisar configuración** revisa tus cuentas, ajusta
  las categorías existentes y recupera gastos o pagos que falten. Incluye Gmail archivado y
  mensajes movidos en Outlook. Conserva los movimientos registrados y sus conciliaciones.
- **Cuentas detectadas solas.** Al conectar, propone tus cuentas y tarjetas desde los propios
  avisos. La carga inicial trae los **últimos 3 meses** (si el banco casi no se usa, retrocede
  hasta 6 para encontrar algo) y la IA los categoriza.
- **Desconexión.** Se dejan de leer los avisos del banco elegido y se ocultan sus cuentas; los
  movimientos se conservan. El token de renovación, cifrado con AES-256-GCM, se elimina al
  desconectar el buzón o su último banco.
- **Borrado de datos.** En Perfil cada persona puede pedir el borrado de su cuenta y de todos sus
  datos. Se ejecuta a los 30 días y hasta entonces puede cancelarlo.

La app no tiene alta manual de movimientos en pantalla. Lo que el correo no avisa (saldos, cupos,
cargos sin aviso) se corrige desde el [asistente MCP](#asistente-mcp).

## Las piezas

Cada pieza, en corto y con su documentación.

- **Onboarding.** Una cuenta nueva cuenta su día a día y OpenAI propone categorías sobre un set
  predefinido; después conecta el banco por Outlook o Gmail (se puede omitir), importa los últimos 3 meses
  y define sus ingresos. Ver [Onboarding](#onboarding-con-ia).
- **Plan del mes.** Límite global y por categoría, con lo que queda por gastar. Funciona en **modo
  débito** (mes calendario) o **modo crédito** (ciclo de la tarjeta), cada uno con su plan. Lo
  disponible considera el margen y los topes restantes. El tope global puede seguir al ingreso
  o fijarse a mano. Ver [reglas del plan](docs/product.md#capabilities-and-constraints).
- **Cuentas y tarjetas.** Corrientes, de ahorro, tarjetas de crédito, líneas de crédito,
  billeteras e inversiones. Las tarjetas llevan cupo nacional (CLP) y cupo internacional (USD) por
  separado y las monedas nunca se mezclan; el dólar referencial sale de
  [findic.cl](https://findic.cl) o, si no responde, de [mindicador.cl](https://mindicador.cl). El sobregiro y los cupos son deuda, no caja. Los saldos
  se proyectan desde el último que confirmaste.
- **Recurrentes.** Pagos mensuales, quincenales o anuales. Lo que aún no se cobra cuenta como
  comprometido, y cuando el cargo llega por correo se concilia en vez de contarse dos veces.
  Pantalla **Recurrentes**.
- **Cuotas.** Planes de compras con tarjeta o de préstamos: ves la cuota del mes y cuánto falta.
  Viven dentro de Recurrentes (`/recurring#cuotas`).
- **Reembolsos.** Vincular un abono a una compra descuenta lo devuelto del gasto en el período
  de la compra y conserva el tope de la categoría. Ver [docs/reimbursement-budgets.md](docs/reimbursement-budgets.md).
- **Fondos de terceros.** Plata ajena que guardas en tu cuenta: ves el saldo del banco, lo que debes devolver y tu caja
  propia. Ver [docs/third-party-funds.md](docs/third-party-funds.md).
- **Categorización con IA.** Entiende la glosa cruda (`Pago:payu *uber eats` es Comida), usa la
  descripción de cada categoría y aprende de tus recategorizaciones: ofrece aplicarlas a los
  movimientos parecidos. Sin clave de OpenAI puedes categorizar a mano.
- **Notificaciones push.** Web Push estándar en Android, Windows e iOS 16.4+ (con la app en la
  pantalla de inicio), sin servicios de terceros. Avisan de movimientos nuevos, umbrales de
  presupuesto que tú defines y pagos por vencer. Ver [docs/push-notifications.md](docs/push-notifications.md).
- **Asistente MCP.** Ver [Asistente MCP](#asistente-mcp).
- **Integraciones.** Las claves de OpenAI, Outlook, Gmail y Resend se cargan desde la app. Ver
  [Integraciones](#integraciones-desde-la-app).
- **/setup.** El asistente de la primera instalación. Ver [Instalación nueva](#instalación-nueva-setup).

## Primer uso

Hay dos caminos, según si la base tiene cuentas o no.

### Instalación nueva: `/setup`

Con la base **vacía**, `/` y `/login` redirigen a `/setup`. Solo existe mientras no haya ninguna
cuenta; en cuanto se crea la primera, `/setup` deja de existir.

![Asistente de instalación en /setup, paso de OpenAI](docs/images/setup.png)

1. Al arrancar, el servidor imprime en su consola un código de instalación de 12 caracteres:
   `[setup] Código de instalación: ABCD-EFGH-JKLM`. Solo lo ve quien opera el servidor.
2. Ingresas el código en `/setup` (máximo 5 intentos por hora por IP).
3. Cargas las claves de **Resend**, **OpenAI** y **Outlook**. OpenAI y Outlook son opcionales; en
   local Resend también, pero fuera de local es obligatorio porque sin él no llega el código de
   acceso.
4. Creas la primera cuenta con el login de siempre (código por correo). **Queda como ADMIN.**
5. Sigue el [onboarding](#onboarding-con-ia).

### Registro de más personas

Para permitir el registro de personas concretas, configura estas variables en el servidor y vuelve a desplegar el servicio.

```dotenv
SIGNUP_OPEN=false
WHITELIST_REGISTER=ana@example.com,luis@example.org
```

Cada persona entra por `/login` y crea su cuenta al verificar el código. Una lista vacía mantiene cerrado el registro. Quitar un correo no suspende una cuenta existente. También puedes crear una cuenta a mano con `pnpm create:account --db-prod "postgresql://..." --email persona@example.com`.

`SIGNUP_OPEN=true` abre el registro a todos, incluso si hay lista. En local (`NODE_ENV=development` sin `RAILWAY_ENVIRONMENT_NAME`) siempre está abierto.

Se entra con un **código de 6 dígitos por correo** (Resend). En local, sin `RESEND_API_KEY`, el
código sale en la consola del servidor. Detalle en [docs/login-code.md](docs/login-code.md).

### Onboarding con IA

![Onboarding: el set de categorías de partida, que la IA ajusta a tu día a día](docs/images/ai-categorization.png)

Toda cuenta nueva pasa por un onboarding corto:

1. **Cuentas tu día a día** y OpenAI propone categorías a partir de un set predefinido, explicando
   qué agregó o cambió. Sin clave de OpenAI te quedas con el set predefinido.
2. **Conectas tu banco por Gmail u Outlook**. Puedes omitir este paso.
3. Se **importan y categorizan los últimos 3 meses** de avisos del banco.
4. Revisas lo importado y defines tus ingresos.

## Integraciones desde la app

Las claves de OpenAI, Outlook, Gmail y Resend se pueden cargar en **Ajustes → Integraciones**, sin
reiniciar el servidor. Solo las ve y las cambia un **ADMIN**.

![Ajustes → Integraciones, solo para ADMIN](docs/images/integraciones.png)

| Proveedor | Claves |
| --- | --- |
| OpenAI | `OPENAI_API_KEY`, `OPENAI_MODEL` |
| Gmail | `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` |
| Outlook | `OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET`, `OUTLOOK_TENANT` |
| Resend | `RESEND_API_KEY`, `RESEND_FROM` |

- **El entorno manda.** Si la variable de entorno existe y no está vacía, se usa esa y en Ajustes
  queda bloqueada.
- **Secretos cifrados.** Se guardan cifrados en la base y solo se muestran sus últimos 4 caracteres.
- **Fuera de local hace falta `BANCOCHILE_ENC_KEY`** (32 caracteres o más) para guardar secretos.
  Respáldala: si cambia, las claves guardadas dejan de descifrarse y hay que cargarlas de nuevo.
- Cada proveedor trae su **guía paso a paso** dentro de la app.
- Una instalación que ya tenía cuentas antes de esta función no tiene ADMIN: ver
  [cómo hacerse ADMIN](docs/self-hosting.md#hacerse-admin).

## Asistente MCP

Un asistente (Claude, ChatGPT, Claude Code) puede consultar y cuadrar tus datos: movimientos,
presupuesto, saldos y la conciliación con la cartola. La identidad se resuelve en el servidor con
OAuth; el modelo no elige el usuario. Alcance y catálogo de herramientas en
[docs/plugin-luca-plan.md](docs/plugin-luca-plan.md).

El conector **no se publica en ninguna tienda**: se agrega por URL, `https://<tu-dominio>/api/mcp`,
e inicias sesión en Luca Plan para aceptar los permisos.

- **Claude (web y Desktop):** Ajustes → Conectores → conector personalizado.
- **ChatGPT:** modo desarrollador → servidor MCP personalizado.
- **Claude Code:** `claude mcp add --transport http luca-plan https://<tu-dominio>/api/mcp`.

Claude y ChatGPT web exigen una URL **HTTPS pública**: `localhost` no les sirve. Para probar contra
tu entorno local usa Claude Code. Las conexiones se revisan y revocan en `/plugin`.

## Puesta en marcha (desarrollo)

**Requisitos:** Node.js 24 (el de CI y Docker), pnpm 10 y Docker (opcional, para PostgreSQL).

```bash
git clone --branch development https://github.com/WDCPrado/lucaplan-app.git
cd lucaplan-app
pnpm install
cp .env.example .env
```

### Variables de entorno

Las mínimas para partir:

| Variable | Descripción |
| --- | --- |
| `DATABASE_URL` | Conexión a PostgreSQL, p. ej. `postgresql://lucaplan:lucaplan@localhost:5432/lucaplan?schema=public`. |
| `BETTER_AUTH_SECRET` | Secreto de sesión. Genéralo con `npx @better-auth/cli secret`. |
| `BETTER_AUTH_URL` | Origen público de la app. En desarrollo, `http://localhost:3005` (el puerto de `pnpm dev`). Se usa para el callback de correo y para el recurso MCP. |

Opcionales (las de OpenAI, Outlook, Gmail y Resend también se cargan desde [Ajustes](#integraciones-desde-la-app)):

| Variable | Para qué |
| --- | --- |
| `SIGNUP_OPEN` | `true` abre el registro a todos. |
| `WHITELIST_REGISTER` | Correos autorizados para registrarse cuando el registro público está cerrado, separados por comas. |
| `RESEND_API_KEY`, `RESEND_FROM` | Envío del código de acceso. En producción se requiere la clave. El [remitente](docs/login-code.md#envío-con-resend) es opcional. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Categorización con IA (modelo por defecto: `gpt-4o-mini`). |
| `OUTLOOK_CLIENT_ID`, `OUTLOOK_CLIENT_SECRET`, `OUTLOOK_TENANT` | Conexión de correo. El tenant por defecto es `consumers`. |
| `OUTLOOK_REDIRECT_URI` | Solo si el callback no es `<BETTER_AUTH_URL>/api/email-connection/callback`. |
| `OUTLOOK_WEBHOOK_URL`, `OUTLOOK_RENEW_SECRET` | Avisos automáticos de correos nuevos. Requieren HTTPS público. |
| `BANCOCHILE_ENC_KEY` | Llave de cifrado de secretos. En local se autogenera en `.bancochile-key`; en producción, 32+ caracteres y respaldada. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Notificaciones push. Genera el par con `pnpm exec web-push generate-vapid-keys`. |
| `TRUST_PROXY` | `true` detrás de un proxy propio que pisa `X-Forwarded-For`: `/setup` cuenta los intentos por IP. En Railway no hace falta. |
| `CRON_SECRET` | Bearer de las [tareas programadas](#tareas-programadas) bajo `/api/cron/`. Sin él se rechazan las llamadas. |

### Base de datos

**Con Docker** (levanta `postgres:17-alpine` en un contenedor `lucaplan-postgres`, migra y siembra
la cuenta demo):

```bash
pnpm setup:db
```

> `setup:db` es **destructivo** (`prisma migrate reset`). Borra todo el contenido de la base.
> Úsalo solo con una base local desechable (`localhost` o `127.0.0.1`). Para aplicar las migraciones
> pendientes sin reiniciar la base usa `pnpm setup:prisma`.

**Con tu propio PostgreSQL:** crea una base vacía, apunta `DATABASE_URL` a ella y corre
`pnpm setup:prisma`. Como queda sin cuentas, la app te lleva a [`/setup`](#instalación-nueva-setup).

### Arranca

```bash
pnpm dev
```

Abre la app en **http://localhost:3005** (`pnpm dev` aplica las migraciones y corre en ese puerto).

- Si sembraste con `setup:db`, usa el [acceso demo sin correo](docs/development.md#entrar-en-local-y-en-el-entorno-de-pr).
- Si la base está vacía: sigue [`/setup`](#instalación-nueva-setup); el código de instalación
  aparece en la terminal de `pnpm dev`.

## Conectar Gmail

Habilita la [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com), crea un cliente OAuth web con el callback de la app y configura **Ajustes → Integraciones → Gmail**. La [guía paso a paso](docs/email-connection-gmail.md) incluye el permiso restringido de lectura, los usuarios de prueba y la suscripción autenticada de Pub/Sub.

Cada conexión bancaria recibe avisos de un solo correo. Puedes tener cuentas distintas del mismo banco en varios buzones. Para conservar los movimientos al cambiar de dirección usa **Cambiar correo** y confirma el destino.

## Conectar Outlook

Para que Luca Plan lea los avisos de tu banco necesitas una app en **Microsoft Entra** (gratis).
Activa antes en tu banco las notificaciones por correo y apúntalas al buzón de Outlook que vas a
conectar.

1. En [entra.microsoft.com](https://entra.microsoft.com), ve a **App registrations → New
   registration**.
2. **Supported account types:** *Personal Microsoft accounts only*. Por eso `OUTLOOK_TENANT` es
   `consumers`, el valor por defecto.
3. **Redirect URI:** plataforma **Web** y `<origen>/api/email-connection/callback`, donde
   `<origen>` es tu `BETTER_AUTH_URL` (en desarrollo, `http://localhost:3005`).
4. En **Overview**, copia el **Application (client) ID**: es `OUTLOOK_CLIENT_ID`.
5. En **Certificates & secrets**, crea un **Client secret** y copia el **Value** al tiro (se muestra
   una sola vez): es `OUTLOOK_CLIENT_SECRET`.
6. En **API permissions → Microsoft Graph → Delegated permissions**, marca solo **`Mail.Read`**.
   No agregues `Mail.ReadWrite` ni `Mail.Send`.
7. Carga las tres claves en **Ajustes → Integraciones** (o en el `.env`) y conecta tu banco desde la
   app: autoriza en Microsoft, confirma las cuentas que detecta y registra tus saldos iniciales.

Conectar el buzón y la primera importación funcionan con `localhost`.

**Avisos automáticos.** Para que los correos nuevos entren solos, Microsoft exige una URL HTTPS
pública. Define `OUTLOOK_WEBHOOK_URL=https://<tu-dominio>/api/email-connection/webhook` y
`OUTLOOK_RENEW_SECRET` (un secreto aleatorio), y [renueva las suscripciones cada 12
horas](#tareas-programadas). Sin `OUTLOOK_WEBHOOK_URL` (p. ej. en local) los correos nuevos se
traen a mano con el botón **Sincronizar** o con `pnpm sync:email`. Detalle y recuperación de
fallos en [docs/email-connection-outlook.md](docs/email-connection-outlook.md).

## Deploy

Luca Plan corre en cualquier host que ejecute Node o un contenedor. Esto es lo que necesita:

- **La app:** Node 24, o la imagen del [`Dockerfile`](Dockerfile) del repo (expone el puerto `3005`
  y revisa `/login` como healthcheck).
- **PostgreSQL** (17 o superior) y su `DATABASE_URL`.
- **Variables mínimas:** `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (el origen público
  con `https://`) y `BANCOCHILE_ENC_KEY` (32+ caracteres, respaldada: sin ella la llave de cifrado se
  pierde en cada deploy y, si cambia, no se pueden leer los secretos ya guardados). Para que llegue el código de acceso,
  Resend (en el entorno o desde [`/setup`](#instalación-nueva-setup)). No dejes
  `NODE_ENV=development`: activaría el código fijo de la cuenta demo.
- **HTTPS público**, necesario para el webhook de Outlook o Gmail y para que Claude y ChatGPT web alcancen
  el MCP. Detrás de un proxy, `/setup` limita los intentos por IP usando la que agrega el proxy.

**Con la imagen:**

```bash
docker build -t lucaplan .
docker run -d -p 3005:3005 --env-file .env lucaplan
```

La `DATABASE_URL` tiene que ser alcanzable desde el contenedor: `localhost` apunta al propio
contenedor, no a tu máquina.

Al arrancar, la imagen aplica las migraciones pendientes (`prisma migrate deploy`), ejecuta
[el seed](docs/development.md#entornos-de-pr-en-railway-con-datos-falsos) y levanta la app.
Verifica un respaldo antes de aplicar migraciones destructivas.

**Sin Docker:**

```bash
pnpm install --frozen-lockfile
DATABASE_URL="postgresql://..." pnpm build
pnpm exec prisma migrate deploy
pnpm start -p 3005
```

Con la base vacía, el primer arranque imprime el código de instalación en los logs y `/setup`
guía el resto. Nunca uses `setup:db` ni `prisma migrate reset` en una base con datos.

### Tareas programadas

Agenda estas llamadas HTTP con el secreto correspondiente en la cabecera
`Authorization: Bearer <secreto>`.

| Cuándo | Llamada | Para qué |
| --- | --- | --- |
| Una vez al día | `POST /api/cron/notify-due` con `CRON_SECRET` | Avisa los pagos por vencer. |
| Una vez al día, pasada la medianoche de Chile | `POST /api/cron/follow-income` con `CRON_SECRET` | Actualiza el [tope que sigue al ingreso](docs/product.md#capabilities-and-constraints) al empezar un período sin movimientos. |
| Cada hora | `POST /api/cron/delete-accounts` con `CRON_SECRET` | Borra las cuentas cuya solicitud cumplió 30 días. |
| Cada 12 horas | `POST /api/email-connection/renew` con `OUTLOOK_RENEW_SECRET` | Renueva las suscripciones de Outlook y Gmail si usas el webhook. |
| Tras la migración inicial y luego cada mes (`0 8 1 * *` UTC) | `POST /api/cron/sync-holidays` con `CRON_SECRET` | Actualiza los feriados nacionales para estimar el cierre de la tarjeta. |

### Calendario de feriados y cierre de tarjeta

También puedes ejecutar `node scripts/sync-holidays.ts` con acceso a la base. En Railway
usa un cron mensual independiente. Si Boostr falla se conserva el último calendario.
El [cierre estimado](arch/shared/billing-cycle.ts) cuenta siete días de lunes a viernes hacia
atrás desde fin de mes y excluye los feriados registrados. Prevalecen los cierres manuales.
Actualizar el calendario conserva las cuotas pagadas y las fechas de cobro recurrentes.

### Dónde se puede desplegar

Ejemplos; nada del resto de este README supone alguno.

- **Un VPS con Docker:** `docker compose` con la imagen y un Postgres, y un proxy con HTTPS
  (Caddy, nginx o un túnel). Parte del [`docker-compose.yml`](docker-compose.yml) del repo
  (app en `3005`, Postgres en `5433`; crea antes el volumen con `docker volume create
  lucaplan-postgres-data`). Un ejemplo real, con túnel y cron, en [docs/self-hosting.md](docs/self-hosting.md).
- **Railway:** servicio desde el Dockerfile, Postgres de Railway y tareas programadas separadas
  que llamen a los endpoints ([ejemplo](docs/push-notifications.md#agendarlo-en-railway)).
  La [cuenta demo](docs/development.md#entornos-de-pr-en-railway-con-datos-falsos) se siembra en
  los PR y se puede habilitar en `development`.
- **Coolify:** aplicación con el build pack Dockerfile (puerto `3005`), Postgres nativo y
  *Scheduled Tasks* para los comandos programados. Guía en [docs/coolify.md](docs/coolify.md).
- **Fly.io, Render y similares:** el repo no trae guía ni prueba para ellos. Sirve cualquiera que
  ejecute el Dockerfile con un Postgres administrado, el puerto `3005` y un job programado.

## Stack

| Capa | Tecnología |
| --- | --- |
| Framework | [Next.js 16](https://nextjs.org) (App Router) y [React 19](https://react.dev) |
| UI | [Tailwind CSS v4](https://tailwindcss.com), [shadcn/ui](https://ui.shadcn.com) sobre Radix, `lucide-react`, `next-themes` |
| Base de datos | PostgreSQL y [Prisma 7](https://www.prisma.io) |
| Auth | [better-auth](https://better-auth.com): código por correo, roles y OAuth para MCP |
| IA | OpenAI Chat Completions |
| Correo | Microsoft Graph (OAuth 2.0 con PKCE, `Mail.Read`) |
| Tests | `node --test`, sin framework |

## Arquitectura

El backend sigue **clean architecture** en `arch/` (definición en
[arch/clean-architecture.md](arch/clean-architecture.md)):

```
app/              # UI y Route Handlers (app/api/**)
components/       # shadcn/ui (components/ui) y componentes de finanzas
lib/  hooks/      # utilidades, esquemas compartidos y hooks de cliente
arch/
├─ shared/        # código puro, sin negocio
└─ v1/
   ├─ domain/          # entidades, puertos y errores de negocio
   ├─ application/     # casos de uso que orquestan el dominio sin IO directo
   ├─ infrastructure/  # adaptadores de los puertos (Prisma, OpenAI, Microsoft Graph, Resend…)
   └─ presentation/    # composición y adaptadores HTTP
prisma/           # schema y migraciones
scripts/          # base de datos, seeds, sync manual y recordatorios
docs/             # guías
```

Regla de dependencias: `app → application → domain` e `infrastructure → domain`. La IO entra por
ports, así los casos de uso se prueban con `node --test` sin framework ni base de datos.

## Scripts

Los comandos se definen en [package.json](package.json). Para saber cuáles corren
en cada PR consulta [Verificaciones](docs/development.md#verificaciones).

| Comando | Qué hace |
| --- | --- |
| `pnpm dev` | Desarrollo en http://localhost:3005 (migra y genera el cliente Prisma). |
| `pnpm build` / `pnpm start` | Build de producción y servidor. |
| `pnpm lint` / `pnpm typecheck` / `pnpm format` | ESLint, `tsc --noEmit` y Prettier. |
| `pnpm test` | Tests con `node --test` (`arch/`, `lib/`, `scripts/` y `checks/`). Sin base de datos. |
| `pnpm verificar` | Reproduce los dos trabajos de Railway con Docker. |
| `pnpm check:arquitectura` | Revisa dependencias de capas y acceso a datos. |
| `pnpm setup:db` | Postgres en Docker, migraciones y seed demo. **Destructivo**, solo para una base local desechable. |
| `pnpm setup:prisma` | `prisma generate` y `migrate deploy`, sin reiniciar la base. |
| `pnpm migrate:db` | `migrate deploy` contra una base elegida por consola, con confirmación. |
| `pnpm deploy:init` | Migraciones contra una base remota, para el primer deploy. |
| `pnpm seed` | Siembra la cuenta demo en una base local. |
| `pnpm create:account` | Crea una cuenta en la base que le indiques con `--db-prod`. |
| `pnpm sync:email` | Sincroniza el correo a mano. |
| `pnpm notify:due` | Notifica pagos por vencer (recurrentes y cuotas). |
| `pnpm follow:income` | Alinea el tope que sigue al ingreso con el total del plan (la pasada del cron). |

## Mapa documental

Este README es la **fuente canónica** del proyecto: lo leen personas, agentes, OpenSpec y Linear
antes de trabajar. Si dos fuentes se contradicen, manda el código y luego este README; se corrige
la fuente canónica primero y luego lo demás. `AGENTS.md` y `CLAUDE.md` solo apuntan aquí.

| Tema | Dónde |
| --- | --- |
| Producto y reglas de dominio | [docs/product.md](docs/product.md): usuarios, propósito, reglas del plan, principios de diseño y accesibilidad. |
| Arquitectura | [arch/clean-architecture.md](arch/clean-architecture.md): capas y regla de dependencias. |
| Desarrollo y contribución | [docs/development.md](docs/development.md): flujo de trabajo, Next 16, reglas de UI, seeds y entornos de PR. |
| Design system | [docs/design/design-system.md](docs/design/design-system.md): tokens, escala, radios, claro y oscuro. La fuente visual es [app/globals.css](app/globals.css). |
| Acceso por correo | [docs/login-code.md](docs/login-code.md): código de acceso, Resend, registro y biometría. |
| Gmail y Pub/Sub | [docs/email-connection-gmail.md](docs/email-connection-gmail.md) |
| Outlook y Microsoft Graph | [docs/email-connection-outlook.md](docs/email-connection-outlook.md): webhook, renovación y recuperación. El paso a paso está [arriba](#conectar-outlook). |
| Correos bancarios | [docs/bank-email-contract.md](docs/bank-email-contract.md): correos soportados y qué debe aportar un banco nuevo. |
| Asistente MCP | [docs/plugin-luca-plan.md](docs/plugin-luca-plan.md): autorización, catálogo de operaciones y cómo conectarlo. |
| Reembolsos y presupuesto | [docs/reimbursement-budgets.md](docs/reimbursement-budgets.md): cómo un reembolso reduce el gasto sin cambiar el tope de categoría. |
| Fondos de terceros | [docs/third-party-funds.md](docs/third-party-funds.md): plata ajena en custodia, caja propia neta e historial. |
| Notificaciones push | [docs/push-notifications.md](docs/push-notifications.md): Web Push, eventos, umbrales y cron. |
| Despliegue | [Deploy](#deploy) aquí. Ejemplos por plataforma: [docs/coolify.md](docs/coolify.md) y [docs/self-hosting.md](docs/self-hosting.md) (Docker y Cloudflare Tunnel). |
| Specs y cambios | [openspec/README.md](openspec/README.md): capacidades, cambios en curso e historial. Es historia, no contrato, y solo se usa si el mantenedor lo pide. |

## Contribuir

Crea tu rama desde `origin/development` y abre el PR hacia `development`. Consulta
[Desarrollo y contribución](docs/development.md) para las pruebas, la revisión con datos demo
y el [flujo de publicación a `main`](docs/development.md#flujo-de-trabajo).

## Licencia

[MIT](LICENSE): puedes usar, copiar, modificar y distribuir el software, incluso con fines
comerciales, siempre que incluyas el aviso de copyright y la licencia. Se entrega *tal cual*, sin
garantía.

---

<div align="center">

Hecho en Chile 🇨🇱 por [Welliton da Costa Prado](https://www.linkedin.com/in/welliton-da-costa-prado-5050b4251)

Privacidad conforme a la Ley 19.628 y preparada para la Ley 21.719 (Chile).

</div>
