/**
 * Structured declarations both parsers attach to each model (`model.table`): columns with their
 * types, nullability, defaults and generated expressions; primary keys and UNIQUE constraints with
 * their columns in key order; CHECK expressions; indexes with ordered columns, expressions and
 * predicates; and foreign keys with paired columns and referential actions. What can't be read is
 * kept as written in `unparsed`, never guessed.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser, type SqlDatabaseType } from "../src/steps/sql-parser";
import { readGeneratedSchema } from "../src/update/generated-state";
import writeParsedSchema from "../templates/lib/parsed-schema";

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function schemaFile(name: string, content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-declarations-"));
  tmpDirs.push(dir);
  const file = path.join(dir, name);
  fs.writeFileSync(file, content);
  return file;
}

const sql = (content: string, dialect: SqlDatabaseType) => sqlParser(schemaFile("schema.sql", content), dialect);
const table = (schema: PrismaSchema.ParsedSchema, model: string) => schema.models.find((m) => m.name === model)!.table!;

describe("PostgreSQL declarations", () => {
  const schema = sql(
    `
CREATE TABLE "tenants" (
  "id" INTEGER NOT NULL,
  "slug" VARCHAR(40) NOT NULL,
  CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE customers (
  tenant_id INTEGER NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  id BIGSERIAL,
  email TEXT NOT NULL CHECK (email <> ''),
  name CHARACTER VARYING(120) DEFAULT 'anonymous'::character varying,
  balance NUMERIC(10, 2) NOT NULL DEFAULT 0 CONSTRAINT balance_positive CHECK (balance >= 0),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
  -- a trailing comment, with (parentheses), commas; and a semicolon
  full_name TEXT GENERATED ALWAYS AS (email || ' ' || name) STORED,
  PRIMARY KEY (tenant_id, id),
  CONSTRAINT customers_email_key UNIQUE (tenant_id, email),
  CHECK (char_length(email) < 320)
);

CREATE TABLE orders (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  customer_id BIGINT NOT NULL,
  status TEXT NOT NULL,
  CONSTRAINT orders_customer_fkey FOREIGN KEY (tenant_id, customer_id)
    REFERENCES customers (tenant_id, id) ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX customers_lower_email ON public.customers USING btree (lower(email), tenant_id DESC);
CREATE INDEX IF NOT EXISTS orders_open ON orders (tenant_id, status) WHERE status <> 'closed';
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('open', 'closed'));
`,
    "PostgreSql",
  );

  test("keeps a composite primary key and its column order", () => {
    expect(table(schema, "customers").primaryKey).toEqual({ name: null, columns: ["tenant_id", "id"] });
    expect(table(schema, "tenants").primaryKey).toEqual({ name: "tenants_pkey", columns: ["id"] });
  });

  test("reads column types, nullability, defaults, generated expressions and identities", () => {
    const columns = Object.fromEntries(table(schema, "customers").columns.map((c) => [c.name, c]));
    expect(columns.id).toMatchObject({ type: "BIGSERIAL", autoIncrement: true, nullable: false });
    expect(columns.name).toMatchObject({ type: "CHARACTER VARYING(120)", nullable: true, default: "'anonymous'::character varying" });
    expect(columns.balance).toMatchObject({ type: "NUMERIC(10, 2)", nullable: false, default: "0" });
    expect(columns.created_at).toMatchObject({ type: "TIMESTAMP WITH TIME ZONE", default: "now()", nullable: false });
    expect(columns.full_name).toMatchObject({ generated: "email || ' ' || name", default: null });
    expect(table(schema, "orders").columns[0]).toMatchObject({ name: "id", type: "INTEGER", autoIncrement: true });
  });

  test("records UNIQUE and CHECK constraints, named and unnamed, column- and table-level", () => {
    const customers = table(schema, "customers");
    expect(customers.uniques).toEqual([{ name: "customers_email_key", columns: ["tenant_id", "email"] }]);
    expect(customers.checks).toEqual([
      { name: null, column: "email", expression: "email <> ''" },
      { name: "balance_positive", column: "balance", expression: "balance >= 0" },
      { name: null, column: null, expression: "char_length(email) < 320" },
    ]);
    expect(table(schema, "orders").checks).toEqual([
      { name: "orders_status_check", column: null, expression: "status IN ('open', 'closed')" },
    ]);
  });

  test("groups a composite foreign key and keeps its actions", () => {
    expect(table(schema, "orders").foreignKeys).toEqual([
      {
        name: "orders_customer_fkey",
        columns: ["tenant_id", "customer_id"],
        references: { schema: null, table: "customers", columns: ["tenant_id", "id"] },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
    ]);
    expect(table(schema, "customers").foreignKeys).toEqual([
      {
        name: null,
        columns: ["tenant_id"],
        references: { schema: null, table: "tenants", columns: ["id"] },
        onDelete: "CASCADE",
        onUpdate: null,
      },
    ]);
  });

  test("reads standalone indexes with expressions, ordering, methods and predicates", () => {
    expect(table(schema, "customers").indexes).toEqual([
      {
        name: "customers_lower_email",
        unique: true,
        columns: [
          { column: null, expression: "lower(email)", direction: null },
          { column: "tenant_id", expression: null, direction: "DESC" },
        ],
        predicate: null,
        method: "btree",
      },
    ]);
    expect(table(schema, "orders").indexes).toEqual([
      {
        name: "orders_open",
        unique: false,
        columns: [
          { column: "tenant_id", expression: null, direction: null },
          { column: "status", expression: null, direction: null },
        ],
        predicate: "status <> 'closed'",
        method: null,
      },
    ]);
  });

  test("leaves nothing unparsed when every declaration is understood", () => {
    for (const model of schema.models) expect(model.table!.unparsed).toEqual([]);
  });

  test("keeps the existing model data unchanged", () => {
    const customers = schema.models.find((m) => m.name === "customers")!;
    expect(customers.fields.map((f) => f.name)).toEqual([
      "tenant_id",
      "id",
      "email",
      "name",
      "balance",
      "created_at",
      "full_name",
    ]);
    expect(customers.indexes).toContain("PRIMARY KEY (tenant_id, id)");
  });
});

describe("MySQL declarations", () => {
  const schema = sql(
    `
# MySQL comment
CREATE TABLE \`products\` (
  \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  \`sku\` VARCHAR(64) CHARACTER SET utf8mb4 NOT NULL COMMENT 'stock keeping unit',
  \`name\` VARCHAR(255) NOT NULL,
  \`price\` DECIMAL(10,2) NOT NULL DEFAULT '0.00',
  \`updated_at\` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  \`total\` DECIMAL(12,2) AS (\`price\` * 2) VIRTUAL,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`products_sku\` (\`sku\`),
  KEY \`products_name_prefix\` (\`name\`(10) DESC, \`price\`),
  FULLTEXT KEY \`products_search\` (\`name\`),
  CONSTRAINT \`price_check\` CHECK (\`price\` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
`,
    "Mysql",
  );

  test("reads columns with MySQL options", () => {
    const columns = Object.fromEntries(table(schema, "products").columns.map((c) => [c.name, c]));
    expect(columns.id).toMatchObject({ type: "INT UNSIGNED", nullable: false, autoIncrement: true });
    expect(columns.sku).toMatchObject({ type: "VARCHAR(64)", nullable: false });
    expect(columns.updated_at).toMatchObject({ nullable: true, default: "CURRENT_TIMESTAMP" });
    expect(columns.total).toMatchObject({ generated: "`price` * 2" });
  });

  test("reads keys, prefix-length indexes, fulltext indexes and checks", () => {
    const products = table(schema, "products");
    expect(products.primaryKey).toEqual({ name: null, columns: ["id"] });
    expect(products.uniques).toEqual([{ name: "products_sku", columns: ["sku"] }]);
    expect(products.indexes).toEqual([
      {
        name: "products_name_prefix",
        unique: false,
        columns: [
          { column: "name", expression: null, direction: "DESC" },
          { column: "price", expression: null, direction: null },
        ],
        predicate: null,
        method: null,
      },
      {
        name: "products_search",
        unique: false,
        columns: [{ column: "name", expression: null, direction: null }],
        predicate: null,
        method: "FULLTEXT",
      },
    ]);
    expect(products.checks).toEqual([{ name: "price_check", column: null, expression: "`price` >= 0" }]);
    expect(products.unparsed).toEqual([]);
  });
});

describe("SQLite declarations", () => {
  const schema = sql(
    `
CREATE TABLE "Membership" (
  "userId" INTEGER NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "groupId" INTEGER NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'member' CHECK ("role" IN ('member', 'owner')), -- @enum member | owner
  "note",
  PRIMARY KEY ("userId", "groupId"),
  FOREIGN KEY ("groupId") REFERENCES "Group"
);
CREATE TABLE "User" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "email" TEXT UNIQUE);
CREATE TABLE "Group" ("id" INTEGER PRIMARY KEY);
CREATE INDEX "Membership_role" ON "Membership" ("role" COLLATE NOCASE);
`,
    "Sqlite",
  );

  test("reads composite keys, untyped columns and a key with no referenced columns", () => {
    const membership = table(schema, "Membership");
    expect(membership.primaryKey).toEqual({ name: null, columns: ["userId", "groupId"] });
    expect(membership.columns.find((c) => c.name === "note")).toMatchObject({ type: null, nullable: true });
    expect(membership.foreignKeys).toEqual([
      {
        name: null,
        columns: ["userId"],
        references: { schema: null, table: "User", columns: ["id"] },
        onDelete: "CASCADE",
        onUpdate: "CASCADE",
      },
      { name: null, columns: ["groupId"], references: { schema: null, table: "Group", columns: null }, onDelete: null, onUpdate: null },
    ]);
    expect(membership.checks).toEqual([{ name: null, column: "role", expression: `"role" IN ('member', 'owner')` }]);
    expect(membership.indexes[0].columns).toEqual([{ column: "role", expression: null, direction: null }]);
  });

  test("marks an AUTOINCREMENT primary key", () => {
    expect(table(schema, "User").columns[0]).toMatchObject({ name: "id", autoIncrement: true });
    expect(table(schema, "User").uniques).toEqual([{ name: null, columns: ["email"] }]);
  });
});

test("keeps a declaration it can't interpret as written", () => {
  const schema = sql(
    `
CREATE TABLE bookings (
  id INTEGER PRIMARY KEY,
  room INTEGER NOT NULL,
  during TSRANGE NOT NULL,
  EXCLUDE USING gist (room WITH =, during WITH &&)
);
ALTER TABLE bookings DROP COLUMN room;
`,
    "PostgreSql",
  );
  expect(table(schema, "bookings").unparsed).toEqual([
    "EXCLUDE USING gist (room WITH =, during WITH &&)",
    "ALTER TABLE bookings DROP COLUMN room",
  ]);
});

describe("Prisma declarations", () => {
  const schema = prismaParser(
    schemaFile(
      "schema.prisma",
      `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Tenant {
  id        Int        @id(map: "tenants_pkey") @default(autoincrement())
  slug      String     @unique @db.VarChar(40)
  customers Customer[]

  @@map("tenants")
}

model Customer {
  tenantId  Int      @map("tenant_id")
  id        Int
  email     String
  createdAt DateTime @default(now()) @map("created_at") // a "comment" with @attributes
  token     String   @default(dbgenerated("gen_random_uuid()")) @db.Uuid
  tags      String[]
  tenant    Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade, map: "customers_tenant_fkey")
  orders    Order[]

  @@id([tenantId, id], map: "customers_pkey")
  @@unique([tenantId, email], map: "customers_email_key")
  @@index([email(sort: Desc), createdAt], map: "customers_email_created", type: BTree)
  @@map("customers")
}

model Order {
  id         Int      @id @default(autoincrement())
  tenantId   Int      @map("tenant_id")
  customerId Int      @map("customer_id")
  note       String?
  customer   Customer @relation(fields: [tenantId, customerId], references: [tenantId, id], onDelete: Restrict, onUpdate: NoAction)

  @@fulltext([note])
  @@custom("unknown")
  @@map("orders")
}
`,
    ),
  );

  test("maps fields to their database columns and tables", () => {
    const customers = table(schema, "Customer");
    expect(customers.name).toBe("customers");
    expect(customers.columns.map((c) => [c.field, c.name])).toEqual([
      ["tenantId", "tenant_id"],
      ["id", "id"],
      ["email", "email"],
      ["createdAt", "created_at"],
      ["token", "token"],
      ["tags", "tags"],
    ]);
  });

  test("reads types, nullability and complex defaults", () => {
    const columns = Object.fromEntries(table(schema, "Customer").columns.map((c) => [c.name, c]));
    expect(columns.created_at).toMatchObject({ type: "DateTime", nullable: false, default: "now()" });
    expect(columns.token).toMatchObject({ type: "Uuid", default: 'dbgenerated("gen_random_uuid()")' });
    expect(columns.tags).toMatchObject({ type: "String[]" });
    expect(table(schema, "Tenant").columns.find((c) => c.name === "slug")).toMatchObject({ type: "VarChar(40)" });
    expect(table(schema, "Tenant").columns[0]).toMatchObject({ default: "autoincrement()", autoIncrement: true });
    expect(table(schema, "Order").columns.find((c) => c.name === "note")).toMatchObject({ nullable: true });
  });

  test("keeps composite keys in declared order with their database names", () => {
    const customers = table(schema, "Customer");
    expect(customers.primaryKey).toEqual({ name: "customers_pkey", columns: ["tenant_id", "id"] });
    expect(customers.uniques).toEqual([{ name: "customers_email_key", columns: ["tenant_id", "email"] }]);
    expect(table(schema, "Tenant").primaryKey).toEqual({ name: "tenants_pkey", columns: ["id"] });
    expect(table(schema, "Tenant").uniques).toEqual([{ name: null, columns: ["slug"] }]);
  });

  test("reads indexes with ordering and kind", () => {
    expect(table(schema, "Customer").indexes).toEqual([
      {
        name: "customers_email_created",
        unique: false,
        columns: [
          { column: "email", expression: null, direction: "DESC" },
          { column: "created_at", expression: null, direction: null },
        ],
        predicate: null,
        method: "BTree",
      },
    ]);
    expect(table(schema, "Order").indexes[0]).toMatchObject({ method: "FULLTEXT", columns: [{ column: "note" }] });
  });

  test("groups composite foreign keys with mapped columns and actions", () => {
    expect(table(schema, "Order").foreignKeys).toEqual([
      {
        name: null,
        columns: ["tenant_id", "customer_id"],
        references: { schema: null, table: "customers", columns: ["tenant_id", "id"] },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
    ]);
    expect(table(schema, "Customer").foreignKeys[0]).toMatchObject({ name: "customers_tenant_fkey", onDelete: "CASCADE", onUpdate: null });
  });

  test("declares no CHECK constraints and keeps unknown block attributes as written", () => {
    expect(table(schema, "Customer").checks).toEqual([]);
    expect(table(schema, "Order").unparsed).toEqual(['@@custom("unknown")']);
  });
});

test("the sample schemas declare a table for every model through both parsers", () => {
  const samples = path.join(__dirname, "sampleDBs");
  const parsed = [
    prismaParser(path.join(samples, "schema.prisma")),
    sqlParser(path.join(samples, "schema.postgresql.sql"), "PostgreSql"),
    sqlParser(path.join(samples, "schema.mysql.sql"), "Mysql"),
    sqlParser(path.join(samples, "schema.sqlite.sql"), "Sqlite"),
  ];
  for (const schema of parsed) {
    for (const model of schema.models) {
      expect(model.table).toBeDefined();
      expect(model.table!.unparsed).toEqual([]);
      expect(model.table!.primaryKey?.columns.length).toBeGreaterThan(0);
    }
    const review = schema.models.find((m) => m.name.toLowerCase() === "review")!.table!;
    expect(review.uniques.some((u) => u.columns.length === 2)).toBe(true);
  }
});

test("lib/parsed-schema.ts round-trips the declarations through update-schema's reader", () => {
  const schema = prismaParser(path.join(__dirname, "sampleDBs", "schema.prisma"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-declarations-"));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, "lib"));
  fs.writeFileSync(path.join(dir, "lib", "parsed-schema.ts"), writeParsedSchema(schema).toString());

  const read = readGeneratedSchema(dir);
  expect(read.ok).toBe(true);
  if (read.ok) expect(read.schema.models.map((m) => m.table)).toEqual(schema.models.map((m) => m.table));
});
