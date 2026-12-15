import assert from "node:assert/strict"
import test from "node:test"
import { isDeepStrictEqual } from "node:util"
import type {
  BankEmailMessage,
  EmailBankLink,
  EmailMailbox,
} from "../../domain/finance/email-connection.domain.ts"
import {
  assertNewInstruments,
  possibleCopy,
} from "../../domain/finance/email-source.ts"
import {
  syncMailbox,
  syncUserMailboxes,
  type EmailConnectionDeps,
} from "./email-connection-use-cases.ts"

const now = new Date("2026-12-10T12:00:00Z")
const createdAt = new Date("2026-10-10T12:00:00Z")
function restriccionesOrigen(expected: string[], actual: string[]) {
  return isDeepStrictEqual(expected, actual)
    ? []
    : ["El aviso se imputó a otra cuenta o más de una vez"]
}
test("Modelo · cada aviso tiene un solo origen autorizado", () => {
  if (!isDeepStrictEqual(restriccionesOrigen(["empresa"], ["empresa"]), []))
    throw new Error("Cuenta válida")
  if (
    !isDeepStrictEqual(
      restriccionesOrigen(["empresa"], ["empresa", "personal"]),
      ["El aviso se imputó a otra cuenta o más de una vez"]
    )
  )
    throw new Error("Importación duplicada")
})

function aviso(ref: string): BankEmailMessage {
  return {
    id: ref,
    internetMessageId: null,
    receivedAt: now,
    from: "enviodigital@bancochile.cl",
    subject: "Cargo en Cuenta",
    htmlBody: `Compra por $ 25.990 con cargo a Cuenta ***${ref} en COMERCIO EJEMPLO SPA el 10/12/2026 a las 09:00 hrs.`,
  }
}

function preparar(coinciden: boolean, fallaOrigen: boolean) {
  const mailboxes: EmailMailbox[] = ["a", "b"].map((id) => ({
    id,
    emailAddress: id + "@example.test",
    emailProvider: id === "a" ? "outlook" : "gmail",
    userId: "u",
    createdAt,
    status: "active",
    deltaLink: "1",
    lastSyncedAt: null,
    lastError: null,
    subscriptionId: null,
    subscriptionExpiresAt: null,
    discardedCount: 0,
  }))
  const links: EmailBankLink[] = ["personal", "empresa"].map((id, i) => ({
    id,
    userId: "u",
    bankId: id,
    bankProvider: "bancochile",
    mailboxId: mailboxes[i].id,
    createdAt,
    label: id,
    status: "active",
    lastBalanceReconciledAt: null,
    skippedCount: 0,
  }))
  const output: string[] = []
  let recover = false
  const deps = {
    mailboxes: {
      listByUser: async () => mailboxes,
      findById: async (id: string) => mailboxes.find((m) => m.id === id),
      update: async () => {},
      updateIfState: async () => true,
    },
    links: { update: async () => {} },
    store: {
      listActiveLinks: async () => links,
      listInstruments: async (id: string) => ({
        accounts: [
          {
            id,
            accountType: "checking",
            currency: "CLP",
            externalRef:
              id === "personal"
                ? "12348900"
                : coinciden
                  ? "98768900"
                  : "87654321",
          },
        ],
        buckets: [],
      }),
      clearReplay: async () => {
        links[0].replaySince = null
      },
      upsertMovements: async (_user: string, rows: { accountId: string }[]) => {
        output.push(...rows.map((r) => r.accountId))
        return { createdExternalIds: [], ambiguousExternalIds: [] }
      },
      markBankSynced: async () => {},
    },
    sources: {
      suggest: async (
        _user: string,
        link: string,
        from: string,
        to: string,
        since: Date
      ) => {
        assert.equal(since, now)
        output.push(`sugerencia ${link} ${from}→${to}`)
      },
    },
    mail: {
      runDelta: async (id: string) => {
        if (fallaOrigen && id === "a") throw new Error("sin conexión")
        return {
          messages: recover ? [] : [aviso("8900"), aviso("4321")],
          deltaLink: "2",
        }
      },
      ensureSubscription: async () => null,
      listMessagesSince: async (_id: string, since: Date) => {
        assert.equal(since, now)
        if (!recover) throw new Error("reintentar")
        return [aviso("8900")]
      },
    },
  } as unknown as EmailConnectionDeps
  return { links, deps, output, recuperar: () => { recover = true } }
}

async function escenario(coinciden: boolean, fallaOrigen: boolean) {
  const { links, deps, output, recuperar } = preparar(coinciden, fallaOrigen)
  if (fallaOrigen) {
    await assert.rejects(syncUserMailboxes(deps, "u"), /sin conexión/)
    return output
  }
  await syncMailbox(deps, "b")
  if (coinciden) return output
  links[0].mailboxId = "b"
  links[0].replaySince = now
  await assert.rejects(syncMailbox(deps, "b"), /reintentar/)
  assert.equal(links[0].replaySince, now)
  recuperar()
  await syncMailbox(deps, "b")
  assert.equal(links[0].replaySince, null)
  return output
}

test("Otro correo recibe la compra, propone el cambio y recupera el aviso aun si falla el primer intento", async () => {
  assert.deepEqual(
    restriccionesOrigen(
      ["empresa", "sugerencia personal a→b", "personal"],
      await escenario(false, false)
    ),
    []
  )
})
test("Dos cuentas con igual terminación dejan el aviso ambiguo sin importar", async () => {
  assert.deepEqual(restriccionesOrigen([], await escenario(true, false)), [])
})
test("El error del primer buzón no impide importar el segundo", async () => {
  assert.deepEqual(
    restriccionesOrigen(
      ["empresa", "sugerencia personal a→b"],
      await escenario(false, true)
    ),
    []
  )
})

test("Dos cuentas completas del mismo banco pueden terminar igual pero no se puede volver a dar de alta la misma", () => {
  const account = { kind: "checking", ref: "12348900" } as const
  assert.throws(
    () => assertNewInstruments([{ ...account, ref: "0012348900" }], [account]),
    /Ya existe/
  )
  assert.throws(
    () => assertNewInstruments([{ ...account, ref: "8900" }], [account]),
    /distinguir/
  )
  assertNewInstruments([{ ...account, ref: "98768900" }], [account])
})

test("Una copia al cambiar de correo se omite y una nueva compra del mismo importe se conserva", () => {
  const previo = {
    externalId: "email:mid:outlook",
    bankReceivedAt: now,
    description: "Comercio",
    amount: "1200",
    currency: "CLP",
    direction: "debit",
  }
  const aviso = { ...previo, externalId: "email:mid:gmail" }
  assert.equal(possibleCopy({ ...aviso, bankReceivedAt: new Date(+now + 120000) }, now, [previo]), true)
  assert.equal(
    possibleCopy({ ...aviso, bankReceivedAt: new Date(+now + 120001) }, now, [
      previo,
    ]),
    false
  )
  assert.equal(
    possibleCopy({ ...aviso, externalId: "email:txn:123" }, now, [previo]),
    false
  )
})

async function cargoSinNumero(desfase: number, situacion: "traslado" | "alta" | "compartido" = "traslado") {
  const { links, deps, output } = preparar(false, false)
  for (const link of links) link.bankProvider = "machbank"
  // La cuenta personal dejó el buzón b y ahora b alimenta a la empresa.
  links[0].sourceChangedAt = new Date(+now - 100)
  if (situacion === "alta") links[1].createdAt = now
  else if (situacion === "compartido") links[0].sourceChangedAt = now
  else links[1].sourceChangedAt = now
  await syncMailbox(deps, "b", {
    messages: [{
      id: "transferencia", internetMessageId: null,
      from: "no-reply@mail.machbank.cl",
      subject: "Realizaste una transferencia a Ana Pérez",
      receivedAt: new Date(+now + desfase),
      htmlBody: `<p>Acabas de hacer una transferencia desde tu cuenta principal MACHBANK.</p>
        <table><tr><td>Monto</td><td>$1.000</td></tr>
        <tr><td>Código de confirmación</td><td>112233445566</td></tr></table>`,
    }],
  })
  return output
}

test("Al trasladar MACHBANK no se reasignan al nuevo titular los pagos antiguos sin número de cuenta", async () => {
  assert.deepEqual(restriccionesOrigen([], await cargoSinNumero(-101)), [])
  assert.deepEqual(restriccionesOrigen([], await cargoSinNumero(0)), [])
  assert.deepEqual(restriccionesOrigen(["empresa"], await cargoSinNumero(1)), [])
})

test("Un alta en el correo que dejó otra cuenta MACHBANK tampoco hereda sus pagos sin número", async () => {
  assert.deepEqual(restriccionesOrigen([], await cargoSinNumero(-101, "alta")), [])
  assert.deepEqual(restriccionesOrigen(["empresa"], await cargoSinNumero(1, "alta")), [])
})

async function sincronizarGmailTrasDiezDias() {
  const { deps, output } = preparar(false, false)
  const desde = new Date(+now - 7 * 86_400_000)
  const reciente = aviso("4321")
  const anterior = { ...reciente, id: "anterior", receivedAt: new Date(+now - 9 * 86_400_000) }
  deps.mail.runDelta = async () => ({ messages: [anterior, reciente], deltaLink: "nuevo" })
  deps.mail.listMessagesSince = async () => [reciente]
  deps.mailboxes.update = async (id, patch) => {
    output.push("cursor " + patch.deltaLink)
    return (await deps.mailboxes.findById(id))!
  }
  await syncMailbox(deps, "b", { now, reprocessSince: desde })
  return output
}

test("Al sincronizar Gmail después de diez días se incluye el historial pendiente sin repetir la última semana", async () => {
  assert.deepEqual(
    restriccionesOrigen(["empresa", "empresa", "cursor nuevo"], await sincronizarGmailTrasDiezDias()),
    []
  )
})

test("Al dejar de compartir un buzón MACHBANK no se asignan los pagos ambiguos a la cuenta que se quedó", async () => {
  assert.deepEqual(restriccionesOrigen([], await cargoSinNumero(-1, "compartido")), [])
  assert.deepEqual(restriccionesOrigen(["empresa"], await cargoSinNumero(1, "compartido")), [])
})
