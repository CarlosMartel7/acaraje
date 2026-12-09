import * as p from "@clack/prompts";
import fs from "fs";
import path from "path";
import { UpdateConfig, loadUpdateConfig } from "../update/config";
import { UpdatePlan, buildUpdatePlan } from "../update/plan";
import { importLedgerCollision } from "../shared/import-ledger";
import { DRY_RUN_COMMAND, DRY_RUN_FILE, OLD_DRY_RUN_FILE, affectedRouteLines, buildImpactReport } from "../update/report";
import {
  applyOperations,
  cleanupStaging,
  hasOperations,
  newStagingDir,
  planOperations,
  stageGeneratedState,
  syncStagedMetadata,
  verifyStaging,
} from "../update/apply";
import { assessMigration, coordinateMigration, generatePrismaClient, migrationSummary } from "../update/migration";
import {
  CONFLICT_DIR,
  ConflictOutput,
  conflictFolderExists,
  ensureConflictFolderExcluded,
  findConflictOutputs,
  writeConflictOutputs,
} from "../update/conflicts";

// acaraje-design.json is the update contract: without it there is no way to know which routes the
// developer protected, so the update stops before reading anything else.
function loadConfigOrExit(): UpdateConfig {
  const result = loadUpdateConfig();
  if (result.ok) return result.config;
  p.cancel(result.message);
  process.exit(1);
}

function planOrExit(config: UpdateConfig): UpdatePlan {
  const result = buildUpdatePlan(config);
  if (!result.ok) {
    p.cancel(result.message);
    process.exit(1);
  }
  const collision = importLedgerCollision(result.plan.currentSchema.models, config.orm);
  if (collision) p.log.warn(`Data Import will be off in the panel. ${collision}.`);
  return result.plan;
}

// Every question defaults to "no": nothing happens unless the developer explicitly agrees.
async function ask(message: string): Promise<boolean> {
  const answer = await p.confirm({ message, initialValue: false });
  return !p.isCancel(answer) && answer === true;
}

// `--dry-run`: compute the complete impact and write it to dry-run.txt for the developer to
// review. Nothing else changes — no generated file, and not the database.
function dryRun(config: UpdateConfig): void {
  const plan = planOrExit(config);
  const migration = assessMigration(config, plan.changeSet.changes.length > 0);
  const report = buildImpactReport(config, plan, migrationSummary(migration));
  fs.writeFileSync(path.join(process.cwd(), DRY_RUN_FILE), report.full);

  p.note(report.summary, "Dry run");
  p.outro(`Full report written to ${DRY_RUN_FILE}. No files or database changes were made.`);
}

export type UpdateSchemaOptions = { dryRun?: boolean };

// Moves dry-run.txt aside after a successful update, replacing the previous archive, so the next
// update recommends a fresh dry run.
function archiveDryRun(baseDir: string = process.cwd()): boolean {
  const report = path.join(baseDir, DRY_RUN_FILE);
  if (!fs.existsSync(report)) return false;
  fs.renameSync(report, path.join(baseDir, OLD_DRY_RUN_FILE));
  return true;
}

// Offers an updated copy of each protected route that conflicts with the schema, then confirms
// before replacing conflict folders left by an earlier run. Declining that only skips those
// folders; it never stops the update.
async function chooseConflictOutputs(outputs: ConflictOutput[]): Promise<ConflictOutput[]> {
  const chosen: ConflictOutput[] = [];
  for (const output of outputs) {
    if (await ask(`Protected route "${output.route}" conflicts with the new schema.\nGenerate an updated copy in "${CONFLICT_DIR}"?`)) {
      chosen.push(output);
    }
  }
  const existing = chosen.filter((output) => conflictFolderExists(output));
  if (!existing.length) return chosen;
  const overwrite = await ask(
    `The following conflict folders will be overwritten:\n${existing.map((output) => `- ${output.folder}`).join("\n")}\nContinue?`,
  );
  if (overwrite) return chosen;
  p.log.info(`Kept ${existing.map((output) => output.folder).join(", ")} as they were.`);
  return chosen.filter((output) => !existing.includes(output));
}

async function update(config: UpdateConfig): Promise<void> {
  const plan = planOrExit(config);
  const migration = assessMigration(config, plan.changeSet.changes.length > 0);
  const report = buildImpactReport(config, plan, migrationSummary(migration));

  if (report.hasErrors) {
    p.note(report.summary, "Update");
    const issues = [
      ...plan.routes.blockingIssues,
      ...plan.changeSet.changes.filter((change) => change.severity === "error").map((change) => change.message),
    ];
    p.cancel(`The update is blocked:\n${issues.map((issue) => `  - ${issue}`).join("\n")}\nRun \`${DRY_RUN_COMMAND}\` for the full report.`);
    process.exit(1);
  }

  // Generate and verify everything in a staging folder first: a failure here leaves the panel as
  // it was. The staging folder is always removed before the command ends.
  const staging = stageGeneratedState(config, plan, newStagingDir());
  const stop = (message: string): never => {
    cleanupStaging(staging);
    p.cancel(message);
    process.exit(1);
  };
  const finish = (message: string) => {
    cleanupStaging(staging);
    p.outro(message);
  };

  // The schema metadata is published only from a catalog read and the schema of this same run.
  const synchronize = (after: string) => {
    const sync = syncStagedMetadata(config, plan, staging);
    if (!sync.ok) return stop(`${sync.message} ${after}`);
    if (sync.warning) p.log.warn(`${sync.warning}\nModels and Relations will show the schema's declarations as unverified, and Functions & Procedures stay unavailable.`);
  };
  synchronize("The panel was not changed. Make the database reachable, then run update-schema again.");

  const stagingProblems = verifyStaging(staging, plan);
  if (stagingProblems.length) stop(`The update could not be generated (${stagingProblems.join("; ")}). The panel was not changed.`);

  let operations = planOperations(staging, plan);
  if (!hasOperations(operations)) return finish("The panel already matches the schema. Nothing changed.");

  p.note([report.summary, ...affectedRouteLines(plan)].join("\n"), "Update");

  if (!fs.existsSync(path.join(process.cwd(), DRY_RUN_FILE))) {
    const proceed = await ask(`No ${DRY_RUN_FILE} was found. We recommend running \`${DRY_RUN_COMMAND}\` first.\nProceed without a dry run?`);
    if (!proceed) return finish(`Update canceled. Nothing changed. Run \`${DRY_RUN_COMMAND}\` to review the impact.`);
  }

  // The database must match the schema before the generated state moves forward.
  const outcome = await coordinateMigration(config, migration, ask);
  if (!outcome.ok) return stop(outcome.message);
  if (outcome.message) p.log.info(outcome.message);

  // The migration changed the database, so its catalog is read again.
  if (migration.required) {
    synchronize(
      (outcome.ran ? "The migration you approved already ran; " : "") +
        "the panel was not changed. Make the database reachable, then run update-schema again.",
    );
    operations = planOperations(staging, plan);
  }

  // Asked before anything is applied; the copies are only written once the update succeeded.
  const conflicts = await chooseConflictOutputs(findConflictOutputs(plan, staging, config.api));

  const applied = applyOperations(staging, operations, plan);
  if (!applied.ok) return stop(applied.message);

  // The backup is kept until the Prisma client matches the new schema: if generation fails, the
  // panel goes back to how it was, so a retry redoes the whole update instead of finding the saved
  // schema already updated. The database is the one thing that can't be undone, so an approved
  // migration that already ran is said explicitly.
  if (config.orm === "prisma") {
    try {
      generatePrismaClient(config);
    } catch (error) {
      const { rolledBack, note } = applied.rollback();
      const migrationNote = outcome.ran
        ? " The database migration you approved already ran, so the database matches the new schema; the next update won't run it again."
        : "";
      // Report what the undo actually achieved: if it failed, the panel is half-updated and the
      // backup is the way back.
      const panelNote = rolledBack
        ? `The panel files were restored (${note}).`
        : `The panel files could not be fully restored: ${note}. Copy those files back before running update-schema again.`;
      stop(
        `Generating the Prisma client failed (${(error as Error).message}). ${panelNote}${migrationNote}` +
          (rolledBack ? " Fix the problem, then run update-schema again." : ""),
      );
    }
  }
  applied.commit();
  cleanupStaging(staging);

  if (conflicts.length) {
    const written = writeConflictOutputs(conflicts);
    p.log.info(`Updated copies of protected routes written to ${conflicts.map((output) => output.folder).join(", ")} (${written.length} files). The protected originals were not touched.`);
    const exclusion = ensureConflictFolderExcluded();
    if (exclusion === "added") p.log.info(`Added ${CONFLICT_DIR} to tsconfig.json's "exclude", so the copies stay out of the panel's build.`);
    if (exclusion === "unreadable") p.log.warn(`Add "${CONFLICT_DIR}" to tsconfig.json's "exclude" yourself, so the copies stay out of the panel's build.`);
  }

  const archived = archiveDryRun();
  p.log.success(
    `Wrote ${operations.writes.length} file${operations.writes.length === 1 ? "" : "s"} and removed ${operations.removes.length}.` +
      (archived ? ` ${DRY_RUN_FILE} was archived as ${OLD_DRY_RUN_FILE}.` : ""),
  );
  p.outro("Schema updated.");
}

const C = async (opts: UpdateSchemaOptions = {}) => {
  p.intro(opts.dryRun ? "Update Acaraje Schema (dry run)" : "Update Acaraje Schema");

  const config = loadConfigOrExit();
  if (opts.dryRun) return dryRun(config);
  return update(config);
};

export default C;
