
import { prisma } from "../../../../arch/v1/infrastructure/database/prisma/client.ts"
import { DEMO_EMAIL, DEVELOPMENT_DEMO_ID, demoEnvironment, isDevelopmentDemoUser } from "../../../../lib/pr-demo.ts"
import { randomUUID } from "node:crypto"

export type DemoContext = {
  prisma: typeof prisma
  userId: string
  checkingId: string
  creditCardId: string
  nationalBucketId: string
  internationalBucketId: string
  categoryId: Map<string, string>
}

const EXPENSE_CATEGORIES: [string, string, string, number, string][] = [
  ["Supermercado", "ShoppingCart", "#f59e0b", 250000, "Compras de supermercado y almacén: Lider, Jumbo, Unimarc, ferias."],
  ["Comida", "UtensilsCrossed", "#ef4444", 120000, "Restaurantes, delivery y cafés: Rappi, Uber Eats, PedidosYa."],
  ["Transporte", "Bus", "#38bdf8", 80000, "Micro, metro, Uber, bencina, TAG y estacionamientos."],
  ["Suscripciones", "CreditCard", "#8b5cf6", 45000, "Servicios mensuales: streaming, música, nube, gimnasio."],
  ["Cuentas", "Receipt", "#0ea5e9", 180000, "Servicios básicos del hogar: luz, agua, gas, internet, gastos comunes."],
  ["Salud", "HeartPulse", "#22c55e", 60000, "Farmacia, consultas médicas, dentista, exámenes."],
  ["Compras", "ShoppingBag", "#ec4899", 90000, "Ropa, tecnología y compras del hogar que no son del mes a mes."],
  ["Entretención", "Popcorn", "#a855f7", 55000, "Cine, panoramas, salidas y hobbies."],
]

const MOVEMENTS: [number, string, number, string | null, "debit" | "credit"][] = [
  [2, "Pago:lider Vitacura", 48990, "Supermercado", "debit"],
  [3, "MERCPAGO*UBER TRIP", 6400, "Transporte", "debit"],
  [4, "DL*RAPPI CHILE", 13590, "Comida", "debit"],
  [5, "Pago:enel distribucion", 38450, "Cuentas", "debit"],
  [6, "Pago:aguas andinas", 21300, "Cuentas", "debit"],
  [7, "Pago:copec pronto", 32000, "Transporte", "debit"],
  [8, "FARMACIA CRUZ VERDE", 18740, "Salud", "debit"],
  [9, "Pago:unimarc Providencia", 27650, "Supermercado", "debit"],
  [10, "MERCADOPAGODUNKIN", 6750, "Comida", "debit"],
  [11, "CINEHOYTS LA REINA", 14000, "Entretención", "debit"],
  [12, "Pago:falabella plaza egana", 59990, "Compras", "debit"],
  [13, "COMPRA WEB 4821 PAYU", 15990, null, "debit"],
  [14, "Transferencia de Camila", 45000, null, "credit"],
  [15, "Pago:jumbo costanera", 62480, "Supermercado", "debit"],
  [17, "Pago:metro tarjeta bip", 12000, "Transporte", "debit"],
  [18, "SUSHI ITTO LOS LEONES", 24900, "Comida", "debit"],
  [20, "AMAZON MKTPLACE", 34500, "Compras", "debit"],
  [22, "Pago:integramedica", 45000, "Salud", "debit"],
  [24, "Pago:lider express", 19870, "Supermercado", "debit"],
  [26, "Pago:sodimac homecenter", 28990, "Compras", "debit"],
]

const RECURRING: [string, string, number, number, string][] = [
  ["Netflix", "Pago:netflix.com", 12900, 8, "Suscripciones"],
  ["Spotify", "SPOTIFY P2B4RT", 5990, 16, "Suscripciones"],
  ["Internet hogar", "Pago:vtr internet", 29990, 19, "Cuentas"],
]

async function resolveUser(email: string, nombre: string) {
  const shared = demoEnvironment(process.env) === "development"
  if (shared && email !== DEMO_EMAIL) throw new Error("Correo de cuenta demo inválido.")
  const existing = await prisma.user.findUnique({ where: { email } })
  if (!existing) {
    const user = await prisma.user.create({
      data: {
        id: shared ? DEVELOPMENT_DEMO_ID : randomUUID(),
        name: nombre, email, role: "USER", onboardingCompletedAt: new Date(),
      },
    })
    return { id: user.id, fresh: true }
  }
  if (shared && !isDevelopmentDemoUser(existing)) {
    throw new Error("No se puede resembrar la cuenta demo: identidad o rol inesperado.")
  }
  await prisma.user.update({ where: { id: existing.id }, data: { name: nombre } })
  const completo = await prisma.bank.count({ where: { userId: existing.id } })
  if (completo > 0 && process.env.SEED_DEMO_FORCE !== "1") {
    return { id: existing.id, fresh: false }
  }
  await prisma.emailMailbox.deleteMany({ where: { userId: existing.id } })
  await prisma.bankConnectionMethod.deleteMany({ where: { userId: existing.id } })
  await prisma.ownTransferTarget.deleteMany({ where: { userId: existing.id } })
  await prisma.userSetting.deleteMany({ where: { userId: existing.id, key: "own_transfer_rut_hash" } })
  await prisma.bank.deleteMany({ where: { userId: existing.id } })
  await prisma.monthlyBudget.deleteMany({ where: { userId: existing.id } })
  return { id: existing.id, fresh: true }
}

export async function seed({
  email,
  nombre,
}: {
  email: string
  nombre: string
}): Promise<DemoContext | null> {
  const now = new Date()
  const year = now.getUTCFullYear()
  const month = now.getUTCMonth() + 1
  const today = now.getUTCDate()
  const prev = new Date(Date.UTC(year, month - 2, 1))
  const prevYear = prev.getUTCFullYear()
  const prevMonth = prev.getUTCMonth() + 1

  const { id: userId, fresh } = await resolveUser(email, nombre)
  if (!fresh) {
    console.log(
      `[seed] ${email} ya tiene datos — no se toca (SEED_DEMO_FORCE=1 para rehacerlo).`
    )
    return null
  }

  await prisma.category.deleteMany({ where: { userId } })

  const bank = await prisma.bank.create({
    data: { userId, name: "Banco de Chile" },
  })

  const checking = await prisma.financialAccount.create({
    data: {
      userId,
      bankId: bank.id,
      name: "Cuenta corriente",
      accountType: "checking",
      currency: "CLP",
      balance: 842350,
      cardLast4: "4821",
    },
  })

  const creditCard = await prisma.financialAccount.create({
    data: {
      userId,
      bankId: bank.id,
      name: "Tarjeta de crédito",
      accountType: "credit_card",
      currency: "CLP",
      balance: -487600,
      cardLast4: "7734",
    },
  })

  await prisma.balanceBucket.createMany({
    data: [
      {
        userId,
        accountId: creditCard.id,
        kind: "credit_national",
        currency: "CLP",
        limitAmount: 3000000,
        used: 487600,
        available: 2512400,
        asOf: now,
      },
      {
        userId,
        accountId: creditCard.id,
        kind: "credit_international",
        currency: "USD",
        limitAmount: 1500,
        used: 128.4,
        available: 1371.6,
        asOf: now,
      },
    ],
  })

  const categoryId = new Map<string, string>()
  for (const [name, icon, color, limitAmount, description] of EXPENSE_CATEGORIES) {
    const cat = await prisma.category.create({
      data: { userId, name, icon, color, description, type: "expense" },
    })
    categoryId.set(name, cat.id)
    await prisma.categoryLimit.createMany({
      data: ["calendar", "card_cycle"].map(mode => ({ categoryId: cat.id, mode, year, month, limitAmount })),
    })
  }

  const salaryCategory = await prisma.category.create({
    data: {
      userId,
      name: "Sueldo",
      type: "income",
      icon: "Wallet",
      color: "#22c55e",
      description: "Remuneración mensual del trabajo dependiente.",
    },
  })

  await prisma.monthlyBudget.createMany({
    data: ["calendar", "card_cycle"].flatMap(mode => [
      { userId, mode, year, month, globalLimit: 1000000 },
      { userId, mode, year: prevYear, month: prevMonth, globalLimit: 950000 },
    ]),
  })

  const bankKinds = (direction: "debit" | "credit") => ({
    origin: "email",
    creditKind: direction === "credit" ? "reimbursement" : null,
  })
  const movementRows = [
    ...MOVEMENTS.filter(([day]) => day <= today).map(
      ([day, description, amount, cat, direction]) => ({
        userId,
        accountId: checking.id,
        categoryId: cat ? categoryId.get(cat)! : null,
        transactionDate: new Date(Date.UTC(year, month - 1, day)),
        description,
        amount,
        currency: "CLP",
        direction,
        reviewed: cat !== null,
        ...bankKinds(direction),
      })
    ),
    ...MOVEMENTS.slice(0, 12).map(([day, description, amount, cat, direction]) => ({
      userId,
      accountId: checking.id,
      categoryId: cat ? categoryId.get(cat)! : null,
      transactionDate: new Date(Date.UTC(prevYear, prevMonth - 1, day)),
      description,
      amount: Math.round(amount * 0.92),
      currency: "CLP",
      direction,
      reviewed: cat !== null,
      ...bankKinds(direction),
    })),
  ]
  await prisma.transaction.createMany({ data: movementRows })

  const salarySource = await prisma.incomeSource.create({
    data: {
      userId,
      name: "Sueldo",
      categoryId: salaryCategory.id,
      currency: "CLP",
      amount: 1400000,
      dayOfMonth: 5,
      startsOn: new Date(Date.UTC(prevYear, prevMonth - 1, 1)),
    },
  })
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  await prisma.incomeSource.create({
    data: {
      userId,
      name: "Cuota Viaje Jo",
      categoryId: salaryCategory.id,
      currency: "CLP",
      amount: 165114,
      dayOfMonth: 28,
      startsOn: new Date(Date.UTC(year, month - 1, 1)),
      endsOn: new Date(Date.UTC(nextYear, nextMonth, 0)),
      amounts: { create: { year: nextYear, month: nextMonth, amount: 53448 } },
    },
  })

  await prisma.transaction.createMany({
    data: [
      { year, month, amount: 1200000 },
      { year: prevYear, month: prevMonth, amount: 1350000 },
    ].map(({ year: y, month: m, amount }) => ({
      userId,
      accountId: checking.id,
      categoryId: salaryCategory.id,
      origin: "email",
      creditKind: "income",
      incomeSourceId: salarySource.id,
      transactionDate: new Date(Date.UTC(y, m - 1, 5)),
      description: "Abono Sueldo",
      amount,
      currency: "CLP",
      direction: "credit",
      reviewed: true,
    })),
  })

  for (const [label, description, baseAmount, dayOfMonth, cat] of RECURRING) {
    await prisma.recurringTemplate.create({
      data: {
        userId,
        accountId: checking.id,
        categoryId: categoryId.get(cat)!,
        label,
        description,
        direction: "debit",
        baseAmount,
        currency: "CLP",
        dayOfMonth,
        startDate: new Date(Date.UTC(prevYear, prevMonth - 1, 1)),
      },
    })
  }

  const plans: [string, string, string, number, number, number, string][] = [
    ["card", "Notebook Lenovo", creditCard.id, 899990, 12, 3, "Compras"],
    ["loan", "Crédito de consumo", checking.id, 2400000, 24, 8, "Cuentas"],
  ]
  for (const [
    kind,
    description,
    accountId,
    totalAmount,
    count,
    elapsed,
    cat,
  ] of plans) {
    const start = new Date(Date.UTC(year, month - 1 - elapsed, 5))
    const amount = Math.round(totalAmount / count)
    await prisma.installmentPlan.create({
      data: {
        userId,
        kind,
        accountId,
        categoryId: categoryId.get(cat)!,
        description,
        totalAmount,
        currency: "CLP",
        installmentsCount: count,
        startDate: start,
        dayOfMonth: 5,
        items: {
          create: Array.from({ length: count }, (_, i) => ({
            index: i + 1,
            dueDate: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 5)),
            amount: i === count - 1 ? totalAmount - amount * (count - 1) : amount,
            paidOutsideApp: i < elapsed,
          })),
        },
      },
    })
  }

  console.log(
    `[seed] ${email} sembrado — 2 cuentas, ${EXPENSE_CATEGORIES.length + 1} categorías, ` +
      `presupuesto ${month}/${year}, ${movementRows.length + 2} movimientos, ${RECURRING.length} recurrentes, ${plans.length} planes de cuotas.`
  )

  const bucketOf = async (kind: string) =>
    (await prisma.balanceBucket.findFirstOrThrow({ where: { userId, accountId: creditCard.id, kind } })).id
  return {
    prisma,
    userId,
    checkingId: checking.id,
    creditCardId: creditCard.id,
    nationalBucketId: await bucketOf("credit_national"),
    internationalBucketId: await bucketOf("credit_international"),
    categoryId,
  }
}
