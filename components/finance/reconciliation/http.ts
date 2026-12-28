import {
  reconciliationPreviewSchema,
  reconciliationProposalSchema,
  type BankReconciliationInput,
  type ReconciliationPreview,
  type ReconciliationProposal,
} from "@/lib/schemas/bank-reconciliation"
import { financeResponseError } from "../finance-form-field"
import { ApiError } from "../onboarding/http"

export { ApiError }
export type { ReconciliationPreview, ReconciliationProposal }

export const isStalePreview = (e: unknown) =>
  e instanceof ApiError && e.status === 409


export type ReconcileInput = Omit<BankReconciliationInput, "accountId">

async function post(url: string, init: RequestInit) {
  const res = await fetch(url, { method: "POST", cache: "no-store", ...init })
  if (!res.ok)
    throw new ApiError(
      await financeResponseError(
        res,
        "No se pudo completar. Vuelve a intentarlo."
      ),
      res.status
    )
  return res.json()
}
const json = (body: unknown): RequestInit => ({
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
})

export async function readStatement(
  accountId: string,
  file: File
): Promise<ReconciliationProposal> {
  const body = new FormData()
  body.append("file", file)
  return reconciliationProposalSchema.parse(
    await post(`/api/accounts/${accountId}/statement`, {
      body,
      headers: { "X-Luca-Statement": "2" },
    })
  )
}

export async function previewReconciliation(
  accountId: string,
  input: ReconcileInput
): Promise<ReconciliationPreview> {
  return reconciliationPreviewSchema.parse(
    await post(`/api/accounts/${accountId}/reconciliation`, json(input))
  )
}

export async function applyReconciliation(
  accountId: string,
  input: ReconcileInput,
  previewToken: string
): Promise<ReconciliationPreview> {
  return reconciliationPreviewSchema.parse(
    await post(
      `/api/accounts/${accountId}/reconciliation`,
      json({ ...input, previewToken })
    )
  )
}
