import { catalogDialect } from "../metadata/dialect";
import { writeCatalogScriptFile } from "../metadata/inspect";
import { ensureRoutinesFile } from "../metadata/metadata-files";
import { NOT_INSPECTED_REASON } from "../metadata/snapshot";

// The panel's catalog inspection: scripts/acaraje-catalog.ts, which the CLI runs once the project's
// dependencies are installed, and a lib/parsed-routines.ts the panel can compile against until the
// first catalog read. An existing lib/parsed-routines.ts is the last published state and is kept.
export function generateSchemaMetadata(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql", baseDir: string = process.cwd()): void {
  const provider = schema.datasource?.provider ?? "unknown";
  const dialect = catalogDialect(provider);
  if (dialect) writeCatalogScriptFile(dialect, orm, baseDir);
  ensureRoutinesFile(
    {
      status: "unavailable",
      reason: dialect ? NOT_INSPECTED_REASON : `Acaraje can't read the catalog of a ${provider} database.`,
    },
    baseDir,
  );
}
