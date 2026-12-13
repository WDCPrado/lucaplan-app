import assert from "node:assert/strict"
import { afterEach, describe, it } from "node:test"

import { prDemoAccount, prDemoEmailDomain } from "./pr-demo.ts"

const original = {
  RAILWAY_ENVIRONMENT_NAME: process.env.RAILWAY_ENVIRONMENT_NAME,
  LUCA_DEMO: process.env.LUCA_DEMO,
  SEED_PR_EMAIL: process.env.SEED_PR_EMAIL,
}

function withEnv(name: string | undefined, demo?: string) {
  if (name === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME
  else process.env.RAILWAY_ENVIRONMENT_NAME = name
  if (demo === undefined) delete process.env.LUCA_DEMO
  else process.env.LUCA_DEMO = demo
  return prDemoAccount()
}

afterEach(() => {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe("prDemoAccount", () => {
  it("reconoce el entorno de PR con y sin el prefijo del servicio", () => {
    assert.equal(withEnv("pr-2")?.env, "pr-2")
    assert.equal(withEnv("lucaplan-app-pr-2")?.env, "pr-2")
    assert.equal(withEnv("lucaplan-app-pr-137")?.env, "pr-137")
  })

  it("Railway development con LUCA_DEMO=true ignora el correo personalizado de PR", () => {
    process.env.SEED_PR_EMAIL = "otra@example.com"
    const account = withEnv("development", "true")
    assert.ok(account)
    assert.equal(account.email, "demo@lucaplan.cl")
    assert.equal(account.env, "development")
  })

  it("Railway development exige LUCA_DEMO=true exacto para ofrecer la cuenta", () => {
    for (const flag of [undefined, "", "false", "1", "TRUE", "true "]) {
      assert.equal(withEnv("development", flag), null, String(flag))
    }
  })

  it("LUCA_DEMO=true no ofrece la cuenta en producción ni en nombres parecidos a development", () => {
    for (const name of [
      undefined,
      "production",
      "Development",
      "development-2",
      "app-development",
      "development ",
    ]) {
      assert.equal(withEnv(name, "true"), null, String(name))
    }
  })

  it("un PR conserva su correo personalizado aunque LUCA_DEMO sea false", () => {
    process.env.SEED_PR_EMAIL = "pr@example.com"
    assert.equal(withEnv("pr-17", "false")?.email, "pr@example.com")
  })

  it("NO siembra en producción: 'production' contiene 'pr'", () => {
    assert.equal(withEnv("production"), null)
    assert.equal(withEnv("preview"), null)
  })

  it("no siembra sin variable ni con un nombre sin número de PR", () => {
    assert.equal(withEnv(undefined), null)
    assert.equal(withEnv(""), null)
    assert.equal(withEnv("pr-staging"), null)
    assert.equal(withEnv("pr-2-old"), null)
  })
})

describe("prDemoEmailDomain", () => {
  it("devuelve el dominio con el que el login lista las cuentas sembradas", () => {
    assert.equal(prDemoEmailDomain("demo@lucaplan.cl"), "@lucaplan.cl")
    assert.equal(prDemoEmailDomain("wdc-74@lucaplan.cl"), "@lucaplan.cl")
    // Local part entre comillas: el dominio es lo que sigue al ÚLTIMO @.
    assert.equal(prDemoEmailDomain('"a@b"@lucaplan.cl'), "@lucaplan.cl")
  })

  it("un correo malformado NO produce filtro: publicaría a todos los usuarios", () => {
    // `endsWith: ""` matchea la base entera, y de este filtro sale lo que se muestra en el login,
    // que es una página pública. Sin dominio claro, no se lista a nadie.
    assert.equal(prDemoEmailDomain(""), null)
    assert.equal(prDemoEmailDomain("demo"), null)
    assert.equal(prDemoEmailDomain("demo@"), null)
    assert.equal(prDemoEmailDomain("@lucaplan.cl"), null)
  })
})
