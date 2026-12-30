import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import { createGmailApi } from "./gmail-api.ts"
import {
  syncMailbox,
  type EmailConnectionDeps,
} from "../../../application/finance-use-cases/email-connection-use-cases.ts"
import type { EmailMailbox } from "../../../domain/finance/email-connection.domain.ts"

const banco = "enviodigital@bancochile.cl"
const since = new Date("2026-07-01T00:00:00.123Z")
const until = new Date("2026-07-31T00:00:00.987Z")
const middle = Math.floor((+since + +until) / 2)
const avisos = Array.from({ length: 2001 }, (_, i) => ({
  id: `aviso-${i}`,
  date:
    i < 5
      ? [+since, middle - 1, middle, middle + 1, +until][i]
      : +since + i * 1_200_000,
}))

function restriccionesRecuperacion(
  esperados: string[],
  reales: string[],
  cursor: string
) {
  const errores = []
  if (!isDeepStrictEqual(reales.toSorted(), esperados.toSorted()))
    errores.push("Faltan avisos o se repitió un borde del tramo")
  if (cursor !== "200")
    errores.push("La recuperación completa no guardó el cursor nuevo")
  return errores
}

test("Modelo · recuperar un historial completo conserva cada aviso y confirma el cursor al terminar", () => {
  if (
    !isDeepStrictEqual(
      restriccionesRecuperacion(["pago", "compra"], ["compra", "pago"], "200"),
      []
    )
  )
    throw new Error("Ambos avisos permiten confirmar la recuperación")
  if (
    !isDeepStrictEqual(
      restriccionesRecuperacion(["pago"], ["pago", "pago"], "200"),
      ["Faltan avisos o se repitió un borde del tramo"]
    )
  )
    throw new Error("Repetir el borde no es una recuperación completa")
})

function buzon(fallo?: "tramo" | "red" | "importacion") {
  const consultas: string[] = []
  const cuerpos: string[] = []
  const api = createGmailApi(async (path) => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/profile") return Response.json({ historyId: "200" })
    if (url.pathname === "/history") return new Response(null, { status: 404 })
    if (url.pathname === "/messages") {
      consultas.push(path)
      if (fallo === "red" || (fallo === "tramo" && consultas.length === 3))
        return new Response(null, { status: 503 })
      const q = url.searchParams.get("q")!
      const after = Number(/after:(\d+)/.exec(q)![1]) * 1000
      const before = /before:(\d+)/.exec(q)
      const seleccion = avisos.filter(
        (m) => m.date > after && (!before || m.date < Number(before[1]) * 1000)
      )
      return Response.json({ messages: seleccion.map(({ id }) => ({ id })) })
    }
    const id = url.pathname.split("/").at(-1)!
    const aviso = avisos.find((m) => m.id === id)!
    const full = url.searchParams.get("format") === "full"
    if (full) cuerpos.push(id)
    return Response.json({
      id,
      labelIds: [],
      internalDate: String(aviso.date),
      payload: {
        headers: [
          { name: "From", value: banco },
          {
            name: "Subject",
            value:
              id === "aviso-0"
                ? "Línea de crédito - Pago efectuado"
                : "Cargo en Cuenta",
          },
        ],
        mimeType: "text/plain",
        ...(full && {
          body: { data: Buffer.from("aviso").toString("base64url") },
        }),
      },
    })
  })
  const mailbox: EmailMailbox = {
    id: "correo",
    userId: "persona",
    emailProvider: "gmail",
    emailAddress: "demo@example.test",
    createdAt: since,
    lastSyncedAt: new Date(+until - 86_400_000),
    deltaLink: "100",
    status: "active",
    lastError: null,
    subscriptionId: null,
    subscriptionExpiresAt: null,
    discardedCount: 0,
  }
  const link = {
    id: "banco",
    mailboxId: mailbox.id,
    userId: mailbox.userId,
    bankId: "cuenta",
    bankProvider: "bancochile",
    status: "active",
    createdAt: since,
    skippedCount: 0,
  }
  const importados: string[] = []
  const replayCompletados: string[] = []
  const deps = {
    mailboxes: {
      findById: async () => mailbox,
      update: async (_id: string, patch: Partial<EmailMailbox>) =>
        Object.assign(mailbox, patch),
      updateIfState: async () => true,
    },
    links: { listByMailbox: async () => [link], update: async () => {} },
    mail: {
      runDelta: async (_id: string, cursor: string, senders: string[]) =>
        api.runDelta(cursor, senders),
      startDelta: async () => api.startDelta(),
      listMessagesSince: async (
        _id: string,
        from: Date,
        to: Date | undefined,
        senders: string[]
      ) => api.listMessagesSince(from, to, senders),
      ensureSubscription: async () => null,
    },
    registry: [
      {
        key: "bancochile",
        name: "Banco de Chile",
        senders: [banco],
        parse: (message: { id: string }) => {
          if (fallo === "importacion") throw new Error("Falló la importación")
          importados.push(message.id)
          return { ok: false, reason: "asunto_desconocido" }
        },
      },
    ],
    store: {
      markBankSynced: async () => {},
      clearReplay: async (id: string) => {
        replayCompletados.push(id)
      },
    },
  } as unknown as EmailConnectionDeps
  return {
    api,
    consultas,
    cuerpos,
    mailbox,
    link,
    deps,
    importados,
    replayCompletados,
  }
}

test("Una búsqueda Gmail que excede dos mil avisos divide el período sin perder pagos ni repetir los bordes con milisegundos", async () => {
  const f = buzon()
  const mensajes = await f.api.listMessagesSince(since, until, [banco])
  assert.deepEqual(
    restriccionesRecuperacion(
      avisos.map((m) => m.id),
      mensajes.map((m) => m.id),
      "200"
    ),
    []
  )
  assert.equal(f.consultas.length, 3)
  assert.equal(f.cuerpos.length, 2001)
  assert.equal(
    mensajes.find((m) => m.id === "aviso-0")?.subject,
    "Línea de crédito - Pago efectuado"
  )
})

test("Al vencer el cursor Gmail recupera desde el alta aunque figure sincronizado ayer y solo guarda el cursor tras importar todos los tramos", async () => {
  const f = buzon()
  await syncMailbox(f.deps, f.mailbox.id, { now: until })
  assert.deepEqual(
    restriccionesRecuperacion(
      avisos.map((m) => m.id),
      f.importados,
      f.mailbox.deltaLink!
    ),
    []
  )
  assert.ok(f.consultas.length > 1)
})

for (const fallo of ["tramo", "red", "importacion"] as const) {
  test(`Si falla ${fallo}, Gmail conserva el cursor anterior y no confirma una recuperación parcial`, async () => {
    const f = buzon(fallo)
    const error = await syncMailbox(f.deps, f.mailbox.id, { now: until }).then(
      () => null,
      (cause: Error) => cause.message
    )
    if (fallo === "importacion") assert.equal(error, "Falló la importación")
    else assert.equal(error, "Gmail respondió 503")
    assert.equal(f.mailbox.deltaLink, "100")
    if (fallo === "red") assert.equal(f.consultas.length, 1)
  })
}

for (const origen of ["recientes", "replay"] as const) {
  test(`La recuperación de ${origen} con cursor vigente también divide el período y conserva los pagos`, async () => {
    const f = buzon()
    f.deps.mail.runDelta = async () => ({ messages: [], deltaLink: "200" })
    if (origen === "replay") Object.assign(f.link, { replaySince: since })
    await syncMailbox(f.deps, f.mailbox.id, {
      now: until,
      ...(origen === "recientes" && { reprocessSince: since }),
    })
    assert.deepEqual(
      restriccionesRecuperacion(
        avisos.map((m) => m.id),
        f.importados,
        f.mailbox.deltaLink!
      ),
      []
    )
    assert.deepEqual(
      f.replayCompletados,
      origen === "replay" ? [f.link.id] : []
    )
  })
}

test("Un período indivisible con más de dos mil avisos falla sin reintentar indefinidamente", async () => {
  let consultas = 0
  const api = createGmailApi(async () => {
    consultas++
    return Response.json({ messages: avisos.map(({ id }) => ({ id })) })
  })
  await assert.rejects(
    api.listMessagesSince(since, since, [banco]),
    /Se excedió el límite de mensajes de Gmail/
  )
  assert.equal(consultas, 1)
})
