/**
 * Trigger catalog inspection by dialect: the fixed catalog queries and how their rows become
 * Triggers.Catalog. SQLite runs against a real database; PostgreSQL and MySQL rows are shaped like
 * their catalogs return them. Managed ownership is read from markers, never from names.
 */
import fs from "fs";
import os from "os";
import path from "path";

import {
  CATALOG_QUERIES,
  TRIGGER_DIALECTS,
  managedTriggerMarker,
  normalizeCatalog,
  parseSqliteTriggerHeader,
  triggerId,
} from "../src/triggers/catalog";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

const MARKER = managedTriggerMarker("audit", 1);

describe("catalog queries", () => {
  test.each(TRIGGER_DIALECTS)("%s inspects with one SELECT and nothing else", (dialect) => {
    const query = CATALOG_QUERIES[dialect].trim();
    expect(query).toMatch(/^SELECT\s/i);
    expect(query).not.toContain(";");
    expect(query).not.toMatch(/\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|TRUNCATE|GRANT|SET)\s/);
  });
});

describe("SQLite", () => {
  const schema = `
CREATE TABLE "User" (id INTEGER PRIMARY KEY, email TEXT, updatedAt TEXT);
CREATE TABLE "AuditLogs" (id INTEGER PRIMARY KEY, entry TEXT);
CREATE TRIGGER touch_user AFTER UPDATE OF email ON "User"
BEGIN
  UPDATE "User" SET updatedAt = 'now' WHERE id = NEW.id;
END;
CREATE TRIGGER "acaraje_audit_user_insert" AFTER INSERT ON "User"
BEGIN
  /* ${MARKER} */
  INSERT INTO "AuditLogs" (entry) VALUES ('insert');
END;
-- Named like a managed trigger, but carries no marker.
CREATE TRIGGER acaraje_audit_lookalike BEFORE DELETE ON "User" BEGIN SELECT 1; END;
CREATE TRIGGER IF NOT EXISTS no_timing INSERT ON "AuditLogs" BEGIN SELECT 1; END;
`;

  function databaseFile(): string {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-triggers-")), "dev.db");
    const db = new DatabaseSync(file);
    db.exec(schema);
    db.close();
    return file;
  }

  test("lists general and managed triggers with their metadata, through a read-only connection", () => {
    const file = databaseFile();
    // Opened read-only: the catalog query would fail if it tried to change anything.
    const db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare(CATALOG_QUERIES.sqlite).all();
    db.close();

    const catalog = normalizeCatalog("sqlite", rows);

    expect(catalog.dialect).toBe("sqlite");
    expect(catalog.unidentified).toBe(0);
    expect(catalog.triggers.map((t) => [t.table, t.name, t.timing, t.events, t.ownership.managed])).toEqual([
      ["AuditLogs", "no_timing", "BEFORE", ["INSERT"], false],
      ["User", "acaraje_audit_lookalike", "BEFORE", ["DELETE"], false],
      ["User", "acaraje_audit_user_insert", "AFTER", ["INSERT"], true],
      ["User", "touch_user", "AFTER", ["UPDATE"], false],
    ]);

    const managed = catalog.triggers.find((t) => t.name === "acaraje_audit_user_insert")!;
    expect(managed.ownership).toEqual({ managed: true, kind: "audit", version: 1, evidence: "definition" });
    expect(managed).toMatchObject({ id: triggerId(null, "User", "acaraje_audit_user_insert"), schema: null, level: "ROW", enabled: null, function: null, missing: [] });
    expect(managed.definition).toContain('INSERT INTO "AuditLogs"');
    expect(catalog.capabilities.length).toBeGreaterThan(0);
  });

  test("an empty catalog is a verified empty list", () => {
    const db = new DatabaseSync(":memory:");
    const rows = db.prepare(CATALOG_QUERIES.sqlite).all();
    db.close();
    expect(normalizeCatalog("sqlite", rows)).toMatchObject({ triggers: [], unidentified: 0 });
  });

  test("keeps a trigger whose definition can't be read, marking what is missing", () => {
    const catalog = normalizeCatalog("sqlite", [
      { name: "opaque", table_name: "User", definition: null },
      { name: "odd", table_name: "User", definition: "CREATE TRIGGER odd SOMETHING ELSE" },
    ]);
    expect(catalog.triggers.map((t) => [t.name, t.timing, t.events, t.missing])).toEqual([
      ["odd", null, [], ["timing", "events"]],
      ["opaque", null, [], ["timing", "events", "definition"]],
    ]);
  });

  test.each([
    ["CREATE TRIGGER t AFTER INSERT ON x BEGIN SELECT 1; END", { timing: "AFTER", event: "INSERT" }],
    ["create temp trigger if not exists main.t instead of update of a, b on v begin select 1; end", { timing: "INSTEAD OF", event: "UPDATE" }],
    ['CREATE TRIGGER "after" /* c */ -- c\n DELETE ON "on" BEGIN SELECT 1; END', { timing: "BEFORE", event: "DELETE" }],
    ["CREATE TRIGGER [weird name] BEFORE INSERT ON `t` BEGIN SELECT 1; END", { timing: "BEFORE", event: "INSERT" }],
    ["CREATE VIEW v AS SELECT 1", null],
  ])("reads the header of %j", (sql, expected) => {
    expect(parseSqliteTriggerHeader(sql)).toEqual(expected);
  });
});

describe("PostgreSQL", () => {
  const managedFunction = `CREATE OR REPLACE FUNCTION public.audit_user()\n RETURNS trigger\n LANGUAGE plpgsql\nAS $function$\nBEGIN\n  -- ${MARKER}\n  RETURN NEW;\nEND;\n$function$\n`;
  const row = (overrides: Record<string, unknown>) => ({
    name: "t",
    schema_name: "public",
    table_name: "User",
    // ROW | BEFORE | INSERT | UPDATE
    type_bits: 1 | 2 | 4 | 16,
    enabled: "O",
    definition: "CREATE TRIGGER t BEFORE INSERT OR UPDATE ON public.\"User\" FOR EACH ROW EXECUTE FUNCTION touch()",
    comment: null,
    function_schema: "public",
    function_name: "touch",
    function_definition: "CREATE OR REPLACE FUNCTION public.touch() ...",
    ...overrides,
  });

  test("decodes timing, events, level and state from the catalog", () => {
    const catalog = normalizeCatalog("postgresql", [
      row({}),
      // STATEMENT | AFTER | DELETE | TRUNCATE, disabled
      row({ name: "s", type_bits: 8 | 32, enabled: "D" }),
      // ROW | INSTEAD | UPDATE
      row({ name: "v", table_name: "UserView", type_bits: 1 | 64 | 16 }),
    ]);
    expect(catalog.triggers.map((t) => [t.name, t.timing, t.events, t.level, t.enabled])).toEqual([
      ["s", "AFTER", ["DELETE", "TRUNCATE"], "STATEMENT", false],
      ["t", "BEFORE", ["INSERT", "UPDATE"], "ROW", true],
      ["v", "INSTEAD OF", ["UPDATE"], "ROW", true],
    ]);
    expect(catalog.triggers[1]).toMatchObject({
      id: "public/User/t",
      function: { schema: "public", name: "touch", definition: "CREATE OR REPLACE FUNCTION public.touch() ..." },
      ownership: { managed: false },
      missing: [],
    });
  });

  test("reads managed ownership from the trigger comment or its function, never the name", () => {
    const catalog = normalizeCatalog("postgresql", [
      row({ name: "by_comment", comment: `Audit capture. ${MARKER}` }),
      row({ name: "by_function", function_name: "audit_user", function_definition: managedFunction }),
      row({ name: "acaraje_audit_user" }),
    ]);
    expect(catalog.triggers.map((t) => [t.name, t.ownership])).toEqual([
      ["acaraje_audit_user", { managed: false }],
      ["by_comment", { managed: true, kind: "audit", version: 1, evidence: "comment" }],
      ["by_function", { managed: true, kind: "audit", version: 1, evidence: "function" }],
    ]);
  });

  test("keeps identifiable triggers with partial metadata and counts rows it can't identify", () => {
    const catalog = normalizeCatalog("postgresql", [
      row({ type_bits: null, definition: null, function_name: null, function_schema: null, function_definition: null, enabled: null }),
      row({ name: "no_function_text", function_definition: null }),
      row({ name: null }),
      row({ table_name: "" }),
      null,
    ]);
    expect(catalog.unidentified).toBe(3);
    expect(catalog.triggers.map((t) => [t.name, t.timing, t.events, t.level, t.enabled, t.missing])).toEqual([
      ["no_function_text", "BEFORE", ["INSERT", "UPDATE"], "ROW", true, ["function"]],
      ["t", null, [], null, null, ["timing", "events", "level", "definition", "function"]],
    ]);
  });

  test("orders triggers by schema, table and name", () => {
    const catalog = normalizeCatalog("postgresql", [
      row({ name: "b", schema_name: "public" }),
      row({ name: "a", schema_name: "sales", table_name: "Order" }),
      row({ name: "a", schema_name: "public" }),
    ]);
    expect(catalog.triggers.map((t) => t.id)).toEqual(["public/User/a", "public/User/b", "sales/Order/a"]);
  });
});

describe("MySQL", () => {
  const row = (overrides: Record<string, unknown>) => ({
    name: "touch_user",
    schema_name: "app",
    table_name: "User",
    timing: "BEFORE",
    event: "UPDATE",
    orientation: "ROW",
    body: "SET NEW.updatedAt = NOW()",
    ...overrides,
  });

  test("rebuilds the definition and reads ownership from the body", () => {
    const catalog = normalizeCatalog("mysql", [
      row({}),
      row({ name: "audit_user", timing: "AFTER", event: "INSERT", body: `BEGIN\n  /* ${MARKER} */\n  INSERT INTO AuditLogs (entry) VALUES ('x');\nEND` }),
      row({ name: "acaraje_audit_named_only" }),
    ]);
    expect(catalog.triggers.map((t) => [t.name, t.timing, t.events, t.level, t.ownership.managed])).toEqual([
      ["acaraje_audit_named_only", "BEFORE", ["UPDATE"], "ROW", false],
      ["audit_user", "AFTER", ["INSERT"], "ROW", true],
      ["touch_user", "BEFORE", ["UPDATE"], "ROW", false],
    ]);
    expect(catalog.triggers[2].definition).toBe("CREATE TRIGGER `touch_user` BEFORE UPDATE ON `User` FOR EACH ROW SET NEW.updatedAt = NOW()");
    expect(catalog.triggers[2]).toMatchObject({ id: "app/User/touch_user", enabled: null, function: null, missing: [] });
  });

  test("keeps a trigger whose body or event the catalog didn't return", () => {
    const catalog = normalizeCatalog("mysql", [row({ body: null, event: "MERGE" })]);
    expect(catalog.triggers[0]).toMatchObject({ timing: "BEFORE", events: [], definition: null, missing: ["events", "definition"] });
  });

  test("explains the privilege-limited catalog", () => {
    expect(normalizeCatalog("mysql", []).capabilities.join(" ")).toContain("TRIGGER privilege");
  });
});
