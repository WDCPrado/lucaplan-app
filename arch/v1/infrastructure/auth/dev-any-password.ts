export function devAnyPasswordEnabled(
  env: { NODE_ENV?: string; DEV_ANY_PASSWORD?: string } = process.env
): boolean {
  return env.NODE_ENV === "development" && env.DEV_ANY_PASSWORD === "true"
}
