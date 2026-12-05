import { code, imp } from "ts-poet";
import { DbProvider } from "../../config/docker-compose.yml";

const prisma = imp("prisma@@/lib/prisma");
const db = imp("db@@/lib/db");
const ImportValueKind = imp("t:ImportValueKind@@/lib/import/metadata");
const ImportField = imp("t:ImportField@@/lib/import/metadata");
const ValidRow = imp("t:ValidRow@@/lib/import/validate");
const ImportTransaction = imp("t:ImportTransaction@@/lib/import/ledger");
const PrismaNamespace = imp("Prisma@@prisma/client");

// What both flavors share: the reader interface validation runs against, and the error a failed
// write is reported with.
const shared = code`
/** A column an import matches records on, with the kind its values are read as. */
export interface MatchColumn {
  name: string;
  kind: ${ImportValueKind};
}

/** Read-only access to existing records, which import validation needs and never writes through. */
export interface ImportReader {
  /**
   * The records of \`model\` whose \`match\` columns equal one of \`tuples\` (one value per match
   * column), with only the \`select\`ed columns.
   */
  findRecords(model: string, match: MatchColumn[], tuples: unknown[][], select: string[]): Promise<Record<string, unknown>[]>;
}

/** How many tuples one query matches at most, so no statement outgrows a driver's parameter limit. */
const CHUNK = 300;

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

/** A row the database refused while the batch was being written; the whole batch rolls back. */
export class ImportWriteError extends Error {
  constructor(
    public row: number,
    public reason: string,
  ) {
    super(reason);
    this.name = "ImportWriteError";
  }
}

/** The useful part of a driver or Prisma error: its last non-empty line, without Prisma's preamble. */
function conciseReason(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  const lines = text.split("\\n").map((l) => l.trim()).filter(Boolean);
  return lines[lines.length - 1] ?? "the database refused the record";
}

/** The kind of each writable column, by name. */
function kindsOf(fields: ${ImportField}[]): Map<string, ${ImportValueKind}> {
  return new Map(fields.map((f) => [f.name, f.kind]));
}
`;

/**
 * "@/lib/import/store": Data Import's access to the project's records, for the client the project
 * uses — like lib/model-store.ts, addressed by schema model name. Validation reads through
 * \`importReader\` and never writes; a confirmed import writes through \`createImportRecords\`,
 * inside the transaction lib/import/ledger.ts opens.
 */
export const writeImportStore = (orm: "prisma" | "pure-sql", dbProvider: DbProvider | string) => {
  if (orm === "prisma") {
    return code`
${shared}

/** Prisma Client exposes each model's delegate under its lowerCamel name. */
function delegateFor(client: unknown, model: string): any {
  const delegate = (client as any)[model.charAt(0).toLowerCase() + model.slice(1)];
  if (!delegate) throw new Error(\`Prisma Client has no delegate for model "\${model}"\`);
  return delegate;
}

/**
 * Prisma takes BigInt columns as bigint, and a null Json column as Prisma.DbNull (a plain null is
 * refused there); every other imported value as validation leaves it (dates as ISO text, Decimals
 * as text).
 */
function toPrismaValue(kind: ${ImportValueKind}, value: unknown): unknown {
  if (kind === "bigint" && value !== null) return BigInt(value as string);
  if (kind === "json" && value === null) return ${PrismaNamespace}.DbNull;
  return value;
}

/**
 * Creates each valid row with the model delegate's create(), the same call the panel's create
 * route makes, so Prisma fills defaults and generated keys as it always does.
 */
export async function createImportRecords(tx: ${ImportTransaction}, model: string, fields: ${ImportField}[], rows: ${ValidRow}[]): Promise<number> {
  const delegate = delegateFor(tx, model);
  const kinds = kindsOf(fields);
  for (const row of rows) {
    const data = Object.fromEntries(Object.entries(row.data).map(([name, value]) => [name, toPrismaValue(kinds.get(name)!, value)]));
    try {
      await delegate.create({ data });
    } catch (err) {
      throw new ImportWriteError(row.number, conciseReason(err));
    }
  }
  return rows.length;
}

export const importReader: ImportReader = {
  async findRecords(model, match, tuples, select) {
    const delegate = delegateFor(${prisma}, model);
    const columns = Object.fromEntries([...new Set(select)].map((name) => [name, true]));
    const found: Record<string, unknown>[] = [];
    for (const part of chunks(tuples)) {
      const where =
        match.length === 1
          ? { [match[0].name]: { in: part.map((t) => toPrismaValue(match[0].kind, t[0])) } }
          : { OR: part.map((t) => Object.fromEntries(match.map((m, i) => [m.name, toPrismaValue(m.kind, t[i])]))) };
      found.push(...(await delegate.findMany({ where, select: columns })));
    }
    return found;
  },
};
`;
  }

  // Every driver gets JSON values as JSON text (pg would send an array as a Postgres array, and
  // neither better-sqlite3 nor mysql2 binds objects). better-sqlite3 can only bind numbers,
  // strings, bigints, buffers and null, so SQLite gets booleans as 1/0 (see lib/model-store.ts);
  // MySQL's DATETIME wants "YYYY-MM-DD HH:MM:SS", in UTC like every imported date.
  const providerRule =
    dbProvider === "sqlite"
      ? code`if (kind === "boolean" && typeof value === "boolean") return value ? 1 : 0;`
      : dbProvider === "mysql"
        ? code`if (kind === "datetime" && typeof value === "string") return value.replace("T", " ").replace(/Z$/, "");`
        : code``;
  const toDriverValue = code`
function toDriverValue(kind: ${ImportValueKind}, value: unknown): unknown {
  if (value === null) return null;
  if (kind === "json") return JSON.stringify(value);
  ${providerRule}
  return value;
}`;

  return code`
${shared}
${toDriverValue}

/** In pure-SQL mode each schema model is a table of the same name (see sql-parser.ts). */
export const importReader: ImportReader = {
  async findRecords(model, match, tuples, select) {
    const columns = [...new Set(select)];
    const found: Record<string, unknown>[] = [];
    for (const part of chunks(tuples)) {
      const rows = await ${db}
        .selectFrom(model)
        .select(columns)
        .where((eb: any) =>
          match.length === 1
            ? eb(match[0].name, "in", part.map((t) => toDriverValue(match[0].kind, t[0])))
            : eb.or(part.map((t) => eb.and(match.map((m, i) => eb(m.name, "=", toDriverValue(m.kind, t[i])))))),
        )
        .execute();
      found.push(...rows);
    }
    return found;
  },
};

/**
 * Inserts each valid row into the model's table, like the panel's create route (a plain insert, so
 * the database fills defaults and generated keys; no RETURNING, which MySQL lacks).
 */
export async function createImportRecords(trx: ${ImportTransaction}, model: string, fields: ${ImportField}[], rows: ${ValidRow}[]): Promise<number> {
  const kinds = kindsOf(fields);
  for (const row of rows) {
    const values = Object.fromEntries(Object.entries(row.data).map(([name, value]) => [name, toDriverValue(kinds.get(name)!, value)]));
    try {
      await trx.insertInto(model).values(values).execute();
    } catch (err) {
      throw new ImportWriteError(row.number, conciseReason(err));
    }
  }
  return rows.length;
}
`;
};

export default writeImportStore;
