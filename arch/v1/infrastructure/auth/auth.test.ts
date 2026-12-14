import assert from "node:assert/strict"
import test from "node:test"

process.env.BETTER_AUTH_SECRET = "wdc189-test-secret-only-not-a-real-secret-123456"
process.env.BETTER_AUTH_URL = "https://canonical.example.com"
process.env.RAILWAY_PUBLIC_DOMAIN = "demo.example.com"

async function config(name: string, demo: string) {
  process.env.RAILWAY_ENVIRONMENT_NAME = name
  process.env.LUCA_DEMO = demo
  // Cada entorno inicializa Better Auth desde cero.
  const { authOptions }: typeof import("./auth-options.ts") = await import(`./auth-options.ts?${name}-${demo}`)
  return authOptions
}

test("Better Auth usa el dominio público de cada demo de Railway", async () => {
  for (const name of ["development", "pr-17"]) {
    const auth = await config(name, "true")
    assert.equal(auth.baseURL, "https://demo.example.com")
  }
})

test("development siempre bloquea ambas rutas de registro de passkeys y el PR las conserva", async () => {
  for (const [name, demo] of [["development", "true"], ["development", "false"], ["pr-17", "true"]]) {
    const auth = await config(name, demo)
    for (const path of ["/passkey/generate-register-options", "/passkey/verify-registration"]) {
      assert.equal(auth.disabledPaths.includes(path), name === "development")
    }
  }
})
