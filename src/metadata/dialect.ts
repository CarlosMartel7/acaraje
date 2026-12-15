import { CATALOG_DIALECTS } from "./catalog";

/** The catalog dialect of a datasource provider, or undefined when its catalog can't be read. */
export function catalogDialect(provider: string | undefined | null): SchemaMetadata.Dialect | undefined {
  return (CATALOG_DIALECTS as readonly string[]).includes(provider ?? "") ? (provider as SchemaMetadata.Dialect) : undefined;
}
