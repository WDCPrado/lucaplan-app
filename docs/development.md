# Desarrollo y contribución

Guía de trabajo dentro del repo, para personas y agentes. El contexto general (qué es Luca Plan,
stack, puesta en marcha, scripts, deploy) vive en el [README](../README.md); este documento cubre
solo **cómo se trabaja aquí**.

## Flujo de trabajo

1. Abre una rama desde `origin/development`. Para una regla nueva, escribe el escenario como
   nombre del test, confirma por qué falla, implementa el cambio mínimo y vuelve a probarlo.
   En un bug, reproduce primero el fallo. La revisión comprueba que la regla tenga un solo dueño.
2. Abre el PR hacia `development`. La integración requiere las [verificaciones](#verificaciones)
   y la revisión del entorno con datos ficticios. El merge actualiza el entorno de desarrollo.
3. Para publicar, abre el PR desde `development` del mismo repositorio hacia `main` con el
   título exacto `release: vX.Y.Z`. Incluye los cambios desde el último tag, las migraciones,
   las variables y los pasos manuales. Verifica un respaldo antes de una migración destructiva.

[Release](../.github/workflows/release.yml) valida el origen, el título y que haya texto bajo
`## Notas`. Al integrar, publica el tag y el release de GitHub sobre el commit integrado.
Solo el texto de esa sección, hasta el siguiente encabezado de nivel dos, se publica como notas.
Railway despliega `main` por separado.

Con «directo a main» activado por Willy, la rama sale de `origin/main` y su PR va a `main`, sin versión ni notas.
Ese mismo check exige que la rama sea de este repositorio y corre ahí las dos verificaciones y el build de la app.
Después del merge, `main` se trae a `development`.

Por defecto se trabaja desde el pedido y el issue: entender el alcance, implementar, revisar y
verificar. No se crea una propuesta OpenSpec ni se exige aprobarla antes de implementar.
OpenSpec se usa **solo si Willy lo pide expresamente** para ese trabajo; un archivo del repo
o una tarjeta que lo mencione no activa ese flujo por sí solo.

Para un rediseño de UI, se muestran ejemplos visuales y se acuerda la dirección antes de
cambiar la interfaz. Después se construye la versión funcional y se verifica contra el pedido.

La documentación y los cambios históricos de OpenSpec siguen disponibles en
[openspec/README.md](../openspec/README.md) como referencia optativa.

## Next.js 16 — léelo antes de codear

Esta versión tiene breaking changes respecto a lo que conoces (APIs, convenciones,
estructura de archivos). **Antes de escribir código de Next, lee la guía relevante en
`node_modules/next/dist/docs/`** y respeta los avisos de deprecación. No asumas APIs de memoria.

## Arquitectura

Consulta la [arquitectura](../arch/clean-architecture.md) y las
[dependencias permitidas por el check](../checks/arquitectura.ts).
Las rutas de `app/api/` y [la capa de presentación](../arch/v1/presentation/) adaptan las
peticiones y respuestas. Los casos de uso orquestan el dominio. Los adaptadores de infraestructura
implementan sus puertos y se encargan del acceso a Prisma.

Todo el backend (doc + código) vive en `arch/`; no hay carpeta `src/`. Dentro de
`arch/` los imports cross-capa van **relativos con `.ts`** (así los use-cases corren con
`node --test` sin framework; Node no resuelve `@/`). El alias `@/` es para la UI
(`@/components`, `@/lib`, `@/hooks`) y para cuando `app/` importa el backend.

## UI / frontend

- **La UI se construye con shadcn/ui + Radix** (`components.json`, estilo `radix-maia`),
  Tailwind v4, `lucide-react`, `next-themes`. Respeta siempre esos primitivos; no
  introduzcas otra librería de componentes. Los controles usan superficies sólidas.
  La [rueda de fechas](design/liquid-glass.md) conserva su versión de UI SDK. La [guía de marca](design/design-system.md#marca-y-billetera)
  explica cómo regenerar el modelo y los iconos.
- **Componente que no existe → instálalo con el comando**, no lo escribas a mano:
  `pnpm dlx shadcn@latest add <componente>` → cae en `components/ui/`.
- **Siempre shadcn, nunca primitivos del navegador.** Prohibido `window.confirm/alert/prompt` y
  diálogos/notificaciones nativas. Usa los primitivos de shadcn: **AlertDialog** para
  confirmaciones (sobre todo acciones destructivas), **Dialog**/`ResponsiveModal` para contenido en
  modal, toast/sonner para avisos. Cualquier interacción modal, de confirmación o de aviso pasa por
  shadcn; si el componente no está, instálalo con el comando de arriba.
- Consulta el [sistema de diseño](design/design-system.md) y los tokens de
  [app/globals.css](../app/globals.css) antes de cambiar estilos. Usa los tokens en ambos temas.
- **Móvil primero.** Revisa la experiencia en móvil y escritorio, en claro y oscuro.
  Evita el scroll horizontal de página, respeta las áreas seguras y usa controles táctiles de
  al menos 44 px y campos de 16 px o más en móvil para evitar el zoom de iOS.
  Usa `min-h-dvh` para la altura de página y `max-w-*` en los contenedores. Las listas de
  etiquetas se desplazan dentro de su propia fila. Mantén los montos en una línea.
- Evita `useEffect` para lógica de otra capa (auth/redirects → proxy; errores de red →
  capa fetch; estado derivado → calcular en render; datos iniciales → server component).

### Formas y uso de componentes

Rigen para todo lo nuevo; una pantalla existente se adapta cuando se toca.

- Reutiliza los [controles](../components/ui/) y las [piezas de pantalla](../components/finance/blocks.tsx).
  Al reinstalar un primitivo, conserva su API y los estilos del sistema.
  Mantén las composiciones reutilizables en la carpeta de su área dentro de `components/`.
  Para selecciones excluyentes cortas usa `Segmented`. Evita los controles nativos de fecha y
  rango fuera de los componentes del sistema.
- Usa [`ResponsiveModal` y `ResponsivePopover`](../components/ui/responsive-modal.tsx) para
  adaptar los diálogos y selectores al teléfono. No actives `shouldScaleBackground` en
  el drawer, porque transformar el contenedor rompe los elementos de posición fija.
  Mantén las acciones en el pie fijo con `ModalActions` y la eliminación en `ModalDangerRow`
  al final del contenido. El botón de envío lleva `form="<id>"`. Deshabilita Guardar
  sin cambios o mientras se procesa el envío.
- **Modales anidados.** El padre sigue abierto y montado; el hijo se compone dentro de su árbol,
  con su formulario fuera del del padre. Cerrar, Esc y el fondo cierran solo el hijo y devuelven el
  foco al padre. Los cierres tras una escritura exitosa tienen callbacks propios. Formularios y
  botones de envío con IDs por instancia; las demás acciones, `type="button"`.
- **Formularios.** Un `<form id>` por sección; error de cada campo debajo con `aria-invalid` y
  `aria-describedby`; Guardar manda solo lo que cambió. Dinero con `useMoneyInput`/`formatCLP`,
  nunca `type="number"`. Fechas con `DatePicker` (Date Reel o Calendar) en `ResponsivePopover`; fecha y hora con
  `DateTimePicker`, sin convertir los valores locales a UTC; enums con `Select`.
- **Un componente de campo no hace fetch ni muta**: recibe valores y callbacks. La mutación vive en
  quien abre el modal, que se cierra en el éxito, nunca antes.

## Flujo de creación de UI / mocks

Construye la pantalla en la app. Si se pide un prototipo separado, hazlo funcional con datos
en memoria en `app/design/<slug>/page.tsx` y enlázalo en [el índice](../app/design/page.tsx).
Mantén los mocks fuera de la home. Itera en código y pasa el prototipo a Figma solo si se pide
tras aprobar la vista. La revisión visual la hace el usuario en el entorno local.

### Notas de verificación

La implementación incluye un entorno local del worktree con base aislada y datos demo.
Entrega su URL desde que esté disponible, sin esperar un pedido adicional.

- **Mantén disponible el entorno de revisión** mientras la rama o el PR estén en curso.
  Usa puertos propios del issue para no ocupar los del checkout del usuario. Al limpiar el
  worktree se apagan sus procesos y su base; cerrar el turno no cierra el entorno de revisión.
- **Turbopack + rutas nuevas:** crear o borrar carpetas de ruta en `app/` con el dev server
  corriendo puede corromper el caché incremental de Turbopack (panic
  `directory_tree_to_loader_tree` → recarga en bucle en `/login` u otras). Si pasa: mata el
  server, `rm -rf .next` y reinicia. Mejor: crea la carpeta de la ruta **antes** de levantar el
  server.

## Verificaciones

En local corre solo los tests afectados con Node 24, por ejemplo `node --test lib/pr-demo.test.ts`.
La verificación completa corre en el PR. [`checks/verificar.sh`](../checks/verificar.sh) define
los dos trabajos y sus comandos. Para reproducir ambos en Docker existe `pnpm verificar`.

- `calidad` revisa arquitectura, tipos, tests, lint, vulnerabilidades de dependencias de
  producción de severidad alta o crítica y secretos en el código.
- `integracion` aplica las migraciones a bases aisladas en PostgreSQL 17. Ejecuta el seed dos
  veces en modo estricto y comprueba la demo, el acceso, tarjetas, préstamos y reembolsos.

En PR internos hacia `development`, Railway construye [una imagen por trabajo](../checks/Dockerfile)
en `lucaplan-runners`. Cada servicio elige el trabajo con `CHECK` y falla la construcción si falla
el trabajo. El entorno base `checks` sirve de plantilla y omite las verificaciones. El build de la
app se comprueba en el despliegue de `development`, después del merge.

En PR desde forks hacia `development`, [Contribuciones externas](../.github/workflows/validate-pr.yml)
ejecuta los dos trabajos y `docker build .` en GitHub con permisos de lectura y sin conservar las
credenciales del checkout. Los PR hacia `main` siguen el [flujo de trabajo](#flujo-de-trabajo).

Para probar por separado la migración histórica de planes por modo usa
`node scripts/verify-plan-modes.ts` con Docker.

### Entornos de PR en Railway con datos falsos

Están apagados desde el 2026-12-29 porque demoran en desplegar: se prueba en el entorno local del
worktree. Si se vuelven a encender, Railway crea los entornos desde `development` con app y PostgreSQL propios. Mantén las tareas
programadas y las credenciales reales exclusivamente en producción. Configura `BETTER_AUTH_URL`
como `https://${{RAILWAY_PUBLIC_DOMAIN}}` en las demos.

La [imagen](../Dockerfile) aplica las migraciones y ejecuta [el seed](../scripts/seed.ts)
antes de arrancar. Hay una sola cuenta demo por base. La [configuración del entorno](../lib/pr-demo.ts)
determina dónde se ofrece.

| Entorno | Condición para sembrar la demo |
| --- | --- |
| Local | `pnpm setup:db` o `pnpm seed` con `NODE_ENV=development`, sin `RAILWAY_ENVIRONMENT_NAME` y base en `localhost` o `127.0.0.1`. |
| PR de Railway | `RAILWAY_ENVIRONMENT_NAME` es `pr-<número>` o termina en `-pr-<número>`. Solo aquí se puede cambiar el correo con `SEED_PR_EMAIL`. |
| Desarrollo compartido | `RAILWAY_ENVIRONMENT_NAME=development` y `LUCA_DEMO=true`. El correo de la demo es fijo. |

En producción y en la configuración normal de Docker Compose se omite la demo.
Si el usuario demo ya tiene un banco, el seed conserva sus datos en los siguientes despliegues.
Sin banco vuelve a intentar la siembra.

### Sembrar los datos de la feature

Agrega los datos necesarios para probar la feature a la misma cuenta demo.
[`scripts/seed/orden.ts`](../scripts/seed/orden.ts) declara el orden de los archivos.
Si falta o sobra uno, el seed aborta y su test falla.

- `scripts/seed/produccion/` contiene los catálogos comunes a todo entorno, con `upsert` que
  conserva datos y sin `delete`. Hoy la lista está vacía.
- [`scripts/seed/demo/`](../scripts/seed/demo/) se ejecuta después. La base de `1-base/`
  crea la cuenta y pasa su contexto a los casos por dominio de `2-casos/`.

Reglas:

- **Un PR no crea un archivo por escenario**: agrega o corrige casos en el archivo de su dominio.
  Un dominio nuevo trae su archivo, declarado en la lista.
- **Montos fijos**: el número que siembras es el que va escrito en el guion de prueba.
- **Filtra SIEMPRE por `userId`** en cada query: el `prisma` es el cliente normal, sin límite por
  usuario.
- **Nada de datos reales ni secretos**: el entorno de PR es público.
- **Prueba los datos en local antes del PR.** `SEED_DEMO_FORCE=1 pnpm seed` borra y vuelve a
  crear los datos de la demo. Si falla un caso, el seed registra el error y continúa con los
  demás. Con `SEED_STRICT=true`, como en integración, termina con error si falló algún caso.

### Entrar en local y en el entorno de PR

En desarrollo en `localhost`, pulsa **Ingresar** en el acceso de la demo. **Usar otro correo**
abre el formulario habitual. La sesión de localhost usa una cookie particionada para que también
funcione dentro de la vista integrada de Linear. Este acceso directo no aparece en Railway.

En los [entornos con demo](#entornos-de-pr-en-railway-con-datos-falsos) entra con
`demo@lucaplan.cl` (o el correo configurado en el PR) y el código fijo `000000`, sin correo.
En el desarrollo compartido, [el acceso](../arch/v1/infrastructure/auth/login-code.ts)
comprueba además la identidad y el rol del usuario sembrado. Las demás cuentas siguen el
[flujo de acceso por correo](login-code.md), incluida la salida por consola en local sin Resend.

## Convenciones

| Capa           | Archivo                                |
| -------------- | -------------------------------------- |
| domain         | `<feature>.domain.ts`                  |
| application    | `<verbo>-<feature>-use-case.ts`        |
| infrastructure | `<feature>.infrastructure.ts`          |
| presentation   | `app/api/<feature>/route.ts` (Next.js) |
