import { code, imp } from "ts-poet";

/** The databases whose views a panel can read. */
export type ViewDialect = "postgresql" | "mysql" | "sqlite";

const Kysely = imp("Kysely@kysely");
const CompiledQuery = imp("t:CompiledQuery@kysely");
const DummyDriver = imp("DummyDriver@kysely");

const KYSELY_PARTS: Record<ViewDialect, { adapter: string; introspector: string; compiler: string }> = {
  postgresql: { adapter: "PostgresAdapter", introspector: "PostgresIntrospector", compiler: "PostgresQueryCompiler" },
  mysql: { adapter: "MysqlAdapter", introspector: "MysqlIntrospector", compiler: "MysqlQueryCompiler" },
  sqlite: { adapter: "SqliteAdapter", introspector: "SqliteIntrospector", compiler: "SqliteQueryCompiler" },
};

/**
 * lib/views/database.ts: how the Database Views pages reach the database, through the project's own
 * client. Every view query is built with Kysely (which every panel ships), so filters, search and
 * ordering compile exactly as lib/crud/kysely-filters.ts compiles them for tables:
 *   - pure-SQL panels run them on lib/db.ts's Kysely client;
 *   - Prisma panels compile them with Kysely's compiler for the database (no connection: a dummy
 *     driver) and run the SQL and its bound parameters through prisma.$queryRawUnsafe.
 */
export const writeViewDatabase = (orm: "prisma" | "pure-sql", dialect: ViewDialect) => {
  const shared = code`
export type ViewDialect = "postgresql" | "mysql" | "sqlite";

/** The project's database, which decides how view queries are written. */
export const VIEW_DIALECT: ViewDialect = ${JSON.stringify(dialect)};

/**
 * Whether datetime columns can be filtered and sorted. Prisma keeps SQLite datetimes as epoch
 * milliseconds, which the SQLite comparison (julianday) can't read, so there they can't.
 */
export const VIEW_DATETIME_FILTERS = ${orm === "prisma" && dialect === "sqlite" ? "false" : "true"};
`;

  if (orm === "pure-sql") {
    const db = imp("db@@/lib/db");
    return code`
${shared}
/** Builds view queries: the panel's own client. */
export const viewQueryBuilder: ${Kysely}<any> = ${db};

/** Runs a compiled view query and returns its rows. */
export async function runViewQuery<R = Record<string, unknown>>(query: ${CompiledQuery}): Promise<R[]> {
  return (await ${db}.executeQuery<R>(query)).rows;
}
`;
  }

  const prisma = imp("prisma@@/lib/prisma");
  const parts = KYSELY_PARTS[dialect];
  const Adapter = imp(`${parts.adapter}@kysely`);
  const Introspector = imp(`${parts.introspector}@kysely`);
  const Compiler = imp(`${parts.compiler}@kysely`);
  return code`
${shared}
/** Builds view queries without a connection: Prisma runs them (see runViewQuery). */
export const viewQueryBuilder = new ${Kysely}<any>({
  dialect: {
    createAdapter: () => new ${Adapter}(),
    createDriver: () => new ${DummyDriver}(),
    createIntrospector: (db) => new ${Introspector}(db),
    createQueryCompiler: () => new ${Compiler}(),
  },
});

/** Runs a compiled view query through Prisma, with its parameters bound, and returns its rows. */
export async function runViewQuery<R = Record<string, unknown>>(query: ${CompiledQuery}): Promise<R[]> {
  return (await ${prisma}.$queryRawUnsafe(query.sql, ...query.parameters)) as R[];
}
`;
};

export default writeViewDatabase;
