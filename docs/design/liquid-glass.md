# Selector de fecha y compatibilidad

Los controles y superficies del [sistema de diseño](design-system.md) son sólidos.
La preferencia histórica de transparencia se conserva para poder leer configuraciones
anteriores. Ajustes permite cambiar el tema. La ruta histórica `/design/liquid-glass`
sigue disponible como galería de controles con datos ficticios.

[DatePicker](../../components/finance/date-picker.tsx) conserva la rueda de fechas en español
de Chile y el calendario alternativo. Se confirma con Listo. Cerrar sin confirmar conserva
el valor anterior. DateTimePicker mantiene la hora local y la precisión de un minuto.

## Origen

`components/liquid-glass/` contiene las piezas utilizadas de
https://liquidglass.onemorethink.dev/r/liquid-glass.json, descargadas el 10 de diciembre de 2026.
Son código MIT de Bilal Abdullah Gürşen copiado sin cambios, con licencia y hashes SHA-256 en
`LICENSE` y `UPSTREAM.json`. Las adaptaciones viven en `components/ui/` y `components/finance/`.
UI SDK permanece fijado en `0.1.0-beta.13`; actualizar sus dos paquetes juntos.

En iPhone revisa la rueda, el teclado y la devolución del foco al cerrar la hoja.
