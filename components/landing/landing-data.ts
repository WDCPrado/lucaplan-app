// Datos de ejemplo de la landing, tipados con los DTO reales para que los componentes de la app
// (AccountCard, MovementRow, SpendPaceChart) los pinten tal cual en el dashboard.
// Las cifras del plan se derivan de las listas: la landing nunca se contradice entre secciones.
import type {
  AccountDTO,
  SpendableDTO,
  TransactionDTO,
} from "@/arch/v1/application/finance-use-cases/finance-read"

export const GITHUB_URL = "https://github.com/WDCPrado/lucaplan-app"
export const LINKEDIN_URL =
  "https://www.linkedin.com/in/welliton-da-costa-prado-5050b4251"

export const cta = {
  create: { href: "/login", label: "Crear mi cuenta" },
  enter: { href: "/login", label: "Entrar" },
}

function tx(
  id: string,
  description: string,
  amount: number,
  category: [name: string, icon: string]
): TransactionDTO {
  return {
    id,
    accountId: "demo",
    currency: "CLP",
    editable: false,
    description,
    amount,
    direction: "debit",
    date: "",
    status: "confirmed",
    categoryId: category[0],
    categoryName: category[0],
    categoryIcon: category[1],
    categoryColor: "var(--primary)",
    remaining: null,
    categoryLimit: null,
  }
}

// Ritmo por categoría (débito, mes calendario). `committed` = recurrentes y cuotas por cobrar.
export const categories = [
  { name: "Supermercado", limit: 420000, used: 268450, committed: 0 },
  { name: "Comida", limit: 150000, used: 112900, committed: 0 },
  { name: "Transporte", limit: 90000, used: 41300, committed: 0 },
  { name: "Cuentas", limit: 800000, used: 588900, committed: 43980 },
  { name: "Ocio", limit: 80000, used: 51200, committed: 9990 },
  { name: "Tecnología", limit: 110000, used: 45000, committed: 58000 },
] as const

// Ciclo de tarjeta: la misma persona en modo crédito, con sus propios topes heredados.
export const creditCategories = [
  { name: "Supermercado", limit: 300000, used: 187600, committed: 0 },
  { name: "Comida", limit: 120000, used: 131400, committed: 0 },
  { name: "Ocio", limit: 60000, used: 18990, committed: 9990 },
  { name: "Tecnología", limit: 70000, used: 0, committed: 58000 },
] as const

export const recurring = [
  { label: "Arriendo", meta: "Cuentas", amount: 520000, note: "Pagado", paid: true },
  { label: "Plan celular", meta: "Cuentas", amount: 18990, note: "Cobra el 22 nov", paid: false },
  { label: "Internet hogar", meta: "Cuentas", amount: 24990, note: "Cobra el 25 nov", paid: false },
  { label: "Netflix", meta: "Ocio", amount: 9990, note: "Cobra mañana", paid: false },
] as const

export const installments = [
  { label: "iPhone 16", meta: "Cuota 4 de 12", monthly: 58000, outstanding: 522000, progress: 25, paid: false },
  { label: "Notebook Lenovo", meta: "Cuota 6 de 6", monthly: 45000, outstanding: 0, progress: 100, paid: true },
] as const

const recurringPending = recurring.filter((r) => !r.paid).reduce((s, r) => s + r.amount, 0)
const installmentsPending = installments.filter((i) => !i.paid).reduce((s, i) => s + i.monthly, 0)

export const plan = (() => {
  const income = 1850000
  const spent = categories.reduce((s, c) => s + c.used, 0)
  const committed = recurringPending + installmentsPending
  const margin = income - spent - committed
  const plannedLeft = categories.reduce((s, c) => s + (c.limit - c.used - c.committed), 0)
  const spendable: SpendableDTO = {
    amount: Math.min(margin, plannedLeft),
    margin,
    plannedLeft,
    limitedBy: plannedLeft <= margin ? "plan" : "margin",
  }
  return {
    income,
    limit: categories.reduce((s, c) => s + c.limit, 0),
    spent,
    committed,
    spendable,
    recurringPending,
    installmentsPending,
  }
})()

// Curva del Inicio: noviembre, hoy es el día 18. Gasto de ritmo por día: sin los pagos que saldan
// una recurrente o una cuota (el arriendo y la última cuota del notebook). Pesos fijos para que el
// SSR y el cliente dibujen lo mismo.
const weights = [3, 1, 0, 5, 2, 2, 4, 6, 1, 0, 3, 2, 5, 2, 1, 4, 3, 2]
const commitmentPayments =
  recurring.filter((r) => r.paid).reduce((s, r) => s + r.amount, 0) +
  installments.filter((i) => i.paid).reduce((s, i) => s + i.monthly, 0)
const paceSpent = plan.spent - commitmentPayments
const wSum = weights.reduce((s, w) => s + w, 0)
// Redondear el acumulado evita que el último punto difiera del disponible del plan.
const accumulated = weights.map((_, i) =>
  Math.round(weightThrough(i) * paceSpent / wSum)
)
function weightThrough(i: number) {
  return weights.slice(0, i + 1).reduce((sum, weight) => sum + weight, 0)
}
export const pace = {
  days: Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`),
  spend: Array.from({ length: 30 }, (_, i) =>
    i < weights.length ? accumulated[i] - (accumulated[i - 1] ?? 0) : 0
  ),
  limit: plan.spendable.amount + paceSpent,
  lastIndex: weights.length - 1,
  daysLeft: 30 - weights.length,
}

export const purchase = tx("h1", "Jumbo Costanera Center", 48230, ["Supermercado", "ShoppingCart"])
export const topUp = tx("h3", "Carga Bip!", 10000, ["Transporte", "Bus"])

// Glosas crudas del aviso del banco y cómo quedan categorizadas.
export const rawToCategorized: { raw: string; tx: TransactionDTO }[] = [
  { raw: "Pago:payu *uber eats", tx: tx("ai1", "Uber Eats", 14990, ["Comida", "Utensils"]) },
  { raw: "Pago:red Movilidad San", tx: tx("ai2", "Red Movilidad", 815, ["Transporte", "Bus"]) },
  { raw: "Pago:enel Distribucion", tx: tx("ai3", "Enel", 38420, ["Cuentas", "Receipt"]) },
  { raw: "Pago:cine Hoyts La Reina", tx: tx("ai4", "Cine Hoyts", 11800, ["Ocio", "Film"]) },
  { raw: "COMPRA JUMBO COSTANERA", tx: purchase },
]

function account(a: Partial<AccountDTO> & Pick<AccountDTO, "id" | "bankName" | "name" | "accountType" | "buckets">): AccountDTO {
  return {
    bankId: "demo",
    currency: "CLP",
    balance: 0,
    color: null,
    cardLast4: null,
    provider: "bancochile",
    connectionMethod: "email",
    lastSyncedAt: null,
    ...a,
  }
}

export const accounts: AccountDTO[] = [
  account({
    id: "demo-credit",
    bankName: "Banco de Chile",
    name: "Tarjeta de crédito",
    accountType: "credit_card",
    cardLast4: "2140",
    buckets: [
      { kind: "credit_national", currency: "CLP", limit: 3500000, used: 421300, available: 3078700, asOf: null },
      { kind: "credit_international", currency: "USD", limit: 2500, used: 305.4, available: 2194.6, asOf: null },
    ],
  }),
  account({
    id: "demo-checking",
    bankName: "Banco de Chile",
    name: "Cuenta corriente",
    accountType: "checking",
    balance: 1248500,
    cardLast4: "8901",
    buckets: [
      { kind: "cash", currency: "CLP", limit: 0, used: 0, available: 1248500, asOf: null },
      { kind: "overdraft", currency: "CLP", limit: 1000000, used: 0, available: 1000000, asOf: null },
    ],
  }),
  account({
    id: "demo-bice",
    bankName: "Banco BICE",
    name: "Tarjeta de crédito",
    accountType: "credit_card",
    cardLast4: "7712",
    provider: "bice",
    buckets: [
      { kind: "credit_national", currency: "CLP", limit: 1800000, used: 212450, available: 1587550, asOf: null },
      { kind: "credit_international", currency: "USD", limit: 1000, used: 42.9, available: 957.1, asOf: null },
    ],
  }),
]
