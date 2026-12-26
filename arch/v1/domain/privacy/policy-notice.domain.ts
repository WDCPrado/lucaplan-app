// Aviso dentro de la app cuando cambia la política de privacidad (su punto 8 lo promete).
// Para avisar el próximo cambio: actualiza esta fecha y el texto de components/privacy-notice.tsx.
// Es la fecha en que la política sale a producción; ante la duda, una algo posterior: sobra un aviso
// en vez de faltar.
export const POLICY_CHANGED_AT = "2026-12-27T12:00:00.000Z"

// Lo ve quien tenía cuenta antes del cambio y todavía no lo cerró. `seen` es la fecha del último
// cambio que cerró: uno nuevo se vuelve a mostrar.
export function showsPolicyNotice(createdAt: Date, seen: string | undefined): boolean {
  return createdAt.getTime() < Date.parse(POLICY_CHANGED_AT) && seen !== POLICY_CHANGED_AT
}
