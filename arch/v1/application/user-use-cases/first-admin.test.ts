import { test } from "node:test"
import assert from "node:assert/strict"
import { assignFirstAdmin } from "./assign-first-admin-use-case.ts"
import type { FirstAdminRepository } from "../../domain/user/user.domain.ts"
import type { Role } from "../../domain/authorization/authorization.domain.ts"

function users(initial: Record<string, Role>) {
  const roles = new Map(Object.entries(initial))
  const repo: FirstAdminRepository = {
    async promoteIfOnlyUser(id) {
      if (roles.size !== 1 || !roles.has(id)) return false
      roles.set(id, "ADMIN")
      return true
    },
  }
  const insert = (id: string) => roles.set(id, "USER")
  const create = async (id: string) => {
    insert(id)
    return assignFirstAdmin(repo, id)
  }
  return { roles, insert, create, repo }
}

test("solo la primera cuenta de una base vacía queda ADMIN: la segunda queda USER, una instalación con cuentas USER y sin ADMIN no promueve a nadie, y dos altas a la vez dejan a ninguna como ADMIN", async () => {
  const fresh = users({})
  assert.equal(await fresh.create("ana"), true)
  assert.equal(fresh.roles.get("ana"), "ADMIN")
  assert.equal(await fresh.create("pedro"), false)
  assert.deepEqual(Object.fromEntries(fresh.roles), { ana: "ADMIN", pedro: "USER" })

  const noAdmin = users({ willy: "USER", demo: "PREMIUM" })
  assert.equal(await noAdmin.create("desconocido"), false)
  assert.deepEqual(Object.fromEntries(noAdmin.roles), { willy: "USER", demo: "PREMIUM", desconocido: "USER" })

  const race = users({})
  race.insert("a")
  race.insert("b")
  assert.deepEqual(await Promise.all([assignFirstAdmin(race.repo, "a"), assignFirstAdmin(race.repo, "b")]), [false, false])
  assert.deepEqual(Object.fromEntries(race.roles), { a: "USER", b: "USER" })
})
