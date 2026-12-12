import * as p from "@clack/prompts";

import { UpdateConfig, loadUpdateConfig } from "../update/config";
import { Runners, applyProposal, checkSavedProposal, confirmProposal, isTransactional, recordPrismaMigration } from "../triggers/apply";
import { PreparedMigration, describeProposal, findPreparedMigration, readProposal, writeMigration } from "../triggers/proposal-file";
import { syncTriggers } from "../triggers/sync";
import { parseCurrentSchema } from "../update/plan";
import { resolveDbProvider } from "../shared/schema-prompts";

// `acaraje triggers prepare <id>` and `acaraje triggers apply <id>`: the CLI half of a trigger change
// reviewed in the panel. Preparing writes the migration file and changes no database; applying is a
// separate decision, asked with the exact target, and only after a fresh check that the database
// still holds what the change was reviewed against. Afterwards the catalog is read again, so the
// panel shows what is actually installed, and the outcome is reported as the catalog confirms it.
// `acaraje triggers sync` reads the catalog again after changes made outside the panel.

export type TriggersAction = "prepare" | "apply";
export type TriggersOptions = { prepareOnly?: boolean };

export type Prompts = {
  ask: (message: string) => Promise<boolean>;
  note: (message: string, title: string) => void;
  info: (message: string) => void;
  warn: (message: string) => void;
  success: (message: string) => void;
};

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

export type TriggersOutcome = { ok: boolean; message: string };

const REVIEW_AGAIN = "Review the change again in the panel and save a new proposal.";

function summary(proposal: Triggers.Proposal, prepared: PreparedMigration | undefined): string {
  const lines = [
    describeProposal(proposal),
    `Database: ${proposal.target.dialect} · ${proposal.target.database}`,
    `Statements: ${proposal.statements.length}${isTransactional(proposal.target.dialect) ? ", in one transaction" : ", each committed on its own (MySQL)"}`,
  ];
  if (proposal.kind === "audit") lines.push(...proposal.effect.map((line) => `- ${line}`));
  lines.push(...proposal.notes.map((note) => `- ${note}`));
  if (prepared) lines.push(`Migration file: ${prepared.file}`);
  return lines.join("\n");
}

/** The whole flow, with its prompts and project access injectable for tests. */
export async function runTriggers(
  action: TriggersAction,
  id: string,
  options: TriggersOptions,
  { config, prompts = clackPrompts, runners = {} }: { config: UpdateConfig; prompts?: Prompts; runners?: Runners & { now?: () => Date } },
): Promise<TriggersOutcome> {
  const baseDir = runners.baseDir ?? process.cwd();
  const read = readProposal(id, baseDir);
  if (!read.ok) return { ok: false, message: read.error };
  const { proposal } = read;

  let prepared = findPreparedMigration(config, id, baseDir);
  if (action === "apply" && !prepared) {
    return { ok: false, message: `Proposal ${id} hasn't been prepared yet. Run \`npx acaraje triggers prepare ${id}\` first.` };
  }

  const check = checkSavedProposal(proposal, runners);
  if (!check.ok) {
    const problems = check.problems.map((problem) => `  - ${problem}`).join("\n");
    return { ok: false, message: `This change can't be ${action === "prepare" ? "prepared" : "applied"}:\n${problems}${check.reviewAgain ? `\n${REVIEW_AGAIN}` : ""}` };
  }

  if (action === "prepare") {
    const written = writeMigration(config, proposal, { baseDir, now: runners.now?.() });
    prepared = written;
    prompts.note(summary(proposal, prepared), "Trigger change");
    prompts.info(
      (written.created ? `Wrote ${written.file}.` : `${written.file} was already prepared for this proposal.`) +
        (written.prismaMigration
          ? " It is a Prisma migration, so every database that runs the project's migrations gets it."
          : " Add it to how you migrate your other databases."),
    );
    if (options.prepareOnly) {
      return { ok: true, message: `Prepared. Nothing was applied to the database. Apply it with \`npx acaraje triggers apply ${id}\`.` };
    }
  } else {
    prompts.note(summary(proposal, prepared), "Trigger change");
  }

  const target = `${check.target.dialect} · ${check.target.database}`;
  if (!(await prompts.ask(`Apply this change to ${target} now?`))) {
    return { ok: true, message: `Not applied: the database wasn't changed. Apply it later with \`npx acaraje triggers apply ${id}\`.` };
  }

  // Checked again right before applying: the database may have changed while the question was open.
  const recheck = checkSavedProposal(proposal, runners);
  if (!recheck.ok) {
    return { ok: false, message: `The database changed before the change was applied, so nothing was run:\n${recheck.problems.map((problem) => `  - ${problem}`).join("\n")}${recheck.reviewAgain ? `\n${REVIEW_AGAIN}` : ""}` };
  }

  const applied = applyProposal(config, proposal, prepared!, runners);
  if (!applied.ok) prompts.warn(`Applying failed: ${applied.error}`);

  const confirmed = confirmProposal(proposal, runners);
  if (!confirmed.ok) {
    return {
      ok: false,
      message:
        `${applied.ok ? "The statements ran" : "Applying failed"}, but the installed triggers couldn't be read to confirm the outcome: ${confirmed.error}\n` +
        "Make the database reachable and run `npx acaraje triggers sync` before trying again.",
    };
  }

  const { confirmation } = confirmed;
  const details = (lines: string[]) => lines.map((line) => `  - ${line}`).join("\n");
  if (confirmation.state === "applied") {
    if (prepared!.prismaMigration) {
      const recorded = recordPrismaMigration(config, prepared!.prismaMigration, runners);
      if (!recorded.ok) {
        prompts.warn(
          `The change is applied, but Prisma Migrate couldn't record it (${recorded.error}). Run \`npx prisma migrate resolve --applied ${prepared!.prismaMigration}\` so it doesn't run again on this database.`,
        );
      }
    }
    prompts.success(`Applied and verified:\n${details(confirmation.confirmed)}`);
    return { ok: true, message: "The panel shows the installed triggers as they are now." };
  }
  if (confirmation.state === "not-applied") {
    return { ok: false, message: `The change wasn't applied: the database still holds the previous triggers.\n${details(confirmation.missing)}` };
  }
  return {
    ok: false,
    message:
      `The change was only partly applied.\nConfirmed:\n${details(confirmation.confirmed.length ? confirmation.confirmed : ["nothing"])}\nNot applied:\n${details(confirmation.missing)}\n` +
      `The panel now shows the triggers as they actually are. ${REVIEW_AGAIN}`,
  };
}

/** The panel's database dialect: Prisma's datasource provider, or the design's SQL provider. */
export function projectDialect(config: UpdateConfig): Triggers.Dialect {
  const database = config.design.DATABASE.config;
  if (database.orm === "pure-sql") return database.provider;
  return resolveDbProvider("prisma", undefined, parseCurrentSchema(config));
}

/**
 * \`acaraje triggers sync\`: reads the installed triggers again after SQL changed outside the
 * panel, records them for the panel and reports what changed. Writes nothing to the database.
 */
export function runSync(dialect: Triggers.Dialect, { prompts = clackPrompts, runners = {} }: { prompts?: Prompts; runners?: Runners & { now?: () => Date } } = {}): TriggersOutcome {
  const result = syncTriggers(dialect, runners);
  if (!result.ok) {
    const kept =
      result.kept.status === "verified"
        ? `The panel keeps showing the triggers as verified at ${result.kept.inspectedAt}.`
        : "The panel shows the triggers as unavailable until they can be read.";
    return { ok: false, message: `The installed triggers couldn't be read: ${result.error}\n${kept}` };
  }
  const { changes } = result;
  const sections = (
    [
      ["Added", changes.added],
      ["Changed", changes.changed],
      ["Removed", changes.removed],
      ["Shown only in part by the catalog", changes.incomplete],
    ] as const
  )
    .filter(([, names]) => names.length > 0)
    .map(([title, names]) => `${title}:\n${names.map((name) => `  - ${name}`).join("\n")}`);
  const total = result.catalog.triggers.length;
  if (!result.previous) {
    prompts.info(`No verified trigger state was recorded before: the panel now shows the ${total} installed trigger${total === 1 ? "" : "s"}.`);
  } else if (changes.added.length + changes.changed.length + changes.removed.length === 0) {
    prompts.info(`No trigger changed since ${result.previous.inspectedAt}.`);
  }
  if (sections.length > 0 && result.previous) prompts.note(sections.join("\n"), `Since ${result.previous.inspectedAt}`);
  else if (changes.incomplete.length > 0) prompts.note(sections[sections.length - 1], "Catalog");
  return { ok: true, message: `The panel shows the ${total} installed trigger${total === 1 ? "" : "s"} as they are now.` };
}

export const TriggersSyncCommand = async () => {
  p.intro("Acaraje triggers: sync");
  const loaded = loadUpdateConfig();
  if (!loaded.ok) {
    p.cancel(loaded.message);
    process.exit(1);
  }
  const outcome = runSync(projectDialect(loaded.config));
  if (!outcome.ok) {
    p.cancel(outcome.message);
    process.exit(1);
  }
  p.outro(outcome.message);
};

const TriggersCommand = async (action: TriggersAction, id: string, options: TriggersOptions = {}) => {
  p.intro(`Acaraje triggers: ${action} ${id}`);
  const loaded = loadUpdateConfig();
  if (!loaded.ok) {
    p.cancel(loaded.message);
    process.exit(1);
  }
  const outcome = await runTriggers(action, id, options, { config: loaded.config });
  if (!outcome.ok) {
    p.cancel(outcome.message);
    process.exit(1);
  }
  p.outro(outcome.message);
};

export default TriggersCommand;
