import z from "zod";

// The shapes SchemaMetadata promises, checked field by field when a generated file is read back,
// so a hand-edited or damaged snapshot is reported instead of being trusted.

const action = z.enum(["CASCADE", "RESTRICT", "NO ACTION", "SET NULL", "SET DEFAULT"]);

const key = z.object({ name: z.string().nullable(), columns: z.array(z.string()) });

export const tableSchema = z.object({
  schema: z.string().nullable(),
  name: z.string(),
  columns: z.array(
    z.object({
      name: z.string(),
      field: z.string().nullable(),
      type: z.string().nullable(),
      nullable: z.boolean().nullable(),
      default: z.string().nullable(),
      generated: z.string().nullable(),
      autoIncrement: z.boolean(),
    }),
  ),
  primaryKey: key.nullable(),
  uniques: z.array(key),
  checks: z.array(z.object({ name: z.string().nullable(), column: z.string().nullable(), expression: z.string() })),
  indexes: z.array(
    z.object({
      name: z.string().nullable(),
      unique: z.boolean(),
      columns: z.array(
        z.object({ column: z.string().nullable(), expression: z.string().nullable(), direction: z.enum(["ASC", "DESC"]).nullable() }),
      ),
      predicate: z.string().nullable(),
      method: z.string().nullable(),
    }),
  ),
  foreignKeys: z.array(
    z.object({
      name: z.string().nullable(),
      columns: z.array(z.string()),
      references: z.object({ schema: z.string().nullable(), table: z.string(), columns: z.array(z.string()).nullable() }),
      onDelete: action.nullable(),
      onUpdate: action.nullable(),
    }),
  ),
  unparsed: z.array(z.string()),
}) satisfies z.ZodType<SchemaMetadata.Table>;
