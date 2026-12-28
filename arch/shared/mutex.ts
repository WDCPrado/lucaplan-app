
const active = new Set<string>()

export class LockBusyError extends Error {
  constructor(message = "Ya hay una sincronización en curso") {
    super(message)
    this.name = "LockBusyError"
  }
}

export async function withLock<T>(
  key: string,
  fn: () => Promise<T>
): Promise<T> {
  if (active.has(key)) throw new LockBusyError()
  active.add(key)
  try {
    return await fn()
  } finally {
    active.delete(key)
  }
}

export async function withLockWaiting<T>(
  key: string,
  fn: () => Promise<T>,
  maxWaitMs = 120_000
): Promise<T> {
  const deadline = Date.now() + maxWaitMs
  while (active.has(key)) {
    if (Date.now() > deadline) throw new LockBusyError()
    await new Promise((r) => setTimeout(r, 250))
  }
  return withLock(key, fn)
}
