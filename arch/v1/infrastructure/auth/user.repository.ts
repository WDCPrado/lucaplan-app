import { type Role } from "../../domain/authorization/authorization.domain.ts"
import {
  type FirstAdminRepository,
  type User,
  type UserRepository,
} from "../../domain/user/user.domain.ts"
import { prisma } from "../database/prisma/client.ts"

type Row = {
  id: string
  email: string
  name: string
  role: string | null
  banned: boolean | null
}

const toDomain = (u: Row): User => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: (u.role ?? "USER") as Role,
  banned: u.banned ?? false,
})

export const userRepository: UserRepository = {
  async findById(id) {
    const u = await prisma.user.findUnique({ where: { id } })
    return u ? toDomain(u) : null
  },
  async listByEmailDomain(domain, take) {
    const rows = await prisma.user.findMany({
      where: { email: { endsWith: domain } },
      orderBy: { createdAt: "asc" },
      take,
    })
    return rows.map(toDomain)
  },
  async setRole(id, role) {
    return toDomain(await prisma.user.update({ where: { id }, data: { role } }))
  },
  async setBanned(id, banned) {
    const u = await prisma.user.update({ where: { id }, data: { banned } })
    if (banned) await prisma.session.deleteMany({ where: { userId: id } })
    return toDomain(u)
  },
}

export const firstAdminRepository: FirstAdminRepository = {
  async promoteIfOnlyUser(id) {
    const updated = await prisma.$executeRaw`
      UPDATE "user" SET role = 'ADMIN'
      WHERE id = ${id} AND (SELECT count(*) FROM "user") = 1`
    return updated === 1
  },
}
