import crypto from "crypto";
import fs from "fs";
import path from "path";
import { ResolvedBetterAuth } from "./validate";

// A Better Auth panel's sign-in code (lib/auth/*, app/api/auth/*, the login form, the auth script)
// is generated from the resolved Better Auth settings: the design's AUTH section, plus the database
// and id strategy the schema implies. lib/auth/better-auth.ts records a fingerprint of those
// settings, so `acaraje update-schema` can tell when the design or the schema moved away from what
// the sign-in was generated for. There is no supported way to regenerate the sign-in yet, so the
// update stops instead.

export const AUTH_FINGERPRINT_FILE = path.join("lib", "auth", "better-auth.ts");
export const AUTH_FINGERPRINT_PREFIX = "// acaraje-auth-config: ";

// Objects with sorted keys, so the fingerprint doesn't depend on the order keys were written in.
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)]));
  }
  return value;
}

export function authFingerprint(resolved: ResolvedBetterAuth, orm: "prisma" | "pure-sql"): string {
  const settings = { config: resolved.config, provider: resolved.provider, idGeneration: resolved.idGeneration, orm };
  return crypto.createHash("sha256").update(JSON.stringify(stable(settings))).digest("hex").slice(0, 32);
}

// The line lib/auth/better-auth.ts starts with.
export function authFingerprintLine(resolved: ResolvedBetterAuth, orm: "prisma" | "pure-sql"): string {
  return `${AUTH_FINGERPRINT_PREFIX}${authFingerprint(resolved, orm)} (the Better Auth settings this sign-in was generated for; keep this line)`;
}

// The fingerprint lib/auth/better-auth.ts records, or undefined when the file or the line is missing.
export function readAuthFingerprint(baseDir: string): string | undefined {
  let text: string;
  try {
    text = fs.readFileSync(path.join(baseDir, AUTH_FINGERPRINT_FILE), "utf-8");
  } catch {
    return undefined;
  }
  const line = text.split(/\r?\n/).find((candidate) => candidate.startsWith(AUTH_FINGERPRINT_PREFIX));
  return line?.slice(AUTH_FINGERPRINT_PREFIX.length).split(/\s/)[0] || undefined;
}
