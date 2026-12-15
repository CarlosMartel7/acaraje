import fs from "fs";
import os from "os";
import path from "path";

import { CATALOG_SCRIPT, writeCatalogScriptFile } from "../../src/metadata/inspect";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-catalog";
import { loadGeneratedModule } from "./generated-module";
import { createSqliteKysely } from "./sqlite-kysely";

/**
 * What the generated scripts/acaraje-catalog.ts prints for a SQLite database holding `ddl`: the
 * real script, run in-process against node:sqlite through the Kysely client it imports.
 */
export async function sqliteCatalogOutput(ddl: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-catalog-script-"));
  try {
    writeCatalogScriptFile("sqlite", "pure-sql", dir);
    const { db } = createSqliteKysely(ddl);
    const output: string[] = [];
    const saved = { argv: process.argv, write: process.stdout.write, exit: process.exit, loadEnvFile: process.loadEnvFile };
    try {
      const exited = new Promise<void>((resolve) => {
        process.exit = (() => resolve()) as unknown as typeof process.exit;
      });
      process.argv = ["node", CATALOG_SCRIPT, "inspect"];
      // The script exits from the write callback, once its result is written.
      process.stdout.write = ((chunk: string, callback?: () => void) => {
        output.push(String(chunk));
        callback?.();
        return true;
      }) as typeof process.stdout.write;
      process.loadEnvFile = () => {
        throw new Error("no .env");
      };
      loadGeneratedModule(dir, CATALOG_SCRIPT, { "@/lib/db": { db } });
      await exited;
    } finally {
      Object.assign(process, { argv: saved.argv, exit: saved.exit, loadEnvFile: saved.loadEnvFile });
      process.stdout.write = saved.write;
    }
    return output.join("");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The result line scripts/acaraje-catalog.ts prints for these query results. */
export function catalogScriptOutput(dialect: SchemaMetadata.Dialect, results: Record<string, { rows: unknown[] } | { error: string }>): string {
  return `${CATALOG_SCRIPT_RESULT_MARKER}${JSON.stringify({ ok: true, dialect, results })}\n`;
}

/** A stand-in for node_modules/tsx, enough for the CLI to find the project's tsx CLI. */
export function installFakeTsx(dir: string): void {
  fs.mkdirSync(path.join(dir, "node_modules", "tsx", "dist"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(path.join(dir, "node_modules", "tsx", "dist", "cli.mjs"), "");
}
