import { generateGraphConfig, GRAPH_CONFIG_FILE } from "../graph/generate";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { createFolderStructure } from "../steps/generate-folders";
import { isBetterAuth } from "../shared/design-config";
import { writeUserFields } from "../auth/user-fields";
import { generateCRUD } from "../steps/generate-crud";
import { generateTriggers } from "../steps/generate-triggers";
import { PARSED_TRIGGERS_FILE } from "../triggers/parsed-triggers";
import { generateSeeder } from "../steps/generate-seeder";
import { generateSchemaMetadata } from "../steps/generate-metadata";
import { CATALOG_SCRIPT, inspectCatalog } from "../metadata/inspect";
import { metadataFiles, readMetadataSet } from "../metadata/metadata-files";
import { MetadataSet } from "../metadata/snapshot";
import { SyncResult, synchronizeMetadata } from "../metadata/sync";
import { NodeRunner } from "../shared/project-script";
import writeCrudRouter from "../../templates/trpc/routers/crud/index";
import { UpdateConfig } from "./config";
import { readGeneratedSchema } from "./generated-state";
import { UpdatePlan, panelDialect } from "./plan";
import { diffSchemas } from "./schema-diff";

// Generated output is never written straight into the panel. It is generated into a staging
// folder, verified there, and only then applied: just the files that differ, never a protected
// one, with a backup of everything replaced or removed so a failure mid-way is rolled back.
export const STAGING_DIR = ".acaraje-update-staging";

const toPosix = (relativePath: string) => relativePath.split(path.sep).join("/");
const fromPosix = (relativePath: string) => relativePath.split("/").join(path.sep);

export type Staging = {
  dir: string;
  // Staged file contents by project-relative path ("/"-separated).
  files: Map<string, string>;
  // Staged folders (the generator creates some empty ones), by project-relative path.
  folders: string[];
};

export type ApplyOperations = {
  // Files that are new or whose content differs from the panel's, never a protected one.
  writes: string[];
  // Generated files of removed, unprotected routes that exist on disk.
  removes: string[];
  // Folders the generator creates that the panel doesn't have yet.
  createFolders: string[];
  // Folders of removed routes, deleted only if they end up empty.
  removableFolders: string[];
  // Protected files, which must be byte-for-byte identical after the update.
  protectedFiles: string[];
};

function walk(root: string): { files: string[]; folders: string[] } {
  const files: string[] = [];
  const folders: string[] = [];
  const visit = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(current, entry.name);
      const relative = toPosix(path.relative(root, full));
      if (entry.isDirectory()) {
        folders.push(relative);
        visit(full);
      } else {
        files.push(relative);
      }
    }
  };
  visit(root);
  return { files, folders };
}

export function newStagingDir(baseDir: string = process.cwd()): string {
  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`;
  return path.join(baseDir, STAGING_DIR, runId);
}

// Runs the schema-dependent generators against the staging folder. The tRPC crud router is then
// rewritten for the models it must keep dispatching to, which includes removed models whose
// protected handler stays in the panel. The trigger library is staged too, since the generated
// Audit Logs code reads the trigger catalog through it, so a panel generated before it existed
// still builds; the panel's lib/parsed-triggers.ts, its last verified catalog, is kept.
export function stageGeneratedState(config: UpdateConfig, plan: UpdatePlan, stagingDir: string, baseDir: string = process.cwd()): Staging {
  const schema = plan.currentSchema;
  fs.mkdirSync(stagingDir, { recursive: true });
  createFolderStructure(config.panelName, schema, config.api, stagingDir);
  if (isBetterAuth(config.design)) writeUserFields(stagingDir, plan.parsedSchema, config.design.AUTH.config);
  generateCRUD(schema, config.orm, config.api, stagingDir, config.design.FIELDS.config.mappings, config.protectedRoutes);
  generateSeeder(schema, config.api, stagingDir, undefined, isBetterAuth(config.design));
  generateSchemaMetadata(schema, config.orm, stagingDir);
  generateTriggers(config.panelName, panelDialect(config, plan.parsedSchema), config.orm, stagingDir);
  if (plan.graphs.length || fs.existsSync(path.join(baseDir, GRAPH_CONFIG_FILE))) {
    generateGraphConfig(plan.graphs, stagingDir);
  }
  if (fs.existsSync(path.join(baseDir, PARSED_TRIGGERS_FILE))) fs.rmSync(path.join(stagingDir, PARSED_TRIGGERS_FILE));
  if (config.api === "trpc") {
    fs.writeFileSync(
      path.join(stagingDir, "server", "trpc", "routers", "crud", "index.ts"),
      writeCrudRouter(plan.routes.wiredModels).toString(),
    );
  }

  const { files, folders } = walk(stagingDir);
  return {
    dir: stagingDir,
    files: new Map(files.map((file) => [file, fs.readFileSync(path.join(stagingDir, fromPosix(file)), "utf-8")])),
    folders,
  };
}

// Writes a metadata set's files into the staging folder, replacing what the generators staged.
export function stageMetadata(staging: Staging, schema: PrismaSchema.ParsedSchema, set: MetadataSet): void {
  for (const [file, content] of metadataFiles(schema, set)) {
    fs.mkdirSync(path.dirname(path.join(staging.dir, file)), { recursive: true });
    fs.writeFileSync(path.join(staging.dir, file), content);
    staging.files.set(toPosix(file), content);
  }
}

// Reads the database catalog with the staged scripts/acaraje-catalog.ts (so a panel generated before
// the script existed is inspected too) and stages the synchronized metadata set. On failure nothing
// is staged and the caller stops: the panel keeps its previous set.
export function syncStagedMetadata(
  config: UpdateConfig,
  plan: UpdatePlan,
  staging: Staging,
  { baseDir = process.cwd(), run, now }: { baseDir?: string; run?: NodeRunner; now?: Date } = {},
): SyncResult {
  const script = path.relative(baseDir, path.join(staging.dir, CATALOG_SCRIPT));
  const result = synchronizeMetadata(
    { orm: config.orm, schema: plan.currentSchema, fullSchema: plan.parsedSchema },
    { inspect: (dialect) => inspectCatalog(dialect, { baseDir, script, run }), previous: readMetadataSet(baseDir), now },
  );
  if (result.ok) stageMetadata(staging, plan.currentSchema, result.set);
  return result;
}

// Checks the staged output before anything reaches the panel: every route the plan writes was
// generated, the staged lib/parsed-schema.ts describes exactly the accepted schema, and the
// metadata set is complete.
export function verifyStaging(staging: Staging, plan: UpdatePlan): string[] {
  const problems: string[] = [];
  for (const file of plan.routes.files) {
    if (file.action !== "write") continue;
    const content = staging.files.get(file.path);
    if (!content?.trim()) problems.push(`${file.path} was not generated`);
  }
  const staged = readGeneratedSchema(staging.dir);
  if (!staged.ok) {
    problems.push(staged.message);
  } else if (diffSchemas(staged.schema, plan.currentSchema).changes.length) {
    problems.push("the staged lib/parsed-schema.ts does not match the current schema");
  }
  const metadata = readMetadataSet(staging.dir);
  if (!metadata.schemaMetadata || !metadata.routines || !metadata.views) problems.push("the staged schema metadata is incomplete");
  return problems;
}

function readIfExists(file: string): string | undefined {
  try {
    return fs.readFileSync(file, "utf-8");
  } catch {
    return undefined;
  }
}

export function planOperations(staging: Staging, plan: UpdatePlan, baseDir: string = process.cwd()): ApplyOperations {
  const protectedFiles = plan.routes.files.filter((file) => file.protected).map((file) => file.path);
  const untouchable = new Set(protectedFiles);
  const writes = [...staging.files.keys()]
    .filter((file) => !untouchable.has(file))
    .filter((file) => readIfExists(path.join(baseDir, fromPosix(file))) !== staging.files.get(file));
  const removes = plan.routes.files
    .filter((file) => file.action === "remove" && fs.existsSync(path.join(baseDir, fromPosix(file.path))))
    .map((file) => file.path);
  const createFolders = staging.folders.filter((folder) => !fs.existsSync(path.join(baseDir, fromPosix(folder))));
  return { writes, removes, createFolders, removableFolders: plan.routes.removableFolders, protectedFiles };
}

export function hasOperations(operations: ApplyOperations, baseDir: string = process.cwd()): boolean {
  if (operations.writes.length + operations.removes.length + operations.createFolders.length > 0) return true;
  // A removed route's folder left empty (e.g. by an earlier, interrupted update) still needs removing.
  return operations.removableFolders.some((folder) => {
    const dir = path.join(baseDir, fromPosix(folder));
    return fs.existsSync(dir) && fs.readdirSync(dir).length === 0;
  });
}

const hash = (content: string | undefined) => (content === undefined ? "missing" : crypto.createHash("sha256").update(content).digest("hex"));

export type Rollback = { rolledBack: boolean; note: string };

// An applied update whose backup is still kept: `commit` discards the backup once everything that
// depends on the new files (Prisma client generation) has succeeded; `rollback` restores the panel.
export type AppliedUpdate = { ok: true; commit: () => void; rollback: () => Rollback };

export type ApplyResult = AppliedUpdate | { ok: false; message: string; rolledBack: boolean };

// Applies the operations with a backup of every file it replaces or removes. If anything fails,
// or the result doesn't verify, every change is undone and the failure is reported — an update is
// never reported as successful when the panel doesn't match what was staged. On success the backup
// is kept until the caller commits or rolls back.
export function applyOperations(staging: Staging, operations: ApplyOperations, plan: UpdatePlan, baseDir: string = process.cwd()): ApplyResult {
  const backupDir = path.join(staging.dir, "..", `${path.basename(staging.dir)}-backup`);
  const protectedBefore = new Map(operations.protectedFiles.map((file) => [file, hash(readIfExists(path.join(baseDir, fromPosix(file))))]));
  const backedUp: string[] = [];
  const created: string[] = [];
  const createdFolders: string[] = [];
  const removedFolders: string[] = [];

  const absolute = (file: string) => path.join(baseDir, fromPosix(file));
  const backup = (file: string) => {
    const source = absolute(file);
    if (!fs.existsSync(source)) return false;
    const target = path.join(backupDir, fromPosix(file));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
    backedUp.push(file);
    return true;
  };

  const undo = () => {
    for (const file of created) fs.rmSync(absolute(file), { force: true });
    for (const file of backedUp) {
      fs.mkdirSync(path.dirname(absolute(file)), { recursive: true });
      fs.copyFileSync(path.join(backupDir, fromPosix(file)), absolute(file));
    }
    for (const folder of removedFolders) fs.mkdirSync(absolute(folder), { recursive: true });
    for (const folder of [...createdFolders].reverse()) {
      try {
        fs.rmdirSync(absolute(folder));
      } catch {
        // Not empty (a restored file lives there) or already gone.
      }
    }
  };

  // Returns how the undo went, as the tail of the failure message. If it fails too, the backup is
  // kept so the developer can restore the files by hand.
  const rollback = (): Rollback => {
    try {
      undo();
      fs.rmSync(backupDir, { recursive: true, force: true });
      return { rolledBack: true, note: "every change was undone" };
    } catch (error) {
      return {
        rolledBack: false,
        note: `undoing it also failed (${(error as Error).message}); the replaced and removed files are backed up in ${path.relative(baseDir, backupDir)}`,
      };
    }
  };

  try {
    for (const folder of operations.createFolders) {
      fs.mkdirSync(absolute(folder), { recursive: true });
      createdFolders.push(folder);
    }
    for (const file of operations.writes) {
      if (!backup(file)) created.push(file);
      fs.mkdirSync(path.dirname(absolute(file)), { recursive: true });
      fs.writeFileSync(absolute(file), staging.files.get(file)!);
    }
    for (const file of operations.removes) {
      backup(file);
      fs.rmSync(absolute(file));
    }
    for (const folder of operations.removableFolders) {
      const dir = absolute(folder);
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir);
        removedFolders.push(folder);
      }
    }
  } catch (error) {
    const { rolledBack, note } = rollback();
    return { ok: false, rolledBack, message: `Applying the update failed (${(error as Error).message}); ${note}.` };
  }

  const problems = verifyApplied(staging, operations, plan, protectedBefore, baseDir);
  if (problems.length) {
    const { rolledBack, note } = rollback();
    return { ok: false, rolledBack, message: `The updated panel did not verify (${problems.join("; ")}); ${note}.` };
  }

  return {
    ok: true,
    commit: () => fs.rmSync(backupDir, { recursive: true, force: true }),
    rollback,
  };
}

function verifyApplied(
  staging: Staging,
  operations: ApplyOperations,
  plan: UpdatePlan,
  protectedBefore: Map<string, string>,
  baseDir: string,
): string[] {
  const problems: string[] = [];
  for (const file of operations.writes) {
    if (readIfExists(path.join(baseDir, fromPosix(file))) !== staging.files.get(file)) problems.push(`${file} does not match the staged output`);
  }
  for (const file of operations.removes) {
    if (fs.existsSync(path.join(baseDir, fromPosix(file)))) problems.push(`${file} was not removed`);
  }
  for (const [file, before] of protectedBefore) {
    if (hash(readIfExists(path.join(baseDir, fromPosix(file)))) !== before) problems.push(`protected ${file} changed`);
  }
  const applied = readGeneratedSchema(baseDir);
  if (!applied.ok || diffSchemas(applied.schema, plan.currentSchema).changes.length) {
    problems.push("lib/parsed-schema.ts does not describe the accepted schema");
  }
  return problems;
}

// Removes this run's staging folder, and the parent folder once no other run uses it.
export function cleanupStaging(staging: Staging): void {
  fs.rmSync(staging.dir, { recursive: true, force: true });
  const parent = path.dirname(staging.dir);
  try {
    if (fs.readdirSync(parent).length === 0) fs.rmdirSync(parent);
  } catch {
    // Already gone.
  }
}
