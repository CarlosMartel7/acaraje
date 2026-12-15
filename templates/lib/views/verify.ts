import { code, imp } from "ts-poet";

const canonicalJson = imp("canonicalJson@@/lib/triggers/proposal");
const viewProposalContent = imp("viewProposalContent@@/lib/views/proposal");
const viewDependents = imp("viewDependents@@/lib/views/proposal");
const namesObject = imp("namesObject@@/lib/views/proposal");
const sameIdentifier = imp("sameIdentifier@@/lib/views/proposal");

// Written to lib/views/verify.ts: what the CLI checks, through scripts/acaraje-views.ts, before and
// after it applies a saved view proposal. Before: the proposal is intact (its id is its content's
// hash), belongs to this panel and this database, the view it changes is installed exactly as it was
// reviewed, no view or table holds a name it creates, and the views that read it are the ones the
// review saw (nothing cascades). After: whether the catalog shows the change. Pure: the CLI reads the
// catalog (scripts/acaraje-catalog.ts) and passes it in.
// `project` is the panel's route segment, as lib/views/proposal-store.ts records it.
const writeViewVerify = (project: string) => code`
import { createHash } from "crypto";

const PROJECT = ${JSON.stringify(project)};

export type ViewProposalCheck = { ok: true } | { ok: false; problems: string[] };

/** What the catalog shows of a proposal after it ran: all of it or none of it, or part of an edit. */
export type ViewConfirmation = { state: "applied" | "not-applied" | "partial"; confirmed: string[]; missing: string[] };

const label = (view: { schema: string | null; name: string }) => (view.schema ? view.schema + "." + view.name : view.name);

/** The installed view a proposal names, matched exactly by schema and name. */
function installedView(proposal: Views.Proposal, catalog: SchemaMetadata.Catalog): SchemaMetadata.View | null {
  return (
    catalog.views?.find(
      (view) =>
        ${sameIdentifier}(view.name, proposal.view.name, catalog.dialect) &&
        (proposal.view.schema === null || view.schema === null || ${sameIdentifier}(view.schema, proposal.view.schema, catalog.dialect)),
    ) ?? null
  );
}

const columnsOf = (view: SchemaMetadata.View) => view.columns.map((column) => ({ name: column.name, type: column.type }));

/** Settings compared as sets: the database may list options in another order than they were stated. */
function settingsKey(settings: SchemaMetadata.ViewSettings | null): string {
  if (settings === null) return "null";
  return ${canonicalJson}({ ...settings, options: [...settings.options].sort(), triggers: [...settings.triggers].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) });
}

/** What of \`expected\` the installed view lost or changed, in words. */
function settingsLost(expected: SchemaMetadata.ViewSettings, current: SchemaMetadata.ViewSettings | null): string[] {
  if (current === null) return ["its options, privileges and triggers couldn't be read to confirm they were kept"];
  const lost: string[] = [];
  const missing = (list: string[], from: string[]) => list.filter((entry) => from.indexOf(entry) === -1);
  const options = missing(expected.options, current.options);
  if (options.length || missing(current.options, expected.options).length) lost.push("its options are now " + (current.options.join(", ") || "none") + " (expected " + (expected.options.join(", ") || "none") + ")");
  for (const key of ["definer", "security", "checkOption", "algorithm"] as const) {
    if (expected[key] !== current[key]) lost.push(key + " is now " + current[key] + " (expected " + expected[key] + ")");
  }
  for (const trigger of expected.triggers) {
    const now = current.triggers.find((candidate) => candidate.name === trigger.name);
    if (!now) lost.push("the trigger " + trigger.name + " is gone");
    else if (trigger.definition !== null && now.definition !== trigger.definition) lost.push("the trigger " + trigger.name + " changed");
  }
  const kept = missing(expected.keptOnlyInPlace, current.keptOnlyInPlace);
  if (kept.length) lost.push("it no longer has " + kept.join(", "));
  return lost;
}

/**
 * Whether a saved proposal may be applied to the database whose catalog and target are given:
 * every problem found, each a reason to review the change again in the panel.
 */
export function checkViewProposal(proposal: Views.Proposal, { catalog, target }: { catalog: SchemaMetadata.Catalog; target: Views.ProposalTarget }): ViewProposalCheck {
  if (proposal.format !== 1 || proposal.kind !== "view") return { ok: false, problems: ["This proposal was written in a format this panel doesn't read."] };
  if (createHash("sha256").update(${viewProposalContent}(proposal)).digest("hex").slice(0, 16) !== proposal.id) {
    return { ok: false, problems: ["The proposal file doesn't match its id: it was changed after it was saved."] };
  }
  const problems: string[] = [];
  if (proposal.project !== PROJECT) problems.push("The proposal was prepared in the " + proposal.project + " panel, not " + PROJECT + ".");
  if (proposal.target.dialect !== catalog.dialect) problems.push("The proposal is for " + proposal.target.dialect + ", but the database is " + catalog.dialect + ".");
  else if (${canonicalJson}(proposal.target) !== ${canonicalJson}(target)) {
    problems.push("The proposal was reviewed for " + proposal.target.database + ", but DATABASE_URL points to " + target.database + ".");
  }
  if (catalog.views === null) {
    problems.push("The installed views couldn't be read, so the change can't be checked against them.");
    return { ok: false, problems };
  }

  const name = label(proposal.view);
  const current = installedView(proposal, catalog);
  if (proposal.operation === "create") {
    if (current) problems.push("A view named " + name + " now exists, so it can't be created.");
    const tables = catalog.tables.filter((table) => ${namesObject}(table, proposal.view, catalog.dialect));
    if (tables.length) problems.push("A table named " + name + " now exists, so the view can't be created.");
    return problems.length ? { ok: false, problems } : { ok: true };
  }

  if (!current) {
    problems.push(name + " is no longer installed.");
    return { ok: false, problems };
  }
  const installed = proposal.installed!;
  if (current.definition !== installed.definition || ${canonicalJson}(columnsOf(current)) !== ${canonicalJson}(installed.columns)) {
    problems.push(name + " changed since the proposal was reviewed.");
  } else if (settingsKey(current.settings) !== settingsKey(installed.settings)) {
    problems.push("The options, privileges or triggers of " + name + " changed since the proposal was reviewed.");
  }

  const { dependents, unknown } = ${viewDependents}(current, catalog.views, catalog.dialect);
  const readers = dependents.map(label).sort();
  if (proposal.operation === "drop" && readers.length) {
    problems.push(name + " is now read by " + readers.join(", ") + ", so it can't be dropped (nothing cascades).");
  } else if (readers.join("\\n") !== proposal.dependents.map(label).sort().join("\\n")) {
    problems.push("The views that read " + name + " changed since the review (now: " + (readers.length ? readers.join(", ") : "none") + ").");
  }
  if (unknown.length && catalog.dialect !== "postgresql") {
    problems.push("Whether " + unknown.join(", ") + " read " + name + " can't be told (their definitions aren't readable).");
  }
  return problems.length ? { ok: false, problems } : { ok: true };
}

/** Which of a proposal's changes the catalog read after applying it confirms. */
export function confirmViewProposal(proposal: Views.Proposal, catalog: SchemaMetadata.Catalog): ViewConfirmation {
  const name = label(proposal.view);
  if (catalog.views === null) return { state: "partial", confirmed: [], missing: ["The installed views couldn't be read to confirm the change."] };
  const current = installedView(proposal, catalog);
  if (proposal.operation === "create") {
    return current ? { state: "applied", confirmed: [name + " is installed."], missing: [] } : { state: "not-applied", confirmed: [], missing: [name + " isn't installed."] };
  }
  if (proposal.operation === "drop") {
    return current ? { state: "not-applied", confirmed: [], missing: [name + " is still installed."] } : { state: "applied", confirmed: [name + " was dropped."], missing: [] };
  }
  if (!current) return { state: "partial", confirmed: [name + " was dropped."], missing: [name + " wasn't created again."] };
  const unchanged = current.definition === proposal.installed!.definition && ${canonicalJson}(columnsOf(current)) === ${canonicalJson}(proposal.installed!.columns);
  if (unchanged) return { state: "not-applied", confirmed: [], missing: [name + " still has its previous definition."] };
  // The edit must also have kept what is attached to the view.
  const lost = proposal.proposed?.settings ? settingsLost(proposal.proposed.settings, current.settings) : [];
  return lost.length
    ? { state: "partial", confirmed: [name + " has its new definition."], missing: lost.map((entry) => name + ": " + entry + ".") }
    : { state: "applied", confirmed: [name + " has its new definition" + (proposal.proposed?.settings ? ", and kept its settings." : ".")], missing: [] };
}
`;

export default writeViewVerify;
