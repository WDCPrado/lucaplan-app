import assert from "node:assert/strict"
import { test } from "node:test"
import { isDeepStrictEqual } from "node:util"
import { POLICY_CHANGED_AT } from "../../domain/privacy/policy-notice.domain.ts"
import type { UserSettingRepository } from "../../domain/user/user-settings.domain.ts"
import { dismissPolicyNotice, pendingPolicyNotice } from "./policy-notice-use-cases.ts"

const cambio = Date.parse(POLICY_CHANGED_AT)
type Persona = { creada: number; cerro: string | null }

function restriccionesAviso({ creada, cerro }: Persona, mostrado: boolean) {
  const errores = []
  if (creada >= cambio && mostrado) errores.push("Avisó un cambio a quien aceptó la política nueva")
  if (cerro === POLICY_CHANGED_AT && mostrado) errores.push("Volvió a mostrar un aviso cerrado")
  if (creada < cambio && cerro !== POLICY_CHANGED_AT && !mostrado) errores.push("No avisó el cambio")
  return errores
}

test("Modelo · el cambio se avisa una vez a quien ya tenía cuenta", () => {
  const antigua = { creada: cambio - 1, cerro: null }
  if (!isDeepStrictEqual(restriccionesAviso(antigua, true), [])) throw new Error("Una cuenta antigua debe verlo")
  if (!isDeepStrictEqual(restriccionesAviso(antigua, false), ["No avisó el cambio"])) throw new Error("Callarlo es una falla")
  if (!isDeepStrictEqual(restriccionesAviso({ creada: cambio, cerro: null }, true), ["Avisó un cambio a quien aceptó la política nueva"]))
    throw new Error("Una cuenta nueva no lo ve")
})

test("Lo ven las cuentas anteriores al cambio, también si cerraron uno previo", async () => {
  for (const creada of [cambio - 1, cambio, cambio + 1])
    for (const cerro of [null, "2026-07-01T00:00:00.000Z", POLICY_CHANGED_AT]) {
      const userSettings: UserSettingRepository = {
        list: async () => ({ theme: "dark", ...(cerro && { policy_notice_seen: cerro }) }), upsert: async () => {},
      }
      const persona = { creada, cerro }
      const mostrado = await pendingPolicyNotice({ userSettings }, "ana", new Date(creada))
      assert.deepEqual(restriccionesAviso(persona, mostrado), [], JSON.stringify(persona))
    }
})

test("«Entendido» lo cierra para siempre en esa cuenta y no en otra", async () => {
  const filas: Record<string, Record<string, string>> = {}
  const deps = { userSettings: {
    list: async (id: string) => filas[id] ?? {},
    upsert: async (id: string, valores: Record<string, string>) => { filas[id] = { ...filas[id], ...valores } },
  } }
  const creada = new Date(cambio - 1)
  await dismissPolicyNotice(deps, "ana")
  const mostrado = await pendingPolicyNotice(deps, "ana", creada)
  const persona = { creada: cambio - 1, cerro: POLICY_CHANGED_AT }
  assert.deepEqual(restriccionesAviso(persona, mostrado), [])
  assert.equal(await pendingPolicyNotice(deps, "luis", creada), true)
})
