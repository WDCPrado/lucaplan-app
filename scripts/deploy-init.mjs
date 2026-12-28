import { execSync } from "node:child_process";

const url = process.argv[2] ?? process.env.DATABASE_URL;
if (!url) {
  console.error('✗ Falta la URL. Uso: node scripts/deploy-init.mjs "<DATABASE_URL>"');
  process.exit(1);
}

const host = (() => {
  try {
    return new URL(url).host;
  } catch {
    console.error("✗ DATABASE_URL inválida");
    process.exit(1);
  }
})();

const env = { ...process.env, DATABASE_URL: url };
const run = (cmd) => execSync(cmd, { stdio: "inherit", env });

console.log(`▶ Objetivo: ${host}`);
console.log("▶ prisma generate");
run("prisma generate");
console.log("▶ prisma migrate deploy");
run("prisma migrate deploy");
console.log("✓ Base de datos lista (migraciones aplicadas)");
