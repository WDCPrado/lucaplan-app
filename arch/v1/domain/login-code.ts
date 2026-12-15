/** Transporte del código de acceso; no genera ni valida credenciales. */
export interface LoginCodeMailer {
  send(email: string, code: string): Promise<void>
}

export const LOGIN_CODE_MINUTES = 10

export function isSignupEmailListed(email: string, list?: string): boolean {
  const address = email.trim().toLowerCase()
  if (!address || !list) return false
  return list.split(",").some((entry) => entry.trim().toLowerCase() === address)
}
