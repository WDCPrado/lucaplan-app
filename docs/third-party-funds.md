# Fondos de terceros

Plata de otra persona que está en una cuenta propia: la guardas, la devuelves o pagas algo suyo. No es
ingreso, reembolso, ahorro ni presupuesto. Luca Plan solo la registra: no transfiere dinero.

**Un fondo** es cuenta + tercero + propósito, en la moneda de esa cuenta. Cada cuenta, moneda y persona usuaria
lleva los suyos y no se mezclan. Va en cuentas con saldo: corriente, ahorro o billetera. Un cupo o una línea no son dinero.

## Fórmula

```
por devolver = recibido − devuelto − usado en gastos del tercero   (nunca negativo)
en el banco  = último saldo registrado + abonos registrados que ese saldo aún no incluye
caja propia  = en el banco − por devolver   («Disponible» en la app)
```

Ejemplo ficticio: llegan $4.000.000 y $1.000.000 ajenos y el banco muestra $4.700.000. Se deben $5.000.000 y la
caja propia es −$300.000. **Una caja propia negativa no es uso de la línea:** la línea puede estar en $0 y se
muestra aparte. El [saldo neto](../arch/v1/application/finance-use-cases/finance-read.ts) es la caja propia menos la línea usada.

## Qué pasa con cada movimiento

| Caso | Fondo | Plan |
| --- | --- | --- |
| Llega plata ajena | Sube lo recibido | El abono completo sale de los ingresos |
| Se devuelve, entera o en partes | Baja lo pendiente | El cargo completo sale del gasto y pierde la categoría |
| Se paga algo del tercero | Baja el monto conectado | El gasto conserva monto y categoría; su neto baja lo conectado, como en un [reembolso](reimbursement-budgets.md) |
| Se usa esa plata en algo propio | No cambia: se debe lo mismo | Gasto propio normal |
| Se quita del fondo | Vuelve atrás | El movimiento recupera tipo, categoría e ingreso programado |

- Un abono o una devolución ocupa el movimiento bancario completo. Solo un gasto pagado admite una parte.
- Un movimiento está en un solo fondo vigente. Lo garantiza un índice único, también con dos pedidos simultáneos.
- El cargo debe ser de la misma cuenta del fondo. No se saca más de lo pendiente ni más de lo que queda del gasto
  después de sus reembolsos.
- Se rechazan movimientos pendientes, internos, reversos o creados por la app. Un abono o una devolución tampoco puede tener reembolso, cuota o recurrente.
- Mientras está en un fondo, la base protege importe, moneda, estado y cuenta. Hay que quitarlo antes de editarlo o borrarlo.
- El historial no se borra. Quitar guarda fecha y motivo, y no se puede quitar un abono del que ya salió una parte.
- Todo registro lleva respaldo escrito y el canal (app o asistente).

Las reglas viven en [third-party-fund.domain.ts](../arch/v1/domain/finance/third-party-fund.domain.ts).

## Cartola

La cartola reconoce los movimientos que ya están en un fondo y no los agrega otra vez ni los vuelve ingreso o gasto.
No se les puede cambiar el monto al conciliar. El MCP puede registrar un abono que falta con su comprobante. Ese abono no toca el
saldo guardado, pero ya está en la cuenta: la app lo suma a «En el banco» y lo marca «por confirmar con la cartola» hasta que
ella lo confirma o concilia un día igual o posterior. Así no se cuenta dos veces.
El ahorro y la billetera no se concilian: ahí sigue marcado por confirmar.

## Dónde se usa

- **Inicio → Cuentas:** la tarjeta muestra lo que hay en el banco, con la plata de terceros. Al abrirla, un selector cambia entre
  «En el banco» y «Disponible», sin ella; solo aparece si hay plata de terceros y vuelve a «En el banco» al cerrar. «Fondos de terceros» abre
  la caja propia, lo pendiente por persona y el historial.
- **Movimiento:** «Es plata de otra persona» en un abono y «Salió de plata de otra persona» en un cargo.
- **MCP:** ver [el plugin](plugin-luca-plan.md#operaciones-disponibles).

Una cuenta desconectada conserva sus fondos, pero no suma al saldo neto. Una cuenta manual con plata por devolver no se puede eliminar.

## Verificación

[verify-third-party-funds](../scripts/verify-third-party-funds.ts) recorre OAuth, `POST /api/mcp` y PostgreSQL con dos personas ficticias.
Compara el plan completo de ambos modos antes y después. En `demo@lucaplan.cl` están en «Corriente compartida» de Banco Estado.
