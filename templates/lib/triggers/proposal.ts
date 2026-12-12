import { code, imp } from "ts-poet";

const splitStatements = imp("splitStatements@@/lib/triggers/sql");
const parseCreateTrigger = imp("parseCreateTrigger@@/lib/triggers/sql");
const parseCreateFunction = imp("parseCreateFunction@@/lib/triggers/sql");
const qualify = imp("qualify@@/lib/triggers/sql");
const quoteIdentifier = imp("quoteIdentifier@@/lib/triggers/sql");
const QualifiedName = imp("t:QualifiedName@@/lib/triggers/sql");
const isAuditTrigger = imp("isAuditTrigger@@/lib/triggers/read");

// Written to lib/triggers/proposal.ts: turns a developer's create, edit or removal of a general
// trigger into a reviewed proposal against the last verified catalog. Pure: it reads no file and
// runs no SQL. The proposal names the installed definition it was reviewed against, so the CLI can
// refuse it if the database has changed since.
const writeTriggerProposal = () => code`
const MANAGED_MARKER = "acaraje:managed-trigger";

export type ProposalContext = {
  state: Extract<Triggers.ParsedTriggers, { status: "verified" }>;
  target: Triggers.ProposalTarget;
  project: string;
};

export type ProposalResult<P extends Triggers.Proposal = Triggers.GeneralProposal> = { ok: true; proposal: P } | { ok: false; errors: string[] };

/** A change to one general trigger (audit capture is proposed by lib/triggers/audit.ts). */
export type GeneralProposalInput = Exclude<Triggers.ProposalInput, { operation: "audit" }>;

/** JSON with every object's keys sorted, so the same proposal always serializes the same way. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + canonicalJson(item)).join(",") + "}";
  }
  return JSON.stringify(value);
}

/** What a proposal's id is computed from: everything but the id. */
export function proposalContent(proposal: Triggers.Proposal): string {
  const { id: _id, ...content } = proposal;
  return canonicalJson(content);
}

export function label(trigger: { name: string; table: string }): string {
  return trigger.name + " on " + trigger.table;
}

export function dropTrigger(trigger: Triggers.InstalledTrigger, dialect: Triggers.Dialect): string {
  if (dialect === "postgresql") {
    return "DROP TRIGGER " + ${quoteIdentifier}(trigger.name, dialect) + " ON " + ${qualify}({ schema: trigger.schema, name: trigger.table }, dialect);
  }
  if (dialect === "mysql") return "DROP TRIGGER " + ${qualify}({ schema: trigger.schema, name: trigger.name }, dialect);
  return "DROP TRIGGER " + ${quoteIdentifier}(trigger.name, dialect);
}

export function sameFunction(a: ${QualifiedName}, b: ${QualifiedName}): boolean {
  return a.name === b.name && (a.schema === null || b.schema === null || a.schema === b.schema);
}

/** Does an installed trigger have the identity a statement declares? */
export function matches(trigger: Triggers.InstalledTrigger, name: Triggers.ProposalTriggerName, dialect: Triggers.Dialect): boolean {
  // PostgreSQL names triggers per table; MySQL per database; SQLite per database file.
  if (trigger.name !== name.name) return false;
  if (dialect === "postgresql" && trigger.table !== name.table) return false;
  return name.schema === null || trigger.schema === name.schema;
}

/** Recreating a MySQL trigger can move it after another trigger in the same execution slot. */
export function mysqlOrderConflict(current: Triggers.InstalledTrigger, triggers: Triggers.InstalledTrigger[]): boolean {
  return triggers.some((other) =>
    other.id !== current.id && other.schema === current.schema && other.table === current.table &&
    other.timing === current.timing && other.events.some((event) => current.events.includes(event)),
  );
}

/** Other installed triggers that execute \`fn\` (all but those whose ids are in \`except\`). */
export function functionUsers(triggers: Triggers.InstalledTrigger[], fn: ${QualifiedName}, except: string | null | string[]): string[] {
  const skip = new Set(except === null ? [] : Array.isArray(except) ? except : [except]);
  return triggers
    .filter((t) => !skip.has(t.id) && t.function !== null && sameFunction({ schema: t.function.schema, name: t.function.name }, fn))
    .map(label);
}

type ParsedChange = {
  name: Triggers.ProposalTriggerName;
  definition: string;
  fn: { name: ${QualifiedName}; definition: string } | null;
  executes: ${QualifiedName} | null;
};

function parseChange(sql: string, functionSql: string | undefined, dialect: Triggers.Dialect): { ok: true; change: ParsedChange } | { ok: false; errors: string[] } {
  const statements = ${splitStatements}(sql, dialect);
  if (statements.length !== 1) return { ok: false, errors: ["Write exactly one CREATE TRIGGER statement (found " + statements.length + ")."] };
  const parsed = ${parseCreateTrigger}(statements[0], dialect);
  if (!parsed) return { ok: false, errors: ["The SQL isn't a CREATE TRIGGER statement this panel can read for " + dialect + "."] };
  const errors: string[] = [];
  if (statements[0].includes(MANAGED_MARKER)) errors.push("The " + MANAGED_MARKER + " marker is reserved for triggers Acarajé manages.");

  const name: Triggers.ProposalTriggerName =
    dialect === "postgresql"
      ? { schema: parsed.table.schema, table: parsed.table.name, name: parsed.trigger.name }
      : dialect === "mysql"
        ? { schema: parsed.trigger.schema ?? parsed.table.schema, table: parsed.table.name, name: parsed.trigger.name }
        : { schema: null, table: parsed.table.name, name: parsed.trigger.name };

  let fn: ParsedChange["fn"] = null;
  if (functionSql !== undefined && functionSql.trim() !== "") {
    if (dialect !== "postgresql") {
      errors.push("Only PostgreSQL triggers execute a separate function; put the body in the trigger on " + dialect + ".");
    } else {
      const fnStatements = ${splitStatements}(functionSql, dialect);
      const parsedFn = fnStatements.length === 1 ? ${parseCreateFunction}(fnStatements[0]) : null;
      if (!parsedFn) errors.push("Write exactly one CREATE FUNCTION statement for the trigger function.");
      else if (!parsedFn.returnsTrigger) errors.push("The trigger function must declare RETURNS trigger.");
      else if (parsed.function && !sameFunction(parsedFn.function, parsed.function)) {
        errors.push("The trigger executes " + parsed.function.name + ", but the function statement defines " + parsedFn.function.name + ".");
      } else {
        if (fnStatements[0].includes(MANAGED_MARKER)) errors.push("The " + MANAGED_MARKER + " marker is reserved for triggers Acarajé manages.");
        fn = { name: parsedFn.function, definition: fnStatements[0] };
      }
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, change: { name, definition: statements[0], fn, executes: parsed.function } };
}

export function buildProposal(input: GeneralProposalInput, { state, target, project }: ProposalContext): ProposalResult {
  const { dialect, triggers } = state.catalog;

  let installed: Triggers.InstalledTrigger | null = null;
  if (input.operation !== "create") {
    installed = triggers.find((t) => t.id === input.id) ?? null;
    if (!installed) return { ok: false, errors: ["This trigger isn't in the last verified catalog. Refresh the catalog and review again."] };
    if (${isAuditTrigger}(installed)) return { ok: false, errors: ["This is a managed audit trigger: change it on the Audit Triggers page."] };
  }

  const statements: string[] = [];
  const dependencies: Triggers.ProposalDependency[] = [];
  const notes: string[] = [];
  let name: Triggers.ProposalTriggerName;
  let proposed: Triggers.GeneralProposal["proposed"] = null;
  let replacedFunction: ${QualifiedName} | null = null;

  if (input.operation === "remove") {
    const current = installed!;
    name = { schema: current.schema, table: current.table, name: current.name };
    statements.push(dropTrigger(current, dialect));
    if (input.dropFunction) {
      if (dialect !== "postgresql" || !current.function) return { ok: false, errors: ["This trigger has no separate function to drop."] };
      const fn = { schema: current.function.schema, name: current.function.name };
      const users = functionUsers(triggers, fn, current.id);
      if (users.length) return { ok: false, errors: ["The function " + fn.name + " is still used by " + users.join(", ") + ", so it can't be dropped."] };
      statements.push("DROP FUNCTION " + ${qualify}(fn, dialect) + "()");
      dependencies.push({ kind: "function", ...fn, action: "drop", usedBy: [] });
      replacedFunction = fn;
    }
  } else {
    const parsed = parseChange(input.sql, input.functionSql, dialect);
    if (!parsed.ok) return parsed;
    const { change } = parsed;
    name = change.name;

    if (input.operation === "create") {
      const conflicts = triggers.filter((t) => matches(t, name, dialect));
      if (conflicts.length) {
        return { ok: false, errors: ["A trigger named " + name.name + " already exists (" + conflicts.map(label).join(", ") + "): edit it instead."] };
      }
    } else if (!matches(installed!, name, dialect) || installed!.table !== name.table) {
      return { ok: false, errors: ["An edit keeps the trigger's name and table. To rename or move it, remove it and create a new one."] };
    }

    if (dialect === "mysql" && installed && mysqlOrderConflict(installed, triggers)) {
      return { ok: false, errors: ["This edit could change MySQL trigger order. Use a migration that preserves the order, then run npx acaraje triggers sync."] };
    }

    if (change.fn) {
      statements.push(change.fn.definition);
      const users = functionUsers(triggers, change.fn.name, installed?.id ?? null);
      dependencies.push({ kind: "function", ...change.fn.name, action: "create-or-replace", usedBy: users });
      if (users.length) notes.push("Replacing " + change.fn.name.name + " also changes what " + users.join(", ") + " run.");
      replacedFunction = change.fn.name;
    } else if (change.executes) {
      notes.push("The trigger executes " + change.executes.name + ", which must already exist in the database.");
    }
    if (installed) statements.push(dropTrigger(installed, dialect));
    statements.push(change.definition);
    proposed = { definition: change.definition, functionDefinition: change.fn?.definition ?? null };
    if (installed) {
      notes.push(
        dialect === "mysql"
          ? "MySQL can't change a trigger in place: the edit drops and recreates it, and MySQL commits each statement on its own."
          : "The edit drops and recreates the trigger in one transaction.",
      );
    }
  }

  // A function the old trigger ran, and nothing here replaces or drops, is kept: other code may use it.
  if (installed?.function && !(replacedFunction && sameFunction(replacedFunction, { schema: installed.function.schema, name: installed.function.name }))) {
    const fn = { schema: installed.function.schema, name: installed.function.name };
    dependencies.push({ kind: "function", ...fn, action: "keep", usedBy: functionUsers(triggers, fn, installed.id) });
    notes.push("The function " + fn.name + " is kept, since it may still be used elsewhere.");
  }

  const proposal: Triggers.GeneralProposal = {
    format: 1,
    id: "",
    kind: "general",
    project,
    target,
    operation: input.operation,
    trigger: name,
    installed: installed
      ? { inspectedAt: state.inspectedAt, definition: installed.definition, functionDefinition: installed.function?.definition ?? null }
      : null,
    proposed,
    statements,
    dependencies,
    notes,
  };
  return { ok: true, proposal };
}
`;

export default writeTriggerProposal;
