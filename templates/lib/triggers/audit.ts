import { code, imp } from "ts-poet";

const parsedSchema = imp("parsedSchema@@/lib/parsed-schema");
const AUDIT_LOG_TABLE = imp("AUDIT_LOG_TABLE@@/lib/audit/contract");
const AUDIT_TRIGGER_VERSION = imp("AUDIT_TRIGGER_VERSION@@/lib/audit/triggers");
const auditTableFromModel = imp("auditTableFromModel@@/lib/audit/triggers");
const auditTriggerSql = imp("auditTriggerSql@@/lib/audit/triggers");
const isCapturable = imp("isCapturable@@/lib/audit/triggers");
const readAuditCaptureSettings = imp("readAuditCaptureSettings@@/lib/audit/triggers");
const auditTriggerIntegrity = imp("auditTriggerIntegrity@@/lib/audit/triggers");
const AuditTable = imp("t:AuditTable@@/lib/audit/triggers");
const isCredentialField = imp("isCredentialField@@/lib/crud/duplication");
const isAuditTrigger = imp("isAuditTrigger@@/lib/triggers/read");
const canonicalJson = imp("canonicalJson@@/lib/triggers/proposal");
const dropTrigger = imp("dropTrigger@@/lib/triggers/proposal");
const functionUsers = imp("functionUsers@@/lib/triggers/proposal");
const sameFunction = imp("sameFunction@@/lib/triggers/proposal");
const ProposalContext = imp("t:ProposalContext@@/lib/triggers/proposal");
const ProposalResult = imp("t:ProposalResult@@/lib/triggers/proposal");
const parseCreateFunction = imp("parseCreateFunction@@/lib/triggers/sql");
const qualify = imp("qualify@@/lib/triggers/sql");
const QualifiedName = imp("t:QualifiedName@@/lib/triggers/sql");

// Written to lib/triggers/audit.ts: the Audit Triggers page's guided capture configuration. It
// reads each table's installed capture from its managed audit triggers (recognised by their
// ownership marker, never their name), and turns a table's chosen capture into a reviewed proposal
// that replaces all of the table's audit triggers at once, with the SQL of lib/audit/triggers.ts.
// Pure: it reads no file and runs no SQL; the AuditLogs setup is checked by the caller.
const mysqlOrderConflict = imp("mysqlOrderConflict@@/lib/triggers/proposal");

const writeTriggerAudit = () => code`
const OPERATIONS: Triggers.AuditOperation[] = ["INSERT", "UPDATE", "DELETE"];

type AuditCatalog = Extract<Triggers.ParsedTriggers, { status: "verified" }>;

const list = (names: string[]) => names.join(", ");

/** The text holding a capture trigger's settings: its function on PostgreSQL, its body elsewhere. */
function settingsText(trigger: Triggers.InstalledTrigger, dialect: Triggers.Dialect): string | null {
  return dialect === "postgresql" ? (trigger.function?.definition ?? null) : trigger.definition;
}

/**
 * What a table's managed audit triggers capture, when the guided editor can represent it: every
 * trigger records the same settings, is an AFTER row trigger on one operation, and together they
 * cover exactly the recorded operations.
 */
export function readInstalledCapture(triggers: Triggers.InstalledTrigger[], dialect: Triggers.Dialect): Triggers.AuditInstalled {
  if (triggers.length === 0) return { status: "none" };
  const names = triggers.map((trigger) => trigger.name);
  const unreadable = (reason: string): Triggers.AuditInstalled => ({ status: "unreadable", reason, triggers: names });

  for (const trigger of triggers) {
    if (trigger.ownership.managed && trigger.ownership.version > ${AUDIT_TRIGGER_VERSION}) {
      return unreadable(trigger.name + " was written by a newer version of Acarajé (audit trigger version " + trigger.ownership.version + ").");
    }
  }
  if (new Set(triggers.map((trigger) => trigger.schema ?? "")).size > 1) return unreadable("The table's audit triggers are in more than one schema.");

  let settings: Triggers.AuditCaptureSettings | null = null;
  let verified = true;
  for (const trigger of triggers) {
    const text = settingsText(trigger, dialect);
    const read = ${readAuditCaptureSettings}(text);
    if (!read) {
      return unreadable("The capture settings of " + trigger.name + " can't be read from its " + (dialect === "postgresql" ? "function" : "definition") + ".");
    }
    if (settings && !canonicalJsonEqual(settings, read)) return unreadable("The table's audit triggers record different capture settings.");
    settings = read;
    // A checksum that no longer matches means the SQL was edited by hand: its settings no longer
    // say what it does. Without a checksum (triggers written before it was recorded) the settings
    // are shown, but marked as not verified against the SQL.
    const integrity = ${auditTriggerIntegrity}(text, dialect);
    if (integrity === "modified") {
      return unreadable("The SQL of " + trigger.name + " was changed after Acarajé generated it, so its recorded settings may not describe what it does.");
    }
    if (integrity === "unknown") verified = false;
    if (trigger.timing !== "AFTER" || trigger.level !== "ROW" || trigger.events.length !== 1) {
      return unreadable(trigger.name + " isn't an AFTER row trigger on one operation, as capture triggers are.");
    }
  }
  const events = triggers.map((trigger) => trigger.events[0]).sort();
  const recorded = [...settings!.operations].sort();
  if (events.join() !== recorded.join()) {
    return unreadable("The installed triggers capture " + list(events) + ", but their settings record " + (recorded.length ? list(recorded) : "no operation") + ".");
  }
  return { status: "configured", capture: settings!, triggers: names, verified };
}

type ModelTable = { model: PrismaSchema.PrismaModel; table: ${AuditTable} | null; error: string | null };

/** The panel's models by the table they capture into, with the table's columns and key when it has one. */
function modelTables(schema: PrismaSchema.ParsedSchema): Map<string, ModelTable> {
  const names = schema.models.map((model) => model.name);
  const tables = new Map<string, ModelTable>();
  for (const model of schema.models) {
    const name = model.mapName ?? model.name;
    if (name === ${AUDIT_LOG_TABLE}) continue;
    try {
      tables.set(name, { model, table: ${auditTableFromModel}(model, names), error: null });
    } catch (err) {
      tables.set(name, { model, table: null, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return tables;
}

function auditTriggersByTable(catalog: Triggers.Catalog): Map<string, Triggers.InstalledTrigger[]> {
  const byTable = new Map<string, Triggers.InstalledTrigger[]>();
  for (const trigger of catalog.triggers.filter(${isAuditTrigger})) {
    byTable.set(trigger.table, [...(byTable.get(trigger.table) ?? []), trigger]);
  }
  return byTable;
}

function columnOption(column: { name: string; kind: string }): Triggers.AuditColumnOption {
  return { name: column.name, excluded: ${isCredentialField}(column) ? "credential" : column.kind === "binary" ? "binary" : null };
}

/** Every table capture can be configured for (the panel's models) or disabled on (any table with audit triggers). */
export function auditTableOptions(state: AuditCatalog, schema: PrismaSchema.ParsedSchema = ${parsedSchema}): Triggers.AuditTableOption[] {
  const { catalog } = state;
  const models = modelTables(schema);
  const installed = auditTriggersByTable(catalog);
  const options: Triggers.AuditTableOption[] = [];

  for (const [name, { model, table, error }] of models) {
    const triggers = installed.get(name) ?? [];
    options.push({
      table: name,
      schema: triggers[0]?.schema ?? null,
      model: model.name,
      columns: table ? table.columns.map(columnOption) : [],
      primaryKey: table ? table.primaryKey : [],
      keysAllowed: table ? table.primaryKey.every((key) => ${isCapturable}(table.columns.find((column) => column.name === key)!)) : false,
      unavailable: error,
      installed: readInstalledCapture(triggers, catalog.dialect),
    });
  }
  for (const [name, triggers] of installed) {
    if (models.has(name)) continue;
    options.push({
      table: name,
      schema: triggers[0].schema,
      model: null,
      columns: [],
      primaryKey: [],
      keysAllowed: false,
      unavailable: name + " isn't in the panel's schema, so its capture can only be disabled.",
      installed: readInstalledCapture(triggers, catalog.dialect),
    });
  }
  return options.sort((a, b) => (a.table < b.table ? -1 : a.table > b.table ? 1 : 0));
}

export function auditCaptureOverview(
  state: Triggers.ParsedTriggers,
  { setup, setupGuide, changesAllowed, schema = ${parsedSchema} }: { setup: Triggers.AuditSetupState; setupGuide: string; changesAllowed: boolean; schema?: PrismaSchema.ParsedSchema },
): Triggers.AuditCaptureOverview {
  if (state.status !== "verified") return { status: "unavailable", reason: state.reason };
  return { status: "verified", inspectedAt: state.inspectedAt, setup, setupGuide, tables: auditTableOptions(state, schema), changesAllowed };
}

/** Why audit capture can't be configured with this setup, or null when the AuditLogs table is ready. */
export function auditSetupProblem(setup: Triggers.AuditSetupState): string | null {
  switch (setup.state) {
    case "ready":
      return null;
    case "unconfigured":
      return "The database has no AuditLogs table. Create it from the README's Audit Logs template and apply the migration first.";
    case "incompatible":
      return "The AuditLogs table is missing " + list(setup.missing) + ". Update it to the README's Audit Logs template first.";
    case "unknown":
      return "The AuditLogs table couldn't be checked: " + setup.reason;
  }
}

/** The settings the triggers will record: operations in order, only capturable selected columns in table order. */
function normalize(table: ${AuditTable}, capture: Triggers.AuditCaptureSettings): Triggers.AuditCaptureSettings {
  const selected = new Set(capture.fields);
  return {
    operations: OPERATIONS.filter((operation) => capture.operations.includes(operation)),
    fields: table.columns.filter((column) => selected.has(column.name) && ${isCapturable}(column)).map((column) => column.name),
    mode: capture.mode,
    summaryKeys: capture.mode === "Summary" && capture.summaryKeys,
  };
}

function modeLabel(capture: Triggers.AuditCaptureSettings): string {
  return capture.mode === "Detailed" ? "Detailed" : capture.summaryKeys ? "Summary with record keys" : "Summary without record keys";
}

function fieldsLine(capture: Triggers.AuditCaptureSettings): string {
  if (capture.fields.length === 0) return "No column is monitored: events record that a change happened, without values.";
  return capture.mode === "Detailed"
    ? "Keeps the values of " + list(capture.fields) + "."
    : "Records which of " + list(capture.fields) + " changed, without their values.";
}

/** What changes in what is recorded about the table. */
function effectOf(table: string, before: Triggers.AuditCaptureSettings | null, after: Triggers.AuditCaptureSettings | null): string[] {
  const kept = "Events already in AuditLogs stay, under your project's retention.";
  if (!after) return ["Stops recording changes to " + table + ". " + kept];
  if (!before) return ["Starts recording " + list(after.operations) + " on " + table + ", in " + modeLabel(after) + " mode.", fieldsLine(after)];

  const effect: string[] = [];
  const started = after.operations.filter((operation) => !before.operations.includes(operation));
  const stopped = before.operations.filter((operation) => !after.operations.includes(operation));
  if (started.length) effect.push("Starts recording " + list(started) + ".");
  if (stopped.length) effect.push("Stops recording " + list(stopped) + ". " + kept);
  if (modeLabel(before) !== modeLabel(after)) {
    effect.push("Changes from " + modeLabel(before) + " to " + modeLabel(after) + ". Events already recorded keep the mode they were recorded in.");
  }
  const added = after.fields.filter((field) => !before.fields.includes(field));
  const removed = before.fields.filter((field) => !after.fields.includes(field));
  if (added.length) effect.push("Starts monitoring " + list(added) + ".");
  if (removed.length) effect.push("Stops monitoring " + list(removed) + ".");
  if (effect.length) effect.push(fieldsLine(after));
  return effect;
}

export type AuditProposalInput = Extract<Triggers.ProposalInput, { operation: "audit" }>;

export type AuditProposalContext = ${ProposalContext} & {
  /** The AuditLogs table's state; null when it wasn't checked, as disabling capture doesn't need it. */
  setup: Triggers.AuditSetupState | null;
  schema?: PrismaSchema.ParsedSchema;
};

/**
 * A reviewed change to one table's capture. Enabling or editing replaces all of the table's
 * managed audit triggers with the ones lib/audit/triggers.ts writes for the chosen capture;
 * disabling drops them. AuditLogs is never touched, so recorded events stay. A PostgreSQL
 * function the old triggers ran is dropped only when no other trigger runs it.
 */
export function buildAuditProposal(input: AuditProposalInput, context: AuditProposalContext): ${ProposalResult}<Triggers.AuditProposal> {
  const { state, target, project, setup, schema = ${parsedSchema} } = context;
  const { dialect, triggers } = state.catalog;
  const option = auditTableOptions(state, schema).find((candidate) => candidate.table === input.table);
  if (!option) return { ok: false, errors: [input.table + " isn't a table in the panel's schema, and it has no managed audit triggers."] };

  const installedTriggers = triggers.filter((trigger) => ${isAuditTrigger}(trigger) && trigger.table === option.table);
  if (new Set(installedTriggers.map((trigger) => trigger.schema)).size > 1) {
    return { ok: false, errors: ["More than one schema has audit triggers for " + option.table + ". Use a schema-qualified migration and run npx acaraje triggers sync."] };
  }
  const installedIds = installedTriggers.map((trigger) => trigger.id);
  const before = option.installed.status === "configured" ? option.installed.capture : null;
  const statements: string[] = installedTriggers.map((trigger) => ${dropTrigger}(trigger, dialect));
  const dependencies: Triggers.ProposalDependency[] = [];
  const notes: string[] = [];
  let after: Triggers.AuditCaptureSettings | null = null;
  let proposedFunction: ${QualifiedName} | null = null;

  if (input.capture === null) {
    if (installedTriggers.length === 0) return { ok: false, errors: [option.table + " isn't being captured, so there is nothing to disable."] };
  } else {
    const errors: string[] = [];
    const problem = setup ? auditSetupProblem(setup) : "The AuditLogs table wasn't checked, so capture can't be configured.";
    if (option.unavailable) errors.push(option.unavailable);
    else if (problem) errors.push(problem);
    if (option.installed.status === "unreadable") {
      errors.push(
        "The audit triggers on " + option.table + " can't be represented in the guided editor: " + option.installed.reason +
          " Disable capture here, or change them in a migration of your own and run npx acaraje triggers sync.",
      );
    }
    if (errors.length) return { ok: false, errors };

    const model = schema.models.find((candidate) => candidate.name === option.model)!;
    const table = ${auditTableFromModel}(model, schema.models.map((candidate) => candidate.name));
    if (input.capture.operations.length === 0) return { ok: false, errors: ["Choose at least one operation to capture, or disable capture."] };
    const columns = new Set(table.columns.map((column) => column.name));
    const unknown = [...new Set(input.capture.fields)].filter((field) => !columns.has(field));
    if (unknown.length) return { ok: false, errors: [option.table + " has no column " + list(unknown) + "."] };

    after = normalize(table, input.capture);
    if (dialect === "mysql" && installedTriggers.some((trigger) =>
      trigger.events.some((event) => after!.operations.some((operation) => operation === event)) &&
      ${mysqlOrderConflict}(trigger, triggers),
    )) {
      return { ok: false, errors: ["This change could change MySQL trigger order. Use a migration that preserves the order, then run npx acaraje triggers sync."] };
    }
    const upgradesEditCapture = after.mode === "Detailed" && after.operations.includes("UPDATE") &&
      installedTriggers.some((trigger) => trigger.events.includes("UPDATE") && trigger.ownership.managed && trigger.ownership.version < ${AUDIT_TRIGGER_VERSION});
    if (before && canonicalJsonEqual(before, after) && !upgradesEditCapture) {
      return { ok: false, errors: [option.table + " is already captured with these settings."] };
    }
    if (upgradesEditCapture) notes.push("Upgrades audit capture so future edits can verify whether all changed values were kept.");

    let sql: ReturnType<typeof ${auditTriggerSql}>;
    try {
      sql = ${auditTriggerSql}(dialect, table, after);
    } catch (err) {
      return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
    }
    if (dialect === "postgresql") {
      proposedFunction = ${parseCreateFunction}(sql.create[0])!.function;
      const users = ${functionUsers}(triggers, proposedFunction, installedIds);
      dependencies.push({ kind: "function", ...proposedFunction, action: "create-or-replace", usedBy: users });
      if (users.length) notes.push("Replacing " + proposedFunction.name + " also changes what " + list(users) + " run.");
    }
    statements.push(...sql.create);

    const excluded = option.columns.filter((column) => column.excluded && input.capture!.fields.includes(column.name));
    if (excluded.length) {
      notes.push(list(excluded.map((column) => column.name + " (" + column.excluded + ")")) + " never keep values in audit events, so they aren't monitored.");
    }
    if (after.mode === "Summary" && !after.summaryKeys) notes.push("Summary events without record keys never appear in a record lookup.");
  }

  // PostgreSQL: a function the old triggers ran, and nothing here replaces, is dropped unless another trigger runs it.
  const oldFunctions: ${QualifiedName}[] = [];
  for (const trigger of installedTriggers) {
    if (!trigger.function) continue;
    const fn = { schema: trigger.function.schema, name: trigger.function.name };
    if (oldFunctions.some((known) => ${sameFunction}(known, fn)) || (proposedFunction && ${sameFunction}(proposedFunction, fn))) continue;
    oldFunctions.push(fn);
    const users = ${functionUsers}(triggers, fn, installedIds);
    if (users.length) {
      dependencies.push({ kind: "function", ...fn, action: "keep", usedBy: users });
      notes.push("The function " + fn.name + " is kept, since " + list(users) + " still run it.");
    } else {
      statements.push("DROP FUNCTION " + ${qualify}(fn, dialect) + "()");
      dependencies.push({ kind: "function", ...fn, action: "drop", usedBy: [] });
    }
  }

  if (statements.length > 1) {
    notes.push(
      dialect === "mysql"
        ? "MySQL commits each statement on its own: if one fails, the ones before it stay applied."
        : "The statements run in one transaction.",
    );
  }

  const proposal: Triggers.AuditProposal = {
    format: 1,
    id: "",
    kind: "audit",
    project,
    target,
    operation: after === null ? "disable" : installedTriggers.length ? "edit" : "enable",
    table: { schema: option.schema, name: option.table },
    installed: {
      inspectedAt: state.inspectedAt,
      capture: before,
      triggers: installedTriggers.map((trigger) => ({
        schema: trigger.schema,
        table: trigger.table,
        name: trigger.name,
        definition: trigger.definition,
        functionDefinition: trigger.function?.definition ?? null,
      })),
    },
    capture: after,
    effect: effectOf(option.table, before, after),
    statements,
    dependencies,
    notes,
  };
  return { ok: true, proposal };
}

function canonicalJsonEqual(a: unknown, b: unknown): boolean {
  return ${canonicalJson}(a) === ${canonicalJson}(b);
}
`;

export default writeTriggerAudit;
