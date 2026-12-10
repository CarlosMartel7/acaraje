import { catalogDialect } from "../metadata/dialect";
import { writeCatalogScriptFile } from "../metadata/inspect";
import { ensureCatalogFiles } from "../metadata/metadata-files";
import { NOT_INSPECTED_REASON } from "../metadata/snapshot";

// The panel's catalog inspection: scripts/acaraje-catalog.ts, which the CLI runs once the project's
// dependencies are installed, and the lib/parsed-routines.ts and lib/parsed-views.ts the panel can
// compile against until the first catalog read. Existing ones are the last published state and are kept.
export function generateSchemaMetadata(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql", baseDir: string = process.cwd()): void {
  const provider = schema.datasource?.provider ?? "unknown";
  const dialect = catalogDialect(provider);
  if (dialect) writeCatalogScriptFile(dialect, orm, baseDir);
  ensureCatalogFiles(dialect ? NOT_INSPECTED_REASON : `Acaraje can't read the catalog of a ${provider} database.`, baseDir);
}
