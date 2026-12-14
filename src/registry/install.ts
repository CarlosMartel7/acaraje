import fs from "fs";
import path from "path";
import { CatalogEntry, REGISTRY_DIR, resolveEntries } from "./contract";

// Installs catalog entries into a project as editable source. Installed files belong to the
// project: an identical file is reused, a different one is never replaced (it is reported as a
// conflict), and the project's package.json only gains missing dependencies.

export type FileOutcome = "created" | "reused" | "conflict" | "failed";
export type DependencyOutcome = "added" | "present" | "incompatible";

export interface FileResult {
  /** Project-relative path, with forward slashes. */
  path: string;
  entryId: string;
  outcome: FileOutcome;
  /** Why the write failed. */
  error?: string;
}

export interface DependencyResult {
  name: string;
  /** The range the catalog was built against. */
  wanted: string;
  /** The range the project declares, when it declares one. */
  declared?: string;
  outcome: DependencyOutcome;
}

export type InstallResult =
  | {
      ok: true;
      entries: CatalogEntry[];
      files: FileResult[];
      dependencies: DependencyResult[];
      /** Set when package.json could not be updated with the missing dependencies. */
      dependencyError?: string;
    }
  | { ok: false; reason: string };

export interface InstallOptions {
  /** Install root, relative to the project. Defaults to components/acaraje. */
  root?: string;
}

const toPosix = (file: string) => file.split(path.sep).join("/");

/** The first version a range admits, as [major, minor], or undefined for ranges such as "latest". */
function lowestVersion(range: string): [number, number] | undefined {
  const match = /(\d+)(?:\.(\d+))?/.exec(range.replace(/^[\^~>=<v\s]+/, ""));
  return match ? [Number(match[1]), Number(match[2] ?? 0)] : undefined;
}

/**
 * Whether a project's declared range can satisfy the range a component was built against: both
 * start in the same major version (the same minor below 1.0, where minors may break). Ranges that
 * name no version (tags, git or file references) can't be checked and count as incompatible.
 */
export function compatibleRange(declared: string, wanted: string): boolean {
  if (declared === wanted) return true;
  const a = lowestVersion(declared);
  const b = lowestVersion(wanted);
  if (!a || !b) return false;
  return a[0] === b[0] && (a[0] !== 0 || a[1] === b[1]);
}

type PackageJson = { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; [key: string]: unknown };

function readPackageJson(baseDir: string): { ok: true; pkg: PackageJson; indent: string } | { ok: false; reason: string } {
  const file = path.join(baseDir, "package.json");
  let text: string;
  try {
    text = fs.readFileSync(file, "utf-8");
  } catch {
    return { ok: false, reason: `No package.json in ${baseDir}. Run the command from the root of an Acaraje panel.` };
  }
  try {
    const pkg = JSON.parse(text) as PackageJson;
    if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("not an object");
    return { ok: true, pkg, indent: /^[ \t]+(?=")/m.exec(text)?.[0] ?? "  " };
  } catch (error) {
    return { ok: false, reason: `package.json is not valid JSON: ${(error as Error).message}` };
  }
}

/**
 * Adds `wanted` dependencies a project lacks to its package.json and reports how each one stands.
 * A declared range is never changed; one the component may not work with is reported as
 * incompatible. Nothing is written when nothing is missing.
 */
export function ensureDependencies(
  baseDir: string,
  wanted: Record<string, string>,
): { ok: true; dependencies: DependencyResult[] } | { ok: false; reason: string; dependencies: DependencyResult[] } {
  const read = readPackageJson(baseDir);
  if (!read.ok) return { ok: false, reason: read.reason, dependencies: [] };
  const { pkg, indent } = read;
  const results: DependencyResult[] = [];
  const missing: Record<string, string> = {};
  for (const [name, range] of Object.entries(wanted).sort(([a], [b]) => a.localeCompare(b))) {
    const declared = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
    if (declared === undefined) {
      missing[name] = range;
      results.push({ name, wanted: range, outcome: "added" });
    } else {
      results.push({ name, wanted: range, declared, outcome: compatibleRange(declared, range) ? "present" : "incompatible" });
    }
  }
  if (Object.keys(missing).length === 0) return { ok: true, dependencies: results };

  const dependencies = { ...(pkg.dependencies ?? {}), ...missing };
  const sorted = Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)));
  try {
    fs.writeFileSync(path.join(baseDir, "package.json"), JSON.stringify({ ...pkg, dependencies: sorted }, null, indent) + "\n");
  } catch (error) {
    const unchanged = results.map((result) => (result.outcome === "added" ? { ...result, outcome: "incompatible" as const } : result));
    return { ok: false, reason: `package.json could not be updated: ${(error as Error).message}`, dependencies: unchanged };
  }
  return { ok: true, dependencies: results };
}

/** Project files the entries import through "@/" that the project lacks. */
export function missingProjectFiles(baseDir: string, projectFiles: string[]): string[] {
  return projectFiles.filter((file) => !fs.existsSync(path.join(baseDir, file)));
}

/**
 * Writes resolved files under `root`, never replacing a file whose content differs. Returns each
 * file's outcome; a failed write does not stop the others.
 */
export function writeEntryFiles(baseDir: string, root: string, files: { path: string; content: string; entryId: string }[]): FileResult[] {
  return files.map((file) => {
    const relative = toPosix(path.join(root, file.path));
    const target = path.join(baseDir, root, file.path);
    try {
      if (fs.existsSync(target)) {
        const outcome = fs.readFileSync(target, "utf-8") === file.content ? "reused" : "conflict";
        return { path: relative, entryId: file.entryId, outcome };
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // "wx" fails instead of replacing a file created since the check above.
      fs.writeFileSync(target, file.content, { flag: "wx" });
      return { path: relative, entryId: file.entryId, outcome: "created" };
    } catch (error) {
      return { path: relative, entryId: file.entryId, outcome: "failed", error: (error as Error).message };
    }
  });
}

/**
 * Installs the requested entries and their registry dependencies into the project at `baseDir`.
 * Refuses, before writing anything, unknown IDs, a folder that is not a project and a project
 * without the panel files the entries import.
 */
export function installEntries(baseDir: string, catalog: CatalogEntry[], ids: string[], options: InstallOptions = {}): InstallResult {
  const root = options.root ?? REGISTRY_DIR;
  if (ids.length === 0) return { ok: false, reason: "Name at least one component to add." };

  const resolution = resolveEntries(catalog, ids);
  if (!resolution.ok) {
    const known = catalog.map((entry) => entry.id).join(", ");
    return { ok: false, reason: `Unknown component${resolution.unknown.length > 1 ? "s" : ""}: ${resolution.unknown.join(", ")}. Available: ${known}.` };
  }

  const pkg = readPackageJson(baseDir);
  if (!pkg.ok) return { ok: false, reason: pkg.reason };

  const missing = missingProjectFiles(baseDir, resolution.projectFiles);
  if (missing.length > 0) {
    return {
      ok: false,
      reason: `This project is missing files the components import through "@/": ${missing.join(", ")}. Components install into Acaraje panels, which include them.`,
    };
  }

  const files = writeEntryFiles(baseDir, root, resolution.files);
  const dependencies = ensureDependencies(baseDir, resolution.dependencies);
  return {
    ok: true,
    entries: resolution.entries,
    files,
    dependencies: dependencies.dependencies,
    ...(dependencies.ok ? {} : { dependencyError: dependencies.reason }),
  };
}

/** Whether the install did everything it was asked: no conflict, failure or dependency problem. */
export function installComplete(result: Extract<InstallResult, { ok: true }>): boolean {
  return (
    result.dependencyError === undefined &&
    result.files.every((file) => file.outcome === "created" || file.outcome === "reused") &&
    result.dependencies.every((dependency) => dependency.outcome !== "incompatible")
  );
}
