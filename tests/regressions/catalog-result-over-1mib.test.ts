/**
 * A database catalog larger than 1 MiB must still be read: the project script runner used Node's
 * default spawnSync buffer (1 MiB), so a big catalog failed with ENOBUFS, and a panel holding
 * verified metadata could no longer run update-schema. Reads now have an explicit, much larger
 * limit, and output beyond it is reported plainly.
 *
 * Runs the real runner (a Node child process); the project's tsx is a stand-in that prints a
 * catalog result the way scripts/acaraje-catalog.ts does.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { inspectCatalog } from "../../src/metadata/inspect";
import { runProjectScript } from "../../src/shared/project-script";
import { CATALOG_SCRIPT_RESULT_MARKER } from "../../templates/scripts/acaraje-catalog";

const tmpDirs: string[] = [];
afterAll(() => tmpDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

// A project whose tsx prints a SQLite catalog of `columns` columns (about 190 bytes each).
function project(columns: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-big-catalog-"));
  tmpDirs.push(dir);
  const tsx = path.join(dir, "node_modules", "tsx");
  fs.mkdirSync(path.join(tsx, "dist"), { recursive: true });
  fs.writeFileSync(path.join(tsx, "package.json"), JSON.stringify({ bin: { tsx: "./dist/cli.mjs" } }));
  fs.writeFileSync(
    path.join(tsx, "dist", "cli.mjs"),
    `const rows = [];
for (let i = 0; i < ${columns}; i++) {
  rows.push({ table_name: "wide_" + Math.floor(i / 500), position: i % 500, column_name: "a_rather_long_column_name_" + i, data_type: "TEXT", not_null: 0, default_value: null, pk: 0, hidden: 0 });
}
const result = { ok: true, dialect: "sqlite", results: { objects: { rows: [] }, columns: { rows }, foreignKeys: { rows: [] }, indexes: { rows: [] } } };
process.stdout.write("\\n" + ${JSON.stringify(CATALOG_SCRIPT_RESULT_MARKER)} + JSON.stringify(result) + "\\n", () => process.exit(0));
`,
  );
  return dir;
}

test("a catalog result above 1 MiB is read", () => {
  const result = inspectCatalog("sqlite", { baseDir: project(8000) });
  if (!result.ok) throw new Error(result.error);
  expect(result.catalog.tables).toHaveLength(16);
  expect(result.catalog.tables.flatMap((table) => table.columns)).toHaveLength(8000);
});

test("output beyond the limit is reported plainly", () => {
  const result = runProjectScript("scripts/acaraje-catalog.ts", CATALOG_SCRIPT_RESULT_MARKER, "inspect", {
    baseDir: project(2000),
    outputLimit: 64 * 1024,
  });
  expect(result).toEqual({
    ok: false,
    error: "scripts/acaraje-catalog.ts inspect printed more than 64 KiB, the most Acaraje reads from a project script.",
  });
});
