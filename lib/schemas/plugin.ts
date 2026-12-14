import {
  bankReconciliationSchema,
  statementDocumentSchema,
} from "./bank-reconciliation.ts"
import { changeCreditKindSchema } from "./credit-kind.ts"
import {
  createIncomeSourceSchema,
  linkIncomeSourceSchema,
  updateIncomeSourceSchema,
} from "./income-source.ts"
import { z } from "zod"
import type { PluginScope } from "../../arch/v1/domain/plugin/plugin.domain.ts"
import { PERIODICITIES } from "../../arch/v1/domain/finance/recurring.domain.ts"
import { MOVEMENT_STATUSES } from "../../arch/v1/domain/finance/finance.domain.ts"
import { recurringUrlSchema } from "./recurring-url.ts"
import {
  accountSchema,
  categorySchema,
  monthlyBudgetSchema,
  transactionUpdateSchema,
} from "../finance-form-schemas.ts"

const id = z.string().trim().min(1).max(200)
const ref = (what: string) => id.describe(what)
const operation = {
  operationId: id.describe(
    "Clave idempotente que eliges tú (p. ej. un UUID), nueva para cada pedido del usuario. Repetir la misma clave con los mismos datos devuelve el resultado guardado sin repetir el cambio. Tras un resultado incierto o pendiente no la cambies: consulta lucaplan_ver_operacion."
  ),
}
const name = z.string().trim().min(1).max(200)
const description = z.string().max(2000)
const money = (extra = "") =>
  `Monto en unidades de la moneda de la cuenta: CLP en pesos enteros (25000), USD con hasta 2 decimales (12.5)${extra}`
const categoryFields = {
  name: name.describe(
    "Nombre visible, único entre tus categorías, p. ej. «Mascotas»"
  ),
  icon: z
    .string()
    .max(100)
    .nullable()
    .describe("Icono lucide o emoji; null sin icono"),
  color: z
    .string()
    .max(100)
    .nullable()
    .describe("Color del anillo; null sin color"),
  description: description
    .nullable()
    .describe(
      "Qué significa esta categoría en tu vida; lo usa la categorización automática"
    ),
}
// Límites técnicos de payload; no cambian la regla financiera del dominio.
const MAX_INSTALLMENTS = 1000
const period = {
  year: monthlyBudgetSchema.shape.year.describe(
    "Año del período del presupuesto, p. ej. 2026"
  ),
  month: monthlyBudgetSchema.shape.month.describe(
    "Mes del período del presupuesto, 1 a 12. Con modo ciclo de tarjeta el período va del día siguiente al cierre anterior hasta el cierre de este mes"
  ),
}
const date = z.iso.date().describe("Fecha civil YYYY-MM-DD, p. ej. 2026-10-31")
const amount = z.number().finite()
const positive = amount.positive()
const day = z.number().int().min(1).max(31)
const empty = z.strictObject({})
const page = {
  offset: z
    .number()
    .int()
    .min(0)
    .default(0)
    .describe(
      "Desde qué resultado empezar; usa nextOffset de la página anterior"
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50)
    .describe("Resultados por página, 1 a 100"),
}

const recurring = {
  accountId: ref("Cuenta donde se cobra o abona"),
  categoryId: ref(
    "Categoría del mismo lado: expense para gastos (debit), income para ingresos (credit)"
  ),
  label: name.describe("Nombre visible, p. ej. «Arriendo»"),
  direction: z
    .enum(["debit", "credit"])
    .describe("debit = gasto; credit = ingreso"),
  baseAmount: positive.describe(money(" esperado por período")),
  tolerancePct: amount
    .min(0)
    .max(100)
    .describe(
      "Margen ± en % (entero 0 a 100) para reconocer el cobro real, p. ej. 10"
    ),
  periodicity: z
    .enum(PERIODICITIES)
    .describe("monthly, biweekly (cada 14 días desde startDate) o yearly"),
  dayOfMonth: day
    .nullable()
    .describe(
      "Día de cobro 1 a 31 (obligatorio en monthly/yearly; null en biweekly)"
    ),
  startDate: date.describe("Desde cuándo rige, YYYY-MM-DD"),
  endDate: date
    .nullable()
    .describe("Último día de vigencia YYYY-MM-DD; null = indefinida"),
  url: recurringUrlSchema
    .optional()
    .describe(
      "Enlace donde se paga, p. ej. https://www.enel.cl (sin https se asume); null lo quita; omitido al editar lo conserva"
    ),
}
type ToolOptions = { title: string; destructive?: boolean }
function read<S extends z.ZodObject>(
  title: string,
  description: string,
  inputSchema: S
) {
  return {
    title,
    description,
    inputSchema,
    scope: "finance:read" as const satisfies PluginScope,
    readOnly: true as const,
    destructive: false,
  }
}
// destructive: borra, sobrescribe o deshace datos existentes. Crear o registrar algo aditivo no lo es.
function write<S extends z.ZodObject>(
  { title, destructive = false }: ToolOptions,
  description: string,
  inputSchema: S
) {
  return {
    title,
    description,
    inputSchema,
    scope: "finance:write" as const satisfies PluginScope,
    readOnly: false as const,
    destructive,
  }
}

// Contrato compartido de herramientas. Todas las entradas rechazan claves adicionales,
// incluidas userId/email/scopes. Los IDs de recursos requieren autorización en el caso de uso.
// Los importes conservan su moneda; jamás sumar CLP y USD como si fueran equivalentes.
export const pluginTools = {
  // --- Operaciones ---
  lucaplan_ver_operacion: read(
    "Ver resultado de una operación",
    "Úsala cuando una escritura respondió pendiente, incierto o se cortó la respuesta: devuelve el estado (pending, completed, failed, uncertain) y el resultado guardado de esa operationId. Ante pending o uncertain no repitas la escritura ni cambies la clave: revisa los datos afectados con las herramientas de lectura y explícale al usuario qué pasó. Devuelve null si la clave no existe (un rechazo previo no deja recibo).",
    z.strictObject({ operationId: operation.operationId })
  ),

  // --- Cuentas y saldos ---
  lucaplan_listar_cuentas: read(
    "Listar cuentas y saldos",
    "Úsala para conocer las cuentas del usuario, sus ids y saldos antes de conciliar o crear recurrentes y cuotas. Cada cuenta trae moneda, tipo, si es manual o conectada por correo (provider/connectionMethod) y, en las conectadas, sus buckets: cash = caja, overdraft = sobregiro (used es deuda), credit_national (CLP) y credit_international (USD) = cupos de tarjeta. El cupo y la línea no son caja. Para la posición consolidada por moneda usa lucaplan_planificar_periodo.",
    empty
  ),
  lucaplan_crear_cuenta: write(
    { title: "Crear cuenta manual" },
    "Úsala cuando el usuario quiere registrar una cuenta que lleva a mano (no conectada por correo). No conecta bancos ni correos. checking y credit_card exigen los últimos 4 dígitos. El saldo inicial es el estado actual de la cuenta; no crea movimientos.",
    accountSchema
      .safeExtend({
        bankName: name.describe(
          "Banco o institución, p. ej. «Banco Estado»; se reutiliza si ya existe"
        ),
        name: name.describe("Nombre visible de la cuenta"),
        accountType: accountSchema.shape.accountType.describe(
          "checking (corriente), savings, credit_card, credit_line, wallet o investment"
        ),
        currency: accountSchema.shape.currency.describe(
          "CLP o USD; no se puede cambiar después"
        ),
        balance: accountSchema.shape.balance.describe(
          money(
            ". En checking puede ser negativo (sobregiro usado); en tarjeta, negativo = deuda"
          )
        ),
        color: z
          .string()
          .max(100)
          .nullable()
          .describe("Color de la tarjeta; null sin color"),
        cardLast4: z
          .string()
          .regex(/^\d{4}$/)
          .nullable()
          .describe(
            "Últimos 4 dígitos (obligatorio en checking y credit_card); null en el resto"
          ),
        ...operation,
      })
      .strict()
  ),
  lucaplan_editar_cuenta: write(
    { title: "Editar cuenta manual", destructive: true },
    "Úsala para cambiar nombre, color o últimos 4 dígitos de una cuenta MANUAL. No cambia saldo, moneda ni tipo: el saldo lo fija la conciliación con la cartola. Rechaza cuentas conectadas por correo.",
    z.strictObject({
      accountId: ref("Cuenta manual a editar"),
      name: name.describe("Nombre visible nuevo"),
      color: z.string().max(100).nullable().describe("Color; null sin color"),
      cardLast4: z
        .string()
        .regex(/^\d{4}$/)
        .nullable()
        .describe(
          "Últimos 4 dígitos (obligatorio en checking y credit_card); null en el resto"
        ),
      ...operation,
    })
  ),
  lucaplan_previsualizar_eliminar_cuenta: read(
    "Previsualizar eliminación de cuenta",
    "Paso 1 de 2 para eliminar una cuenta MANUAL. No borra nada: calcula qué se borraría (movimientos, buckets, recurrentes, planes de cuotas, el banco si queda vacío) y qué relaciones con otras cuentas se rompen en ambos sentidos. Devuelve confirmationToken, válido 15 minutos y solo para este estado exacto. Muestra el impacto al usuario y pide su confirmación explícita antes de llamar lucaplan_eliminar_cuenta. Rechaza cuentas conectadas por correo.",
    z.strictObject({ accountId: ref("Cuenta manual a eliminar") })
  ),
  lucaplan_eliminar_cuenta: write(
    { title: "Eliminar cuenta manual", destructive: true },
    "Paso 2 de 2: elimina una cuenta MANUAL y todo lo suyo, en una sola transacción. Úsala solo después de lucaplan_previsualizar_eliminar_cuenta y con la confirmación explícita del usuario. Si la cuenta cambió desde la previsualización o el token venció, no borra nada y pide previsualizar otra vez. Irreversible. Nunca borra bancos o cuentas conectadas.",
    z.strictObject({
      accountId: ref("La misma cuenta previsualizada"),
      confirmationToken: z
        .string()
        .min(1)
        .max(300)
        .describe(
          "confirmationToken devuelto por lucaplan_previsualizar_eliminar_cuenta"
        ),
      ...operation,
    })
  ),
  // --- Categorías ---
  lucaplan_listar_categorias: read(
    "Listar categorías",
    "Úsala para obtener los ids y tipos (income = ingreso, expense = gasto) de las categorías antes de categorizar, presupuestar o crear recurrentes y cuotas. Una categoría de gasto solo aplica a cargos (debit) y una de ingreso a abonos (credit). Para el uso del mes por categoría usa lucaplan_ver_presupuesto.",
    empty
  ),
  lucaplan_crear_categoria: write(
    { title: "Crear categoría" },
    "Úsala para crear una categoría de ingreso o gasto. Revisa antes lucaplan_listar_categorias: el nombre es único.",
    categorySchema
      .omit({ id: true })
      .extend({
        ...categoryFields,
        type: categorySchema.shape.type.describe(
          "income (ingreso) o expense (gasto)"
        ),
        paceEnabled: categorySchema.shape.paceEnabled.describe(
          "¿Muestra el ritmo de gasto del período? Apágalo en gastos de una vez (suscripciones)"
        ),
        ...operation,
      })
      .strict()
  ),
  lucaplan_editar_categoria: write(
    { title: "Editar categoría", destructive: true },
    "Úsala para renombrar o cambiar icono, color, descripción, tipo o ritmo de una categoría existente. Reemplaza todos esos campos: envía también los que no cambian.",
    categorySchema
      .extend({
        ...categoryFields,
        id: ref("Categoría a editar"),
        type: categorySchema.shape.type.describe("income o expense"),
        paceEnabled: categorySchema.shape.paceEnabled.describe(
          "Ritmo de gasto activado; omitido = se conserva"
        ),
        ...operation,
      })
      .strict()
  ),
  lucaplan_eliminar_categoria: write(
    { title: "Eliminar categoría", destructive: true },
    "Elimina una categoría: sus movimientos quedan sin categoría. Rechaza la eliminación si la usan recurrentes o planes de cuotas (recategorízalos primero). Confirma con el usuario antes.",
    z.strictObject({ categoryId: ref("Categoría a eliminar"), ...operation })
  ),
  lucaplan_vincular_reembolso: write(
    { title: "Vincular reembolso a gasto" },
    "Vincula un abono real a una compra. Reduce el gasto efectivo y ritmo por el importe vinculado en ambos modos, sin aumentar topes ni duplicar ingresos. Conserva montos bancarios y saldos. Requiere categoría de gasto activa y capacidad disponible en ambos movimientos. El mismo par es idempotente; recalcula el presupuesto al vincular.",
    z.strictObject({
      expenseId: ref("ID del gasto bancario confirmado"),
      creditId: ref("ID del ingreso bancario confirmado"),
      amount: z.number().int().positive().describe("Importe compensado en CLP"),
      ...operation,
    })
  ),
  lucaplan_desvincular_reembolso: write(
    { title: "Desvincular reembolso de gasto", destructive: true },
    "Deshace un vínculo de reembolso (el reimbursementId que devolvió lucaplan_vincular_reembolso): restaura el gasto neto de la categoría y, si el abono era reembolso y ya no queda cubierto entero, vuelve a contar como ingreso del plan. No borra ni cambia el gasto ni el abono. Confirma con el usuario antes.",
    z.strictObject({ reimbursementId: ref("Vínculo de reembolso a deshacer"), ...operation })
  ),
  lucaplan_asignar_categoria: write(
    { title: "Categorizar movimiento", destructive: true },
    "Úsala para asignar, cambiar o quitar (null) la categoría de UN movimiento, también de bancos conectados. Si el movimiento es de una recurrente o un plan de cuotas, la categoría pasa a toda la recurrente o el plan. Aprende el texto del comercio si no tenía regla. Responde sameTextCount (cuántos movimientos sin categoría tienen el mismo texto) y learnedCategoryId (regla previa distinta que NO se pisó): si alguno aplica, ofrece lucaplan_aprender_categoria.",
    z.strictObject({
      transactionId: ref("Movimiento a categorizar"),
      categoryId: ref("Categoría del mismo lado que el movimiento")
        .nullable()
        .describe(
          "Categoría del mismo lado que el movimiento; null = dejarlo sin categoría"
        ),
      ...operation,
    })
  ),
  lucaplan_aprender_categoria: write(
    { title: "Aprender y propagar categoría", destructive: true },
    "Úsala después de lucaplan_asignar_categoria cuando el usuario confirma que esa categoría es la regla para ese comercio: guarda una nota de por qué (contexto para la categorización automática) y, con applyToSameText, aplica la categoría a los demás movimientos sin categoría con el mismo texto y reemplaza la regla aprendida. Con applyToSameText false solo guarda la nota si la regla ya apuntaba a esa categoría. No toca saldos.",
    z.strictObject({
      transactionId: ref("Movimiento ya categorizado que sirve de ejemplo"),
      note: z
        .string()
        .max(500)
        .optional()
        .describe(
          "Por qué este comercio va en esa categoría, p. ej. «veterinario de la Luna»"
        ),
      applyToSameText: z
        .boolean()
        .describe(
          "true = es la regla: propagar a los movimientos equivalentes; false = solo este"
        ),
      ...operation,
    })
  ),

  // --- Movimientos ---
  lucaplan_buscar_movimientos: read(
    "Buscar movimientos",
    "Úsala para encontrar movimientos y sus ids: combina filtros (todos con AND) y pagina con offset/limit. Orden estable: fecha desc y luego id. La respuesta trae total, hasMore y nextOffset para recorrer todo y conciliar. Cada movimiento trae su procedencia (banco por correo, cartola, recurrente, cuota), sus relaciones y qué se puede hacer con él (canEdit, canDelete y el motivo si no). Los movimientos source=bank_email son el registro persistido de los avisos bancarios recibidos por correo: consúltalos como fuente de lo que llegó al buzón, sin volver a leer Outlook. Revisa también los que siguen almacenados tras una eliminación lógica: por defecto (settledOnly) excluye reversed y duplicated; utiliza status y settledOnly=false cuando corresponda. La cartola/no facturados confirma el importe, moneda y fecha definitivos, que pueden diferir del aviso. No crees un gasto nuevo solo porque no aparece en la búsqueda predeterminada. financialContext distingue importe guardado, impacto registrado en cupo, evidencia bancaria no verificada y equivalente CLP referencial. affectsCash solo corresponde a cuenta corriente; countsInBudget indica gasto confirmado dentro de categoría con tope en budgetPeriod, no ingreso ni gasto neto. Para el detalle completo de uno usa lucaplan_ver_movimiento.",
    z.strictObject({
      query: z
        .string()
        .max(500)
        .optional()
        .describe(
          "Texto en descripción o nombre de categoría; si trae dígitos, también monto por prefijo"
        ),
      direction: z
        .enum(["debit", "credit"])
        .optional()
        .describe("debit = cargos; credit = abonos"),
      accountId: ref("Solo movimientos de esta cuenta").optional(),
      currency: z
        .enum(["CLP", "USD"])
        .optional()
        .describe("Solo movimientos en esta moneda"),
      categoryId: ref("Solo movimientos de esta categoría").optional(),
      bankName: name
        .optional()
        .describe("Solo cuentas de bancos con este nombre exacto"),
      from: date.optional().describe("Desde esta fecha inclusive, YYYY-MM-DD"),
      to: date.optional().describe("Hasta esta fecha inclusive, YYYY-MM-DD"),
      amountMin: amount
        .nonnegative()
        .optional()
        .describe("Monto mínimo (magnitud, sin signo)"),
      amountMax: amount
        .nonnegative()
        .optional()
        .describe("Monto máximo (magnitud, sin signo)"),
      uncategorized: z
        .boolean()
        .optional()
        .describe(
          "true = solo los pendientes de categorizar (sin categoría, no internos, sin revisar)"
        ),
      internal: z
        .boolean()
        .optional()
        .describe(
          "true = solo internos (traspasos, pagos de tarjeta; no cuentan en presupuesto); false = excluirlos"
        ),
      status: z
        .array(z.enum(MOVEMENT_STATUSES))
        .min(1)
        .max(MOVEMENT_STATUSES.length)
        .optional()
        .describe(
          "Solo estos estados: confirmed, pending, reversed, duplicated. Reemplaza a settledOnly"
        ),
      settledOnly: z
        .boolean()
        .optional()
        .describe(
          "Por defecto true: excluye anulados, duplicados y recurrentes por cobrar"
        ),
      ...page,
    })
  ),
  lucaplan_ver_movimiento: read(
    "Ver detalle de movimiento",
    "Úsala antes de editar, borrar o re-vincular un movimiento: devuelve sus datos, procedencia, relaciones (recurrente, cuota y plan, compra origen de un plan) y capacidades exactas (canEdit, editableFields, canDelete, canCategorize con su motivo). Incluye financialContext y budgetPeriod: moneda guardada, impacto registrado, cupo vinculado, equivalente CLP referencial y evidencia no verificada. canCorrectMetadata y canCorrectCurrency indican si las herramientas actuales permiten esas correcciones; no deducir liquidación bancaria desde un correo en pesos.",
    z.strictObject({ transactionId: ref("Movimiento a consultar") })
  ),
  lucaplan_proponer_conciliacion: read(
    "Proponer conciliación desde la cartola",
    "Paso 1 de la conciliación. Recibe la cartola que TÚ ya leíste (document: corte con zona, saldos de cada bucket y cada fila con su tipo) y la empareja con lo que tiene la cuenta, sin IA y sin escribir: pares exactos (dirección, moneda, importe y glosa compatible o tipo interno, ±5 días, sin empates), correcciones por comercio (moneda o importe distinto), altas de lo que falta con su creditKind/internalKind, reversos con el cargo que anulan y posibles retenciones (avisos sin fila). Conserva por defecto los avisos en retentionNotices. Solo con confirmación agrega a retentions {transactionId: before.id, evidence} y quita ese ID de excludedSameDayIds. Para transferencias recibidas sin origen claro usa kind transfer. En transfer_kind confirma un abono existente o agrega solo la opción de transferOptions elegida por la persona. Si el abono elegido tiene otra fecha, agrega una corrección con la fecha de la fila, conservando importe, moneda, glosa y categoría. Quita su ID de excludedSameDayIds e inclúyelo en includedSameDayIds solo si la fecha final es la del corte. Descarta las filas anteriores al día del último corte conciliado. Devuelve reconcileInput para lucaplan_previsualizar_conciliacion y ambiguous con lo que debe decidir el usuario (cuotas que se saldan con lucaplan_pagar_cuota, reversos sin cargo, varios candidatos). En un reverso, los candidatos con direction=credit son abonos existentes. Elegir uno no anula ningún cargo. Si es del día del corte, mueve su ID de excludedSameDayIds a includedSameDayIds. Lee la cartola tal cual: no inventes filas ni conviertas monedas.",
    z.strictObject({
      accountId: ref("Cuenta corriente o tarjeta de la cartola"),
      document: statementDocumentSchema,
    })
  ),
  lucaplan_previsualizar_conciliacion: read(
    "Previsualizar conciliación bancaria completa",
    "Simula correcciones explícitas por ID (moneda, importe, fecha, categoría), altas sin contraparte, retenciones y saldos de UNA cuenta. Parte normalmente de reconcileInput de lucaplan_proponer_conciliacion. La cartola es la verdad: todo movimiento real entra por aquí (no hay altas manuales). Cada alta lleva creditKind si es abono no interno (income con categoría de ingreso; reimbursement o reversal sin categoría o de gasto) e internalKind si es interna (en cuenta corriente solo overdraft_draw, overdraft_payment y own_transfer; el pago de tarjeta va por su flujo). Un reverso puede llevar reversalOfId: el cargo que anula queda anulado (reversed). retentions anula (reversed, no borra) cargos del correo sin fila en la cartola, con evidencia; se rechaza si el cargo tiene un reembolso vinculado. Rechaza un corte anterior al último conciliado de la cuenta (reconciledUntil). Conserva vínculos, rechaza ambigüedad y reejecuta solo movimientos posteriores al corte. Incluye todos los buckets de esa cuenta e IDs del día del corte que el documento ya incluye. Devuelve previewToken y diferencias; no escribe. No adivinar categorías ni convertir CLP a USD por tipo de cambio estimado: usar moneda e importe de cartola. Si un alta tiene candidatos, devuelve sus IDs para revisarlos con distinctFrom y evidencia por operación distinta. Revisa los vínculos recurrentes propuestos en additions (recurringTemplateId). Para liquidar un cobro recurrente conservando su plan usa settleRecurringCharge=true. Para corregir el total y las cuotas de un préstamo o avance loan, incluso pagadas, usa loanCorrections con el cronograma completo y evidencia; conserva fechas y moneda. Para corregir el total financiado y las cuotas pendientes de una compra card usa cardCorrections con todas las cuotas y evidencia; conserva compra origen, importes registrados, fechas y moneda. La diferencia financiada no vuelve a consumir cupo. En una tarjeta devuelve cuotasPendientes con los importes de la propuesta: cuotas de planes card sin saldar que vencen hasta el día del corte. Las líneas de cuota de la factura NO van como additions: sáldalas después con lucaplan_pagar_cuota (o lucaplan_vincular_pago_cuota si su cargo ya está en la app), con la fecha de facturación (día del corte) y el monto de la línea, no la fecha de vencimiento del pago.",
    bankReconciliationSchema
  ),
  lucaplan_aplicar_conciliacion: write(
    {title:"Aplicar conciliación bancaria",destructive:true},
    "Aplica atómicamente la propuesta verificada por lucaplan_previsualizar_conciliacion, con los mismos datos y previewToken. Conserva identidad y vínculos; guarda auditoría y protege las correcciones del reproceso del correo. No duplica movimientos anteriores al corte. Si cambiaron datos, vuelve a previsualizar. Los cobros recurrentes permiten settleRecurringCharge=true para corregir el importe y moneda liquidados sin cambiar categoría ni plan futuro. loanCorrections corrige atómicamente el total y todas las cuotas de un préstamo loan, incluidos sus pagos existentes, sin cambiar fechas, moneda ni vínculos. No repitas esos pagos en corrections. cardCorrections actualiza el total financiado y los importes pendientes de compras card; conserva la compra origen, las cuotas registradas y sus movimientos, fechas y moneda, sin agregar cargos por la diferencia. No repitas su compra ni sus cuotas registradas en corrections. Las retenciones y los reversos con reversalOfId dejan el cargo anulado (reversed), sin borrarlo. Fija reconciledUntil de la cuenta en snapshotAt. Las altas distintas de candidatos cercanos exigen distinctFrom con sus IDs y evidencia individual.",
    bankReconciliationSchema.extend({previewToken:z.string().length(64),...operation})
  ),
  lucaplan_corregir_metadatos_movimiento: write(
    { title: "Corregir fecha y descripción de movimiento", destructive: true },
    "Corrige la fecha o descripción de un movimiento propio importado o creado por el agente, incluso en cuenta conectada. No permite alterar importe, moneda, dirección, categoría ni movimientos con ID externo bancario. No modifica saldo. No aplica a lo que vino del banco (correo o cartola): eso se corrige en la conciliación.",
    z.strictObject({
      transactionId: ref("Movimiento a corregir"),
      date: date.describe("Fecha real del movimiento YYYY-MM-DD"),
      description: description.min(1),
      ...operation,
    })
  ),
  lucaplan_corregir_movimiento: write(
    { title: "Corregir movimiento", destructive: true },
    "Úsala para corregir descripción, fecha, monto, dirección o categoría de un movimiento de cuenta MANUAL (revisa canEdit con lucaplan_ver_movimiento). Reemplaza todos esos campos: envía también los que no cambian. No cambia cuenta ni moneda. Un movimiento pendiente no mueve la caja al editarlo. En cuotas el monto se corrige en el plan (lucaplan_editar_cuota). Para solo la categoría usa lucaplan_asignar_categoria.",
    transactionUpdateSchema
      .extend({
        transactionId: ref("Movimiento a corregir"),
        categoryId: ref("Categoría")
          .nullable()
          .describe("Categoría; null sin categoría"),
        description: description.describe("Descripción"),
        date: transactionUpdateSchema.shape.date
          .max(40)
          .describe("Fecha YYYY-MM-DD"),
        amount: transactionUpdateSchema.shape.amount.describe(
          "Monto en la moneda del movimiento (no se convierte): CLP en pesos enteros (25000), USD con hasta 2 decimales (12.5)"
        ),
        direction: transactionUpdateSchema.shape.direction.describe(
          "debit = gasto; credit = ingreso"
        ),
        ...operation,
      })
      .strict()
  ),
  lucaplan_eliminar_movimiento: write(
    { title: "Eliminar movimiento", destructive: true },
    "Elimina un movimiento y revierte su efecto en el saldo si estaba confirmado (un pendiente nunca movió la caja). En cuentas conectadas solo se pueden borrar abonos, cargos sin categoría y cobros sobrantes de una cuota ya pagada; revisa canDelete con lucaplan_ver_movimiento. Confirma con el usuario antes.",
    z.strictObject({
      transactionId: ref("Movimiento a eliminar"),
      ...operation,
    })
  ),

  // --- Presupuesto ---
  lucaplan_resumen_mes: read(
    "Resumen del mes",
    "Úsala para un vistazo del período: caja, deudas, ingresos y gastos del mes. Los totales del presupuesto van en CLP con conversión referencial; movementTotalsByCurrency trae los montos originales separados por moneda, sin sumar CLP y USD. Para planificar lo que falta usa lucaplan_planificar_periodo.",
    z.strictObject(period)
  ),
  lucaplan_medidor_financiero: read(
    "Medidor de salud financiera",
    "Consulta planStatus (presupuesto) y status (plan más liquidez registrada). Una posición neta negativa impide sano, y caja neta cero o línea utilizada implica al menos al_limite. Compara el ingreso del plan (incluye lo pendiente mientras el período esté abierto) contra todo gasto confirmado no interno del período (con o sin categoría o tope), más una proyección separada de compromisos pendientes sin doble conteo. Crédito y débito usan el mismo cálculo; cambia solo el rango del período. balance y porcentaje corresponden solo al plan; spendable.amount es el menor entre margen y topes menos todos los gastos y compromisos, incluso sin categoría (sin topes manda el margen), no caja; liquidity separa caja, línea utilizada y posición neta CLP con los últimos saldos registrados, no saldos históricos del período. Ambos modos incluyen corriente y tarjeta; nunca sumar cupos a caja.",
    z.strictObject(period)
  ),
  lucaplan_ver_presupuesto: read(
    "Ver presupuesto del mes",
    "Úsala para ver el límite global y el tope, gastado, comprometido y disponible de cada categoría en un mes (actual, pasado o futuro). Los topes se heredan del último mes definido (carry-forward). Todo en CLP; los gastos USD entran convertidos de forma referencial. Los movimientos internos no consumen presupuesto. El ingreso del plan = por cada programado el mayor entre esperado y recibido, más abonos sueltos. Al cerrar solo cuenta lo recibido. incomeProgress muestra esperado, recibido y pendiente.",
    z.strictObject(period)
  ),
  lucaplan_fijar_presupuesto_global: write(
    { title: "Fijar presupuesto global", destructive: true },
    "Fija el límite global del mes en CLP (entero ≥ 0), para el mes actual o uno futuro; los meses siguientes lo heredan hasta que se cambie. Es un tope: no crea gastos ni mueve dinero. Con followIncome=true (lo mismo que «Volver a seguir tus ingresos» en la app) el tope queda marcado y sigue solo al total del plan (ingreso − déficit del período anterior): se recalcula cada vez que cambian los ingresos y cada día con el cron, también al empezar un período; sin él el tope queda fijado a mano y no se ajusta.",
    monthlyBudgetSchema
      .extend({
        ...period,
        globalLimit: monthlyBudgetSchema.shape.globalLimit.describe(
          "Límite global en pesos enteros, p. ej. 1500000"
        ),
        followIncome: z
          .boolean()
          .optional()
          .describe(
            "true = el tope sigue solo al total del plan; usa como globalLimit ese total (ver_presupuesto). Omitido o false = fijado a mano"
          ),
        ...operation,
      })
      .strict()
  ),
  lucaplan_fijar_presupuesto_categoria: write(
    { title: "Fijar tope de categoría", destructive: true },
    "Fija el tope de una categoría de gasto en CLP para un mes (actual o futuro); los meses siguientes lo heredan. 0 la deja fuera del plan. Es un tope: no crea gastos ni mueve dinero.",
    z.strictObject({
      categoryId: ref("Categoría de gasto"),
      ...period,
      limit: amount.describe("Tope del mes en CLP, p. ej. 120000"),
      ...operation,
    })
  ),

  // --- Ingresos ---
  lucaplan_listar_ingresos: read(
    "Listar ingresos del período",
    "Lista el ingreso del plan del período, por moneda (CLP y USD nunca se suman): los ingresos programados (sources) con su estado en el período —expected, received, pending, status received|partial|pending|none y los abonos vinculados que le cuentan (credits)— y los abonos de ingreso sueltos (looseCredits: sin programado o de un programado sin ocurrencia en el período). Ingreso del plan = Σ por programado (el mayor entre received y expected) + Σ sueltos. Al cerrar solo cuenta lo recibido. Un programado es una expectativa: nunca crea movimientos. Para pasar un abono a reembolso usa lucaplan_cambiar_tipo_abono; para atarlo a su programado, lucaplan_vincular_abono_ingreso.",
    z.strictObject(period)
  ),
  lucaplan_crear_ingreso_programado: write(
    { title: "Crear ingreso programado" },
    "Crea un ingreso programado (p. ej. el sueldo): una expectativa mensual que entra al ingreso del plan hasta que llega su abono. No crea movimientos ni dinero. amount es el monto base por mes; amounts fija el de meses puntuales (una cuota que cambia). Requiere una categoría de ingreso.",
    createIncomeSourceSchema.safeExtend({
      name: createIncomeSourceSchema.shape.name.describe("Nombre visible, p. ej. «Sueldo Acme»"),
      categoryId: ref("Categoría de ingreso"),
      amount: positive.describe(money(": esperado por mes")),
      dayOfMonth: day.describe("Día del mes en que se espera; en meses más cortos, el último día"),
      startsOn: date.describe("Desde cuándo se espera, YYYY-MM-DD"),
      ...operation,
    })
  ),
  lucaplan_editar_ingreso_programado: write(
    { title: "Editar ingreso programado" },
    "Cambia solo los campos enviados de un ingreso programado. endsOn null lo deja indefinido; amounts fija o reemplaza el monto de esos meses (los demás se conservan). No cambia la moneda si tiene abonos o montos por mes.",
    updateIncomeSourceSchema.safeExtend({ id: ref("Ingreso programado"), ...operation })
  ),
  lucaplan_eliminar_ingreso_programado: write(
    { title: "Eliminar ingreso programado", destructive: true },
    "Elimina un ingreso programado. Si tiene abonos vinculados no se borra: termina su vigencia hoy (ended true) y los abonos se conservan. Confirma con el usuario antes.",
    z.strictObject({ id: ref("Ingreso programado"), ...operation })
  ),
  lucaplan_vincular_abono_ingreso: write(
    { title: "Vincular abono a ingreso programado" },
    "Ata un abono de ingreso (creditKind income) confirmado a su ingreso programado, en la misma moneda; null lo desvincula y vuelve a contar como suelto. No mueve saldos ni crea movimientos.",
    linkIncomeSourceSchema.safeExtend({
      transactionId: ref("Abono de ingreso (de lucaplan_listar_ingresos o lucaplan_buscar_movimientos)"),
      incomeSourceId: id.nullable().describe("Ingreso programado; null desvincula"),
      ...operation,
    })
  ),
  lucaplan_cambiar_tipo_abono: write(
    { title: "Cambiar tipo de abono", destructive: true },
    "Corrige si un abono no interno es ingreso (income: cuenta en el ingreso del plan) o reembolso (reimbursement: no cuenta). No mueve saldos ni crea movimientos. El presupuesto global que sigue al ingreso se ajusta solo; uno fijado a mano no se toca.",
    changeCreditKindSchema
      .extend({
        transactionId: ref(
          "Abono a reclasificar (de lucaplan_listar_ingresos o lucaplan_buscar_movimientos)"
        ),
        creditKind: changeCreditKindSchema.shape.creditKind.describe(
          "income = ingreso del plan; reimbursement = reembolso"
        ),
        ...operation,
      })
      .strict()
  ),

  // --- Recurrentes ---
  lucaplan_listar_recurrentes: read(
    "Listar recurrentes",
    "Úsala para ver gastos e ingresos recurrentes: monto base y rango aceptado, próximo cobro, si el período en curso ya está pagado y si se marcó a mano, y su enlace de pago (url).",
    empty
  ),
  lucaplan_crear_recurrente: write(
    { title: "Crear recurrente desde movimiento" },
    "Úsala cuando un cobro que ya existe (p. ej. Netflix de este mes) se repetirá: el movimiento de origen queda como el cobro de su período y su texto real se usa para reconocer los siguientes. Si todavía no hay ningún cobro real, usa lucaplan_planificar_recurrente.",
    z.strictObject({
      ...recurring,
      sourceTransactionId: ref("Movimiento real de origen, de la misma cuenta"),
      ...operation,
    })
  ),
  lucaplan_planificar_recurrente: write(
    { title: "Planificar recurrente sin cobro previo" },
    "Úsala para un compromiso que se repetirá y todavía no tiene un cobro real (un arriendo que empieza el próximo mes). No crea movimientos ni cambia la caja: cada período aparece como por cobrar. Como no hay texto bancario real no se reconoce sola: cuando llegue el cargo vincúlalo con lucaplan_vincular_pago_recurrente (eso le fija el texto para los siguientes) o márcalo con lucaplan_marcar_pago_recurrente.",
    z.strictObject({ ...recurring, ...operation })
  ),
  lucaplan_editar_recurrente: write(
    { title: "Editar recurrente", destructive: true },
    "Cambia cuenta, categoría, nombre, monto, tolerancia, periodicidad, vigencia o enlace de pago de una recurrente; no cambia el texto bancario que la reconoce. Reemplaza todos los campos salvo url, que omitida se conserva. Acortar la vigencia retira los por cobrar que quedan fuera.",
    z.strictObject({
      id: ref("Recurrente"),
      ...recurring,
      isActive: z.boolean().describe("false = pausada"),
      ...operation,
    })
  ),
  lucaplan_activar_recurrente: write(
    { title: "Pausar o reanudar recurrente", destructive: true },
    "Pausa (false) o reanuda (true) una recurrente; conserva los cobros ya confirmados. Una terminada no se reanuda sin correr antes su fecha de fin.",
    z.strictObject({
      id: ref("Recurrente"),
      isActive: z.boolean().describe("true = reanudar"),
      ...operation,
    })
  ),
  lucaplan_eliminar_recurrente: write(
    { title: "Eliminar recurrente", destructive: true },
    "Elimina la recurrente: los cobros confirmados quedan como movimientos normales y se borra el por cobrar pendiente.",
    z.strictObject({ id: ref("Recurrente"), ...operation })
  ),
  lucaplan_marcar_pago_recurrente: write(
    { title: "Marcar pago de recurrente", destructive: true },
    "Marca (paid true) o desmarca el pago del período EN CURSO cuando el usuario ya pagó y el banco aún no avisa; no crea otro movimiento ni mueve saldos. No deshace un cobro confirmado por el banco. Si el cargo real ya existe, usa lucaplan_vincular_pago_recurrente.",
    z.strictObject({
      id: ref("Recurrente"),
      paid: z.boolean().describe("true = ya pagado"),
      ...operation,
    })
  ),
  lucaplan_candidatos_pago_recurrente: read(
    "Candidatos de cobro de recurrente",
    "Úsala antes de lucaplan_vincular_pago_recurrente: lista movimientos del banco confirmados y sin vínculo, con el texto bancario de la recurrente (cualquiera si es planificada) o posibles pagos con otra glosa (requiresConfirmation). Muestra la glosa y el monto y pide confirmación antes de vincular estos últimos. Son movimientos de la misma dirección, moneda y categoría, de los últimos días, con monto dentro de la tolerancia y nunca anteriores a 10 días antes del vencimiento del período en curso (lo único que se puede vincular).",
    z.strictObject({
      id: ref("Recurrente"),
      days: z
        .number()
        .int()
        .min(1)
        .max(365)
        .optional()
        .describe("Ventana hacia atrás en días, por defecto 10"),
      query: z.string().max(500).optional().describe("Texto para filtrar"),
    })
  ),
  lucaplan_vincular_pago_recurrente: write(
    { title: "Vincular cobro de recurrente" },
    "Usa un movimiento del banco que ya existe como el cobro del período en curso; no duplica el gasto. Vale aunque llegue atrasado; si requiresConfirmation es true, pide confirmación explícita de la glosa diferente y envía confirmDifferentDescription=true solo si la persona la acepta. Se rechaza si su monto está fuera de la tolerancia o si es anterior a 10 días antes del vencimiento en curso (un cargo del mes pasado no salda este período). Reemplaza la marca manual del período, si la había. En una recurrente planificada, además le fija el texto bancario para reconocer los siguientes.",
    z.strictObject({
      id: ref("Recurrente"),
      transactionId: ref(
        "Movimiento del banco (de lucaplan_candidatos_pago_recurrente)"
      ),
      confirmDifferentDescription: z.boolean().optional().describe(
        "Solo para un posible pago con glosa distinta confirmado expresamente por la persona. Vale para este período."
      ),
      ...operation,
    })
  ),

  // --- Cuotas ---
  lucaplan_listar_planes_cuotas: read(
    "Listar planes de cuotas",
    "Úsala para ver todos los planes (card = compra en cuotas con tarjeta; loan = crédito de consumo) con cada cuota, su estado y el movimiento que la pagó. Para uno solo usa lucaplan_ver_plan_cuotas.",
    empty
  ),
  lucaplan_ver_plan_cuotas: read(
    "Ver plan de cuotas",
    "Úsala para el detalle de un plan: cuotas con vencimiento, monto, estado (paid, outside_app, overdue, upcoming), movimiento que la pagó y saldo pendiente sobre lo registrado.",
    z.strictObject({ planId: ref("Plan de cuotas") })
  ),
  lucaplan_crear_plan_cuotas: write(
    { title: "Crear plan de cuotas" },
    "Crea un plan. card: exige la compra origen (sourceTransactionId, cargo confirmado de esa tarjeta), que deja de contar entera y se reparte en cuotas; cada cuota se salda al conciliar la factura con lucaplan_pagar_cuota (no como alta de la conciliación), no con el pago de la tarjeta; startDate identifica el mes de facturación de la primera cuota seguida; el servidor resuelve cada cierre efectivo (corregido o estimado), ignorando dayOfMonth para card. Consulta planificar_periodo para elegir el primer ciclo; respeta diferimientos confirmados. loan: sin compra origen; las cuotas se enganchan a los pagos del banco. No mueve caja. startIndex = número de la primera cuota que sigue el plan (créditos ya empezados: totalAmount es el saldo restante).",
    z
      .strictObject({
        kind: z
          .enum(["card", "loan"])
          .describe("card = compra en cuotas con tarjeta; loan = crédito"),
        accountId: ref(
          "card: la tarjeta de crédito; loan: la cuenta desde la que se paga"
        ),
        categoryId: ref("Categoría de gasto"),
        description: name.describe("Descripción, p. ej. «Notebook 12 cuotas»"),
        totalAmount: positive.describe(
          money(": capital total, o saldo restante si startIndex > 1")
        ),
        installmentsCount: z
          .number()
          .int()
          .positive()
          .max(MAX_INSTALLMENTS)
          .describe("Número total de cuotas"),
        startDate: date.describe(
          "Vencimiento de la cuota startIndex, YYYY-MM-DD; card: fecha dentro del mes de facturación de esa cuota, el servidor ajusta al cierre"
        ),
        dayOfMonth: day.describe(
          "Día de vencimiento de cada mes, 1 a 31; requerido por compatibilidad, ignorado para card"
        ),
        tolerancePct: amount
          .min(0)
          .max(100)
          .describe("Solo desempata pagos entre créditos, 0 a 100"),
        startIndex: z
          .number()
          .int()
          .positive()
          .max(MAX_INSTALLMENTS)
          .optional()
          .describe(
            "Primera cuota que sigue el plan; las anteriores quedan pagadas fuera de la app"
          ),
        amounts: z
          .array(positive)
          .max(MAX_INSTALLMENTS)
          .optional()
          .describe(
            "Monto de cada cuota pendiente; omitido = reparto en partes iguales"
          ),
        paidIndexes: z
          .array(z.number().int().positive().max(MAX_INSTALLMENTS))
          .max(MAX_INSTALLMENTS)
          .optional()
          .describe("Números de cuota ya pagados al crear"),
        sourceTransactionId: ref("Compra origen (solo card)")
          .nullable()
          .optional(),
        ...operation,
      })
      .refine(
        (value) =>
          value.kind === "card"
            ? Boolean(value.sourceTransactionId)
            : !value.sourceTransactionId,
        {
          message: "La tarjeta exige compra origen; el préstamo no admite una",
          path: ["sourceTransactionId"],
        }
      )
  ),
  lucaplan_editar_cuota: write(
    { title: "Editar cuota", destructive: true },
    "Edita monto y vencimiento de una cuota. En card la diferencia se redistribuye entre las pendientes para conservar el total; en loan no se editan cuotas ya pagadas. Para cambiar el total financiado de card con intereses y sus cuotas pendientes usa cardCorrections en previsualizar_conciliacion y aplicar_conciliacion: exige cronograma completo y evidencia, conserva la compra origen y las cuotas registradas. Para corregir el total de un préstamo/avance o sus pagos registrados contra cartola, usa loanCorrections en esas mismas herramientas.",
    z.strictObject({
      planId: ref("Plan"),
      itemId: ref("Cuota del plan"),
      dueDate: date.describe("Nuevo vencimiento YYYY-MM-DD"),
      amount: positive.describe(money()),
      ...operation,
    })
  ),
  lucaplan_categorizar_plan_cuotas: write(
    { title: "Categorizar plan de cuotas", destructive: true },
    "Cambia la categoría (de gasto) del plan y de todos sus movimientos: cuotas pagadas y compra origen.",
    z.strictObject({
      planId: ref("Plan"),
      categoryId: ref("Categoría de gasto"),
      ...operation,
    })
  ),
  lucaplan_eliminar_plan_cuotas: write(
    { title: "Eliminar plan de cuotas", destructive: true },
    "Elimina el plan. Si es card y ninguna cuota se registró, la compra origen vuelve a contar entera; las cuotas ya registradas no se borran como movimientos. Confirma con el usuario.",
    z.strictObject({ planId: ref("Plan"), ...operation })
  ),
  lucaplan_pagar_cuota: write(
    { title: "Registrar pago de cuota" },
    "CREA el movimiento de pago de una cuota vencida cuando el pago no dejó rastro en la app (se pagó desde otro banco o no llegó el aviso). Las cuotas de tarjeta no se cobran solas con el pago de la tarjeta: se saldan al conciliar la factura (cuotasPendientes de lucaplan_previsualizar_conciliacion), con la fecha de facturación (día del corte) y el monto de la línea de cuota, no la fecha de vencimiento del pago; esas líneas no van como additions de la conciliación. Si el cargo ya existe, usa lucaplan_vincular_pago_cuota para no contarlo dos veces. No admite cuotas ni fechas futuras. Es lo mismo que «Generar cuota» en la app: en un loan el movimiento queda como sustituto, y si después llega por correo su pago real (a lo más 10 días del vencimiento, o 31 si trae el N° de cuota) se borra y queda el del banco. Corregirlo o desvincularlo le quita esa marca.",
    z.strictObject({
      planId: ref("Plan"),
      itemId: ref("Cuota vencida"),
      date: date.describe(
        "Fecha real del pago YYYY-MM-DD, no futura; cuota de tarjeta: la fecha de facturación (día del corte)"
      ),
      amount: positive.describe(money(" pagado")),
      ...operation,
    })
  ),
  lucaplan_candidatos_pago_cuota: read(
    "Candidatos de pago de cuota",
    "Úsala antes de lucaplan_vincular_pago_cuota: lista gastos confirmados sin cuota, de ±45 días del vencimiento, ordenados por cercanía. Solo sirven los de la moneda del plan.",
    z.strictObject({
      planId: ref("Plan"),
      itemId: ref("Cuota"),
      accountId: ref(
        "Solo movimientos de esta cuenta; omitido = todas"
      ).optional(),
    })
  ),
  lucaplan_vincular_pago_cuota: write(
    { title: "Vincular pago de cuota" },
    "Asigna a una cuota pendiente un movimiento que ya existe (gasto real, no interno, en la moneda del plan), sin crear otro gasto; el movimiento toma la categoría del plan.",
    z.strictObject({
      planId: ref("Plan"),
      itemId: ref("Cuota pendiente"),
      transactionId: ref(
        "Movimiento existente (de lucaplan_candidatos_pago_cuota)"
      ),
      ...operation,
    })
  ),
  lucaplan_desvincular_pago_cuota: write(
    { title: "Desvincular pago de cuota", destructive: true },
    "Suelta el movimiento de una cuota: la cuota vuelve a pendiente y el movimiento queda como gasto normal. No borra el movimiento.",
    z.strictObject({ planId: ref("Plan"), itemId: ref("Cuota"), ...operation })
  ),
  lucaplan_mover_pago_cuota: write(
    { title: "Mover pago entre cuotas", destructive: true },
    "Corrige un pago que quedó en la cuota equivocada: mueve el movimiento de la cuota origen (planId, itemId) a la cuota destino (toPlanId, toItemId), de este u otro plan, y toma la categoría del plan destino. Sin destino solo lo suelta y queda como gasto normal. La cuota origen vuelve a pendiente y su plan se reabre si estaba cerrado. No crea ni borra movimientos; usa lucaplan_ver_plan_cuotas para ver qué movimiento tiene cada cuota. Solo planes loan. Rechaza un destino ya pagado o un movimiento interno o en otra moneda.",
    z
      .strictObject({
        planId: ref("Plan origen"),
        itemId: ref("Cuota origen, con el pago a mover"),
        toPlanId: ref("Plan destino").optional(),
        toItemId: ref("Cuota destino pendiente").optional(),
        ...operation,
      })
      .refine((value) => !value.toPlanId === !value.toItemId, {
        message: "El destino necesita plan y cuota, o ninguno de los dos",
        path: ["toItemId"],
      })
  ),

  // --- Planificación ---
  lucaplan_planificar_periodo: read(
    "Planificar período",
    "Úsala para planificar un mes actual o futuro: posición de hoy por moneda (caja, sobregiro usado y disponible, deuda y cupo de tarjetas), ingresos del período (programados y abonos de ingreso), recurrentes esperadas vs pagadas, cuotas que vencen, movimientos confirmados con fecha futura y el presupuesto como tope. El ingreso del plan = por cada programado el mayor entre esperado y recibido, más abonos sueltos. Al cerrar solo cuenta lo recibido. incomeProgress muestra esperado, recibido y pendiente. Separado por moneda y sin doble conteo. Solo lectura: no crea movimientos ni pagos y no cambia saldos. En modo card_cycle devuelve creditCycleCoverage con los abonos de ingreso del ciclo anterior, que sirven para pagar su factura después del cierre. No atribuyas automáticamente al ciclo actual el sueldo recibido después del cierre anterior; evita duplicar ingresos entre facturaciones.",
    z.strictObject(period)
  ),

  // --- Configuración ---
  lucaplan_ver_configuracion: read(
    "Ver configuración financiera",
    "Úsala para ver el modo del período (calendar = mes calendario; card_cycle = ciclo de la tarjeta) y los cierres corregidos, el ritmo de gasto, los umbrales de alerta del presupuesto y los días de anticipación del aviso de vencimientos. Es la misma configuración que usan la app, los cálculos y las notificaciones. Solo lectura: hoy es común a toda la instalación, así que se cambia desde Configuración en la app, no desde el chat.",
    empty
  ),
} as const

export type PluginToolName = keyof typeof pluginTools
export type PluginToolInput<N extends PluginToolName> = z.infer<
  (typeof pluginTools)[N]["inputSchema"]
>


