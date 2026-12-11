/**
 * Lightweight secret scanner over git-tracked files (no external service).
 * Fails on Google API keys, JWT-looking Supabase service keys, private keys and
 * Postgres URLs with credentials for non-local hosts. RFC 2606 test domains (.example, .invalid,
 * .test) are allowed so test fixtures can use obviously fake URLs.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERNS: Array<[string, RegExp]> = [
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["JWT / Supabase key", /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/],
  ["Private key", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  [
    "Remote Postgres URL with password",
    /postgres(ql)?:\/\/[^:\s/]+:[^@\s]+@(?!localhost|127\.0\.0\.1|postgres:|build:|\[::1\])(?![a-z0-9.-]+\.(?:example|invalid|test)\b)[a-z0-9.-]+\.[a-z]{2,}/i,
  ],
];
const SKIP = [/^package-lock\.json$/, /^infra\/scripts\/scan-secrets\.ts$/];

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  encoding: "utf8",
})
  .split("\n")
  .filter(Boolean)
  .filter((f) => !SKIP.some((re) => re.test(f)));

const findings: string[] = [];
for (const file of files) {
  let content: string;
  try {
    content = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  if (content.includes("\u0000")) continue; // binary
  for (const [name, re] of PATTERNS) {
    const m = re.exec(content);
    if (m) {
      const line = content.slice(0, m.index).split("\n").length;
      findings.push(`${file}:${line} — ${name}`);
    }
  }
}

if (findings.length) {
  console.error("Potential secrets found:\n" + findings.map((f) => `  ${f}`).join("\n"));
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} files)`);
