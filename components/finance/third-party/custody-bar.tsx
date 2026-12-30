import { formatMoney } from "@/lib/finance-format"
import { cn } from "@/lib/utils"
import type { CurrencyCode } from "@/arch/v1/domain/finance/money"
import type { ThirdPartyAccountDTO } from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"

export function CustodyBar({ account }: { account: ThirdPartyAccountDTO }) {
  const own = Math.max(0, account.ownCash)
  const missing = Math.min(account.shortfall, account.reserved)
  const parts = [
    { label: "De terceros, en la cuenta", amount: account.reserved - missing, color: "bg-committed-bar" },
    { label: "De terceros, falta", amount: missing, color: "bar-overflow bg-spent-high" },
    { label: "Caja propia", amount: own, color: "bg-remaining" },
  ].filter((part) => part.amount > 0)
  if (!parts.length) return null
  return (
    <div>
      <div aria-hidden className="mx-0.5 flex h-4 -skew-x-[14deg] gap-0.5">
        {parts.map((part) => (
          <i
            key={part.label}
            style={{ flex: `${part.amount} 1 0%` }}
            className={cn("bar-grow block min-w-1", part.color)}
          />
        ))}
      </div>
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        {parts.map((part) => (
          <div key={part.label} className="min-w-0">
            <dt className="flex items-center gap-1.5 text-caption text-ink-2">
              <i aria-hidden className={cn("block h-2.5 w-2 -skew-x-[14deg]", part.color)} />
              {part.label}
            </dt>
            <dd className="text-body font-semibold whitespace-nowrap tabular-nums">
              {formatMoney(part.amount, account.currency as CurrencyCode)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
