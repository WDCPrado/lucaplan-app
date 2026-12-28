import "dotenv/config";
import { execFileSync } from "node:child_process";
import { assertDocker } from "./docker.mjs";

const CONTAINER = "lucaplan-postgres";
const CLIENT_IMAGE = "postgres:18-alpine";
const TMP_VOLUME = "lucaplan-clone-tmp";
const DUMP_PATH = "/dump/prod.dump";

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  if (i !== -1 && process.argv[i + 1]) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(`${flag}=`));
  return eq ? eq.slice(flag.length + 1) : null;
}
const prodUrl = argValue("--db-prod");
if (!prodUrl) {
  console.error(
    '✗ Falta --db-prod.\n  Uso: node scripts/clone-prod-db.mjs --db-prod "postgresql://user:pass@host:5432/db?sslmode=require"'
  );
  process.exit(1);
}

const localRaw = process.env.DATABASE_URL;
if (!localRaw) {
  console.error("✗ Falta DATABASE_URL (revisa tu .env)");
  process.exit(1);
}
if (!["localhost", "127.0.0.1", ""].includes(new URL(localRaw).hostname)) {
  console.error(
    `✗ DATABASE_URL apunta a "${new URL(localRaw).hostname}", no a localhost.\n` +
      "  Este script es DESTRUCTIVO y solo debe correr contra la DB local."
  );
  process.exit(1);
}

function libpqUrl(raw, override = {}) {
  const u = new URL(raw);
  u.searchParams.delete("schema");
  if (override.hostname) u.hostname = override.hostname;
  if (override.port) u.port = override.port;
  return u.toString();
}
const localInside = libpqUrl(localRaw, { hostname: "localhost", port: "5432" });
const prodClean = libpqUrl(prodUrl);

const docker = (args, opts = {}) =>
  execFileSync("docker", args, { stdio: "inherit", ...opts });
const client = (cmd) =>
  docker([
    "run",
    "--rm",
    `--network=container:${CONTAINER}`,
    "-v",
    `${TMP_VOLUME}:/dump`,
    CLIENT_IMAGE,
    ...cmd,
  ]);

assertDocker();
const running = execFileSync("docker", ["ps", "-q", "-f", `name=^${CONTAINER}$`])
  .toString()
  .trim();
if (!running) {
  console.error(
    `✗ El contenedor ${CONTAINER} no está corriendo.\n  Levántalo con: pnpm setup:db   (o: docker start ${CONTAINER})`
  );
  process.exit(1);
}

try {
  console.log(`▶ 1/3 Dump de producción (cliente ${CLIENT_IMAGE})…`);
  client([
    "pg_dump",
    "--format=custom",
    "--no-owner",
    "--no-privileges",
    "-f",
    DUMP_PATH,
    prodClean,
  ]);

  console.log("▶ 2/3 Reseteando la DB local (DROP SCHEMA public)…");
  client([
    "psql",
    localInside,
    "-v",
    "ON_ERROR_STOP=1",
    "-c",
    "DROP SCHEMA public CASCADE; CREATE SCHEMA public;",
  ]);

  console.log("▶ 3/3 Restaurando en la DB local…");
  client([
    "pg_restore",
    "--no-owner",
    "--no-privileges",
    "--dbname",
    localInside,
    DUMP_PATH,
  ]);
} finally {
  try {
    execFileSync("docker", ["volume", "rm", "-f", TMP_VOLUME], {
      stdio: "ignore",
    });
  } catch {}
}

console.log(
  "✓ DB de producción clonada a local. Si el schema cambió, corre: pnpm prisma generate"
);
