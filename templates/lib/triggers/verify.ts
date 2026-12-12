import { code, imp } from "ts-poet";

const canonicalJson = imp("canonicalJson@@/lib/triggers/proposal");
const proposalContent = imp("proposalContent@@/lib/triggers/proposal");
const functionUsers = imp("functionUsers@@/lib/triggers/proposal");
const label = imp("label@@/lib/triggers/proposal");
const matches = imp("matches@@/lib/triggers/proposal");
const parseCreateTrigger = imp("parseCreateTrigger@@/lib/triggers/sql");
const isAuditTrigger = imp("isAuditTrigger@@/lib/triggers/read");
const mysqlOrderConflict = imp("mysqlOrderConflict@@/lib/triggers/proposal");
const readInstalledCapture = imp("readInstalledCapture@@/lib/triggers/audit");

// Written to lib/triggers/verify.ts: what the CLI checks, through scripts/acaraje-triggers.ts,
// before and after it applies a saved proposal. Before: the proposal is intact (its id is its
// content's hash), belongs to this panel and this database, and the triggers it was reviewed
// against are still installed as they were, with no new trigger in the way of one it creates.
// After: which of the expected changes the catalog confirms. Pure: the CLI reads the catalog.
// `project` is the panel's route segment, as lib/triggers/proposal-store.ts records it.
const writeTriggerVerify = (project: string) => code`
import { createHash } from "crypto";

const PROJECT = ${JSON.stringify(project)};

export type ProposalCheck = { ok: true } | { ok: false; problems: string[] };

/** What the catalog shows of a proposal after it ran: all of it, none of it, or part of it. */
export type Confirmation = { state: "applied" | "not-applied" | "partial"; confirmed: string[]; missing: string[] };

const list = (names: string[]) => names.join(", ");

function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? null) === (b ?? null);
}

function auditTriggersOn(catalog: Triggers.Catalog, table: string): Triggers.InstalledTrigger[] {
  return catalog.triggers.filter((trigger) => ${isAuditTrigger}(trigger) && trigger.table === table);
}

/** Whether the installed triggers are exactly the ones a proposal recorded, definitions included. */
function sameTriggers(current: Triggers.InstalledTrigger[], recorded: Triggers.ProposalInstalledTrigger[]): boolean {
  if (current.length !== recorded.length) return false;
  return recorded.every((expected) =>
    current.some(
      (trigger) =>
        trigger.name === expected.name &&
        trigger.schema === expected.schema &&
        trigger.table === expected.table &&
        sameText(trigger.definition, expected.definition) &&
        sameText(trigger.function?.definition, expected.functionDefinition),
    ),
  );
}

/** The general trigger a proposal edits or removes, as installed now. */
function currentGeneral(proposal: Triggers.GeneralProposal, catalog: Triggers.Catalog): Triggers.InstalledTrigger | null {
  return catalog.triggers.find((trigger) => ${matches}(trigger, proposal.trigger, catalog.dialect) && trigger.table === proposal.trigger.table) ?? null;
}

/** The ids of the triggers the proposal itself replaces or drops: their use of a function doesn't count. */
function ownIds(proposal: Triggers.Proposal, catalog: Triggers.Catalog): string[] {
  if (proposal.kind === "audit") return auditTriggersOn(catalog, proposal.table.name).map((trigger) => trigger.id);
  const current = currentGeneral(proposal, catalog);
  return current && proposal.operation !== "create" ? [current.id] : [];
}

function dependencyProblems(proposal: Triggers.Proposal, catalog: Triggers.Catalog): string[] {
  const problems: string[] = [];
  const own = ownIds(proposal, catalog);
  for (const dependency of proposal.dependencies) {
    const users = ${functionUsers}(catalog.triggers, { schema: dependency.schema, name: dependency.name }, own);
    if (dependency.action === "drop" && users.length) {
      problems.push("The function " + dependency.name + " would be dropped, but " + list(users) + " now run it.");
    }
    if (dependency.action === "create-or-replace" && [...users].sort().join("\\n") !== [...dependency.usedBy].sort().join("\\n")) {
      problems.push("The triggers that run " + dependency.name + " changed since the review (now: " + (users.length ? list(users) : "none") + ").");
    }
  }
  return problems;
}

/** Triggers the proposal creates that a trigger it doesn't replace already holds the name of. */
function nameConflicts(proposal: Triggers.Proposal, catalog: Triggers.Catalog): string[] {
  const own = new Set(ownIds(proposal, catalog));
  const problems: string[] = [];
  for (const statement of proposal.statements) {
    const parsed = ${parseCreateTrigger}(statement, catalog.dialect);
    if (!parsed) continue;
    const name = {
      schema: catalog.dialect === "sqlite" ? null : (parsed.trigger.schema ?? parsed.table.schema),
      table: parsed.table.name,
      name: parsed.trigger.name,
    };
    const taken = catalog.triggers.filter((trigger) => !own.has(trigger.id) && ${matches}(trigger, name, catalog.dialect));
    if (taken.length) problems.push("A trigger named " + name.name + " now exists (" + list(taken.map(${label})) + "), so it can't be created.");
  }
  return problems;
}

/**
 * Whether a saved proposal may be applied to the database whose catalog and target are given:
 * every problem found, each a reason to review the change again in the panel.
 */
export function checkProposal(proposal: Triggers.Proposal, { catalog, target }: { catalog: Triggers.Catalog; target: Triggers.ProposalTarget }): ProposalCheck {
  const problems: string[] = [];
  if (proposal.format !== 1) return { ok: false, problems: ["This proposal was written in a format this panel doesn't read."] };
  if (createHash("sha256").update(${proposalContent}(proposal)).digest("hex").slice(0, 16) !== proposal.id) {
    return { ok: false, problems: ["The proposal file doesn't match its id: it was changed after it was saved."] };
  }
  if (proposal.project !== PROJECT) problems.push("The proposal was prepared in the " + proposal.project + " panel, not " + PROJECT + ".");
  if (proposal.target.dialect !== catalog.dialect) problems.push("The proposal is for " + proposal.target.dialect + ", but the database is " + catalog.dialect + ".");
  else if (${canonicalJson}(proposal.target) !== ${canonicalJson}(target)) {
    problems.push("The proposal was reviewed for " + proposal.target.database + ", but DATABASE_URL points to " + target.database + ".");
  }

  if (proposal.kind === "general") {
    const current = currentGeneral(proposal, catalog);
    const name = describeTrigger(proposal.trigger.name, proposal.trigger.table);
    if (proposal.operation !== "create") {
      if (!current) problems.push(name + " is no longer installed.");
      else if (!sameText(current.definition, proposal.installed?.definition) || !sameText(current.function?.definition, proposal.installed?.functionDefinition)) {
        problems.push(name + " changed since the proposal was reviewed.");
      }
    }
  } else if (!sameTriggers(auditTriggersOn(catalog, proposal.table.name), proposal.installed.triggers)) {
    problems.push("The audit triggers on " + proposal.table.name + " changed since the proposal was reviewed.");
  }
  if (catalog.dialect === "mysql") {
    const replaced = proposal.kind === "general"
      ? (proposal.operation === "edit" ? [currentGeneral(proposal, catalog)] : [])
      : auditTriggersOn(catalog, proposal.table.name).filter((trigger) =>
        trigger.events.some((event) => proposal.capture?.operations.some((operation) => operation === event)),
      );
    if (replaced.some((trigger) => trigger && ${mysqlOrderConflict}(trigger, catalog.triggers))) {
      problems.push("The current MySQL triggers could run in a different order after this change. Use an explicit migration.");
    }
  }
  problems.push(...nameConflicts(proposal, catalog), ...dependencyProblems(proposal, catalog));
  return problems.length ? { ok: false, problems } : { ok: true };
}

function describeTrigger(name: string, table: string): string {
  return name + " on " + table;
}

/** Which of a proposal's changes the catalog read after applying it confirms. */
export function confirmProposal(proposal: Triggers.Proposal, catalog: Triggers.Catalog): Confirmation {
  if (proposal.kind === "general") {
    const current = currentGeneral(proposal, catalog);
    const name = describeTrigger(proposal.trigger.name, proposal.trigger.table);
    if (proposal.operation === "create") {
      return current ? { state: "applied", confirmed: [name + " is installed."], missing: [] } : { state: "not-applied", confirmed: [], missing: [name + " isn't installed."] };
    }
    if (proposal.operation === "remove") {
      return current ? { state: "not-applied", confirmed: [], missing: [name + " is still installed."] } : { state: "applied", confirmed: [name + " was removed."], missing: [] };
    }
    if (!current) return { state: "partial", confirmed: [name + " was dropped."], missing: [name + " wasn't created again."] };
    const unchanged = sameText(current.definition, proposal.installed?.definition) && sameText(current.function?.definition, proposal.installed?.functionDefinition);
    return unchanged
      ? { state: "not-applied", confirmed: [], missing: [name + " still has its previous definition."] }
      : { state: "applied", confirmed: [name + " has its new definition."], missing: [] };
  }

  const table = proposal.table.name;
  const current = auditTriggersOn(catalog, table);
  const untouched = sameTriggers(current, proposal.installed.triggers);
  if (proposal.capture === null) {
    if (current.length === 0) return { state: "applied", confirmed: ["No audit trigger is left on " + table + "."], missing: [] };
    return untouched
      ? { state: "not-applied", confirmed: [], missing: ["The audit triggers on " + table + " are still installed."] }
      : { state: "partial", confirmed: [], missing: ["Some audit triggers on " + table + " are still installed: " + list(current.map((trigger) => trigger.name)) + "."] };
  }
  const installed = ${readInstalledCapture}(current, catalog.dialect);
  if (installed.status === "configured" && ${canonicalJson}(installed.capture) === ${canonicalJson}(proposal.capture)) {
    return { state: "applied", confirmed: ["The audit triggers on " + table + " capture " + list(proposal.capture.operations) + " as reviewed."], missing: [] };
  }
  if (untouched && proposal.installed.triggers.length > 0) {
    return { state: "not-applied", confirmed: [], missing: ["The audit triggers on " + table + " are still the previous ones."] };
  }
  if (current.length === 0 && proposal.installed.triggers.length === 0) {
    return { state: "not-applied", confirmed: [], missing: ["No audit trigger was installed on " + table + "."] };
  }
  return {
    state: "partial",
    confirmed: current.length ? ["Installed on " + table + ": " + list(current.map((trigger) => trigger.name)) + "."] : [],
    missing: ["The audit triggers on " + table + " don't capture what was reviewed" + (installed.status === "unreadable" ? ": " + installed.reason : ".")],
  };
}
`;

export default writeTriggerVerify;
