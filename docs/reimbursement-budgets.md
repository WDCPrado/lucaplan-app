# Reembolsos en el plan

Al vincular una compra de $60.000 con un abono de $20.000, el gastado del plan pasa a $40.000. Con un
tope de $100.000 quedan $60.000 disponibles y el tope no cambia. Los movimientos bancarios conservan
su importe. La parte vinculada del abono deja de contar como ingreso del plan.

## Persistencia y período

El neteo se calcula al leer, en `netBudgetTransactions`, y vale para los dos modos. Cada vínculo
descuenta el gasto en el período de la compra, aunque el abono llegue en otro. Inicio, detalle, plan,
ritmo y MCP usan esos importes netos. Las alertas push de tope todavía miden el gasto bruto.

Crear un vínculo y su `ReimbursementBudgetEffect` es una sola transacción serializable: se reintentan
los conflictos y se revalida el saldo libre del gasto y del abono. La clave única gasto/abono evita
duplicar. El efecto guarda modo, categoría, año, mes y tratamiento; **ya no modifica el tope**, pero
sostiene las protecciones de abajo. Los topes se guardan y se leen tal cual.

## Cambios posteriores

- Borrar el vínculo, el gasto o el abono elimina el efecto por cascada y el descuento desaparece.
- Recategorizar una compra mueve su gasto neto y sus efectos automáticos a la nueva categoría en la
  misma transacción. No puede quedar sin categoría o en ingreso.
- Las marcas de ajuste manual bloquean la recategorización: hay que revisar ese ajuste explícitamente.
- Importe, moneda, dirección, estado e indicador interno de movimientos vinculados están
  protegidos en la base; también la fecha de una compra con efecto presupuestario. Se
  rechaza la operación completa, incluso si proviene de una edición masiva o conciliación.
- No se puede eliminar, desactivar o cambiar a ingreso una categoría mientras tenga efectos.

## Historial ya ajustado manualmente

`scripts/normalize-reimbursement-budgets.ts` marca como `manual` los vínculos cuyo tope ya había subido
el usuario. Hoy la marca no cambia el gasto neto ni los topes; solo bloquea la recategorización. Muestra
una vista previa salvo con `--apply`, es idempotente y rechaza IDs ajenos o automáticos.

## Verificación

La suite estática cubre gasto neto, ingresos planificados y abonos adicionales.
La integración `scripts/verify-reimbursement-budgets.ts` exige una base local vacía llamada
`reimbursement_test` y `REIMBURSEMENT_TEST_DATABASE_URL`; no acepta la `DATABASE_URL` normal.
Después de aplicar todas las migraciones, comprueba gasto neto, topes sin cambios, modos, reintentos,
capacidad concurrente compartida, rollback, normalización, recategorización y cascadas.
CI ejecuta este script contra PostgreSQL 17.

La cuenta demo trae una cena ficticia de $60.000 con un reembolso de $20.000: cuenta $40.000 en Compras.
