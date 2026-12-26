import { spawn } from "node:child_process"
import { setTimeout } from "node:timers/promises"

export function dueJobs(now, previous) {
  const jobs = []
  if (Math.floor(now / 86_400_000) !== Math.floor(previous / 86_400_000)) {
    jobs.push("scripts/notify-due.ts")
  }
  // Cada hora: la cuenta se borra el día y la hora que se le prometió a la persona.
  if (Math.floor(now / 3_600_000) !== Math.floor(previous / 3_600_000)) {
    jobs.push("scripts/delete-accounts.ts")
  }
  // El tope que sigue al ingreso: las 12:00 UTC ya son el día siguiente en Chile, así que un
  // período nuevo queda alineado esa misma mañana. Es idempotente.
  if (Math.floor(now / 43_200_000) !== Math.floor(previous / 43_200_000)) {
    jobs.push("scripts/follow-income.ts", "renew-outlook")
  }
  return jobs
}

export async function renewOutlook(
  secret = process.env.OUTLOOK_RENEW_SECRET,
  request = fetch,
  origin = "http://app:3005"
) {
  if (!secret)
    throw new Error("Falta OUTLOOK_RENEW_SECRET para renovar Outlook.")
  let response
  try {
    response = await request(`${origin}/api/email-connection/renew`, {
      method: "POST",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(240_000),
    })
  } catch {
    throw new Error("No se pudo conectar al endpoint de renovacion de Outlook.")
  }
  if (!response.ok)
    throw new Error(`Renovacion Outlook: HTTP ${response.status}.`)
  let result
  try {
    result = await response.json()
  } catch {
    throw new Error("Respuesta de renovacion Outlook invalida.")
  }
  if (result.failed > 0)
    throw new Error("La renovacion Outlook reporto buzones fallidos.")
  console.log("[cron] Renovacion Outlook completada.")
}

function run(script) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script], { stdio: "inherit" })
    // Un proveedor que no responde no debe bloquear todas las corridas siguientes.
    const timeout = globalThis.setTimeout(() => child.kill("SIGKILL"), 240_000)
    child.on("error", (error) =>
      console.error(`[cron] ${script}:`, error.message)
    )
    child.on("close", (code) => {
      globalThis.clearTimeout(timeout)
      if (code !== 0)
        console.error(`[cron] ${script} terminó con código ${code}`)
      resolve()
    })
  })
}

if (import.meta.main && process.argv[2] === "--renew-once") {
  try {
    await renewOutlook(undefined, undefined, "http://127.0.0.1:3005")
  } catch (error) {
    console.error("[cron]", error.message)
    process.exitCode = 1
  }
} else if (import.meta.main) {
  console.log(
    "[cron] Correo por webhook; recordatorios 00:00 UTC; tope que sigue al ingreso y renovar Outlook 00:00 y 12:00 UTC; borrado de cuentas cada hora."
  )
  let previous = Date.now()
  while (true) {
    await setTimeout(60_000 - (Date.now() % 60_000))
    const now = Date.now()
    for (const script of dueJobs(now, previous)) {
      if (script === "renew-outlook") {
        try {
          await renewOutlook()
        } catch (error) {
          console.error("[cron]", error.message)
        }
      } else {
        await run(script)
      }
    }
    previous = now
  }
}
