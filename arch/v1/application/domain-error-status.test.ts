import { test } from "node:test"
import assert from "node:assert/strict"
import { domainErrorStatus } from "./domain-error-status.ts"
import { CurrencyMismatchError } from "../domain/finance/money.ts"
import { InvalidPushEndpointError } from "../domain/notifications/push.domain.ts"
import { SelfTargetError, UserNotFoundError } from "../domain/user/user.domain.ts"
import {
  BankAlreadyLinkedError,
  BankLabelRequiredError,
} from "../domain/finance/email-connection.domain.ts"
import { InvalidRecurringUrlError } from "../domain/finance/recurring.domain.ts"
import { UnknownBankError } from "./finance-use-cases/bank-email-registry.ts"
import { StalePreviewError } from "../domain/finance/bank-reconciliation.domain.ts"
import { PluginRejection } from "./plugin-use-cases/plugin-tools.ts"

test("Cada error de dominio que llega por withUser tiene su status y deja pasar su mensaje", () => {
  const cases: [Error, number][] = [
    [new InvalidPushEndpointError(), 400],
    [new UnknownBankError("x"), 400],
    [new InvalidRecurringUrlError("Escribe un enlace válido"), 400],
    [new UserNotFoundError("u1"), 404],
    [new BankAlreadyLinkedError(), 409],
    [new StalePreviewError(), 409],
    [new SelfTargetError("banear"), 422],
    [new BankLabelRequiredError(), 422],
    [new PluginRejection("La compensación excede el saldo libre del gasto o abono"), 422],
  ]
  for (const [error, status] of cases) assert.equal(domainErrorStatus(error), status, error.name)
  assert.equal(domainErrorStatus(new CurrencyMismatchError("CLP", "USD")), null)
})

test("Un error que no es de dominio no tiene status: withUser lo oculta como 500", () => {
  assert.equal(domainErrorStatus(new Error("select * from user")), null)
})
