# Acceso por código de correo

Luca Plan usa Better Auth `emailOTP`: seis dígitos, diez minutos, tres intentos y un solo uso.
El reenvío genera otro código e invalida el anterior. El formulario espera 60 segundos para
reenviar y el servidor limita las solicitudes aunque no se use la pantalla. Los códigos se
guardan hasheados en `verification`; no hay migración de esquema.

El registro lo controla `SIGNUP_OPEN` (desde WDC-181): con `SIGNUP_OPEN=true` exacto, o siempre
en local (`NODE_ENV=development` sin `RAILWAY_ENVIRONMENT_NAME`), un correo nuevo recibe su
código y la cuenta se crea al verificarlo con las categorías iniciales.
Con el registro público cerrado, `WHITELIST_REGISTER=ana@example.com,luis@example.org` permite
registrarse solo a esas direcciones. La lista es privada del servidor. Se ignoran las mayúsculas,
los espacios alrededor de cada entrada y las entradas vacías. La dirección debe coincidir completa,
incluido cualquier alias con `+`. No se admiten comodines.

Aplica los cambios con un nuevo despliegue. El permiso se comprueba tanto al solicitar como al
canjear el código. Quitar una dirección antes del alta impide usar el código pendiente. Las cuentas
existentes conservan el acceso y la primera cuenta de una instalación sigue requiriendo `/setup`.
Si la lista está vacía o ausente no se permiten altas con el registro cerrado. Un correo nuevo
sin permiso recibe la misma respuesta de envío que uno autorizado, pero no se envía el código
ni se crea una cuenta.
Las cuentas bloqueadas siguen sin poder entrar. Los endpoints de contraseña, alta pública,
recuperación y cambio de contraseña están deshabilitados; `/reset-password` lleva al login.
`NEXT_PUBLIC_LANDING_ONLY=true` muestra el aviso open source y redirige a la portada a quien
intenta abrir una página protegida sin sesión. El acceso por lista no se anuncia en la portada.

## Envío con Resend

Configura **`RESEND_API_KEY` solo en el servidor**. El adapter HTTP envía HTML y texto locales;
no hace falta publicar una plantilla en Resend ni instalar su SDK. El remitente por defecto
es `Luca Plan <no-reply@lucaplan.cl>`, con `RESEND_FROM` opcional para otras instalaciones.
Si la variable está vacía o solo contiene espacios, también se usa ese remitente predeterminado.
El dominio elegido debe estar verificado en la misma cuenta de Resend.

En local (`NODE_ENV=development`, fuera de Railway) sin `RESEND_API_KEY` el código no se envía: se
imprime en la consola del servidor con el correo. En producción sin Resend nunca se imprime y el
envío falla.

El envío corre fuera de la respuesta HTTP para no distinguir cuentas por latencia. Una
respuesta de envío correcta no garantiza entrega: si falla Resend, el servidor registra
`[login-code] No se pudo enviar el correo de acceso.` sin destinatario, código ni cuerpo del
proveedor. El formulario permite reenviar o cambiar el correo. Los códigos erróneos, vencidos
o con intentos agotados devuelven el mismo error público (`400 INVALID_OTP`) para no revelar
si la dirección recibió un código. El límite de tres intentos sigue vigente.

En la instalación con [Docker y Cloudflare Tunnel](self-hosting.md#preparación), comprueba
la configuración de Resend en el archivo de entorno externo del contenedor antes de actualizar
la imagen. No imprimas los valores ni los pases al build o al frontend.

## Biometría

Con sesión, Ajustes agrega una passkey del aparato (huella o cara) y desde el login se entra con
ella sin escribir el correo. Son las rutas de `@better-auth/passkey`, sin rutas propias
(`arch/v1/infrastructure/auth/passkey.ts`): `GET /api/auth/passkey/generate-register-options` y
`POST …/verify-registration` (`{ response, name? }`, exigen sesión), `GET …/generate-authenticate-options`
y `POST …/verify-authentication` (sin sesión), `GET …/list-user-passkeys` y `POST …/delete-passkey`
(`{ id }`, solo las propias). Renombrar (`update-passkey`) está apagado. Sin límite de aparatos y se
puede quitar la última: el código por correo sigue. El nombre (`<aparato> · <navegador>`) tiene
máximo 60 caracteres; el del selector del aparato es siempre el correo.

Entrar solo sirve con una passkey guardada, así que nunca crea cuentas (tampoco con la base vacía
de `/setup`), y una cuenta bloqueada responde 403 `BANNED_USER` como con el código. Registrar
exige una sesión de menos de un día (`freshAge` por defecto de Better Auth): si no, 403
`SESSION_NOT_FRESH` y hay que volver a entrar. Se exige que el aparato verifique a la persona
(huella, cara o PIN). Si falta esa verificación, Better Auth rechaza la firma (400) sin
guardar la passkey ni iniciar sesión. El login pide `userVerification: "required"` al gestor desde el
inicio. Una credencial sincronizada se puede usar en otro dispositivo para el mismo dominio.
En el entorno compartido `development` el registro de llaves está deshabilitado. Para probar
el registro usa el entorno temporal del PR con una llave de prueba.

En pantalla (`app/login/passkey-sign-in.tsx`, `components/finance/passkeys-section.tsx`; textos en
`lib/passkey.ts`) se dice siempre «biometría». En el login, bajo «Enviar código», una línea «o» y
«Entrar con biometría» (borde, huella, 44 px); el correo lleva `autocomplete="username webauthn"`
y, si el navegador lo soporta, el teclado ofrece la passkey. Sin WebAuthn el botón no aparece;
cancelar el diálogo del sistema no muestra nada. Al entrar sigue el mismo destino que el código
(incluido el `url` de OAuth). En Ajustes, la tarjeta «Biometría»: «Agregar este aparato» en la
acción (deshabilitada sin WebAuthn, con la razón al pie), los aparatos con su fecha de alta y
«Quitar» con confirmación.

Una passkey vale solo en el dominio donde se registró. El dominio y el origen aceptado son los de
`BETTER_AUTH_URL` (`http://localhost:<puerto>` en local, que el navegador acepta sin HTTPS); en un
entorno de PR de Railway, los de `https://$RAILWAY_PUBLIC_DOMAIN`, porque detrás del proxy la
dirección del pedido es la interna. Sin ninguna de las dos, los del pedido. Cada entorno (local,
cada PR, producción) tiene las suyas.

## Cuentas existentes y OAuth

Se conservan los usuarios y sus datos financieros, sin renombrar IDs ni sembrar producción.
No se borra ninguna sesión al desplegar. Las sesiones verificadas conservan la duración de
30 días. Por protección de Better Auth, **el primer OTP de una cuenta cuyo correo aún no
estaba verificado elimina su contraseña y revoca sus sesiones previas** antes de crear la
sesión verificada. No se marca `emailVerified` masivamente para eludir esa comprobación.

El cliente mantiene `oauthProviderClient`, envía el query OAuth firmado y navega únicamente
al `url` devuelto por el servidor. Se conservan el consentimiento MCP, los hooks de grants,
la revocación y el contexto por solicitud. Cambiar parámetros firmados rechaza la solicitud.

Las altas administrativas siguen disponibles con `pnpm create:account --db-prod "..." --email
persona@example.com`; crean usuario y categorías sin contraseña. Los seeds crean cuentas
ficticias sin habilitar el endpoint público; ya no existe el ingreso con contraseña demo ni
el atajo `DEV_ANY_PASSWORD`. Nunca ejecutar seeds sobre producción.

## Pruebas aisladas

`pnpm test` prueba el plugin real con memory adapter y correo simulado: expiración, intentos,
reenvío, uso simultáneo, usuario desconocido/bloqueado, sesiones y continuación OAuth firmada.
El adapter Resend se prueba con transporte HTTP falso, sin destinatarios reales ni claves.

Usa una base local desechable para las pruebas. El [acceso demo](development.md#entrar-en-local-y-en-el-entorno-de-pr)
solo funciona en los entornos de prueba habilitados y omite el envío de correo.
En producción fija `NODE_ENV=production` como en [Docker Compose](../docker-compose.yml).

Para probar el correo de verdad en local, un harness externo puede interceptar HTTP de Resend y
mostrarlo en un buzón local. La prueba
real de entrega de Resend requiere autorización del destinatario y configuración del operador;
los tests y el buzón simulado no afirman que el proveedor haya entregado un correo real.
