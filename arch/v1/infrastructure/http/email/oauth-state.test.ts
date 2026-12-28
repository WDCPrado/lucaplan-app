import assert from "node:assert/strict"
import { test } from "node:test"

process.env.BANCOCHILE_ENC_KEY =
  "llave-de-prueba-solo-para-tests-32-chars-minimo"

const { signOAuthState, verifyOAuthState } = await import("./oauth-state.ts")
const { OAuthStateError } =
  await import("../../../domain/finance/email-connection.domain.ts")

test("el proveedor viaja en el estado y vuelve intacto junto al banco y la etiqueta", () => {
  const state = signOAuthState("user-1", {
    provider: "gmail",
    bankProvider: "bancochile",
    label: "Empresa",
  })
  assert.deepEqual(verifyOAuthState(state, "user-1"), {
    provider: "gmail",
    bankProvider: "bancochile",
    label: "Empresa",
  })
})

test("sin banco el estado igual dice de qué proveedor es", () => {
  const state = signOAuthState("user-1", { provider: "outlook" })
  const intent = verifyOAuthState(state, "user-1")
  assert.equal(intent.provider, "outlook")
  assert.equal(intent.bankProvider, undefined)
  assert.equal(intent.label, null)
})

test("un estado sin proveedor se verifica igual y lo deja indefinido", () => {
  const state = signOAuthState("user-1", { bankProvider: "bice" })
  assert.equal(verifyOAuthState(state, "user-1").provider, undefined)
})

test("cambiar el proveedor del estado rompe la firma", () => {
  const state = signOAuthState("user-1", {
    provider: "outlook",
    bankProvider: "bancochile",
  })
  const [payload, sig] = state.split(".")
  const decoded = JSON.parse(
    Buffer.from(
      payload.replace(/-/g, "+").replace(/_/g, "/"),
      "base64"
    ).toString("utf8")
  )
  decoded.p = "proveedor-del-atacante"
  const forged = Buffer.from(JSON.stringify(decoded))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
  assert.throws(
    () => verifyOAuthState(`${forged}.${sig}`, "user-1"),
    OAuthStateError
  )
})

test("el estado de otro usuario y el vencido se rechazan", () => {
  const state = signOAuthState("user-1", { provider: "outlook" })
  assert.throws(() => verifyOAuthState(state, "user-2"), OAuthStateError)
  assert.throws(
    () => verifyOAuthState(state, "user-1", new Date(Date.now() + 11 * 60_000)),
    OAuthStateError
  )
})
