import { catalogDialect } from "./dialect";
import { CatalogInspection } from "./inspect";
import { MetadataContext, MetadataSet, unverifiedSet, verifiedSet } from "./snapshot";

// One synchronization of the metadata set: both sources (the parsed project schema and one catalog
// read) are combined only when both were read. When the catalog can't be read:
//   - a panel holding a verified set keeps it, entirely: the refresh fails, so new declarations are
//     never published next to an older catalog read, and a failed read never looks like a removal;
//   - a panel with no verified set yet (first generation, or no catalog access ever) gets the
//     declarations as unverified, and routines and views unavailable.

export type SyncResult =
  | { ok: true; set: MetadataSet; verified: boolean; warning?: string }
  | { ok: false; message: string };

export type SyncOptions = {
  inspect: (dialect: SchemaMetadata.Dialect) => CatalogInspection;
  previous: Partial<MetadataSet>;
  now?: Date;
};

export function lastVerifiedAt(previous: Partial<MetadataSet>): string | undefined {
  const verification = previous.schemaMetadata?.verification;
  return verification?.status === "verified" ? verification.verifiedAt : undefined;
}

export function synchronizeMetadata(context: MetadataContext, { inspect, previous, now }: SyncOptions): SyncResult {
  const provider = context.schema.datasource?.provider ?? "unknown";
  const dialect = catalogDialect(provider);
  if (!dialect) {
    const reason = `Acaraje can't read the catalog of a ${provider} database; only PostgreSQL, MySQL and SQLite are supported.`;
    return { ok: true, set: unverifiedSet(context, reason), verified: false, warning: reason };
  }

  const inspection = inspect(dialect);
  if (inspection.ok) return { ok: true, set: verifiedSet(context, inspection.catalog, { now, previous }), verified: true };

  const verifiedAt = lastVerifiedAt(previous);
  if (verifiedAt) {
    return {
      ok: false,
      message:
        `The database catalog couldn't be read (${inspection.error}). The schema metadata, routines and views last verified at ` +
        `${verifiedAt} were kept as they are.`,
    };
  }
  const reason = `The database catalog couldn't be read: ${inspection.error}`;
  return { ok: true, set: unverifiedSet(context, reason), verified: false, warning: reason };
}
