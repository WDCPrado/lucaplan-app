# Liquid Glass en Luca Plan

Liquid Glass UI aporta el material visual de los controles; se conservan Radix, sus contratos
públicos, formularios, cancelación de eventos, posicionamiento, portales y manejo del foco.
No se cambian los cálculos financieros ni los tokens de Finanzas en calma.

## Alcance

- `Button`: acciones primarias, secundarias, outline, destructivas e iconos; `asChild` conserva
  el enlace o disparador real. Los enlaces de texto y botones ghost de listas siguen planos.
- `DropdownMenu`, `Select` y `Popover`: superficie refractiva. Sus aperturas siguen siendo las
  animaciones existentes de Radix; no se instala el sistema de popups de UI SDK ni su morphing.
- `Slider` y `Switch`: vidrio en las perillas sobre la interacción existente. Los sliders de
  montos conservan ambos extremos y `onValueCommit`. No se usa el `RangeSlider` de un solo valor
  de upstream, que no representa el contrato de rangos de la app.
- `Segmented` y `Tabs`: lente móvil de upstream sobre grupos radio y pestañas de Radix.
- Selector mensual, búsqueda y barra inferior: material sobre el shell compartido.
- `DatePicker`: Date Reel en español de Chile, con calendario alternativo. Las ruedas preparan
  una fecha que se confirma con Listo; cerrar sin confirmar conserva el valor anterior.
- `DateTimePicker`: ruedas de fecha y hora separadas, reloj de 24 horas, precisión de un minuto.
  El snapshot sigue guardándose como `YYYY-MM-DDTHH:mm`, sin conversión de zona horaria.
- Los calendarios de rangos, el día de mes de recurrentes y las tarjetas de cifras siguen
  usando sus representaciones actuales. Un día recurrente 1–31 no es una fecha completa.

La composición compartida aplica en Inicio, Movimientos, Recurrentes, Ajustes, Perfil y los
formularios que consumen esos primitivos. `/design/liquid-glass` permite revisar los contratos
con datos ficticios, sin modificar información bancaria.

## Preferencias y respaldo

`ControlGlass` y `ControlLens` comparten una suscripción a Apariencia. Nivel 4, reducir
transparencia, contraste alto y colores forzados desactivan WebGL en los controles. El motor
respeta reducir movimiento. El CSS original permanece si falta WebGL2 o se pierde su contexto.
La preferencia existente de apariencia se conserva en la base, con el mismo rango 0–4.

Las superficies sólidas usan material tinted; menús y perillas, clear. Colores, dimensiones,
radios, semántica destructiva y foco proceden de los controles actuales. Date Reel requiere
`@ui-sdk/core` y `@ui-sdk/react`, ambos fijados en `0.1.0-beta.13`; no actualizar uno solo.

## Origen y mantenimiento

`components/liquid-glass/` contiene únicamente las piezas usadas del registro de
https://liquidglass.onemorethink.dev/r/liquid-glass.json, descargadas el 10 de diciembre de 2026.
Son código MIT de Bilal Abdullah Gürşen, copiado sin cambios: licencia y hashes SHA-256 en
`LICENSE` y `UPSTREAM.json`. Las adaptaciones viven fuera de esa carpeta; ESLint excluye solo
el código vendorizado, mientras TypeScript y el build sí lo verifican. ES2018 permite los
regex dotAll de la captura DOM; no amplía el requisito WebGL2 de los efectos.

Una actualización debe reemplazar las piezas juntas y renovar los hashes. Antes de promover,
revisar Safari/PWA de iPhone, temas, scroll con popups, interacción táctil y foco de hojas
anidadas. La compilación no acredita el rendimiento ni el resultado visual en un iPhone real.
