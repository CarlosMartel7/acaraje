import fs from "fs";
import path from "path";
import z from "zod";

import writeParsedRoutines from "../../templates/lib/parsed-routines";
import writeParsedSchema from "../../templates/lib/parsed-schema";
import writeParsedViews from "../../templates/lib/parsed-views";
import { parseLiteral } from "../update/literal-data";
import { MetadataSet } from "./snapshot";

// Reading and publishing the metadata set's files. They are only ever replaced together: written to
// temporary files first, then moved into place, and the ones already moved restored if a later one
// can't be, so a panel never pairs new declarations with an older catalog read.

export const PARSED_SCHEMA_PATH = path.join("lib", "parsed-schema.ts");
export const PARSED_ROUTINES_FILE = path.join("lib", "parsed-routines.ts");
export const PARSED_VIEWS_FILE = path.join("lib", "parsed-views.ts");

const SCHEMA_METADATA_DECLARATION = /export\s+const\s+schemaMetadata\s*(?::[^=]+)?=/;
const PARSED_SCHEMA_DECLARATION = /export\s+const\s+parsedSchema\s*(?::[^=]+)?=/;
const PARSED_ROUTINES_DECLARATION = /export\s+const\s+parsedRoutines\s*(?::[^=]+)?=/;
const PARSED_VIEWS_DECLARATION = /export\s+const\s+parsedViews\s*(?::[^=]+)?=/;

const dialect = z.enum(["postgresql", "mysql", "sqlite"]);
const unavailable = z.array(
  z.object({
    section: z.enum(["checks", "generated", "routines", "routine-definitions", "views", "view-definitions", "view-dependencies", "view-keys"]),
    kind: z.enum(["unsupported", "inaccessible"]),
    reason: z.string(),
  }),
);

// Enough of each shape to trust what the CLI relies on: the verification state and the lists.
const snapshotSchema = z.object({
  verification: z.union([
    z.object({ status: z.literal("verified"), verifiedAt: z.string(), dialect }),
    z.object({ status: z.literal("unverified"), reason: z.string() }),
  ]),
  tables: z.array(z.object({ name: z.string(), status: z.string() }).passthrough()),
  unavailable,
});

const routineSnapshotSchema = z.union([
  z.object({
    status: z.literal("verified"),
    verifiedAt: z.string(),
    dialect,
    routines: z.array(z.object({ id: z.string(), name: z.string(), signature: z.string() }).passthrough()).nullable(),
    unavailable,
  }),
  z.object({ status: z.literal("unavailable"), reason: z.string() }),
]);

const viewSnapshotSchema = z.union([
  z.object({
    status: z.literal("verified"),
    verifiedAt: z.string(),
    dialect,
    views: z
      .array(
        z
          .object({
            id: z.string(),
            schema: z.string().nullable(),
            name: z.string(),
            columns: z.array(z.object({ name: z.string(), type: z.string().nullable(), nullable: z.boolean().nullable() })),
          })
          .passthrough(),
      )
      .nullable(),
    unavailable,
  }),
  z.object({ status: z.literal("unavailable"), reason: z.string() }),
]);

function literalAfter(text: string, declaration: RegExp, end?: RegExp): unknown {
  const start = declaration.exec(text);
  if (!start) return undefined;
  const from = start.index + start[0].length;
  const stop = end ? end.exec(text.slice(from)) : null;
  const literal = (stop ? text.slice(from, from + stop.index) : text.slice(from)).trim().replace(/;\s*$/, "");
  try {
    return parseLiteral(literal);
  } catch {
    return undefined;
  }
}

function readText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, "utf-8");
  } catch {
    return undefined;
  }
}

/**
 * The metadata set the panel holds now. A part is missing when its file (or, in panels generated
 * before metadata was recorded, its declaration) is absent or isn't one the CLI wrote.
 */
export function readMetadataSet(baseDir: string = process.cwd()): Partial<MetadataSet> {
  const set: Partial<MetadataSet> = {};
  const schemaText = readText(path.join(baseDir, PARSED_SCHEMA_PATH));
  if (schemaText) {
    const parsed = snapshotSchema.safeParse(literalAfter(schemaText, SCHEMA_METADATA_DECLARATION, PARSED_SCHEMA_DECLARATION));
    if (parsed.success) set.schemaMetadata = parsed.data as unknown as SchemaMetadata.Snapshot;
  }
  const routinesText = readText(path.join(baseDir, PARSED_ROUTINES_FILE));
  if (routinesText) {
    const parsed = routineSnapshotSchema.safeParse(literalAfter(routinesText, PARSED_ROUTINES_DECLARATION));
    if (parsed.success) set.routines = parsed.data as unknown as SchemaMetadata.RoutineSnapshot;
  }
  const viewsText = readText(path.join(baseDir, PARSED_VIEWS_FILE));
  if (viewsText) {
    const parsed = viewSnapshotSchema.safeParse(literalAfter(viewsText, PARSED_VIEWS_DECLARATION));
    if (parsed.success) set.views = parsed.data as unknown as SchemaMetadata.ViewSnapshot;
  }
  return set;
}

/** The files of a metadata set, by project-relative path. */
export function metadataFiles(schema: PrismaSchema.ParsedSchema, set: MetadataSet): Map<string, string> {
  return new Map([
    [PARSED_SCHEMA_PATH, writeParsedSchema(schema, set.schemaMetadata).toString()],
    [PARSED_ROUTINES_FILE, writeParsedRoutines(set.routines).toString()],
    [PARSED_VIEWS_FILE, writeParsedViews(set.views).toString()],
  ]);
}

export type PublishResult = { ok: true } | { ok: false; message: string };

/**
 * Writes lib/parsed-routines.ts and lib/parsed-views.ts as unavailable, for `reason`, unless the
 * panel already has them (the last published state), so the panel compiles before its first catalog
 * read.
 */
export function ensureCatalogFiles(reason: string, baseDir: string = process.cwd()): void {
  const files: [string, string][] = [
    [PARSED_ROUTINES_FILE, writeParsedRoutines({ status: "unavailable", reason }).toString()],
    [PARSED_VIEWS_FILE, writeParsedViews({ status: "unavailable", reason }).toString()],
  ];
  for (const [relative, content] of files) {
    const file = path.join(baseDir, relative);
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

/**
 * Replaces the set's files as one change. Each is written to a temporary file next to its target
 * first; only when all are written are they moved into place, and if moving one fails the ones
 * already moved are put back, so the panel keeps the previous set intact.
 */
export function publishMetadataSet(
  schema: PrismaSchema.ParsedSchema,
  set: MetadataSet,
  baseDir: string = process.cwd(),
  rename: (from: string, to: string) => void = fs.renameSync,
): PublishResult {
  const files = [...metadataFiles(schema, set)].map(([relative, content]) => {
    const target = path.join(baseDir, relative);
    return { target, content, temp: `${target}.acaraje-tmp`, previous: readText(target) };
  });
  const cleanup = () => files.forEach((file) => fs.rmSync(file.temp, { force: true }));
  try {
    for (const file of files) {
      fs.mkdirSync(path.dirname(file.target), { recursive: true });
      fs.writeFileSync(file.temp, file.content);
    }
  } catch (error) {
    cleanup();
    return { ok: false, message: `writing the schema metadata failed (${(error as Error).message}); the previous metadata was kept` };
  }

  const moved: typeof files = [];
  try {
    for (const file of files) {
      rename(file.temp, file.target);
      moved.push(file);
    }
  } catch (error) {
    for (const file of moved) {
      if (file.previous === undefined) fs.rmSync(file.target, { force: true });
      else fs.writeFileSync(file.target, file.previous);
    }
    cleanup();
    return { ok: false, message: `publishing the schema metadata failed (${(error as Error).message}); the previous metadata was kept` };
  }
  return { ok: true };
}
