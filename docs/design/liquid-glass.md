# Liquid Glass en Luca Plan

Los controles usan los componentes de Liquid Glass UI y sus interacciones. Los tokens financieros,
las tarjetas, las cifras y el orden de la app se conservan.

## Componentes

- `Button` usa `GlassButton`: píldora, refracción, respuesta al presionar y arrastrar y transición
  de contenido. `asChild` conserva el host original y sus eventos con el material equivalente.
- `SectionAction` compone Button; las acciones del encabezado de las tarjetas también cambian.
- `ButtonGroup` usa `GlassButtonGroup` para el selector mensual, con sus tres acciones en una sola
  superficie. El mes sigue abriendo el selector existente y conserva el ciclo de facturación.
- `DropdownMenu` usa `GlassDropdownMenu`, incluyendo la unión animada entre disparador y menú,
  la entrada de sus opciones y el retorno al disparador. Conserva `onSelect(Event)` y su
  `preventDefault()`. Dentro de un modal, su contenedor permanece dentro del alcance de foco del
  padre. El callback de perfil se ejecuta después de cerrar.
- Los sliders de un valor usan `RangeSlider` de upstream, incluida la lente que se expande al
  arrastrar. La adaptación conserva los callbacks `onValueChange` y `onValueCommit`, pasos, nombre,
  etiqueta y texto accesible. La preferencia Apariencia se confirma antes de cambiar al respaldo
  sólido. Los rangos de dos valores mantienen ambos extremos del control anterior.
- `Select`, `Popover`, `Switch` y el slider de dos extremos conservan Radix con el material visual;
  los segmentados y pestañas usan `GlassLens` sobre sus roles originales.
- `DatePicker`: Date Reel en español de Chile, con calendario alternativo. Las ruedas preparan
  una fecha que se confirma con Listo; cerrar sin confirmar conserva el valor anterior.
- `DateTimePicker`: fecha y hora en filas separadas para móvil, reloj de 24 horas y precisión de
  un minuto. El snapshot mantiene `YYYY-MM-DDTHH:mm`, sin conversión de zona horaria.

La composición compartida aplica en Inicio, Movimientos, Recurrentes, Ajustes y Perfil.
`/design/liquid-glass` reúne controles funcionales con datos ficticios, incluidos un menú dentro

de una hoja y el guardado del extremo sólido del slider.

## Preferencias y respaldo

Nivel 4, reducir transparencia, contraste alto y colores forzados desactivan el efecto. Los menús
usan el respaldo Radix en esos modos. El slider mantiene la interacción en curso hasta confirmar
su valor y entonces cambia de respaldo; sin WebGL2 o deshabilitado utiliza Radix desde el inicio.
El motor respeta reducir movimiento. Ninguna adaptación cambia los valores de Apariencia en la
base ni introduce escrituras financieras.

## Origen

`components/liquid-glass/` contiene las piezas utilizadas de
https://liquidglass.onemorethink.dev/r/liquid-glass.json, descargadas el 10 de diciembre de 2026.
Son código MIT de Bilal Abdullah Gürşen copiado sin cambios, con licencia y hashes SHA-256 en
`LICENSE` y `UPSTREAM.json`. Las adaptaciones viven en `components/ui/` y `components/finance/`.
UI SDK permanece fijado en `0.1.0-beta.13`; actualizar sus dos paquetes juntos.

El respaldo no sustituye una revisión en Safari/PWA de iPhone. Verificar interacción táctil,
menús superpuestos, scroll, temas y foco antes de promover.
