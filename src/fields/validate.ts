import { FieldMapping, ORMS, SQL_PROVIDERS } from "../shared/design-config";

// Checks FIELDS.config.mappings in acaraje-design.json against the schema the panel is generated
// from, at init and at every update-schema, so a mapping that no longer fits (a removed, renamed or
// retyped field) stops the command instead of producing a form control the column can't hold.
// Every problem is reported at once, each naming the model, the field and the reason.
//
// Names follow the schema: Prisma model and field names, or SQL table and column names.

type Orm = (typeof ORMS)[number];
type SqlProvider = (typeof SQL_PROVIDERS)[number];

// What a mapped field stores: one text value (a file reference or a color), or an ordered JSON
// array of file references.
type Storage = "text" | "json-list";

// A column type reduced to what a mapping cares about.
type ColumnKind = "text" | "json" | "other";

const SQL_TEXT_TYPES = ["TEXT", "VARCHAR", "CHAR", "CHARACTER", "NVARCHAR", "NCHAR", "CLOB", "CITEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT"];

function sqlColumnKind(type: string): ColumnKind {
  const base = type.toUpperCase().replace(/\(.*$/, "").trim();
  if (SQL_TEXT_TYPES.includes(base)) return "text";
  if (base === "JSON" || base === "JSONB") return "json";
  return "other";
}

function prismaColumnKind(field: PrismaSchema.PrismaField): ColumnKind {
  if (field.type === "String") return field.attributes.includes("@db.Uuid") ? "other" : "text";
  if (field.type === "Json") return "json";
  return "other";
}

// Whether a column can hold what the mapping stores. A JSON list needs a JSON column; SQLite has no
// JSON type of its own, so a pure-SQL SQLite table may also keep the list as JSON text.
function accepts(storage: Storage, column: ColumnKind, orm: Orm, provider: SqlProvider | undefined): boolean {
  if (storage === "text") return column === "text";
  return column === "json" || (orm === "pure-sql" && provider === "sqlite" && column === "text");
}

function storageOf(mapping: FieldMapping): Storage {
  return mapping.kind === "file" && mapping.multiple ? "json-list" : "text";
}

function expectedType(storage: Storage, orm: Orm, provider: SqlProvider | undefined): string {
  if (storage === "text") return orm === "prisma" ? "a String field" : "a text column (TEXT, VARCHAR, ...)";
  if (orm === "prisma") return "a Json field";
  return provider === "sqlite" ? "a JSON or TEXT column" : "a JSON column";
}

function describe(mapping: FieldMapping): string {
  if (mapping.kind === "color") return "a color";
  return mapping.multiple ? "an ordered list of files" : "a file";
}

export type FieldMappingValidation = { ok: true } | { ok: false; issues: string[] };

export type FieldMappingContext = {
  orm: Orm;
  // The SQL database (pure-sql: DATABASE.config.provider; Prisma: the schema's datasource).
  provider?: string;
  // Models that exist in the schema but are kept out of the generic panel (Better Auth's models),
  // so a mapping naming one gets a precise reason instead of "not found".
  excludedModels?: string[];
};

export function validateFieldMappings(
  mappings: FieldMapping[],
  schema: PrismaSchema.ParsedSchema,
  context: FieldMappingContext,
): FieldMappingValidation {
  const { orm } = context;
  const provider = SQL_PROVIDERS.find((candidate) => candidate === context.provider);
  const isPrisma = orm === "prisma";
  const modelWord = isPrisma ? "model" : "table";
  const fieldWord = isPrisma ? "field" : "column";
  const excluded = new Set(context.excludedModels ?? []);
  const issues: string[] = [];

  for (const mapping of mappings) {
    const at = `FIELDS.config.mappings: ${mapping.model}.${mapping.field}`;
    const report = (reason: string) => issues.push(`${at}: ${reason}`);

    if (excluded.has(mapping.model)) {
      report(`${modelWord} "${mapping.model}" belongs to Better Auth and stays out of the panel's forms`);
      continue;
    }
    const model = schema.models.find((candidate) => candidate.name === mapping.model);
    if (!model) {
      report(`${modelWord} "${mapping.model}" was not found in the schema`);
      continue;
    }
    const field = model.fields.find((candidate) => candidate.name === mapping.field);
    if (!field) {
      report(`${fieldWord} "${mapping.field}" was not found on ${modelWord} "${mapping.model}"`);
      continue;
    }

    // Only a value the record form edits can get a dedicated control.
    if (isPrisma && field.isRelation) {
      report(`"${mapping.field}" is a relation, not a ${fieldWord}`);
      continue;
    }
    if (field.isList) {
      report(`"${mapping.field}" is a list ${fieldWord}; ${describe(mapping)} needs ${expectedType(storageOf(mapping), orm, provider)}`);
      continue;
    }
    if (field.isId) {
      report(`"${mapping.field}" is the record's id`);
      continue;
    }
    // A SQL foreign key is the column itself; a Prisma one is the scalar a relation field writes through.
    const isForeignKey = field.isRelation || model.fields.some((other) => other.isRelation && other.relationFields?.includes(field.name));
    if (isForeignKey) {
      report(`"${mapping.field}" is a foreign key`);
      continue;
    }
    if (["createdAt", "updatedAt"].includes(field.name) || field.attributes.includes("@updatedAt")) {
      report(`"${mapping.field}" is a timestamp the panel doesn't edit`);
      continue;
    }
    if (field.pseudoEnumValues?.length || schema.enums.some((candidate) => candidate.name === field.type)) {
      report(`"${mapping.field}" is an enum`);
      continue;
    }

    const storage = storageOf(mapping);
    const column = isPrisma ? prismaColumnKind(field) : sqlColumnKind(field.type);
    if (!accepts(storage, column, orm, provider)) {
      report(`${describe(mapping)} needs ${expectedType(storage, orm, provider)}, but "${mapping.field}" is ${field.type}`);
    }
  }

  return issues.length ? { ok: false, issues } : { ok: true };
}
