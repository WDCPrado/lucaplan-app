import { linkReimbursement, registerReimbursement, unlinkReimbursement } from "../database/prisma/reimbursement.infrastructure.ts"
import { bankReconciliationStore } from "../database/prisma/bank-reconciliation.infrastructure.ts"
import { reconcileBankAccount } from "../../application/finance-use-cases/bank-reconciliation.ts"
import { proponerConciliacion } from "../../application/finance-use-cases/propose-reconciliation.ts"
import { changeCreditKind } from "../../application/finance-use-cases/credit-kind-use-cases.ts"
import { canCorrectMetadata } from "../../domain/finance/bank-reconciliation.domain.ts"
import type {
  PluginActor,
  PluginJsonValue,
} from "../../domain/plugin/plugin.domain.ts"
import type {
  PluginToolInput,
  PluginToolName,
} from "../../../../lib/schemas/plugin.ts"
import { Money } from "../../domain/finance/money.ts"
import { calculateFinancialOverview } from "../../../../lib/financial-health.ts"
import { NotOwnerError } from "../../domain/finance/finance.domain.ts"
import { prisma } from "../database/prisma/client.ts"
import { Prisma } from "../database/prisma/generated/client.ts"
import {
  accountRepository,
  bankRepository,
  balanceBucketRepository,
  categoryRepository,
  monthlyBudgetRepository,
  transactionRepository,
} from "../database/prisma/finance.infrastructure.ts"
import { reimbursementReadRepository } from "../database/prisma/reimbursement-read.infrastructure.ts"
import { recurringTemplateRepository } from "../database/prisma/recurring.infrastructure.ts"
import { installmentPlanRepository } from "../database/prisma/installment.infrastructure.ts"
import { correctionRepository } from "../database/prisma/categorization-correction.infrastructure.ts"
import { budgetPeriodRepository } from "../database/prisma/budget-period.infrastructure.ts"
import { exchangeRateProvider } from "../http/exchange/usd-clp.ts"
import { createAccount } from "../../application/finance-use-cases/create-account-use-case.ts"
import {
  updateTransaction,
  deleteTransaction,
} from "../../application/finance-use-cases/update-transaction-use-case.ts"
import { categorizeTransaction } from "../../application/finance-use-cases/categorize-transaction-use-case.ts"
import {
  upsertCategory,
  deleteCategory,
  setCategoryLimit,
} from "../../application/finance-use-cases/upsert-category-use-case.ts"
import { followIncome, setMonthlyBudgetFollowing } from "../../application/finance-use-cases/follow-income.ts"
import {
  createRecurringTemplate,
  updateRecurringTemplate,
  setRecurringActive,
  deleteRecurringTemplate,
  setRecurringPeriodPaid,
  payRecurringPeriodWith,
  createPlannedRecurringTemplate,
} from "../../application/finance-use-cases/recurring-use-cases.ts"
import {
  createInstallmentPlan,
  confirmProjectedInstallment,
  updateInstallmentItem,
  setInstallmentPlanCategory,
  deleteInstallmentPlan,
  payInstallmentManually,
  linkTransactionToItem,
  unlinkTransactionFromItem,
  moveInstallmentPayment,
  listLinkCandidates,
} from "../../application/finance-use-cases/installment-use-cases.ts"
import {
  listAccounts,
  getMonthlySummary,
  getBudgetView,
  listIncomeCredits,
  listRecurringView,
  listInstallmentsView,
  listRecurringCandidates,
} from "../../application/finance-use-cases/finance-read.ts"
import { rangeOf } from "../../application/finance-use-cases/budget-period-use-cases.ts"
import {
  createIncomeSource,
  deleteIncomeSource,
  linkCreditToIncomeSource,
  listIncomeSources,
  updateIncomeSource,
} from "../../application/finance-use-cases/income-source-use-cases.ts"
import { thirdPartyFundRepository } from "../database/prisma/third-party-fund.infrastructure.ts"
import {
  classifyThirdPartyMovement,
  getThirdPartyFund,
  listThirdPartyFunds,
  registerThirdPartyDeposit,
  spendThirdPartyFund,
  voidThirdPartyEntry,
} from "../../application/finance-use-cases/third-party-fund-use-cases.ts"
import { incomeSourceRepository } from "../database/prisma/income-source.infrastructure.ts"
import { createHash, createHmac } from "node:crypto"
import { manualAccountRepository } from "../database/prisma/manual-account.infrastructure.ts"
import { budgetAlertRepository } from "../database/prisma/budget-alert.infrastructure.ts"
import { dueReminderRepository } from "../database/prisma/due-reminder.infrastructure.ts"
import { paceFrequencyRepository } from "../database/prisma/pace.infrastructure.ts"
import {
  deleteManualAccount,
  previewManualAccountDeletion,
  updateManualAccount,
} from "../../application/finance-use-cases/manual-account-use-cases.ts"
import { annotateCorrection } from "../../application/finance-use-cases/annotate-correction-use-case.ts"
import { isDuplicateInstallmentPayment } from "../../application/finance-use-cases/duplicate-installment-payment.ts"
import { getPeriodPlan } from "../../application/finance-use-cases/plan-period-use-case.ts"
import { getBudgetPeriod, scopeBudgetPeriod } from "../../application/finance-use-cases/budget-period-use-cases.ts"
import { todayKey } from "../../../shared/today.ts"
import { PACE_FREQUENCIES } from "../../domain/finance/pace.domain.ts"
import { paceFigure } from "../../../../lib/category-pace.ts"
import { getPaceFrequency } from "../../application/finance-use-cases/pace-use-cases.ts"
import { listBudgetAlerts } from "../../application/notification-use-cases/budget-alert-use-cases.ts"
import { getDueDays } from "../../application/notification-use-cases/due-reminder-use-cases.ts"
import {
  PluginReferenceError,
  PluginRejection,
} from "../../application/plugin-use-cases/plugin-tools.ts"
import { InstallmentPlanNotFoundError } from "../../domain/finance/installment.domain.ts"
import { listBankNotices } from "../../application/plugin-use-cases/bank-notices.ts"
import { getChatView } from "./chat-view/chat-view-data.ts"
import { bankNoticesDeps, listAssistantNotices, manageAssistantNotice, readAssistantEvidence, readBankNotices } from "./bank-notices.infrastructure.ts"
import {
  getPluginTransaction,
  searchPluginTransactions,
} from "./finance-search.ts"

const deps = {
  accounts: accountRepository,
  banks: bankRepository,
  balanceBuckets: balanceBucketRepository,
  categories: categoryRepository,
  monthlyBudgets: monthlyBudgetRepository,
  transactions: transactionRepository,
  reimbursements: reimbursementReadRepository,
  recurring: recurringTemplateRepository,
  installments: installmentPlanRepository,
  corrections: correctionRepository,
  budgetPeriod: budgetPeriodRepository,
  exchangeRates: exchangeRateProvider,
  manualAccounts: manualAccountRepository,
  budgetAlerts: budgetAlertRepository,
  dueReminder: dueReminderRepository,
  paceFrequency: paceFrequencyRepository,
  bankReconciliation: bankReconciliationStore,
  incomeSources: incomeSourceRepository,
  thirdPartyFunds: thirdPartyFundRepository,
}

const follow = async <T>(userId: string, mutate: () => Promise<T>) =>
  (await followIncome(deps, userId, mutate, { allModes: true })).result

const deletionDeps = {
  manualAccounts: manualAccountRepository,
  hash: (input: string) => createHash("sha256").update(input).digest("hex"),
  sign: (input: string) =>
    createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
      .update(input)
      .digest("base64url"),
}

export function pluginJson(value: unknown): PluginJsonValue {
  if (value === undefined || value === null) return null
  if (value instanceof Money)
    return { amount: value.toMajor(), currency: value.currency }
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "string" || typeof value === "boolean") return value
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.map(pluginJson)
  if (typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, item]) => key !== "userId" && item !== undefined)
        .map(([key, item]) => [key, pluginJson(item)])
    )
  throw new Error("Resultado no serializable")
}

async function ownedReferences(userId: string, input: Record<string, unknown>) {
  const owned = async (
    field: string,
    load: (id: string) => Promise<{ userId: string } | null>
  ) => {
    const value = input[field]
    if (typeof value !== "string") return
    const found = await load(value)
    if (!found || found.userId !== userId) throw new PluginReferenceError(field)
  }
  await owned("accountId", (id) => deps.accounts.findById(id))
  await owned("categoryId", (id) => deps.categories.findById(id))
  await owned("transactionId", (id) => deps.transactions.findById(id))
  await owned("planId", (id) => deps.installments.findById(id))
  await owned("toPlanId", (id) => deps.installments.findById(id))
  await owned("sourceTransactionId", async (id) => {
    const source = await deps.transactions.findById(id)
    return source && source.accountId === input.accountId ? source : null
  })
}

async function assertCategoryNameFree(
  userId: string,
  name: string,
  id?: string
) {
  const taken = (await deps.categories.listByUser(userId)).some(
    (c) => c.name === name.trim() && c.id !== id
  )
  if (taken)
    throw new PluginRejection(
      `Ya existe una categoría llamada «${name.trim()}». Usa lucaplan_listar_categorias y edítala, o elige otro nombre`
    )
}

type Handlers = {
  [N in PluginToolName]: (
    userId: string,
    input: Omit<PluginToolInput<N>, "operationId">,
    actor: PluginActor
  ) => Promise<unknown>
}
const handlers: Handlers = {
  lucaplan_ver_operacion: async () => {
    throw new Error("Consulta resuelta por el runner")
  },
  lucaplan_listar_cuentas: async (userId) => {
    const [accounts, links] = await Promise.all([
      listAccounts(deps, userId),
      prisma.emailBankLink.findMany({
        where: { userId },
        select: { id: true, bankId: true },
      }),
    ])
    return accounts.map((account) => ({
      ...account,
      linkId: links.find((link) => link.bankId === account.bankId)?.id ?? null,
    }))
  },
  lucaplan_crear_cuenta: (userId, input) => createAccount(deps, userId, input),
  lucaplan_listar_categorias: (userId) => deps.categories.listByUser(userId),
  lucaplan_resumen_mes: async (userId, input) => {
    const range = await rangeOf(deps, userId, input.year, input.month)
    const [summary, totals] = await Promise.all([
      getMonthlySummary(deps, userId, input.year, input.month),
      prisma.transaction.groupBy({
        by: ["currency", "direction"],
        where: {
          userId,
          status: "confirmed",
          isInternal: false,
          transactionDate: {
            gte: new Date(`${range.start}T00:00:00Z`),
            lte: new Date(`${range.end}T00:00:00Z`),
          },
        },
        _sum: { amount: true },
      }),
    ])
    return {
      range,
      budgetReferenceCLP: summary,
      notice:
        "El presupuesto de la app usa conversión referencial a CLP; los totales originales brutos siguientes no se convierten ni suman entre monedas; budgetReferenceCLP usa gasto e ingresos netos",
      movementTotalsByCurrency: totals.map((row) => ({
        currency: row.currency,
        direction: row.direction,
        amount: Number(row._sum.amount ?? 0),
      })),
    }
  },
  lucaplan_buscar_movimientos: (userId, input) =>
    searchPluginTransactions(userId, input),
  lucaplan_proponer_conciliacion: (userId, input) =>
    proponerConciliacion(deps, userId, input.accountId, input.document),
  lucaplan_previsualizar_conciliacion: (userId, input) => reconcileBankAccount(deps, userId, input),
  lucaplan_aplicar_conciliacion: (userId, { previewToken, ...input }) =>
    follow(userId, () => reconcileBankAccount(deps, userId, input, previewToken)),
  lucaplan_corregir_metadatos_movimiento: async (userId, input) => {
    const tx = await deps.transactions.findById(input.transactionId)
    if (!tx || tx.userId !== userId) throw new PluginReferenceError("transactionId")
    if (!canCorrectMetadata(tx))
      throw new PluginRejection("No se pueden alterar los datos originales del banco (correo o cartola) ni movimientos ligados a cuotas o recurrentes")
    const changedDate = new Date(input.date + "T00:00:00.000Z")
    if (!Number.isFinite(changedDate.getTime()) ||
        changedDate.toISOString().slice(0, 10) !== input.date)
      throw new PluginRejection("Fecha inválida")
    const dateChanged = tx.date.toISOString().slice(0, 10) !== input.date
    const updated = await follow(userId, () => prisma.transaction.updateMany({
      where: { id: tx.id, userId, externalId: null, origin: { notIn: ["email", "statement"] },
        installmentItemId: null, recurringTemplateId: null },
      data: { transactionDate: changedDate, description: input.description.trim(),
        ...(dateChanged ? { reconciliation: Prisma.DbNull } : {}) },
    }))
    if (updated.count !== 1)
      throw new PluginRejection("Movimiento cambiado por otra operación; vuelve a consultarlo")
    return { transactionId: tx.id, updated: true,
      date: input.date, description: input.description.trim(), affectsBalance: false }
  },
  lucaplan_corregir_movimiento: (userId, input) =>
    follow(userId, () => updateTransaction(deps, userId, { ...input, date: new Date(input.date) })),
  lucaplan_eliminar_movimiento: async (userId, input) => {
    await follow(userId, () => deleteTransaction(deps, userId, input.transactionId))
    return { ok: true }
  },
  lucaplan_vincular_reembolso: (userId, input) => follow(userId, () => linkReimbursement(userId, input)),
  lucaplan_registrar_reembolso: (userId, input) => registerReimbursement(userId, input),
  lucaplan_desvincular_reembolso: (userId, input) =>
    follow(userId, () => unlinkReimbursement(userId, input.reimbursementId)),
  lucaplan_listar_fondos_terceros: async (userId) => ({
    notice:
      "inBank = bankBalance + unreflected es lo que hay en el banco y ownCash = inBank − reserved es lo disponible, por cuenta y moneda; no sumes CLP y USD. Puede ser negativo sin que la línea esté en uso: overdraftUsed va aparte y un cupo no es dinero. Los fondos no cuentan como ingreso, reembolso, gasto ni presupuesto.",
    ...(await listThirdPartyFunds(deps, userId)),
  }),
  lucaplan_ver_fondo_terceros: (userId, input) => getThirdPartyFund(deps, userId, input.fundId),
  lucaplan_clasificar_fondo_terceros: (userId, input) =>
    follow(userId, () => classifyThirdPartyMovement(deps, userId, { ...input, expected: "credit" }, "assistant")),
  lucaplan_registrar_fondo_terceros: (userId, input) =>
    follow(userId, () => registerThirdPartyDeposit(deps, userId, input, "assistant")),
  lucaplan_devolver_fondo_terceros: (userId, input) =>
    follow(userId, () => classifyThirdPartyMovement(deps, userId, { ...input, expected: "debit" }, "assistant")),
  lucaplan_pagar_con_fondo_terceros: (userId, input) =>
    follow(userId, () => spendThirdPartyFund(deps, userId, input, "assistant")),
  lucaplan_quitar_fondo_terceros: (userId, input) =>
    follow(userId, () => voidThirdPartyEntry(deps, userId, input)),
  lucaplan_asignar_categoria: (userId, input) =>
    categorizeTransaction(deps, userId, input.transactionId, input.categoryId),
  lucaplan_crear_categoria: async (userId, input) => {
    await assertCategoryNameFree(userId, input.name)
    return upsertCategory(deps, userId, input)
  },
  lucaplan_editar_categoria: async (userId, input) => {
    await assertCategoryNameFree(userId, input.name, input.id)
    return upsertCategory(deps, userId, input)
  },
  lucaplan_aprender_categoria: (userId, input) =>
    annotateCorrection(deps, userId, input.transactionId, input),
  lucaplan_ver_movimiento: (userId, input) =>
    getPluginTransaction(userId, input.transactionId, async () => {
      const tx = await deps.transactions.findById(input.transactionId)
      return tx ? isDuplicateInstallmentPayment(deps, userId, tx) : false
    }),
  lucaplan_editar_cuenta: (userId, input) =>
    updateManualAccount(deps, userId, input),
  lucaplan_previsualizar_eliminar_cuenta: (userId, input) =>
    previewManualAccountDeletion(deletionDeps, userId, input.accountId),
  lucaplan_eliminar_cuenta: (userId, input) =>
    deleteManualAccount(deletionDeps, userId, input),
  lucaplan_planificar_periodo: async (userId, input) => {
    const scopedDeps = await scopeBudgetPeriod(deps, userId)
    const period = await getPeriodPlan(scopedDeps, userId, input.year, input.month)
    const plan = {
      ...period,
      budgetCLP: {
        ...period.budgetCLP,
        categories: period.budgetCLP.categories.map((c) => ({
          ...c,
          paceFigure: paceFigure({ ...c, inPlan: true }),
        })),
      },
    }
    const periodConfig = await getBudgetPeriod(scopedDeps, userId)
    if (periodConfig.mode !== "card_cycle") return plan
    const previousYear = input.month === 1 ? input.year - 1 : input.year
    const previousMonth = input.month === 1 ? 12 : input.month - 1
    const previous = await listIncomeCredits(scopedDeps, userId, previousYear, previousMonth)
    return {
      ...plan,
      creditCycleCoverage: {
        explanation: "En modo crédito, los ingresos asociados a un ciclo sirven para liquidar la factura de ese ciclo, incluso si se reciben después del cierre. Los ingresos del ciclo actual respaldan su próxima facturación; no sumes ambos ciclos.",
        previousCycle: { year: previousYear, month: previousMonth },
        previousCycleIncomes: previous,
        verification: "Son abonos de ingreso confirmados; los que el correo no trajo aparecen al conciliar la cartola.",
      },
    }
  },
  lucaplan_ver_configuracion: async (userId) => {
    const [period, paceFrequency, budgetAlerts, dueDays] = await Promise.all([
      getBudgetPeriod(deps, userId),
      getPaceFrequency(deps, userId),
      listBudgetAlerts(deps, userId),
      getDueDays(deps, userId),
    ])
    return {
      scope:
        "Configuración de esta persona en Luca Plan (la que usan la app, los cálculos y las notificaciones). Solo lectura desde el chat: se cambia en Configuración",
      periodMode: period.mode,
      closingOverrides: period.overrides,
      paceFrequency,
      paceFrequencyOptions: PACE_FREQUENCIES,
      budgetAlerts,
      dueDays,
    }
  },
  lucaplan_mostrar: (userId, input) => getChatView(deps, userId, input),
  lucaplan_consultar_avisos_banco: (userId, input, actor) =>
    readBankNotices(actor, () => listBankNotices(bankNoticesDeps(actor), userId, input)),
  lucaplan_leer_evidencia_avisos: (_, input, actor) =>
    readAssistantEvidence(actor, input),
  lucaplan_listar_avisos_pendientes: (_, input, actor) =>
    listAssistantNotices(actor, input),
  lucaplan_revisar_aviso: (_, input, actor) =>
    manageAssistantNotice(actor, { ...input, action: "inspect" }),
  lucaplan_corregir_aviso: (_, input, actor) =>
    manageAssistantNotice(actor, { ...input, action: "correct" }),
  lucaplan_reintentar_aviso_luna: (_, input, actor) =>
    manageAssistantNotice(actor, { ...input, action: "retry" }),
  lucaplan_marcar_aviso_revisado: (_, input, actor) =>
    manageAssistantNotice(actor, { ...input, action: "dismiss" }),
  lucaplan_marcar_avisos_revisados: (_, { items: [notice] }, actor) =>
    manageAssistantNotice(actor, { ...notice, action: "dismiss", clearOnly: true }),
  lucaplan_eliminar_categoria: async (userId, input) => {
    await deleteCategory(deps, userId, input.categoryId)
    return { ok: true }
  },
  lucaplan_medidor_financiero: async (userId, input) => {
    const scopedDeps = await scopeBudgetPeriod(deps, userId)
    const [budget, range, summary] = await Promise.all([
      getBudgetView(scopedDeps, userId, input.year, input.month),
      rangeOf(scopedDeps, userId, input.year, input.month),
      getMonthlySummary(scopedDeps, userId, input.year, input.month),
    ])
    return {
      period: { year: input.year, month: input.month, range },
      currency: "CLP",
      ...calculateFinancialOverview({ cash: summary.inBank, thirdPartyFunds: summary.thirdPartyFunds, ownCash: summary.ownCash, overdraftDebt: summary.overdraftDebt, income: budget.income, spent: budget.spent, committed: budget.committed, reimbursementAdjustment: budget.reimbursementAdjustment }),
      spendable: budget.spendable,
      notice: "El plan descuenta reembolsos vinculados y reserva compromisos sin registrar pagos. Los gastos USD sin dólar observado quedan fuera. spendable.amount es margen para gastar, no efectivo. liquidity refleja los últimos saldos registrados, no una proyección; netPosition usa ownCash, que descuenta la plata de terceros.",
    }
  },
  lucaplan_ver_presupuesto: async (userId, input) => {
    const paceFrequency = await getPaceFrequency(deps, userId)
    const budget = await getBudgetView(deps, userId, input.year, input.month, {
      frequency: paceFrequency,
      today: todayKey(),
    })
    return {
      currency: "CLP",
      notice:
        "Presupuesto de la app en CLP; puede incluir conversión referencial de gastos USD",
      paceFrequency,
      budget: {
        ...budget,
        categories: budget.categories.map((c) => ({
          ...c,
          paceFigure: paceFigure(c),
        })),
      },
    }
  },
  lucaplan_fijar_presupuesto_global: (userId, input) =>
    setMonthlyBudgetFollowing(deps, userId, input),
  lucaplan_fijar_presupuesto_categoria: (userId, input) =>
    setCategoryLimit(deps, userId, input),
  lucaplan_listar_ingresos: async (userId, input) => {
    const [sources, credits] = await Promise.all([
      listIncomeSources(deps, userId, input),
      listIncomeCredits(deps, userId, input.year, input.month),
    ])
    const counted = new Set(sources.flatMap((s) => s.period.credits.map((c) => c.id)))
    return {
      notice:
        "Ingreso del plan por moneda = Σ por programado (mayor entre received y expected) + Σ looseCredits. Al cierre solo cuenta lo recibido. CLP y USD no se suman. Un programado es una expectativa: no es dinero recibido.",
      sources,
      looseCredits: credits.filter((c) => !counted.has(c.id)),
    }
  },
  lucaplan_crear_ingreso_programado: (userId, input) =>
    createIncomeSource(deps, userId, input),
  lucaplan_editar_ingreso_programado: (userId, { id, ...input }) =>
    updateIncomeSource(deps, userId, id, input),
  lucaplan_eliminar_ingreso_programado: (userId, input) => deleteIncomeSource(deps, userId, input.id),
  lucaplan_vincular_abono_ingreso: (userId, input) =>
    linkCreditToIncomeSource(deps, userId, input.transactionId, input.incomeSourceId),
  lucaplan_cambiar_tipo_abono: async (userId, input) =>
    (await changeCreditKind(deps, userId, input)).transaction,
  lucaplan_listar_recurrentes: (userId) => listRecurringView(deps, userId),
  lucaplan_crear_recurrente: (userId, input) =>
    createRecurringTemplate(deps, userId, {
      ...input,
      startDate: new Date(input.startDate),
      endDate: input.endDate ? new Date(input.endDate) : null,
    }),
  lucaplan_editar_recurrente: (userId, input) =>
    updateRecurringTemplate(deps, userId, {
      ...input,
      startDate: new Date(input.startDate),
      endDate: input.endDate ? new Date(input.endDate) : null,
    }),
  lucaplan_activar_recurrente: (userId, input) =>
    setRecurringActive(deps, userId, input),
  lucaplan_eliminar_recurrente: (userId, input) =>
    deleteRecurringTemplate(deps, userId, input.id),
  lucaplan_marcar_pago_recurrente: (userId, input) =>
    setRecurringPeriodPaid(deps, userId, input),
  lucaplan_vincular_pago_recurrente: (userId, input) =>
    follow(userId, () => payRecurringPeriodWith(deps, userId, input)),
  lucaplan_planificar_recurrente: (userId, input) =>
    createPlannedRecurringTemplate(deps, userId, {
      ...input,
      startDate: new Date(input.startDate),
      endDate: input.endDate ? new Date(input.endDate) : null,
    }),
  lucaplan_candidatos_pago_recurrente: (userId, input) =>
    listRecurringCandidates(deps, userId, input.id, input),
  lucaplan_listar_planes_cuotas: (userId) => listInstallmentsView(deps, userId),
  lucaplan_ver_plan_cuotas: async (userId, input) => {
    const plan = (await listInstallmentsView(deps, userId)).find(
      (p) => p.id === input.planId
    )
    if (!plan) throw new PluginReferenceError("planId")
    return plan
  },
  lucaplan_candidatos_pago_cuota: async (userId, input) => {
    const plan = await deps.installments.findById(input.planId)
    if (!plan || plan.userId !== userId)
      throw new PluginReferenceError("planId")
    const item = plan.items.find((i) => i.id === input.itemId)
    if (!item) throw new InstallmentPlanNotFoundError(input.itemId)
    const candidates = await listLinkCandidates(
      deps,
      userId,
      item.dueDate,
      input.accountId
    )
    return {
      planCurrency: plan.currency,
      dueDate: item.dueDate.toISOString().slice(0, 10),
      expectedAmount: item.amount.toMajor(),
      items: candidates.map((c) => ({
        ...c,
        date: c.date.toISOString().slice(0, 10),
        usable: c.amount.currency === plan.currency,
      })),
    }
  },
  lucaplan_crear_plan_cuotas: async (userId, input) => {
    if (input.kind === "card" && !input.projected) {
      const source = await prisma.transaction.findFirst({
        where: {
          id: input.sourceTransactionId!,
          userId,
          accountId: input.accountId,
          direction: "debit",
          status: "confirmed",
          isInternal: false,
          installmentItemId: null,
          recurringTemplateId: null,
          installmentPlanAsSource: { is: null },
        },
        select: { id: true },
      })
      if (!source) throw new NotOwnerError()
    }
    const settings = await getBudgetPeriod(deps, userId)
    const creationDeps = input.kind === "card"
      ? { ...deps, cardClosingOverrides: settings.overrides, cardHolidays: settings.holidays }
      : deps
    return follow(userId, () => createInstallmentPlan(creationDeps, userId, {
      ...input,
      startDate: new Date(input.startDate),
      recurringDate: input.recurringDate ? new Date(input.recurringDate) : undefined,
    }))
  },
  lucaplan_confirmar_plan_proyectado: (userId, input) =>
    follow(userId, () => confirmProjectedInstallment(deps, userId, input)),
  lucaplan_editar_cuota: (userId, input) =>
    follow(userId, () => updateInstallmentItem(deps, userId, {
      ...input,
      dueDate: new Date(input.dueDate),
    })),
  lucaplan_categorizar_plan_cuotas: (userId, input) =>
    setInstallmentPlanCategory(deps, userId, input),
  lucaplan_eliminar_plan_cuotas: (userId, input) =>
    follow(userId, () => deleteInstallmentPlan(deps, userId, input.planId)),
  lucaplan_pagar_cuota: (userId, input) =>
    follow(userId, () => payInstallmentManually(deps, userId, { ...input, date: new Date(input.date) })),
  lucaplan_vincular_pago_cuota: (userId, input) =>
    follow(userId, () => linkTransactionToItem(deps, userId, input)),
  lucaplan_desvincular_pago_cuota: (userId, input) =>
    follow(userId, () => unlinkTransactionFromItem(deps, userId, input)),
  lucaplan_mover_pago_cuota: (userId, input) =>
    follow(userId, () => moveInstallmentPayment(deps, userId, input)),
}

export const pluginFinanceExecutor = {
  async execute(
    actor: PluginActor,
    name: PluginToolName,
    args: Record<string, unknown>
  ): Promise<PluginJsonValue> {
    await ownedReferences(actor.userId, args)
    const handler = handlers[name] as (
      userId: string,
      input: Record<string, unknown>,
      actor: PluginActor
    ) => Promise<unknown>
    return pluginJson(await handler(actor.userId, args, actor))
  },
}

