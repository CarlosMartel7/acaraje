/**
 * The Audit Triggers page's guided capture configuration in a generated panel, loaded from its own
 * files: reading each table's installed capture from its managed audit triggers, the tables and
 * columns it can configure, and the reviewed proposals that enable, edit and disable capture.
 * On SQLite the proposals are applied to a real database, to show what the triggers then record
 * and that disabling capture keeps the events already stored.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { auditLogSql, AUDIT_LOG_COLUMNS } from "../src/shared/audit-log";
import { generateTriggers } from "../src/steps/generate-triggers";
import { writeParsedTriggersFile } from "../src/triggers/parsed-triggers";
import { CATALOG_QUERIES, normalizeCatalog } from "../src/triggers/catalog";
import { loadGeneratedModule } from "./helpers/generated-module";
import { AuditDialect, auditDatabaseStub, writeAuditPanelLib } from "./helpers/audit-triggers";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { DatabaseSync } = require("node:sqlite");

const tmpDirs: string[] = [];
afterAll(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const BINARY: Record<AuditDialect, string> = { postgresql: "BYTEA", mysql: "BLOB", sqlite: "BLOB" };

// Product: an ordinary table with a credential and a binary column. Secret: identified by a
// credential. Note: no primary key.
const schemaSql = (dialect: AuditDialect) => `
CREATE TABLE Product (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT,
  price DECIMAL(10, 2),
  passwordHash TEXT,
  photo ${BINARY[dialect]}
);

CREATE TABLE Secret (
  token TEXT PRIMARY KEY,
  label TEXT
);

CREATE TABLE Note (
  body TEXT
);
`;

const DETAILED: Triggers.AuditCaptureSettings = { operations: ["INSERT", "UPDATE", "DELETE"], fields: ["id", "name", "status", "price"], mode: "Detailed", summaryKeys: false };
const target = (dialect: Triggers.Dialect) => ({ dialect, database: dialect === "sqlite" ? "dev.db" : "localhost/app" });
const INSPECTED_AT = "2026-12-11T10:00:00.000Z";

function verified(dialect: Triggers.Dialect, triggers: Triggers.InstalledTrigger[]) {
  return { status: "verified" as const, inspectedAt: INSPECTED_AT, catalog: { dialect, triggers, capabilities: [], unidentified: 0 } };
}

/** A panel with lib/triggers/*, the audit modules and the schema above, at this catalog state. */
function panel(dialect: AuditDialect, triggers: Triggers.InstalledTrigger[] = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acaraje-trigger-audit-"));
  tmpDirs.push(dir);
  generateTriggers("Acaraje", dialect, "pure-sql", dir);
  writeAuditPanelLib(dir, dialect, schemaSql(dialect));
  const state = verified(dialect, triggers);
  writeParsedTriggersFile(state, dir);
  const audit = loadGeneratedModule(dir, "lib/triggers/audit.ts");
  const sql = loadGeneratedModule(dir, "lib/audit/triggers.ts");
  return { dir, state, audit, sql };
}

const triggerName = (statement: string) => statement.match(/^CREATE TRIGGER ["`]([^"`]+)["`]/)![1];
const eventOf = (statement: string) => statement.match(/ AFTER (\w+) ON /)![1] as Triggers.Event;
const EVENT_BITS: Record<string, number> = { INSERT: 1 << 2, DELETE: 1 << 3, UPDATE: 1 << 4 };

/** The catalog a database reports once these capture statements are installed (PostgreSQL and MySQL rows as their catalogs return them). */
function installed(dialect: AuditDialect, statements: string[], table = "Product"): Triggers.InstalledTrigger[] {
  if (dialect === "sqlite") {
    const db = new DatabaseSync(":memory:");
    db.exec(auditLogSql("sqlite"));
    db.exec(schemaSql("sqlite"));
    for (const statement of statements) db.exec(statement);
    const catalog = normalizeCatalog("sqlite", db.prepare(CATALOG_QUERIES.sqlite).all());
    db.close();
    return catalog.triggers;
  }
  const creates = statements.filter((statement) => statement.startsWith("CREATE TRIGGER"));
  if (dialect === "postgresql") {
    const fn = statements.find((statement) => statement.startsWith("CREATE OR REPLACE FUNCTION"))!;
    const fnName = fn.match(/FUNCTION "([^"]+)"/)![1];
    return normalizeCatalog(
      "postgresql",
      creates.map((statement) => ({
        name: triggerName(statement),
        schema_name: "public",
        table_name: table,
        type_bits: 1 | EVENT_BITS[eventOf(statement)],
        enabled: "O",
        definition: statement,
        comment: null,
        function_schema: "public",
        function_name: fnName,
        function_definition: fn,
      })),
    ).triggers;
  }
  return normalizeCatalog(
    "mysql",
    creates.map((statement) => ({
      name: triggerName(statement),
      schema_name: "app",
      table_name: table,
      timing: "AFTER",
      event: eventOf(statement),
      orientation: "ROW",
      body: statement.slice(statement.indexOf("FOR EACH ROW\n") + "FOR EACH ROW\n".length),
    })),
  ).triggers;
}

/** The capture statements lib/audit/triggers.ts writes for Product. */
function productStatements(dialect: AuditDialect, capture: Triggers.AuditCaptureSettings): string[] {
  const { audit, sql, state } = panel(dialect);
  const table = audit.auditTableOptions(state).find((option: Triggers.AuditTableOption) => option.table === "Product");
  expect(table.unavailable).toBeNull();
  return sql.auditTriggerSql(dialect, { table: "Product", columns: PRODUCT_COLUMNS, primaryKey: ["id"] }, capture).create;
}

const PRODUCT_COLUMNS = [
  { name: "id", kind: "value" },
  { name: "name", kind: "value" },
  { name: "status", kind: "value" },
  { name: "price", kind: "exact" },
  { name: "passwordHash", kind: "value" },
  { name: "photo", kind: "binary" },
];

function build(dialect: AuditDialect, triggers: Triggers.InstalledTrigger[], input: Triggers.ProposalInput, setup: Triggers.AuditSetupState | null = { state: "ready" }) {
  const { audit, state } = panel(dialect, triggers);
  return audit.buildAuditProposal(input, { state, target: target(dialect), project: "acaraje", setup });
}

const DIALECTS: AuditDialect[] = ["postgresql", "mysql", "sqlite"];

describe("installed capture", () => {
  test.each(DIALECTS)("%s: the triggers lib/audit/triggers.ts writes are read back as the capture they record", (dialect) => {
    const summary: Triggers.AuditCaptureSettings = { operations: ["INSERT", "DELETE"], fields: ["status"], mode: "Summary", summaryKeys: true };
    const triggers = installed(dialect, productStatements(dialect, summary));
    const { audit, state } = panel(dialect, triggers);
    const product = audit.auditTableOptions(state).find((option: Triggers.AuditTableOption) => option.table === "Product");
    expect(product.installed).toEqual({ status: "configured", capture: summary, triggers: triggers.map((trigger) => trigger.name), verified: true });
  });

  test.each(["postgresql", "mysql", "sqlite"] as const)("%s: SQL edited by hand no longer matches its checksum; SQL without one is shown unverified", (dialect) => {
    const { audit, sql } = panel(dialect);
    const triggers = installed(dialect, productStatements(dialect, DETAILED));
    const text = (trigger: Triggers.InstalledTrigger) => (dialect === "postgresql" ? trigger.function!.definition! : trigger.definition!);
    const withText = (trigger: Triggers.InstalledTrigger, value: string): Triggers.InstalledTrigger =>
      dialect === "postgresql" ? { ...trigger, function: { ...trigger.function!, definition: value } } : { ...trigger, definition: value };
    expect(triggers.map((trigger) => sql.auditTriggerIntegrity(text(trigger), dialect))).toEqual(triggers.map(() => "generated"));

    // A catalog laying the text out differently is still the generated SQL.
    const relaid = triggers.map((trigger) => withText(trigger, text(trigger).replace(/\n/g, "\n    ")));
    expect(audit.readInstalledCapture(relaid, dialect)).toMatchObject({ status: "configured", verified: true });

    // A statement changed by hand, with the settings comment left as it was.
    const [first, ...rest] = triggers;
    const handEdited = withText(first, text(first).replace("INSERT INTO", "INSERT  INTO /* edited */"));
    expect(audit.readInstalledCapture([handEdited, ...rest], dialect)).toMatchObject({
      status: "unreadable",
      reason: expect.stringContaining("was changed after Acarajé generated it"),
    });

    // Changing a quoted value changes the trigger, even when only its spacing differs.
    const [spaced] = sql.auditTriggerSql(dialect, { table: "On  hold", columns: [{ name: "id", kind: "value" }], primaryKey: ["id"] }, {
      ...DETAILED, operations: ["INSERT"], fields: ["id"],
    }).create;
    expect(spaced).toContain("'On  hold'");
    expect(sql.auditTriggerIntegrity(spaced, dialect)).toBe("generated");
    expect(sql.auditTriggerIntegrity(spaced.replace("'On  hold'", "'On hold'"), dialect)).toBe("modified");
    expect(sql.auditTriggerIntegrity(spaced.replace('"checksum":"v2:', '"checksum":"'), dialect)).toBe("unknown");

    // Triggers recording no checksum: settings shown, not verified.
    const unchecked = triggers.map((trigger) => withText(trigger, text(trigger).replace(/,"checksum":"v2:[0-9a-f]{16}"/, "")));
    expect(unchecked.map((trigger) => sql.auditTriggerIntegrity(text(trigger), dialect))).toEqual(triggers.map(() => "unknown"));
    expect(audit.readInstalledCapture(unchecked, dialect)).toMatchObject({ status: "configured", capture: DETAILED, verified: false });
  });

  test("the recorded settings are the effective ones: operations in order, only capturable selected columns, keys only in Summary", () => {
    const triggers = installed("sqlite", productStatements("sqlite", { operations: ["DELETE", "INSERT"], fields: ["photo", "passwordHash", "name", "id"], mode: "Detailed", summaryKeys: true }));
    const { audit } = panel("sqlite");
    expect(audit.readInstalledCapture(triggers, "sqlite")).toMatchObject({
      status: "configured",
      capture: { operations: ["INSERT", "DELETE"], fields: ["id", "name"], mode: "Detailed", summaryKeys: false },
    });
  });

  test("a column name that would close the settings comment can't end it early", () => {
    const { sql, audit } = panel("sqlite");
    const odd = { table: "Product", columns: [{ name: "id", kind: "value" }, { name: "a*/b", kind: "value" }], primaryKey: ["id"] };
    const [statement] = sql.auditTriggerSql("sqlite", odd, { operations: ["INSERT"], fields: ["a*/b"], mode: "Detailed", summaryKeys: false }).create;
    expect(sql.readAuditCaptureSettings(statement)).toEqual({ operations: ["INSERT"], fields: ["a*/b"], mode: "Detailed", summaryKeys: false });
    expect(audit).toBeDefined();
  });

  test("triggers the editor can't represent are reported as unreadable, with the reason", () => {
    const { audit } = panel("sqlite");
    const [insert, update] = installed("sqlite", productStatements("sqlite", { ...DETAILED, operations: ["INSERT", "UPDATE"] }));
    const read = (triggers: Triggers.InstalledTrigger[]) => audit.readInstalledCapture(triggers, "sqlite");
    const marker = { managed: true, kind: "audit", version: 1, evidence: "definition" } as const;

    // Written by hand: the marker, but no settings.
    const handWritten = { ...insert, definition: insert.definition!.replace(/\/\* acaraje:audit-capture .*? \*\//, "") };
    expect(read([handWritten])).toMatchObject({ status: "unreadable", reason: expect.stringContaining("can't be read") });
    // One trigger edited to record other settings.
    const edited = { ...update, definition: update.definition!.replace('"mode":"Detailed"', '"mode":"Summary"') };
    expect(read([insert, edited])).toMatchObject({ status: "unreadable", reason: "The table's audit triggers record different capture settings." });
    // A trigger missing: the settings record INSERT and UPDATE.
    expect(read([insert])).toMatchObject({ status: "unreadable", reason: expect.stringContaining("capture INSERT, but their settings record INSERT, UPDATE") });
    // A newer Acarajé's triggers.
    expect(read([{ ...insert, ownership: { ...marker, version: 3 } }, update])).toMatchObject({ status: "unreadable", reason: expect.stringContaining("newer version") });
    // Not an AFTER trigger.
    expect(read([{ ...insert, timing: "BEFORE" }, update])).toMatchObject({ status: "unreadable", reason: expect.stringContaining("AFTER row trigger") });
    expect(read([])).toEqual({ status: "none" });
  });
});

describe("tables", () => {
  test("lists the schema's tables with the columns events never keep, and why a table can't be configured", () => {
    const { audit, state } = panel("sqlite");
    const options: Triggers.AuditTableOption[] = audit.auditTableOptions(state);
    expect(options.map((option) => option.table)).toEqual(["Note", "Product", "Secret"]);

    const [note, product, secret] = options;
    expect(product).toMatchObject({ model: "Product", primaryKey: ["id"], keysAllowed: true, unavailable: null, installed: { status: "none" } });
    expect(product.columns).toEqual([
      { name: "id", excluded: null },
      { name: "name", excluded: null },
      { name: "status", excluded: null },
      { name: "price", excluded: null },
      { name: "passwordHash", excluded: "credential" },
      { name: "photo", excluded: "binary" },
    ]);
    expect(secret).toMatchObject({ primaryKey: ["token"], keysAllowed: false, unavailable: null });
    expect(note.unavailable).toContain("no primary key");
  });

  test("a table only the catalog knows can only have its capture disabled", () => {
    const triggers = installed("sqlite", productStatements("sqlite", DETAILED)).map((trigger) => ({ ...trigger, table: "Archived", id: "/Archived/" + trigger.name }));
    const { audit, state } = panel("sqlite", triggers);
    const archived = audit.auditTableOptions(state).find((option: Triggers.AuditTableOption) => option.table === "Archived");
    expect(archived).toMatchObject({ model: null, unavailable: "Archived isn't in the panel's schema, so its capture can only be disabled.", installed: { status: "configured" } });

    expect(build("sqlite", triggers, { operation: "audit", table: "Archived", capture: DETAILED })).toEqual({ ok: false, errors: [archived.unavailable] });
    const disable = build("sqlite", triggers, { operation: "audit", table: "Archived", capture: null });
    expect(disable.ok).toBe(true);
    expect(disable.proposal.statements).toEqual(triggers.map((trigger) => `DROP TRIGGER "${trigger.name}"`));
  });

  test("the overview reports an unread catalog as unavailable, not as no capture", () => {
    const { audit } = panel("sqlite");
    const options = { setup: { state: "ready" }, setupGuide: "https://example.test/guide", changesAllowed: true };
    expect(audit.auditCaptureOverview({ status: "unavailable", reason: "Access denied" }, options)).toEqual({ status: "unavailable", reason: "Access denied" });
  });
});

describe("proposals", () => {
  test.each(DIALECTS)("%s: enabling capture installs exactly the triggers lib/audit/triggers.ts writes", (dialect) => {
    const result = build(dialect, [], { operation: "audit", table: "Product", capture: DETAILED });
    expect(result.ok).toBe(true);
    const { proposal } = result;
    expect(proposal).toMatchObject({
      format: 1,
      kind: "audit",
      operation: "enable",
      project: "acaraje",
      target: target(dialect),
      table: { schema: null, name: "Product" },
      installed: { inspectedAt: INSPECTED_AT, capture: null, triggers: [] },
      capture: DETAILED,
    });
    expect(proposal.statements).toEqual(productStatements(dialect, DETAILED));
    expect(proposal.effect).toEqual(["Starts recording INSERT, UPDATE, DELETE on Product, in Detailed mode.", "Keeps the values of id, name, status, price."]);
    expect(proposal.notes).toContain(dialect === "mysql" ? "MySQL commits each statement on its own: if one fails, the ones before it stay applied." : "The statements run in one transaction.");
    if (dialect === "postgresql") {
      expect(proposal.dependencies).toEqual([{ kind: "function", schema: null, name: "acaraje_audit_Product", action: "create-or-replace", usedBy: [] }]);
    }
  });

  test.each(DIALECTS)("%s: editing replaces every audit trigger of the table and says what changes", (dialect) => {
    const triggers = installed(dialect, productStatements(dialect, DETAILED));
    const next: Triggers.AuditCaptureSettings = { operations: ["UPDATE", "DELETE"], fields: ["status", "price"], mode: "Summary", summaryKeys: true };
    const result = build(dialect, triggers, { operation: "audit", table: "Product", capture: next });
    expect(result.ok).toBe(true);
    const { proposal } = result;

    const drops = proposal.statements.filter((statement: string) => statement.startsWith("DROP TRIGGER"));
    expect(drops).toHaveLength(3);
    expect(proposal.statements.slice(3)).toEqual(productStatements(dialect, next));
    expect(proposal).toMatchObject({ operation: "edit", installed: { capture: DETAILED }, capture: next });
    expect(proposal.installed.triggers.map((trigger: Triggers.ProposalInstalledTrigger) => trigger.name)).toEqual(triggers.map((trigger) => trigger.name));
    expect(proposal.effect).toEqual([
      "Stops recording INSERT. Events already in AuditLogs stay, under your project's retention.",
      "Changes from Detailed to Summary with record keys. Events already recorded keep the mode they were recorded in.",
      "Stops monitoring id, name.",
      "Records which of status, price changed, without their values.",
    ]);
    // PostgreSQL: the function keeps its name, so it is replaced in place rather than dropped.
    expect(proposal.statements.some((statement: string) => statement.startsWith("DROP FUNCTION"))).toBe(false);
  });

  test.each(DIALECTS)("%s: disabling drops the table's audit triggers and nothing else", (dialect) => {
    const triggers = installed(dialect, productStatements(dialect, DETAILED));
    const result = build(dialect, triggers, { operation: "audit", table: "Product", capture: null }, null);
    expect(result.ok).toBe(true);
    const { proposal } = result;
    expect(proposal).toMatchObject({ operation: "disable", capture: null, installed: { capture: DETAILED } });
    expect(proposal.effect).toEqual(["Stops recording changes to Product. Events already in AuditLogs stay, under your project's retention."]);
    expect(proposal.statements.every((statement: string) => /^DROP (TRIGGER|FUNCTION) /.test(statement))).toBe(true);
    expect(proposal.statements.join("\n")).not.toContain("AuditLogs");
    if (dialect === "postgresql") {
      expect(proposal.statements.at(-1)).toBe('DROP FUNCTION "public"."acaraje_audit_Product"()');
      expect(proposal.dependencies).toEqual([{ kind: "function", schema: "public", name: "acaraje_audit_Product", action: "drop", usedBy: [] }]);
    }
  });

  test("PostgreSQL: a bare table name cannot disable audit capture in two schemas", () => {
    const publicTriggers = installed("postgresql", productStatements("postgresql", DETAILED));
    const otherTriggers = publicTriggers.map((trigger) => ({ ...trigger, schema: "other", id: "other/" + trigger.id }));
    const result = build("postgresql", [...publicTriggers, ...otherTriggers], { operation: "audit", table: "Product", capture: null }, null);
    expect(result).toEqual({ ok: false, errors: [expect.stringContaining("More than one schema")] });
  });

  test("PostgreSQL: a capture function another trigger also runs is kept when capture is disabled", () => {
    const triggers = installed("postgresql", productStatements("postgresql", DETAILED));
    const borrower: Triggers.InstalledTrigger = { ...triggers[0], id: "public/Note/borrower", name: "borrower", table: "Note", ownership: { managed: false } };
    const result = build("postgresql", [...triggers, borrower], { operation: "audit", table: "Product", capture: null }, null);
    expect(result.proposal.statements.some((statement: string) => statement.startsWith("DROP FUNCTION"))).toBe(false);
    expect(result.proposal.dependencies).toEqual([{ kind: "function", schema: "public", name: "acaraje_audit_Product", action: "keep", usedBy: ["borrower on Note"] }]);
    expect(result.proposal.notes).toContain("The function acaraje_audit_Product is kept, since borrower on Note still run it.");
  });

  test("capture needs a ready AuditLogs table, and says how to set it up", () => {
    const enable = { operation: "audit", table: "Product", capture: DETAILED } as const;
    expect(build("sqlite", [], enable, { state: "unconfigured" }).errors[0]).toContain("no AuditLogs table");
    expect(build("sqlite", [], enable, { state: "incompatible", missing: ["payload", "actor"] }).errors[0]).toContain("missing payload, actor");
    expect(build("sqlite", [], enable, { state: "unknown", reason: "connection refused" }).errors[0]).toContain("connection refused");
    expect(build("sqlite", [], enable, null).ok).toBe(false);
  });

  test("refuses choices the triggers can't honour", () => {
    const refuse = (table: string, capture: Triggers.AuditCaptureSettings, triggers: Triggers.InstalledTrigger[] = []) => build("sqlite", triggers, { operation: "audit", table, capture });
    expect(refuse("Product", { ...DETAILED, operations: [] }).errors).toEqual(["Choose at least one operation to capture, or disable capture."]);
    expect(refuse("Product", { ...DETAILED, fields: ["name", "nope"] }).errors).toEqual(["Product has no column nope."]);
    expect(refuse("Secret", { ...DETAILED, fields: ["label"] }).errors[0]).toContain("capture it in Summary mode without keys");
    expect(refuse("Secret", { operations: ["INSERT"], fields: ["label"], mode: "Summary", summaryKeys: true }).errors[0]).toContain("capture it in Summary mode without keys");
    expect(refuse("Note", DETAILED).errors[0]).toContain("no primary key");
    expect(refuse("Missing", DETAILED).errors).toEqual(["Missing isn't a table in the panel's schema, and it has no managed audit triggers."]);
    expect(build("sqlite", [], { operation: "audit", table: "Product", capture: null }).errors).toEqual(["Product isn't being captured, so there is nothing to disable."]);

    const triggers = installed("sqlite", productStatements("sqlite", DETAILED));
    expect(refuse("Product", DETAILED, triggers).errors).toEqual(["Product is already captured with these settings."]);
  });

  test("reinstalls older Detailed update triggers without changing the selected fields", () => {
    const capture: Triggers.AuditCaptureSettings = { ...DETAILED, operations: ["UPDATE"], fields: ["status"] };
    const older = installed("sqlite", [`
CREATE TRIGGER "acaraje_audit_Product_update" AFTER UPDATE ON "Product" FOR EACH ROW
BEGIN
  /* acaraje:managed-trigger kind=audit version=1 */
  /* acaraje:audit-capture ${JSON.stringify(capture)} */
  INSERT INTO "AuditLogs" ("payload") VALUES (json_object(
    'version', 1, 'fields', json_array('status'),
    'records', json_array(json_object('key', json_object('id', CAST(NEW.id AS TEXT)),
      'before', json_object('status', OLD.status), 'after', json_object('status', NEW.status)))
  ));
END`]);
    expect(panel("sqlite", older).audit.readInstalledCapture(older, "sqlite")).toMatchObject({ status: "configured", capture });
    const review = build("sqlite", older, { operation: "audit", table: "Product", capture });
    expect(review).toMatchObject({ ok: true, proposal: { operation: "edit", capture } });
    expect(review.proposal.notes).toContain("Upgrades audit capture so future edits can verify whether all changed values were kept.");
  });

  test("Summary without keys on a table identified by a credential is allowed, with what it means", () => {
    const result = build("sqlite", [], { operation: "audit", table: "Secret", capture: { operations: ["INSERT"], fields: ["label", "token"], mode: "Summary", summaryKeys: false } });
    expect(result.ok).toBe(true);
    expect(result.proposal.capture).toEqual({ operations: ["INSERT"], fields: ["label"], mode: "Summary", summaryKeys: false });
    expect(result.proposal.notes).toEqual(
      expect.arrayContaining(["token (credential) never keep values in audit events, so they aren't monitored.", "Summary events without record keys never appear in a record lookup."]),
    );
  });

  test("triggers the editor can't represent aren't overwritten by the guided editor, but can be disabled", () => {
    const [insert] = installed("sqlite", productStatements("sqlite", DETAILED));
    const custom = { ...insert, definition: insert.definition!.replace(/\/\* acaraje:audit-capture .*? \*\//, "/* tuned by hand */") };
    const edit = build("sqlite", [custom], { operation: "audit", table: "Product", capture: DETAILED });
    expect(edit.ok).toBe(false);
    expect(edit.errors[0]).toContain("can't be represented in the guided editor");
    expect(edit.errors[0]).toContain("change them in a migration of your own and run npx acaraje triggers sync");

    const disable = build("sqlite", [custom], { operation: "audit", table: "Product", capture: null }, null);
    expect(disable.proposal).toMatchObject({ operation: "disable", installed: { capture: null, triggers: [{ name: custom.name, definition: custom.definition }] } });
  });
});

describe("on a real SQLite database", () => {
  test("an enabled capture records changes, edits follow the new settings, and disabling keeps the stored events", () => {
    const db = new DatabaseSync(":memory:");
    db.exec(auditLogSql("sqlite"));
    db.exec(schemaSql("sqlite"));
    const catalog = (): Triggers.InstalledTrigger[] => normalizeCatalog("sqlite", db.prepare(CATALOG_QUERIES.sqlite).all()).triggers;
    const apply = (capture: Triggers.AuditCaptureSettings | null) => {
      const result = build("sqlite", catalog(), { operation: "audit", table: "Product", capture }, capture ? { state: "ready" } : null);
      expect(result.ok).toBe(true);
      db.exec("BEGIN");
      for (const statement of result.proposal.statements) db.exec(statement);
      db.exec("COMMIT");
      return result.proposal;
    };
    const events = () => db.prepare(`SELECT "operation", "captureMode", "payload" FROM "AuditLogs" ORDER BY "id"`).all();

    apply(DETAILED);
    db.exec(`INSERT INTO Product (id, name, status, passwordHash) VALUES (1, 'Lamp', 'DRAFT', 'secret-hash')`);
    expect(events()).toHaveLength(1);
    expect(JSON.parse(events()[0].payload).records[0].after).toEqual({ id: 1, name: "Lamp", status: "DRAFT", price: null });

    const summary: Triggers.AuditCaptureSettings = { operations: ["UPDATE"], fields: ["status"], mode: "Summary", summaryKeys: false };
    const edit = apply(summary);
    expect(edit.operation).toBe("edit");
    expect(panel("sqlite", catalog()).audit.readInstalledCapture(catalog(), "sqlite")).toMatchObject({ status: "configured", capture: summary });
    db.exec(`INSERT INTO Product (id, name) VALUES (2, 'Desk')`);
    db.exec(`UPDATE Product SET status = 'PUBLISHED' WHERE id = 1`);
    expect(events().map((event: any) => [event.operation, event.captureMode, JSON.parse(event.payload)])).toEqual([
      ["INSERT", "Detailed", expect.anything()],
      ["UPDATE", "Summary", { version: 1, fields: ["status"] }],
    ]);

    apply(null);
    expect(catalog()).toEqual([]);
    db.exec(`DELETE FROM Product`);
    expect(events()).toHaveLength(2);
    db.close();
  });
});

describe("server", () => {
  const DATABASE_URL = "file:./dev.db";

  function store(dir: string, database = auditDatabaseStub(AUDIT_LOG_COLUMNS)) {
    return loadGeneratedModule(dir, "lib/triggers/proposal-store.ts", { "@/lib/audit/database": database });
  }

  async function withEnv(env: Record<string, string | undefined>, run: () => Promise<any>): Promise<any> {
    const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    try {
      return await run();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  }

  test("reviews and saves an audit proposal, checking AuditLogs only when capture is enabled or edited", async () => {
    const { dir } = panel("sqlite");
    const database = auditDatabaseStub(AUDIT_LOG_COLUMNS);
    const { prepareTriggerProposal, proposalRequestSchema } = store(dir, database);
    const request = proposalRequestSchema.parse({ input: { operation: "audit", table: "Product", capture: DETAILED }, save: true });

    const saved = await withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => prepareTriggerProposal(request, { projectDir: dir }));
    expect(saved.ok).toBe(true);
    expect(saved.review.proposal).toMatchObject({ kind: "audit", operation: "enable", target: { dialect: "sqlite", database: "dev.db" } });
    const file = JSON.parse(fs.readFileSync(path.join(dir, saved.review.saved.file), "utf-8"));
    expect(file).toEqual(saved.review.proposal);
    expect(saved.review.saved.command).toBe(`npx acaraje triggers prepare ${file.id}`);
    expect(database.statements.length).toBeGreaterThan(0);
    expect(database.statements.every((statement) => /^SELECT /.test(statement))).toBe(true);
  });

  test("refuses to enable capture without the AuditLogs table, and never queries it to disable", async () => {
    const triggers = installed("sqlite", productStatements("sqlite", DETAILED));
    const { dir } = panel("sqlite", triggers);
    const noTable = auditDatabaseStub([]);
    const { prepareTriggerProposal } = store(dir, noTable);
    const run = (capture: Triggers.AuditCaptureSettings | null) =>
      withEnv({ NODE_ENV: "development", ACARAJE_DEV_TOOLS: "true", DATABASE_URL }, () => prepareTriggerProposal({ input: { operation: "audit", table: "Product", capture }, save: false }, { projectDir: dir }));

    const refused = await run({ ...DETAILED, mode: "Summary" });
    expect(refused).toMatchObject({ ok: false, status: 400 });
    expect(refused.errors[0]).toContain("no AuditLogs table");
    noTable.statements.splice(0);
    expect((await run(null)).ok).toBe(true);
    expect(noTable.statements).toEqual([]);
  });

  test("the overview reads the setup, the tables and whether changes are allowed", async () => {
    const { dir } = panel("sqlite");
    const { auditCaptureState, AUDIT_SETUP_GUIDE } = store(dir, auditDatabaseStub([]));
    const overview = await withEnv({ NODE_ENV: "production" }, () => auditCaptureState());
    expect(overview).toMatchObject({ status: "verified", setup: { state: "unconfigured" }, setupGuide: AUDIT_SETUP_GUIDE, changesAllowed: false });
    expect(AUDIT_SETUP_GUIDE).toMatch(/^https:\/\/github\.com\/.+#create-the-auditlogs-table-first$/);
    expect(overview.tables.map((table: Triggers.AuditTableOption) => table.table)).toEqual(["Note", "Product", "Secret"]);

    const failing = { auditQuery: async () => Promise.reject(new Error("connection refused")) };
    const unknown = await store(dir, failing as any).auditCaptureState();
    expect(unknown.setup).toEqual({ state: "unknown", reason: "The database did not answer the AuditLogs setup check." });
    expect(JSON.stringify(unknown)).not.toContain("connection refused");
  });

  test("the request schema accepts audit changes and rejects malformed ones", () => {
    const { proposalRequestSchema } = store(panel("sqlite").dir);
    expect(proposalRequestSchema.safeParse({ input: { operation: "audit", table: "Product", capture: null } }).success).toBe(true);
    expect(proposalRequestSchema.safeParse({ input: { operation: "audit", table: "Product", capture: { ...DETAILED, operations: ["TRUNCATE"] } } }).success).toBe(false);
    expect(proposalRequestSchema.safeParse({ input: { operation: "audit", table: "", capture: null } }).success).toBe(false);
  });
});
