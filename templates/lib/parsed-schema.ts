import { code } from "ts-poet";
import { unverifiedSnapshot } from "../../src/metadata/snapshot";

/**
 * lib/parsed-schema.ts: the schema the panel was generated from (parsedSchema, which update-schema
 * compares the source schema against) and its metadata reconciled with the database catalog
 * (schemaMetadata, which the Schema pages show). schemaMetadata comes first: update-schema reads
 * parsedSchema as the file's last declaration.
 */
export const writeParsedSchema = (schema: PrismaSchema.ParsedSchema, metadata: SchemaMetadata.Snapshot = unverifiedSnapshot(schema)) => code`
export const schemaMetadata: SchemaMetadata.Snapshot = ${metadata};

export const parsedSchema: PrismaSchema.ParsedSchema = ${schema};
`;

export default writeParsedSchema;
