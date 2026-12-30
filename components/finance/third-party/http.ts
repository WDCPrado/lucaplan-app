import type {
  MovementThirdPartyDTO,
  ThirdPartyFundDetailDTO,
  ThirdPartyFundDTO,
} from "@/arch/v1/application/finance-use-cases/third-party-fund-use-cases"
import type { ClassifyThirdPartyInput, SpendThirdPartyInput } from "@/lib/schemas/third-party-fund"
import { financeResponseError } from "../finance-form-field"

async function call<T>(url: string, fallback: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init })
  if (!res.ok) throw new Error(await financeResponseError(res, fallback))
  return res.json()
}

const post = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
})

export const getFund = (fundId: string, signal?: AbortSignal) =>
  call<ThirdPartyFundDetailDTO>(`/api/third-party-funds/${fundId}`, "No se pudo cargar el historial.", { signal })

export const getMovementFund = (transactionId: string, signal?: AbortSignal) =>
  call<MovementThirdPartyDTO>(
    `/api/transactions/${transactionId}/third-party`,
    "No se pudieron cargar los fondos de terceros.",
    { signal }
  )

export const classifyMovement = (transactionId: string, body: ClassifyThirdPartyInput) =>
  call<{ fund: ThirdPartyFundDTO }>(
    `/api/transactions/${transactionId}/third-party`,
    "No se pudo guardar en el fondo.",
    post(body)
  )

export const spendFund = (transactionId: string, body: SpendThirdPartyInput) =>
  call<{ fund: ThirdPartyFundDTO }>(
    `/api/transactions/${transactionId}/third-party/spend`,
    "No se pudo conectar el gasto.",
    post(body)
  )

export const voidEntry = (entryId: string, reason: string) =>
  call<{ fund: ThirdPartyFundDTO }>(
    `/api/third-party-funds/entries/${entryId}/void`,
    "No se pudo quitar del fondo.",
    post({ reason })
  )
