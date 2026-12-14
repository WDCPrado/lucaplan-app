import { betterAuth } from "better-auth"
import { authOptions } from "./auth-options.ts"

// El proveedor registra los recursos OAuth en la base al inicializarse.
export const auth = betterAuth(authOptions)
export type Session = typeof auth.$Infer.Session
