// Cuenta de demostración de los entornos de prueba en Railway: la siembra scripts/seed.ts y
// la muestra el formulario de login. Vive en un solo lugar para que nunca se ofrezcan credenciales
// distintas a las sembradas. Server-only: RAILWAY_ENVIRONMENT_NAME no existe en el cliente.

// Correo de la cuenta demo que siembra scripts/seed.ts (en PR, salvo SEED_PR_EMAIL).
export const DEMO_EMAIL = "demo@lucaplan.cl"
export const DEVELOPMENT_DEMO_ID = "luca-development-demo"

// El correo por sí solo no identifica a la cuenta sembrada en la base compartida.
export function isDevelopmentDemoUser(user?: { id: string; role?: unknown }) {
  return user?.id === DEVELOPMENT_DEMO_ID && (user.role === "USER" || user.role === "PREMIUM")
}

export type DemoAccount = { env: string; email: string; password: string }

// Una cuenta sembrada, tal como la ofrece el login. `titulo` es el nombre del usuario ("Demo Luca").
export type DemoUser = { email: string; titulo: string }

// Todo lo que el login del entorno de PR necesita: el entorno, la contraseña que TODAS comparten
// (varía el correo, no la clave) y las cuentas que scripts/seed.ts dejó sembradas.
export type DemoLogin = { env: string; password: string; cuentas: DemoUser[] }

// Railway nombra el entorno del PR `pr-<n>`, y cuando el proyecto tiene varios servicios lo
// prefija con el del repo: `lucaplan-app-pr-2`. Por eso se exige el sufijo, no el prefijo.
// Se exige el número a propósito: un `includes("pr")` daría true en "production" y sembraría
// datos falsos sobre la base real.
const PR_ENVIRONMENT = /(?:^|-)(pr-\d+)$/

/** ¿Es un entorno efímero de PR de Railway (`…pr-<n>`)? Nunca "production". */
export function isPrEnvironment(name: string | undefined): boolean {
  return PR_ENVIRONMENT.test(name ?? "")
}

// Development necesita opt-in. Nunca inferir que un entorno es seguro por NODE_ENV.
export type DemoEnv = { NODE_ENV?: string; RAILWAY_ENVIRONMENT_NAME?: string; LUCA_DEMO?: string }

export function demoEnvironment(env: DemoEnv): string | null {
  const name = env.RAILWAY_ENVIRONMENT_NAME
  if (name === "development" && env.LUCA_DEMO === "true") return name
  return PR_ENVIRONMENT.exec(name ?? "")?.[1] ?? null
}

export function prDemoAccount(
  config: DemoEnv & { SEED_PR_EMAIL?: string; SEED_PR_PASSWORD?: string } = process.env
): DemoAccount | null {
  const env = demoEnvironment(config)
  if (!env) return null
  return {
    env,
    email: env === "development" ? DEMO_EMAIL : config.SEED_PR_EMAIL?.trim().toLowerCase() || DEMO_EMAIL,
    password: config.SEED_PR_PASSWORD ?? "lucaplan1234",
  }
}

// Las cuentas sembradas —la base y la de cada escena— comparten el dominio del correo base. Es lo
// que le permite al login listarlas desde la base de datos sin una tabla ni una columna nuevas, y
// la regla que debe respetar el `correo` de una escena nueva.
//
// `null` si SEED_PR_EMAIL viene sin `@`, o sin nada a alguno de sus lados: de este filtro salen los
// correos que se PUBLICAN en el login, que es una página pública, y un dominio vacío haría que
// `endsWith` matcheara a TODOS los usuarios de la base. Ante la duda no se lista a nadie.
export function prDemoEmailDomain(baseEmail: string): string | null {
  const at = baseEmail.lastIndexOf("@")
  if (at <= 0 || at === baseEmail.length - 1) return null
  return baseEmail.slice(at)
}
