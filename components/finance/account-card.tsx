import type { CSSProperties, KeyboardEvent } from "react"
import type { AccountDTO } from "@/arch/v1/application/finance-use-cases/finance-read"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import { formatMoney } from "@/lib/finance-format"
import { CARD_VARIANT_BG, resolveCardArt, variantForType } from "@/lib/bank-cards"
import { CreditCard, Landmark } from "lucide-react"
import { cn } from "@/lib/utils"
import { IconTile, ProgressBar } from "./blocks"
import { SyncStatusLine } from "./sync-status-line"

// Barra de cupo DISPONIBLE (cupo de crédito o línea de sobregiro): llena = cupo intacto, se vacía a
// medida que se usa, como una batería. Así "completo" se ve verde y lleno; agotado, corto y rojo.
// Color por los mismos 4 cortes de cuartil que `quartileVar` (el lenguaje de los presupuestos), pero
// con los tokens --card-art-*: tonos claros que se leen sobre el arte (var(--primary) desaparecería
// contra el gradiente azul del banco y var(--success) contra el verde). Recibe el % USADO.
function CapacityBar({ usedPct }: { usedPct: number }) {
  const pct = Math.min(100, Math.max(0, usedPct))
  const color =
    pct < 25
      ? "bg-card-art-ok"
      : pct < 50
        ? "bg-card-art-info"
        : pct < 75
          ? "bg-card-art-warn"
          : "bg-card-art-danger"
  return (
    <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/25">
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none",
          color
        )}
        style={{ width: `${100 - pct}%` }}
      />
    </div>
  )
}

const TYPE_LABEL: Record<string, string> = {
  checking: "Débito",
  savings: "Ahorro",
  credit_card: "Crédito",
  credit_line: "Línea",
  wallet: "Billetera",
  investment: "Inversión",
}

export function accountTypeLabel(type: string) {
  return TYPE_LABEL[type] ?? type
}

// El color acompaña a la cuenta al cambiar de posición, también en el detalle.
export function accountCardBackground(account: AccountDTO): CSSProperties {
  if (!account.color) {
    const variant = variantForType(account.accountType) ?? "debito"
    if (variant === "credito") {
      const key = account.bankName + (account.cardLast4 ?? "")
      const palette = [CARD_VARIANT_BG.credito, "#653660", "#453a98", "#006459"]
      const index = Array.from(key).reduce((sum, c) => sum + c.charCodeAt(0), 0)
      return { background: palette[index % palette.length] }
    }
    return { background: CARD_VARIANT_BG[variant] }
  }
  // Los colores claros necesitan más sombra para leer el texto blanco.
  const hex = account.color.slice(1)
  const dark = /^[a-f0-9]{6}$/i.test(hex) && [0, 2, 4].every(i => parseInt(hex.slice(i, i + 2), 16) < 106)
  return {
    backgroundColor: account.color,
    backgroundImage: dark
      ? "linear-gradient(120deg, #08132a00, #08132a44)"
      : "linear-gradient(120deg, #08132a99, #08132acc)",
  }
}

// Tarjeta de una cuenta: nuestro estilo (gradiente por variante) + el isotipo del banco como
// marca de agua de fondo; encima, banco, saldo, los últimos 4 dígitos reales y el tipo. Clickable
// (opcional) para abrir su detalle.
export function AccountCard({
  account,
  showConnected = false,
  variant = "art",
  onClick,
}: {
  account: AccountDTO
  showConnected?: boolean // distintivo «Conectado»: solo la landing (en la app lo dice la línea de sincronización)
  // «tone» muestra las mismas cifras sobre una superficie sólida.
  variant?: "art" | "tone"
  onClick?: () => void
}) {
  const art = resolveCardArt(account.bankName, account.accountType)
  // Conectada = importada por un banco, cualquiera sea. Comparar contra un banco concreto
  // dejaría las cuentas de los demás como editables (y sus movimientos, borrables a mano).
  const connected = account.provider !== "manual"
  const buckets = account.buckets ?? []
  const cash = buckets.find((b) => b.kind === "cash")
  const balance = cash?.available ?? account.balance
  const currency = (cash?.currency ?? account.currency) as CurrencyCode
  const overdraft = buckets.find((b) => b.kind === "overdraft")
  const overdraftAmount = (amount: number) => formatMoney(amount, overdraft!.currency as CurrencyCode)
  const nat = buckets.find((b) => b.kind === "credit_national")
  const intl = buckets.find((b) => b.kind === "credit_international")
  const isCredit = account.accountType === "credit_card"
  // Cupo protagonista: el nacional (CLP) si existe; si la tarjeta solo tiene internacional, ese.
  // El otro queda como chip — es dato de consulta, no de decisión diaria.
  const primary = nat ?? intl
  const chip = nat && intl ? intl : null
  const usedPct =
    primary && primary.limit > 0 ? (primary.used / primary.limit) * 100 : 0
  // El más antiguo acota de verdad desde cuándo se estima (los buckets sincronizan por separado).
  const estimatedSince =
    account.connectionMethod === "email"
      ? buckets
          .map((b) => b.asOf)
          .filter((d): d is string => !!d)
          .sort()[0]
      : null

  const interactive = onClick
    ? {
        role: "button" as const,
        tabIndex: 0,
        onClick,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            onClick()
          }
        },
      }
    : {}
  const typeLabel = accountTypeLabel(account.accountType)
  const syncLine = estimatedSince ? (
    `Saldo estimado desde ${new Date(estimatedSince).toLocaleDateString("es-CL")}`
  ) : connected && account.lastSyncedAt ? (
    <SyncStatusLine lastSyncedAt={account.lastSyncedAt} className="text-ink-3" />
  ) : null

  if (variant === "tone") {
    return (
      <div
        {...interactive}
        className={cn(
          "flex min-h-40 w-full min-w-0 flex-col gap-2 rounded-lg bg-secondary p-4 text-left",
          onClick && "press cursor-pointer hover:bg-surface-3"
        )}
      >
        <span className="flex min-w-0 items-center gap-3">
          <IconTile>{isCredit ? <CreditCard /> : <Landmark />}</IconTile>
          <span className="truncate font-semibold">{account.bankName || account.name}</span>
        </span>
        {isCredit && primary ? (
          <span className="flex flex-col">
            <span className="text-caption text-ink-3">Cupo disponible</span>
            <span className="text-title font-semibold whitespace-nowrap">
              {formatMoney(primary.available, primary.currency as CurrencyCode)}
            </span>
            {chip && (
              <span className="text-callout whitespace-nowrap text-ink-2">
                Internacional {formatMoney(chip.available, chip.currency as CurrencyCode)}
              </span>
            )}
          </span>
        ) : (
          <span className="flex flex-col">
            <span className="text-caption text-ink-3">Saldo</span>
            <span
              className={cn(
                "text-title font-semibold whitespace-nowrap",
                balance < 0 && "text-destructive"
              )}
            >
              {formatMoney(balance, currency)}
            </span>
          </span>
        )}
        {isCredit && primary && primary.limit > 0 && (
          <>
            <ProgressBar
              value={primary.used}
              max={primary.limit}
              decorative
              label={`Cupo usado de ${account.bankName || account.name}`}
            />
            <span className="text-callout text-ink-2">
              Usado {formatMoney(primary.used, primary.currency as CurrencyCode)} de{" "}
              {formatMoney(primary.limit, primary.currency as CurrencyCode)}
            </span>
          </>
        )}
        {!isCredit && overdraft && overdraft.limit > 0 && (
          <>
            <ProgressBar
              value={overdraft.used}
              max={overdraft.limit}
              tone={overdraft.used > 0 ? "warn" : "default"}
              decorative
              label={`Sobregiro usado de ${account.bankName || account.name}`}
            />
            <span className="text-callout text-ink-2">
              {overdraft.used > 0
                ? `Sobregiro usado ${overdraftAmount(overdraft.used)} de ${overdraftAmount(overdraft.limit)}`
                : `Sobregiro ${overdraftAmount(overdraft.limit)} disponible`}
            </span>
          </>
        )}
        <span className="mt-auto flex flex-col gap-0.5 pt-1 text-caption text-ink-3">
          <span className="truncate">
            {account.cardLast4 ? `•••• ${account.cardLast4}` : account.name} <span className="ml-2">{typeLabel}</span>
          </span>
          {syncLine}
        </span>
      </div>
    )
  }

  return (
    <div
      {...interactive}
      className={cn(
        "account-card relative flex min-h-44 w-full flex-col justify-between gap-3 overflow-hidden rounded-xl p-5 text-white",
        onClick &&
          "cursor-pointer transition-transform duration-150 ease-out motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.98] motion-reduce:transition-none"
      )}
      style={accountCardBackground(account)}
    >
      {art && (
        // Monograma propio del banco, grande y tenue, a la derecha, como marca de agua (sin logo de terceros).
        <span
          aria-hidden
          // Excepción a la escala tipográfica: es arte decorativo (aria-hidden), no texto que se lee.
          className="pointer-events-none absolute top-1/2 -right-3 -translate-y-1/2 text-8xl leading-none font-semibold text-white/12 select-none"
        >
          {art.monogram}
        </span>
      )}

      <div className="relative flex items-start justify-between gap-2">
        <div className="min-w-0 truncate text-body font-semibold [text-shadow:0_1px_3px_rgb(0_0_0/0.45)]">
          {account.bankName || account.name}
        </div>
        {showConnected && connected && (
          <span className="flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2 py-0.5 text-caption font-semibold">
            <span aria-hidden className="size-1.5 rounded-full bg-card-art-ok" />
            Conectado
          </span>
        )}
      </div>

      {isCredit && primary ? (
        // Crédito: UN héroe (el cupo disponible principal) + el otro cupo como chip, y el uso como
        // barra + frase. Misma gramática que la rama corriente: etiqueta → número grande → contexto.
        <div className="relative">
          <div className="text-caption text-white/85">Cupo disponible</div>
          <div className="text-title font-semibold [text-shadow:0_1px_3px_rgb(0_0_0/0.45)]">
            {formatMoney(primary.available, primary.currency as CurrencyCode)}
          </div>
          {/* El cupo secundario va DEBAJO, no al lado: en la misma línea, dos montos largos
              (CLP de siete dígitos + USD) se salen del ancho de la tarjeta. */}
          {chip && (
            <span className="tabular mt-1.5 inline-block rounded-lg bg-white/15 px-2 py-0.5 text-caption">
              {formatMoney(chip.available, chip.currency as CurrencyCode)}
            </span>
          )}
          {primary.limit > 0 && (
            <>
              <CapacityBar usedPct={usedPct} />
              <div className="tabular mt-1 text-caption text-white/85">
                Usado{" "}
                {formatMoney(
                      primary.used,
                      primary.currency as CurrencyCode
                    )}{" "}
                de{" "}
                {formatMoney(
                      primary.limit,
                      primary.currency as CurrencyCode
                    )}
              </div>
            </>
          )}
        </div>
      ) : (
        // Cuenta corriente (cash + sobregiro) o cuenta manual (saldo simple).
        <div className="relative">
          <div className="text-caption text-white/85">Saldo</div>
          <div
            className={cn(
              "text-title font-semibold [text-shadow:0_1px_3px_rgb(0_0_0/0.45)]",
              balance < 0 && "text-card-art-danger"
            )}
          >
            {formatMoney(balance, currency)}
          </div>
          {/* Solo si la cuenta TIENE línea de sobregiro (limit > 0): mismo lenguaje que el cupo. */}
          {overdraft && overdraft.limit > 0 && (
            <>
              <CapacityBar usedPct={(overdraft.used / overdraft.limit) * 100} />
              <div className="tabular mt-1 text-caption text-white/85">
                {overdraft.used > 0 ? (
                  <>
                    Sobregiro usado{" "}
                    {overdraftAmount(overdraft.used)} de{" "}
                    {overdraftAmount(overdraft.limit)}
                  </>
                ) : (
                  <>
                    Sobregiro {overdraftAmount(overdraft.limit)}{" "}
                    disponible
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <div className="relative space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-caption text-white/85">
          <span className="tabular truncate tracking-widest">
            {account.cardLast4 ? `•••• ${account.cardLast4}` : account.name}
          </span>
          <span className="shrink-0">
            {accountTypeLabel(account.accountType)}
          </span>
        </div>
        {estimatedSince ? (
          <div className="text-caption text-white/85">
            Saldo estimado desde{" "}
            {new Date(estimatedSince).toLocaleDateString("es-CL")}
          </div>
        ) : connected && account.lastSyncedAt ? (
          <SyncStatusLine lastSyncedAt={account.lastSyncedAt} />
        ) : null}
      </div>
    </div>
  )
}
