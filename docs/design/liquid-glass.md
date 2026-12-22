# Liquid Glass en Luca Plan

Solo se usan sus ruedas de fecha. Los botones, campos, barras, menús, popovers y listas de selección son
planos y sólidos: el vidrio los hacía ver hundidos y el contenido se leía a través.

## Componentes

- `DatePicker`: Date Reel en español de Chile, con calendario alternativo. Las ruedas preparan
  una fecha que se confirma con Listo; cerrar sin confirmar conserva el valor anterior.
- `DateTimePicker`: fecha y hora en filas separadas para móvil, reloj de 24 horas y precisión de
  un minuto. El snapshot mantiene `YYYY-MM-DDTHH:mm`, sin conversión de zona horaria.

`/design/liquid-glass` reúne los controles con datos ficticios.

## Origen

`components/liquid-glass/` contiene las piezas utilizadas de
https://liquidglass.onemorethink.dev/r/liquid-glass.json, descargadas el 10 de diciembre de 2026.
Son código MIT de Bilal Abdullah Gürşen copiado sin cambios, con licencia y hashes SHA-256 en
`LICENSE` y `UPSTREAM.json`. Las adaptaciones viven en `components/ui/` y `components/finance/`.
UI SDK permanece fijado en `0.1.0-beta.13`; actualizar sus dos paquetes juntos.
