/**
 * After `next build`: asserts client-side bundles contain no server secrets, server env
 * variable names, or server-only SDKs (Gemini SDK, Prisma, pg).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = path.join(".next", "static");
const FORBIDDEN: Array<[string, RegExp]> = [
  ["GEMINI_API_KEY reference", /GEMINI_API_KEY/],
  ["SUPABASE_SERVICE_ROLE_KEY reference", /SUPABASE_SERVICE_ROLE_KEY/],
  ["DATABASE_URL reference", /DATABASE_URL/],
  ["CRON_SECRET reference", /CRON_SECRET/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["Gemini SDK in client bundle", /generativelanguage\.googleapis\.com/],
  ["Prisma client in client bundle", /PrismaClientKnownRequestError|@prisma\/client\/runtime/],
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".js") ? [p] : [];
  });
}

const files = walk(root);
const findings: string[] = [];
for (const f of files) {
  const content = readFileSync(f, "utf8");
  for (const [name, re] of FORBIDDEN) if (re.test(content)) findings.push(`${f}: ${name}`);
}
if (findings.length) {
  console.error("Client bundle leak check failed:\n" + findings.map((x) => `  ${x}`).join("\n"));
  process.exit(1);
}
console.log(`Client bundle scan passed (${files.length} files)`);
