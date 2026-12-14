import { IMPORT_LEDGER_TABLE } from "../shared/import-ledger";
import { DeclaredTable, reconcileTables } from "./reconcile";
import { catalogDialect } from "./dialect";

// The panel's metadata set: lib/parsed-schema.ts's schemaMetadata (declarations reconciled with the
// catalog), lib/parsed-routines.ts (the routines the catalog listed) and lib/parsed-views.ts (the
// views it listed). All three always come from the same refresh: built together here and published
// together by the caller.

export const NOT_INSPECTED_REASON = "The database catalog hasn't been read yet.";

export type MetadataSet = {
  schemaMetadata: SchemaMetadata.Snapshot;
  routines: SchemaMetadata.RoutineSnapshot;
  views: SchemaMetadata.ViewSnapshot;
};

const ROUTINE_SECTIONS: SchemaMetadata.CatalogSection[] = ["routines", "routine-definitions"];
const VIEW_SECTIONS: SchemaMetadata.CatalogSection[] = ["views", "view-definitions", "view-dependencies", "view-settings", "view-keys"];

/** lib/parsed-views.ts's content for one catalog read. */
export function viewSnapshot(catalog: SchemaMetadata.Catalog, verifiedAt: string): SchemaMetadata.ViewSnapshot {
  return {
    status: "verified",
    verifiedAt,
    dialect: catalog.dialect,
    views: catalog.views,
    unavailable: catalog.unavailable.filter((entry) => VIEW_SECTIONS.includes(entry.section)),
  };
}

export type MetadataContext = {
  orm: "prisma" | "pure-sql";
  /** The schema the panel is generated from (Better Auth models already left out). */
  schema: PrismaSchema.ParsedSchema;
  /** The whole parsed schema, to tell which installed tables belong to models the panel leaves out. */
  fullSchema: PrismaSchema.ParsedSchema;
};

const tableNameOf = (model: PrismaSchema.PrismaModel) => model.table?.name ?? model.mapName ?? model.name;

/** Installed tables that aren't the panel's: models it leaves out, the import ledger and migration bookkeeping. */
export function hiddenTables(context: MetadataContext): string[] {
  const panelModels = new Set(context.schema.models.map((model) => model.name));
  return [
    ...context.fullSchema.models.filter((model) => !panelModels.has(model.name)).map(tableNameOf),
    IMPORT_LEDGER_TABLE,
    "_prisma_migrations",
  ];
}

export function declaredTables(schema: PrismaSchema.ParsedSchema): DeclaredTable[] {
  return schema.models.filter((model) => model.table).map((model) => ({ model: model.name, table: model.table! }));
}

/** The set before (or without) a successful catalog read: declarations only, routines and views unavailable. */
export function unverifiedSet(context: Pick<MetadataContext, "orm" | "schema">, reason: string = NOT_INSPECTED_REASON): MetadataSet {
  const tables = reconcileTables(declaredTables(context.schema), null, {
    sqlDeclarations: context.orm === "pure-sql",
    dialect: catalogDialect(context.schema.datasource?.provider) ?? null,
  });
  return {
    schemaMetadata: { verification: { status: "unverified", reason }, tables, unavailable: [] },
    routines: { status: "unavailable", reason },
    views: { status: "unavailable", reason },
  };
}

export function unverifiedSnapshot(schema: PrismaSchema.ParsedSchema, orm: "prisma" | "pure-sql" = "prisma"): SchemaMetadata.Snapshot {
  return unverifiedSet({ schema, orm }).schemaMetadata;
}

// JSON with object keys sorted, so a set read back from its file (whose key order may differ)
// compares equal to the same set built fresh.
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

const content = (set: MetadataSet) =>
  stableJson([
    set.schemaMetadata.tables,
    set.schemaMetadata.unavailable,
    set.routines.status === "verified" ? [set.routines.routines, set.routines.unavailable] : null,
    set.views.status === "verified" ? [set.views.views, set.views.unavailable] : null,
  ]);

/**
 * The set one successful catalog read verifies. verifiedAt is when a catalog read last confirmed
 * exactly this content: an unchanged set keeps the previous time, so a refresh that finds nothing
 * new changes no file.
 */
export function verifiedSet(
  context: MetadataContext,
  catalog: SchemaMetadata.Catalog,
  { now = new Date(), previous }: { now?: Date; previous?: Partial<MetadataSet> } = {},
): MetadataSet {
  const tables = reconcileTables(declaredTables(context.schema), catalog, {
    sqlDeclarations: context.orm === "pure-sql",
    dialect: catalog.dialect,
    hiddenTables: hiddenTables(context),
  });
  const draft = (verifiedAt: string): MetadataSet => ({
    schemaMetadata: { verification: { status: "verified", verifiedAt, dialect: catalog.dialect }, tables, unavailable: catalog.unavailable },
    routines: {
      status: "verified",
      verifiedAt,
      dialect: catalog.dialect,
      routines: catalog.routines,
      unavailable: catalog.unavailable.filter((entry) => ROUTINE_SECTIONS.includes(entry.section)),
    },
    views: viewSnapshot(catalog, verifiedAt),
  });

  const fresh = draft(now.toISOString());
  const previousVerification = previous?.schemaMetadata?.verification;
  if (
    previousVerification?.status === "verified" &&
    previousVerification.dialect === catalog.dialect &&
    previous?.routines?.status === "verified" &&
    previous.routines.verifiedAt === previousVerification.verifiedAt &&
    previous.views?.status === "verified" &&
    previous.views.verifiedAt === previousVerification.verifiedAt &&
    content(previous as MetadataSet) === content(fresh)
  ) {
    return draft(previousVerification.verifiedAt);
  }
  return fresh;
}
