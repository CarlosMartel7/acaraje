/**
 * lib/triggers/sql.ts in a generated panel: statement splitting that keeps trigger and function
 * bodies whole, and the identity a CREATE TRIGGER or CREATE FUNCTION statement declares, per dialect.
 */
import fs from "fs";
import os from "os";
import path from "path";

import writeTriggerSql from "../templates/lib/triggers/sql";
import { loadGeneratedModule } from "./helpers/generated-module";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trigger-sql-"));
fs.mkdirSync(path.join(dir, "lib", "triggers"), { recursive: true });
fs.writeFileSync(path.join(dir, "lib", "triggers", "sql.ts"), writeTriggerSql().toString());
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const sql = loadGeneratedModule(dir, "lib/triggers/sql.ts");

describe("splitStatements", () => {
  test("keeps SQLite BEGIN ... END bodies (with CASE ... END inside) whole", () => {
    const text = `CREATE TRIGGER t AFTER INSERT ON "User" BEGIN
  UPDATE "User" SET kind = CASE WHEN NEW.a > 1 THEN 'x;y' ELSE 'z' END WHERE id = NEW.id;
  SELECT 1; -- comment ; here
END;`;
    expect(sql.splitStatements(text, "sqlite")).toEqual([text.slice(0, -1)]);
  });

  test("finds a second statement hidden after a trigger", () => {
    expect(sql.splitStatements("CREATE TRIGGER t AFTER INSERT ON u BEGIN SELECT 1; END; DROP TABLE u;", "sqlite")).toEqual([
      "CREATE TRIGGER t AFTER INSERT ON u BEGIN SELECT 1; END",
      "DROP TABLE u",
    ]);
  });

  test("handles MySQL compound bodies, END IF and END CASE, # comments and backslash escapes", () => {
    const text = `CREATE TRIGGER t BEFORE UPDATE ON \`User\` FOR EACH ROW BEGIN
  IF NEW.a > 1 THEN SET NEW.b = 'it\\'s; fine'; END IF;
  CASE NEW.c WHEN 1 THEN SET NEW.d = 2; ELSE SET NEW.d = 3; END CASE; # done;
END`;
    expect(sql.splitStatements(text, "mysql")).toEqual([text]);
  });

  test("keeps PostgreSQL dollar-quoted function bodies whole", () => {
    const fn = "CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS $body$ BEGIN NEW.at := now(); RETURN NEW; END; $body$";
    const trigger = "CREATE TRIGGER t BEFORE UPDATE ON \"User\" FOR EACH ROW EXECUTE FUNCTION touch()";
    expect(sql.splitStatements(`${fn};\n${trigger};`, "postgresql")).toEqual([fn, trigger]);
    expect(sql.splitStatements("  ; -- nothing\n", "postgresql")).toEqual([]);
  });
});

describe("parseCreateTrigger", () => {
  test.each([
    ["postgresql", 'CREATE OR REPLACE TRIGGER Touch BEFORE UPDATE ON sales."Order" FOR EACH ROW EXECUTE PROCEDURE public.touch()', { trigger: { schema: null, name: "touch" }, table: { schema: "sales", name: "Order" }, function: { schema: "public", name: "touch" } }],
    ["mysql", "CREATE DEFINER=`root`@`%` TRIGGER app.Touch BEFORE UPDATE ON `User` FOR EACH ROW SET NEW.at = NOW()", { trigger: { schema: "app", name: "Touch" }, table: { schema: null, name: "User" }, function: null }],
    ["sqlite", "create temp trigger if not exists [t] after delete on User begin select 1; end", { trigger: { schema: null, name: "t" }, table: { schema: null, name: "User" }, function: null }],
  ])("reads a %s trigger's identity", (dialect, text, expected) => {
    expect(sql.parseCreateTrigger(text, dialect)).toEqual(expected);
  });

  test.each([
    ["sqlite", "CREATE TABLE t (id INTEGER)"],
    ["sqlite", "DROP TRIGGER t"],
    ["postgresql", "CREATE TRIGGER t BEFORE UPDATE ON u FOR EACH ROW"],
    ["mysql", "CREATE TRIGGER t BEFORE UPDATE"],
  ])("rejects %s %j", (dialect, text) => {
    expect(sql.parseCreateTrigger(text, dialect)).toBeNull();
  });
});

test("parseCreateFunction reads the function and whether it returns trigger", () => {
  expect(sql.parseCreateFunction("CREATE OR REPLACE FUNCTION public.Touch(a int DEFAULT 1) RETURNS trigger AS $$ $$ LANGUAGE plpgsql")).toEqual({
    function: { schema: "public", name: "touch" },
    returnsTrigger: true,
  });
  expect(sql.parseCreateFunction("CREATE FUNCTION f() RETURNS int AS 'select 1' LANGUAGE sql")).toMatchObject({ returnsTrigger: false });
  expect(sql.parseCreateFunction("CREATE TRIGGER t")).toBeNull();
});

test("quotes identifiers per dialect", () => {
  expect(sql.qualify({ schema: "s", name: 'we"ird' }, "postgresql")).toBe('"s"."we""ird"');
  expect(sql.qualify({ schema: null, name: "we`ird" }, "mysql")).toBe("`we``ird`");
});
