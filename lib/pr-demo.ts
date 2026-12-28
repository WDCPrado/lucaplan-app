
export const DEMO_EMAIL = "demo@lucaplan.cl"
export const DEVELOPMENT_DEMO_ID = "luca-development-demo"

export function isDevelopmentDemoUser(user?: { id: string; role?: unknown }) {
  return user?.id === DEVELOPMENT_DEMO_ID && (user.role === "USER" || user.role === "PREMIUM")
}

export type DemoAccount = { env: string; email: string; password: string }

export type DemoUser = { email: string; titulo: string }

export type DemoLogin = { env: string; password: string; cuentas: DemoUser[] }

const PR_ENVIRONMENT = /(?:^|-)(pr-\d+)$/

export function isPrEnvironment(name: string | undefined): boolean {
  return PR_ENVIRONMENT.test(name ?? "")
}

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

export function prDemoEmailDomain(baseEmail: string): string | null {
  const at = baseEmail.lastIndexOf("@")
  if (at <= 0 || at === baseEmail.length - 1) return null
  return baseEmail.slice(at)
}
