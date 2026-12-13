import * as p from "@clack/prompts";

import { UpdateConfig, loadUpdateConfig } from "../update/config";
import { PreparedMigration, checkPrismaDatasource, isTransactional, recordPrismaMigration } from "../shared/sql-migration";
import { Runners, applyViewProposal, checkSavedViewProposal, confirmViewChange } from "../views/apply";
import { describeViewProposal, findPreparedViewMigration, readViewProposal, writeViewMigration } from "../views/proposal-file";
import { syncViews } from "../views/sync";
import { panelDialect } from "../update/plan";
import { Prompts } from "./triggers";

// `acaraje views prepare <id>` and `acaraje views apply <id>`: the CLI half of a view change
// reviewed in the panel's local SQL manager. Preparing writes the migration file and changes no
// database; applying is a separate decision, asked with the exact target (and defaulting to no), and
// only after a fresh check that the database still holds what the change was reviewed against.
// Afterwards the catalog is read again, so the panel shows the views actually installed, and the
// outcome is reported as the catalog confirms it. Nothing cascades: the statements are exactly the
// reviewed ones.

export type ViewsAction = "prepare" | "apply";
export type ViewsOptions = { prepareOnly?: boolean };
export type ViewsOutcome = { ok: boolean; message: string };

const clackPrompts: Prompts = {
  // Every question defaults to "no": nothing is applied unless the developer explicitly agrees.
  ask: async (message) => {
    const answer = await p.confirm({ message, initialValue: false });
    return !p.isCancel(answer) && answer === true;
  },
  note: (message, title) => p.note(message, title),
  info: (message) => p.log.info(message),
  warn: (message) => p.log.warn(message),
  success: (message) => p.log.success(message),
};

const REVIEW_AGAIN = "Review the change again in the panel and save a new proposal.";

const list = (lines: string[]) => lines.map((line) => `  - ${line}`).join("\n");

function summary(proposal: Views.Proposal, prepared: PreparedMigration | undefined): string {
  const lines = [
    describeViewProposal(proposal),
    `Database: ${proposal.target.dialect} · ${proposal.target.database}`,
    `Statements: ${proposal.statements.length}${isTransactional(proposal.target.dialect) ? ", in one transaction" : ", each committed on its own (MySQL)"}`,
  ];
  const { columns } = proposal;
  if (columns.added.length) lines.push(`Columns added: ${columns.added.join(", ")}`);
  if (columns.removed.length) lines.push(`Columns removed: ${columns.removed.join(", ")}`);
  if (proposal.dependents.length) {
    lines.push(`Read by: ${proposal.dependents.map((view) => (view.schema ? `${view.schema}.${view.name}` : view.name)).join(", ")}`);
  }
  lines.push(...proposal.notes.map((note) => `- ${note}`));
  if (prepared) lines.push(`Migration file: ${prepared.file}`);
  return lines.join("\n");
}

/** The whole flow, with its prompts and project access injectable for tests. */
export async function runViews(
  action: ViewsAction,
  id: string,
  options: ViewsOptions,
  { config, prompts = clackPrompts, runners = {} }: { config: UpdateConfig; prompts?: Prompts; runners?: Runners & { now?: () => Date } },
): Promise<ViewsOutcome> {
  const baseDir = runners.baseDir ?? process.cwd();
  const read = readViewProposal(id, baseDir);
  if (!read.ok) return { ok: false, message: read.error };
  const { proposal } = read;

  let prepared = findPreparedViewMigration(config, id, baseDir);
  if (action === "apply" && !prepared) {
    return { ok: false, message: `Proposal ${id} hasn't been prepared yet. Run \`npx acaraje views prepare ${id}\` first.` };
  }

  const check = checkSavedViewProposal(proposal, runners);
  if (!check.ok) {
    return { ok: false, message: `This change can't be ${action === "prepare" ? "prepared" : "applied"}:\n${list(check.problems)}${check.reviewAgain ? `\n${REVIEW_AGAIN}` : ""}` };
  }

  if (action === "prepare") {
    const written = writeViewMigration(config, proposal, { baseDir, now: runners.now?.() });
    prepared = written;
    prompts.note(summary(proposal, prepared), "View change");
    prompts.info(
      (written.created ? `Wrote ${written.file}.` : `${written.file} was already prepared for this proposal.`) +
        (written.prismaMigration
          ? " It is a Prisma migration, so every database that runs the project's migrations gets it."
          : " Add it to how you migrate your other databases."),
    );
    if (options.prepareOnly) {
      return { ok: true, message: `Prepared. Nothing was applied to the database. Apply it with \`npx acaraje views apply ${id}\`.` };
    }
  } else {
    prompts.note(summary(proposal, prepared), "View change");
  }

  if (config.orm === "prisma") {
    const datasource = checkPrismaDatasource(config);
    if (!datasource.ok) return { ok: false, message: datasource.error };
  }
  const target = `${check.target.dialect} · ${check.target.database}`;
  if (!(await prompts.ask(`Apply this change to ${target} now?`))) {
    return { ok: true, message: `Not applied: the database wasn't changed. Apply it later with \`npx acaraje views apply ${id}\`.` };
  }

  // Checked again right before applying: the database may have changed while the question was open.
  const recheck = checkSavedViewProposal(proposal, runners);
  if (!recheck.ok) {
    return { ok: false, message: `The database changed before the change was applied, so nothing was run:\n${list(recheck.problems)}${recheck.reviewAgain ? `\n${REVIEW_AGAIN}` : ""}` };
  }

  const applied = applyViewProposal(config, proposal, prepared!, runners);
  if (!applied.ok) prompts.warn(`Applying failed: ${applied.error}`);

  const confirmed = confirmViewChange(proposal, runners);
  if (!confirmed.ok) {
    const kept =
      confirmed.kept.status === "verified"
        ? `The panel keeps showing the views as verified at ${confirmed.kept.verifiedAt}.`
        : "The panel shows no verified views until they can be read.";
    return {
      ok: false,
      message:
        `${applied.ok ? "The statements ran" : "Applying failed"}, but the change couldn't be confirmed, so it still needs verifying: ${confirmed.error}\n` +
        `${kept} Once the database can be read, run \`npx acaraje views sync\` to verify the installed views and record them.`,
    };
  }
  if (!confirmed.recorded.ok) prompts.warn(`The panel still shows the views as they were before: ${confirmed.recorded.error}.`);

  const { confirmation } = confirmed;
  if (confirmation.state === "applied") {
    if (!applied.ok) return { ok: false, message: `Apply reported a failure: ${applied.error}\nThe catalog shows the expected view. Verify it before recording a migration.` };
    if (prepared!.prismaMigration) {
      const recorded = recordPrismaMigration(config, prepared!.prismaMigration, runners);
      if (!recorded.ok) {
        prompts.warn(
          `The change is applied, but Prisma Migrate couldn't record it (${recorded.error}). Run \`npx prisma migrate resolve --applied ${prepared!.prismaMigration}\` so it doesn't run again on this database.`,
        );
      }
    }
    prompts.success(`Applied and verified:\n${list(confirmation.confirmed)}`);
    return { ok: true, message: "The panel shows the installed views as they are now." };
  }
  if (confirmation.state === "not-applied") {
    return { ok: false, message: `The change wasn't applied: the database still holds the previous views.\n${list(confirmation.missing)}` };
  }
  return {
    ok: false,
    message:
      `The change was only partly applied.\nConfirmed:\n${list(confirmation.confirmed.length ? confirmation.confirmed : ["nothing"])}\nNot applied:\n${list(confirmation.missing)}\n` +
      `The panel now shows the views as they actually are. ${REVIEW_AGAIN}`,
  };
}

/**
 * `acaraje views sync`: reads the installed views again after SQL changed outside the panel's SQL
 * manager, records them for the panel and reports what changed. Writes nothing to the database.
 */
export function runViewsSync(
  dialect: SchemaMetadata.Dialect,
  { prompts = clackPrompts, runners = {} }: { prompts?: Prompts; runners?: Runners & { now?: () => Date } } = {},
): ViewsOutcome {
  const result = syncViews(dialect, runners);
  if (!result.ok) {
    const kept =
      result.kept.status === "verified"
        ? `The panel keeps showing the views as verified at ${result.kept.verifiedAt}.`
        : "The panel shows the views as unavailable until they can be read.";
    return { ok: false, message: `The installed views couldn't be read: ${result.error}\n${kept}` };
  }
  const { changes } = result;
  const sections = (
    [
      ["Added", changes.added],
      ["Changed", changes.changed],
      ["Removed", changes.removed],
    ] as const
  )
    .filter(([, names]) => names.length > 0)
    .map(([title, names]) => `${title}:\n${list([...names])}`);
  const total = result.views.length;
  if (!result.previous) {
    prompts.info(`No verified views were recorded before: the panel now shows the ${total} installed view${total === 1 ? "" : "s"}.`);
  } else if (sections.length === 0) {
    prompts.info(`No view changed since ${result.previous.verifiedAt}.`);
  } else {
    prompts.note(sections.join("\n"), `Since ${result.previous.verifiedAt}`);
  }
  return { ok: true, message: `The panel shows the ${total} installed view${total === 1 ? "" : "s"} as they are now. Pages removed from the panel stay removed.` };
}

export const ViewsSyncCommand = async () => {
  p.intro("Acaraje views: sync");
  const loaded = loadUpdateConfig();
  if (!loaded.ok) {
    p.cancel(loaded.message);
    process.exit(1);
  }
  const outcome = runViewsSync(panelDialect(loaded.config));
  if (!outcome.ok) {
    p.cancel(outcome.message);
    process.exit(1);
  }
  p.outro(outcome.message);
};

const ViewsCommand = async (action: ViewsAction, id: string, options: ViewsOptions = {}) => {
  p.intro(`Acaraje views: ${action} ${id}`);
  const loaded = loadUpdateConfig();
  if (!loaded.ok) {
    p.cancel(loaded.message);
    process.exit(1);
  }
  const outcome = await runViews(action, id, options, { config: loaded.config });
  if (!outcome.ok) {
    p.cancel(outcome.message);
    process.exit(1);
  }
  p.outro(outcome.message);
};

export default ViewsCommand;
