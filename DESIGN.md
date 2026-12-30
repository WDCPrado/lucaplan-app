# Diseño de Luca Plan

La pregunta de la portada es «¿Cuánto te queda para gastar?». Inicio responde con el disponible
o el exceso del plan y el gasto de cada día. La billetera reúne las cuentas con su saldo o cupo
en la moneda original. El saldo neto de hoy permanece en Cuentas al cambiar de mes.

El [sistema de diseño](docs/design/design-system.md) explica cómo usar la marca de tres barras,
las fuentes, ambos temas y el movimiento. Los valores viven en [los estilos globales](app/globals.css).
Las [convenciones de desarrollo](docs/development.md#formas-y-uso-de-componentes) cubren los controles,
los formularios y los diálogos anidados.

Para revisar la experiencia, usa la portada sin sesión y la [cuenta demo](docs/development.md#entrar-en-local-y-en-el-entorno-de-pr)
en Inicio. La portada contiene ejemplos independientes. La app usa los datos del entorno donde se abrió.

## Conexiones de correo

La persona necesita saber a qué cuenta llegó el dinero y qué falta recuperar. Como en Mercury y
Family, se muestra la cuenta con su terminación, y el estado se explica con palabras además del
color. De Skedda se toma la revisión por pasos y de Sonner la confirmación breve junto a la acción.

- Usa `ResponsiveModal` y `ModalSection` para el contenido con una sola zona de desplazamiento.
  Para los pasos, `Segmented`. La edición de una categoría reutiliza `CategoryModal`.
- Mientras se desconoce el total, muestra el estado de carga de la conexión. Al recuperar meses,
  muestra el avance real y permite detenerse después del mes actual.
- Si no hay pendientes, dilo en el mismo bloque. Los errores se muestran junto a la acción con
  forma de reintentar. Los cambios se confirman con `ModalActions` y el resultado se anuncia en la vista.
