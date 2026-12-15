import {
  ownTransferActionSchema,
  type OwnTransferAction,
  type OwnTransferView,
} from "@/lib/own-transfer-schemas"
import { financeResponseError } from "../finance-form-field"

export async function ownTransfersRequest(
  action?: OwnTransferAction,
  signal?: AbortSignal
): Promise<OwnTransferView> {
  const response = await fetch("/api/own-transfers", {
    cache: "no-store",
    signal,
    ...(action
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(ownTransferActionSchema.parse(action)),
        }
      : {}),
  })
  if (!response.ok)
    throw new Error(
      await financeResponseError(
        response,
        "No se pudieron cargar los traspasos propios. Intenta nuevamente."
      )
    )
  return response.json()
}
