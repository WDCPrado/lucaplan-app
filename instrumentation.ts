export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { checkSetup } = await import("./instrumentation-node")
    await checkSetup()
  }
}
