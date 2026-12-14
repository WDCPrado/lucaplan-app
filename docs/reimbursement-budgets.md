# Reembolsos y topes por categoría

Una compra de $60.000 con un reembolso de $20.000 consume $40.000 del presupuesto.
Si el tope era $100.000, sigue siendo $100.000 y quedan $60.000. El gasto neto pertenece
al período de la compra, aunque el abono llegue después, tanto en calendario como en ciclo
de tarjeta. El movimiento bancario conserva su importe original.

Un abono completamente vinculado queda como reembolso. Al deshacer el vínculo vuelve a
contar el gasto correspondiente y, si corresponde, el abono vuelve a ser ingreso.
El historial de `ReimbursementBudgetEffect` conserva la categoría, el modo y el tratamiento
para proteger los movimientos y ajustes anteriores. No se incrementa el tope al vincular.

## Cambios posteriores

- Borrar el vínculo, gasto o abono elimina el efecto por cascada; la base queda intacta.
- Recategorizar una compra con suplementos automáticos mueve sus efectos a la nueva
  categoría de gasto en la misma transacción. No puede quedar sin categoría o en ingreso.
- Las marcas de ajuste manual bloquean recategorización: mover un tope ya editado por el
  usuario requiere revisar ese ajuste explícitamente.
- Importe, moneda, dirección, estado e indicador interno de movimientos vinculados están
  protegidos en la base; también la fecha de una compra con efecto presupuestario. Se
  rechaza la operación completa, incluso si proviene de una edición masiva o conciliación.
- No se puede eliminar, desactivar o cambiar a ingreso una categoría mientras tenga efectos.

## Historial ya ajustado manualmente

La migración crea la tabla y protecciones; **no hace backfill ni cambia los topes existentes**.
Un vínculo sin efecto en el modo mantiene el comportamiento histórico: gasto neto y, cuando
corresponde, `reimbursementAdjustment` para no contar también el mismo abono como ingreso libre.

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
CI ejecuta este script contra PostgreSQL 17.

En `demo@lucaplan.cl`, la cena compartida de $60.000 y el reembolso de $20.000
aportan $40.000 al gasto de Compras.
