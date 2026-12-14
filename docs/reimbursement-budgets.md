# Reembolsos y topes por categoría

Una compra de $60.000 con un reembolso de $20.000 consume $40.000 del presupuesto.
Si el tope era $100.000, sigue siendo $100.000 y quedan $60.000. El gasto neto pertenece
al período de la compra, aunque el abono llegue después, tanto en calendario como en ciclo
de tarjeta. El movimiento bancario conserva su importe original.

La [proyección del plan](../arch/v1/application/finance-use-cases/net-budget-transactions.ts)
descuenta la parte vinculada del abono en su propio período. Si el abono era un ingreso,
solo cuenta la parte sin vincular. Si se vincula por completo, queda como reembolso.
Al deshacer el vínculo se recupera el gasto y, si corresponde, el abono vuelve a ser ingreso.
El historial de `ReimbursementBudgetEffect` conserva la categoría, el modo y el tratamiento
para proteger los movimientos y ajustes anteriores. No se incrementa el tope al vincular.

## Cambios posteriores

- Borrar el vínculo, gasto o abono elimina el efecto por cascada y conserva el tope de categoría.
- Recategorizar una compra con efectos automáticos mueve sus efectos a la nueva
  categoría de gasto en la misma transacción. No puede quedar sin categoría o en ingreso.
- Las marcas de ajuste manual bloquean recategorización: mover un tope ya editado por el
  usuario requiere revisar ese ajuste explícitamente.
- Importe, moneda, dirección, estado e indicador interno de movimientos vinculados están
  protegidos en la base; también la fecha de una compra con efecto presupuestario. Se
  rechaza la operación completa, incluso si proviene de una edición masiva o conciliación.
- No se puede eliminar, desactivar o cambiar a ingreso una categoría mientras tenga efectos.

## Historial ya ajustado manualmente

La migración crea la tabla y protecciones; **no hace backfill ni cambia los topes existentes**.
La proyección descuenta todos los vínculos, incluso los que no tienen un efecto registrado
en ese modo. El [medidor](plugin-luca-plan.md#plan-y-liquidez-en-el-medidor) recibe los importes
netos y `reimbursementAdjustment` queda en cero.

Si el usuario confirma que ya aumentó los topes de determinados reembolsos, primero generar
un preview con sus IDs exactos y el modo correspondiente:

```bash
node --env-file=.env scripts/normalize-reimbursement-budgets.ts \
  --user-id=USER_ID --reimbursement-ids=LINK_ID_1,LINK_ID_2 --mode=card_cycle
```

Revisar categoría, período, importe y `budgetIncrease: 0`. Repetir con `--apply` únicamente
para los ajustes manuales confirmados. La normalización guarda `manual` y conserva los topes existentes.
Es idempotente. Rechaza IDs ajenos o automáticos. No se ejecuta en deploy ni en el seed real.
No se debe marcar todo el historial de todos los usuarios como ajustado manualmente.

## Verificación

La suite estática cubre gasto neto, legado mixto, ingresos planificados y abonos adicionales.
La integración `scripts/verify-reimbursement-budgets.ts` exige una base local vacía llamada
`reimbursement_test` y `REIMBURSEMENT_TEST_DATABASE_URL`; no acepta la `DATABASE_URL` normal.
Después de aplicar todas las migraciones, comprueba topes heredados/futuros, modos, reintentos,
capacidad concurrente compartida, rollback, normalización, recategorización y cascadas.
Lo ejecuta el [trabajo de integración](development.md#verificaciones).

En `demo@lucaplan.cl`, la cena compartida de $60.000 y el reembolso de $20.000
aportan $40.000 al gasto de Compras.
