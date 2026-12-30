import assert from "node:assert/strict"
import { isDeepStrictEqual } from "node:util"
import { test } from "node:test"
import { createGmailApi } from "./gmail-api.ts"

const banco = "enviodigital@bancochile.cl"

function restriccionesHistorial(
  esperados: string[],
  salida: { messages: { id: string }[]; deltaLink: string; lecturas: string[] }
) {
  const errores = []
  if (
    !isDeepStrictEqual(
      salida.messages.map((m) => m.id).toSorted(),
      esperados.toSorted()
    )
  )
    errores.push(
      "La sincronización no conserva exactamente las llegadas y restauraciones"
    )
  if (salida.lecturas.some((id) => !esperados.includes(id)))
    errores.push("Se releyó un aviso por mover una etiqueta irrelevante")
  if (salida.deltaLink !== "200")
    errores.push("No se avanzó al último cursor del historial")
  return errores
}

test("Modelo · solo llegadas y restauraciones consumen lecturas y se conserva el cursor", () => {
  if (
    !isDeepStrictEqual(
      restriccionesHistorial(["nuevo"], {
        messages: [{ id: "nuevo" }],
        deltaLink: "200",
        lecturas: ["nuevo"],
      }),
      []
    )
  )
    throw new Error("La llegada se importa y avanza el cursor")
  if (
    !isDeepStrictEqual(
      restriccionesHistorial([], {
        messages: [],
        deltaLink: "200",
        lecturas: ["viejo"],
      }),
      ["Se releyó un aviso por mover una etiqueta irrelevante"]
    )
  )
    throw new Error("Archivar no debe volver a leer el aviso")
})

type Cambio = { message: { id: string }; labelIds: string[] }
type Historial = {
  messagesAdded?: { message: { id: string } }[]
  labelsAdded?: Cambio[]
  labelsRemoved?: Cambio[]
}

async function sincronizar(history: Historial[], paginado = false) {
  const lecturas: string[] = []
  const api = createGmailApi(async (path) => {
    const url = new URL(path, "https://gmail.test/")
    if (url.pathname === "/history") {
      assert.equal(url.searchParams.has("labelId"), false)
      assert.ok(
        url.searchParams.getAll("historyTypes").includes("messageAdded")
      )
      if (paginado && !url.searchParams.has("pageToken"))
        return Response.json({
          history,
          historyId: "150",
          nextPageToken: "ultima",
        })
      return Response.json({
        history: paginado ? [] : history,
        historyId: "200",
      })
    }
    const id = url.pathname.split("/").at(-1)!
    lecturas.push(id)
    return Response.json({
      id,
      labelIds: [],
      internalDate: "1800000000000",
      payload: {
        headers: [
          { name: "From", value: banco },
          { name: "Subject", value: "Cargo en cuenta" },
        ],
        mimeType: "text/plain",
        ...(url.searchParams.get("format") === "full" && {
          body: { data: Buffer.from("cargo").toString("base64url") },
        }),
      },
    })
  })
  const salida = await api.runDelta("100", [banco])
  return { ...salida, lecturas }
}

for (const label of ["INBOX", "UNREAD", "STARRED", "Label_banco"]) {
  test(`Quitar ${label} a un aviso antiguo no lo relee y avanza el cursor`, async () => {
    const salida = await sincronizar(
      [{ labelsRemoved: [{ message: { id: "antiguo" }, labelIds: [label] }] }],
      true
    )
    assert.deepEqual(restriccionesHistorial([], salida), [])
  })
}

for (const label of [
  "SPAM",
  "TRASH",
  "DRAFT",
  "SENT",
  "CHAT",
  "UNREAD",
  "Label_banco",
]) {
  test(`Añadir ${label} no crea una llegada bancaria`, async () => {
    const salida = await sincronizar([
      { labelsAdded: [{ message: { id: "antiguo" }, labelIds: [label] }] },
    ])
    assert.deepEqual(restriccionesHistorial([], salida), [])
  })
}

test("Una llegada ya archivada y restauraciones de spam y papelera se importan una vez aunque también cambien de etiquetas", async () => {
  const salida = await sincronizar([
    {
      messagesAdded: [{ message: { id: "nuevo" } }],
      labelsAdded: [{ message: { id: "nuevo" }, labelIds: ["Label_banco"] }],
      labelsRemoved: [
        { message: { id: "nuevo" }, labelIds: ["INBOX"] },
        { message: { id: "spam" }, labelIds: ["SPAM"] },
        { message: { id: "papelera" }, labelIds: ["TRASH"] },
      ],
    },
  ])
  assert.deepEqual(
    restriccionesHistorial(["nuevo", "spam", "papelera"], salida),
    []
  )
})

test("Más de dos mil correos archivados no consumen el límite ni ocultan una llegada nueva", async () => {
  const salida = await sincronizar([
    {
      messagesAdded: [{ message: { id: "nuevo" } }],
      labelsRemoved: Array.from({ length: 2001 }, (_, i) => ({
        message: { id: `antiguo-${i}` },
        labelIds: ["INBOX"],
      })),
    },
  ])
  assert.deepEqual(restriccionesHistorial(["nuevo"], salida), [])
  assert.deepEqual(salida.lecturas, ["nuevo", "nuevo"])
})
