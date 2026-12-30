# Gmail en Luca Plan

El administrador configura Google una vez por instalación. Después cada persona elige los buzones que quiere autorizar. No compartas secretos por chat ni conectes correo real a la demo de un PR.

## Producción y desarrollo

Google pide [proyectos separados para pruebas y producción](https://developers.google.com/identity/protocols/oauth2/production-readiness/policy-compliance). Repite la configuración en cada proyecto con su propio cliente web y su propio tema. En desarrollo usa un buzón de prueba.

| Configuración | Producción | Desarrollo en Railway |
| --- | --- | --- |
| URI autorizada del cliente web (`GMAIL_REDIRECT_URI`) | `https://lucaplan.cl/api/email-connection/callback` | `https://lucaplan-development.up.railway.app/api/email-connection/callback` |
| Destino y audiencia de Pub/Sub (`GMAIL_WEBHOOK_URL`) | `https://lucaplan.cl/api/email-connection/webhook/gmail` | `https://lucaplan-development.up.railway.app/api/email-connection/webhook/gmail` |

La lista `WHITELIST_REGISTER` permite crear una cuenta de Luca Plan. El permiso de lectura de Gmail se concede por separado en Google. El código de acceso a Luca Plan se envía mediante Resend.

## Conectar el primer buzón

1. Inicia sesión en [Google Cloud](https://console.cloud.google.com/projectselector2/home/dashboard) y selecciona o crea el proyecto de Luca Plan. En ese proyecto habilita la [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com).
2. En [Google Auth Platform](https://console.cloud.google.com/auth/overview) configura el nombre, soporte, público y contacto. Para una cuenta Gmail personal elige público externo. En pruebas, agrega cada dirección en [Público](https://console.cloud.google.com/auth/audience).
3. En [Acceso a los datos](https://console.cloud.google.com/auth/scopes) selecciona solo `https://www.googleapis.com/auth/gmail.readonly`. Permite leer el buzón completo. Luca Plan usa [el perfil de Gmail](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile) para conocer la dirección y comprueba el remitente antes de descargar el cuerpo. No puede modificar ni enviar mensajes.
4. En [Clientes](https://console.cloud.google.com/auth/clients) crea un cliente OAuth de tipo **Aplicación web**. Registra la URI exacta que muestra **Ajustes → Integraciones → Gmail**. Para lucaplan.cl es `https://lucaplan.cl/api/email-connection/callback`. Para desarrollo usa el origen y puerto local reales, por ejemplo `http://localhost:3005/api/email-connection/callback`. El valor predeterminado sale de `BETTER_AUTH_URL`. Puedes sobrescribirlo con `GMAIL_REDIRECT_URI`.
5. Guarda el ID y el secreto allí como ADMIN o en las variables privadas `GMAIL_CLIENT_ID` y `GMAIL_CLIENT_SECRET`. Mantén la llave de cifrado de la instalación. En **Inicio → Conectar banco** elige Gmail, autoriza la dirección correcta en Google y revisa los instrumentos. Prueba **Sincronizar**.

Con público externo en [modo de prueba](https://developers.google.com/identity/protocols/oauth2#expiration), la autorización para renovar el acceso dura siete días. Para una integración estable configura el estado de publicación apropiado. El [permiso de lectura es restringido](https://developers.google.com/workspace/gmail/api/auth/scopes). Antes de ofrecerlo al público revisa la verificación de Google, la política de datos y la evaluación de seguridad que corresponda por procesar esos datos en un servidor.

Google limita la lectura a [6.000 unidades por minuto por usuario](https://developers.google.com/workspace/gmail/api/reference/quota), unos 75 avisos. Al conectar un banco se leen tres meses, por lo que un buzón con muchos avisos puede tardar varios minutos en la revisión. La confirmación de saldos reutiliza esa lectura durante 30 minutos.

## Activar avisos automáticos

Es opcional. Sin tema configurado funcionan el alta y la sincronización manual. Para recibir avisos necesitas HTTPS público y [Cloud Pub/Sub](https://console.cloud.google.com/apis/library/pubsub.googleapis.com) en **el mismo proyecto** del cliente OAuth. Revisa facturación y cuotas del proyecto antes de activarlo.

1. En [Temas](https://console.cloud.google.com/cloudpubsub/topic/list) crea `lucaplan-gmail` sin suscripción predeterminada. Otorga **Publicador de Pub/Sub** solo en ese tema a `gmail-api-push@system.gserviceaccount.com`. Limita quién más puede publicar.
2. Crea una [cuenta de servicio](https://console.cloud.google.com/iam-admin/serviceaccounts) dedicada llamada `lucaplan-push`, sin claves descargables ni roles de proyecto. Según la [guía de autenticación push](https://docs.cloud.google.com/pubsub/docs/authenticate-push-subscriptions), quien crea la suscripción necesita poder actuar como esa cuenta. El agente de Pub/Sub `service-NUMERO_PROYECTO@gcp-sa-pubsub.iam.gserviceaccount.com` necesita poder emitir tokens OIDC para ella. Si falta el permiso, concede **Creador de tokens de cuenta de servicio** al agente sobre esa cuenta.
3. Crea la [suscripción](https://console.cloud.google.com/cloudpubsub/subscription/list) `lucaplan-gmail-push` para el tema. Elige entrega **Push**, conserva la envoltura del mensaje y habilita autenticación con la cuenta dedicada. Pon la misma URL HTTPS exacta como endpoint y audiencia. Configura un plazo de confirmación que permita procesar la sincronización, por ejemplo 120 segundos.
4. Configura las cuatro variables de servidor. Sustituye PROYECTO por el ID del proyecto y el dominio por el de tu instalación.

```dotenv
GMAIL_PUBSUB_TOPIC=projects/PROYECTO/topics/lucaplan-gmail
GMAIL_PUBSUB_SUBSCRIPTION=projects/PROYECTO/subscriptions/lucaplan-gmail-push
GMAIL_PUSH_SERVICE_ACCOUNT=lucaplan-push@PROYECTO.iam.gserviceaccount.com
GMAIL_WEBHOOK_URL=https://lucaplan.cl/api/email-connection/webhook/gmail
```

5. Reinicia el servicio y pulsa **Sincronizar**. Conserva la tarea de renovación cada 12 horas, `POST /api/email-connection/renew` con `Authorization: Bearer <OUTLOOK_RENEW_SECRET>`. Atiende ambos proveedores. Gmail requiere [renovar el seguimiento](https://developers.google.com/workspace/gmail/api/guides/push) al menos cada siete días. Verifica que la suscripción está activa y que un aviso real nuevo se registra una sola vez sin pulsar el botón.

La entrega autenticada despierta la lectura de historial desde el último cursor guardado. El webhook responde 204 al terminar y 503 si hay que reintentar. Un 401 indica credenciales de entrega inválidas y un 403, una suscripción inesperada. Si se pierde un aviso, **Sincronizar** relee el período reciente. Si Google revoca el permiso, reconecta el mismo correo. Los cuerpos se procesan en memoria y se descartan.

## Si faltan avisos de un banco

En **Cuentas → Conectar banco → Revisar configuración → Avisos**, elige el buzón vinculado y el mes desde el que faltan movimientos. Se incluyen los mensajes archivados. No hace falta quitar la cuenta ni reiniciar la bienvenida. Si el permiso de Gmail dejó de estar vigente, reconecta el mismo buzón antes de buscar.

El primer ciclo de sincronización o renovación actualiza el seguimiento anterior de Recibidos. Si Google entrega el cuerpo por partes y una parte falta, se lee la alternativa disponible. Cuando no se puede recuperar ninguna versión de un cuerpo separado, se conserva el cursor para reintentar. Los adjuntos del usuario quedan fuera. El [contrato de lectura](bank-email-contract.md) detalla qué se incluye en cada búsqueda y qué se deja pendiente.

## Cambiar dónde llegan los avisos

Actualiza primero el destinatario en tu banco. En **Inicio → Conectar banco → Cambiar correo** elige otro buzón activo o autoriza uno nuevo y confirma el traslado. La cuenta y las tarjetas asociadas mantienen el historial, los saldos y los pagos internos. El buzón anterior queda disponible para los demás bancos. **Desconectar** es una acción diferente. Deja de leer el correo y oculta las cuentas, sin borrar movimientos; al conectar de nuevo la misma cuenta vuelve su historia.

Dos cuentas distintas del mismo banco pueden usar correos distintos. Si un aviso aparece en otro buzón autorizado, se sugiere revisar el destinatario sin importar desde allí hasta que confirmes. Una terminación ambigua requiere comprobar el número completo. Luca Plan no puede detectar avisos de buzones sin autorización. Durante el cambio revisa los avisos omitidos y concilia con tu cartola si las dos copias del banco no se pueden distinguir de compras repetidas.
