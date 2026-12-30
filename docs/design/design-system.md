# Sistema de diseño de Luca Plan

## Jerarquía

En Inicio, el disponible o exceso contesta cuánto queda en el período. El gráfico muestra
qué día se gastó y cuánto se puede gastar en cada día que falta. El saldo de las cuentas sirve
para consultar la caja actual. Mantén los tres conceptos separados aun cuando los montos coincidan.

- El Inicio abre con la [franja cobalto](../../components/finance/month-hero.tsx): el disponible, los
  totales del plan y una barra por día. Debajo van las categorías, los movimientos del día elegido
  y la billetera, en ese orden en móvil y en columnas en escritorio.
- En el gráfico, el azul claro es lo gastado, el blanco el día elegido y el verde lo que se puede
  gastar por día, contando hoy. La línea punteada reparte la base del período en partes iguales
  y termina en el último día gastado. Bajo el gráfico, a la izquierda va cuánto llevas contra ese ritmo y a la derecha, en
  verde, lo que puedes gastar al día: es el único monto diario a la vista.
  Las [reglas](../../lib/month-bars.ts) dejan fuera los pagos que saldan recurrentes o cuotas, los gastos sin categoría y las categorías
  con el ritmo apagado. La cifra lo aclara con «dentro del ritmo». Una
  compra fuera de lo común se corta con una marca y su monto exacto aparece al elegir el día.
- Las barras de tope y de cuotas son rectas e inclinadas, como la marca. En un tope, lo gastado
  parte a la izquierda en verde, amarillo o rojo según el tercio del tope que lleva; lo libre queda al medio y lo
  comprometido, en naranjo, al final. Pasado el tope, la barra se corta donde estaba y lo que sobra sigue más alto, a
  escala: en rojo lo gastado y en naranjo lo comprometido. La fila dice cuánto se gastó de cuánto. En las cuotas hay un tramo por cuota: pagadas en
  tinta y las que toca pagar en naranjo.
- La barra superior lleva la marca, el período y Buscar. En escritorio suma el cambio de tema, las secciones y la
  cuenta. En el teléfono las secciones flotan abajo y la cuenta está en Ajustes.
- El día se elige con el mouse, el dedo o las flechas del teclado. Al pasar por un día anterior la
  cifra dice cuánto se gastó en él dentro del ritmo.
- En una lista, alinea los montos a la derecha y usa el espacio entre filas para agrupar.
  Conserva las acciones en su sección. Un aviso de categoría lleva a esa categoría.
- «Por revisar» va bajo la franja y reúne el exceso del mes y los topes superados, cada uno en su fila y sin
  sumarse. Sin pendientes no aparece. El saldo neto negativo se lee en Cuentas.
- Categorías pone primero las que pasaron su tope y muestra todas las del plan: las que
  tienen tope y, si hay algún tope definido, las sin tope con gasto o compromiso. Las demás van en
  el grupo «Sin tope», con su cuenta, que parte cerrado al entrar. Solo los movimientos del día
  muestran cinco filas y «Ver más».
- La franja muestra gastado, comprometido y tope. Si el disponible se mide contra otro monto (la suma de los topes por
  categoría o los ingresos), una línea lo dice. Los ingresos del período van en Cuentas, con lo que falta
  por recibir, y abren Ajustar plan, donde está su desglose y el reparto de los topes. El saldo neto está
  encima de la billetera y abre el detalle de cuentas.
- Con [fondos de terceros](../third-party-funds.md), la billetera muestra lo que hay en el banco; el selector entre «En el banco» y «Disponible» está solo dentro de la
  tarjeta. Una fila bajo el saldo neto abre el detalle. En su barra, el naranjo es lo ajeno cubierto, el rojo lo que falta y el verde lo propio. La línea usada va en su propia fila.
- La tarjeta activa abre sus gastos del período por categoría y por día. El saldo y el cupo se leen en
  la propia tarjeta, sin repetirse debajo. La barra de cargos y el ícono de cada etiqueta llevan el color de su categoría; sin categoría, gris. Con más cuentas, se puede tocar la tarjeta posterior,
  usar las flechas o deslizar horizontalmente. El color se conserva entre posiciones.
  Con una cuenta se omite el paginador. Sin cuentas, se ofrece conectar un banco.

## Vistas y diálogos

Movimientos, Recurrentes, Cuotas y Ajustes usan secciones abiertas. Los encabezados reúnen
el título y la acción. En las listas, reserva el fondo para los controles y la interacción.
Buscar lleva a Movimientos con el campo activo y revisa todos los meses. Al entrar por la
navegación, Movimientos abre con lo gastado y lo recibido del período. Cada día lleva su total, salvo cuando
continúa en otra página o hay filtros. Lo por cobrar encabeza la primera página sin filtros.
Las filas quitan el prefijo «Pago:» del banco. El detalle conserva la glosa original.
Ajustar plan abre con lo que falta por repartir, que cambia mientras se escriben los topes. Arriba van los
ingresos plegados, que abren desplegados al llegar desde los ingresos de Inicio. Después vienen los topes, que se
guardan juntos, el tope de gasto y el período. En el cronograma de cuotas, la fecha pasa encima del monto en teléfonos angostos.

En un diálogo, usa una lista de definición para etiquetas e importes. Agrupa las acciones
relacionadas en una sola superficie con `ModalSection`. Para una lista de campos usa
`plain` y deja el fondo en cada control. Las confirmaciones admiten texto de varias líneas.
Un modal que responde con una cifra la pasa en `hero` de
[ResponsiveModal](../../components/ui/responsive-modal.tsx): franja cobalto con etiqueta, monto y, si aporta, una barra.
Un formulario sin cifra propia no la lleva. La X cierra; no se repite con un botón «Cerrar».

## Color

Los [tokens](../../app/globals.css) emparejan los temas claro y oscuro. Usa sus nombres
semánticos en los componentes. El fondo cambia de gris azulado a azul tinta y el acento de
cobalto a azul claro. La PWA acompaña el color del tema.

| Función | Estilos |
| --- | --- |
| Página, superficies y controles | `bg-background`, `bg-card`, `bg-secondary`, `bg-popover` |
| Importe principal, contexto y leyenda | `text-foreground`, `text-ink-2`, `text-ink-3` |
| Barras superiores y franja del Inicio | `cobalt`, que redefine los tokens en su interior |
| Gráfico de días | `bg-remaining`, `bg-day-spent`, `border-pace` |
| Acciones y foco | `text-primary`, `bg-primary`, `ring` |
| Ingreso, reserva, advertencia y exceso | `success`, `committed`, `warning`, `destructive` |

Acompaña los estados con signo, texto o tipo de trazo. El cupo de crédito y el sobregiro
tienen su propia etiqueta. Mantén CLP y USD separados con [el formato local](../../lib/finance-format.ts).
Si existe un equivalente estimado en pesos, se muestra debajo del importe original.

## Tipografía

[Las fuentes locales](../../app/fonts/README.md) se cargan en el layout y en las [pantallas del chat](../plugin-luca-plan.md#pantallas-en-el-chat), que repiten los tokens de la app. Bricolage Grotesque
da forma a titulares y cifras destacadas, Plus Jakarta Sans a listas, controles y explicaciones,
y Geist Mono a código. Las cifras tabulares mantienen columnas estables. Para la app, usa
`text-display`, `text-screen-title`, `text-title`, `text-body`, `text-callout` y `text-caption`.
La [portada](../../components/landing/landing.module.css) tiene escala fluida propia.

## Marca y billetera

El [trazado de tres barras](../../lib/logo.ts) alimenta el componente compartido y los iconos.
Desde la raíz se pueden reconstruir los recursos que ya vienen versionados.

```sh
blender -b -t 6 -P scripts/design/wallet.py
node scripts/generate-pwa-icons.ts
node --test scripts/check-pwa.test.ts
```

El [modelo](../../scripts/design/wallet.py) usa Cycles, Blender 5.3 y Liberation Sans Bold
en `/usr/share/fonts/liberation/LiberationSans-Bold.ttf`. Hoy solo se usa la
primera imagen, de 1320 × 1200; para rehacerla, antepón `FIRST=0 LAST=0` al primer comando.
Los otros 24 fotogramas son de la portada anterior. El generador de iconos usa librsvg e ImageMagick y toma
la primera imagen para la tarjeta de vista previa al compartir. Los comandos de generación
se ejecutan al cambiar el arte, fuera del build de Next.

## Movimiento y accesibilidad

- La [portada](../../components/landing/hero.tsx) abre con el mes de ejemplo y lo recorre hasta hoy una vez.
  Se puede repetir o elegir un día. Comparte el [gráfico](../../components/finance/day-bars.tsx) con el Inicio.
  Con movimiento reducido muestra directamente el día actual.
- La portada muestra el producto con [datos ficticios](../../components/landing/landing-data.ts): los avisos del
  banco que se vuelven movimientos, las pantallas de la app en un teléfono y una
  [conversación](../../components/landing/agent-chat.tsx) con un asistente por MCP. Cada escena corre una vez al verse, se
  puede repetir y queda resuelta con movimiento reducido. Un [iPhone](../../components/landing/notification-phone.tsx)
  recibe avisos redactados por las mismas reglas que usa la app. Las respuestas del chat se calculan con las mismas cifras.
- El acceso y el cierre de la portada usan la franja cobalto con las
  [barras de la marca](../../components/brand-bars.tsx), un botón principal y los demás como enlace o tono.
- El [cambio de tema](../../lib/theme-transition.ts) parte del icono pulsado. Con movimiento
  reducido o sin transiciones de vista se aplica directamente. Las cifras de Inicio se leen
  desde el primer render. Solo los encabezados que aparecen al bajar tienen una entrada breve.
- Toda tarjeta de cuenta usa [`CardFace`](../../components/finance/account-card.tsx): banco a la izquierda, tipo y
  últimos cuatro dígitos a la derecha («cta.» cuando son del número de cuenta y no de un plástico), solo dinero en el cuerpo y el logo de Luca Plan como marca de agua.
  La diferencia entre saldo confirmado y estimado se explica en el modal de conectar, no en la tarjeta.
- La [billetera](../../components/finance/account-wallet.tsx) apila hasta tres tarjetas y conserva su
  alto al cambiar de cuenta. Al abrir el detalle, la
  [tarjeta de adelante viaja](../../components/finance/flying-account-card.tsx) hasta su lugar en la
  hoja o el diálogo y vuelve al cerrar. Con movimiento reducido el detalle abre sin ese viaje.
- El [ícono de un movimiento](../../components/finance/movement-icon.tsx) lleva alrededor el uso del tope de su
  categoría en el período, con los colores de las barras, y una miniatura de la tarjeta con su color y la letra del
  banco. `MovementLookupProvider` entrega cuentas y categorías a la lista y a sus modales. Sin tope no hay borde.
- Mantén foco visible, nombres accesibles y alternativas de teclado a los gestos.
  Prueba con teclado, movimiento reducido y ambos temas. Las [reglas de componentes](../development.md#ui--frontend)
  definen tamaños táctiles y comportamiento de las hojas. La [rueda de fechas](liquid-glass.md)
  conserva una alternativa de calendario.
