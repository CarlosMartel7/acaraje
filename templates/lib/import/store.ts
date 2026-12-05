import { code, imp } from "ts-poet";
import { DbProvider } from "../../config/docker-compose.yml";

const prisma = imp("prisma@@/lib/prisma");
const db = imp("db@@/lib/db");
const ImportValueKind = imp("t:ImportValueKind@@/lib/import/metadata");

// What both flavors share: the reader interface validation runs against.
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
`;

/**
 * "@/lib/import/store": Data Import's access to the project's records, for the client the project
 * uses — like lib/model-store.ts, addressed by schema model name. Validation reads through
 * \`importReader\` and never writes.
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

/** Prisma takes BigInt columns as bigint; every other imported value as validation leaves it. */
function toPrismaValue(kind: ${ImportValueKind}, value: unknown): unknown {
  return kind === "bigint" && value !== null ? BigInt(value as string) : value;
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

  // better-sqlite3 can only bind numbers, strings, bigints, buffers and null, and SQLite stores
  // booleans as 1/0 (see lib/model-store.ts). pg and mysql2 bind booleans natively.
  const toDriverValue =
    dbProvider === "sqlite"
      ? code`
function toDriverValue(kind: ${ImportValueKind}, value: unknown): unknown {
  if (kind === "boolean" && typeof value === "boolean") return value ? 1 : 0;
  return value;
}`
      : code`
function toDriverValue(_kind: ${ImportValueKind}, value: unknown): unknown {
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
`;
};

export default writeImportStore;
