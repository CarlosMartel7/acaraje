import path from "path";

// The Component Registry's catalog contract. One definition per entry feeds the three consumers
// that must never drift apart:
// - `acaraje component add <id...>` copies an entry's files into the project (components/acaraje/);
// - every Whiteboard instance carries the same files as its preview components;
// - the Whiteboard exporter writes TSX against the entry's component, props, variants and samples.
//
// The catalog ships inside the npm package, so the running CLI's version selects it. Entries are
// identified by a stable ID (e.g. "pie-chart") that never changes meaning across versions.

/** Where `component add` installs entries, relative to the project root. */
export const REGISTRY_DIR = "components/acaraje";

/** Lowercase words joined by single hyphens, like "pie-chart" or "metric-card". */
export const ENTRY_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Every grid the Whiteboard lays out has this many desktop columns. */
export const GRID_COLUMNS = 8;

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** One source file of an entry. */
export interface RegistryFile {
  /**
   * The file's path under the install root, with forward slashes: "charts/line-chart.tsx". The
   * same relative layout is used in components/acaraje/ and in a Whiteboard's _components/, so
   * files reach each other through relative imports and work in both places.
   */
  path: string;
  /** Produces the file's content (a ts-poet template, like the rest of the generator). */
  write: () => { toString(): string };
}

/** The picker group a Whiteboard piece appears in. */
export type PieceFamily = "charts" | "cards" | "blocks";
export const PIECE_FAMILIES: readonly PieceFamily[] = ["charts", "cards", "blocks"];

/** A visible text prop the Whiteboard lets the developer edit, such as the title. */
export interface PieceField {
  prop: string;
  label: string;
  /** Edited in a multi-line box (descriptions); single-line otherwise. */
  multiline?: boolean;
}

/** A selectable variant: props that change how the same component encodes or composes its data. */
export interface PieceVariant {
  minSize?: PieceSize;
  /** Initial copy for this layout, used only while a field still has its default value. */
  defaults?: Record<string, string>;
  id: string;
  label: string;
  props: JsonObject;
}

/** A desktop footprint on the Whiteboard grid, in columns (of GRID_COLUMNS) and rows. */
export interface PieceSize {
  columns: number;
  rows: number;
}

/**
 * How an entry is placed on the Whiteboard and exported. The component receives, in order of
 * precedence, the edited `fields`, the selected variant's props, then the `samples`.
 */
export interface WhiteboardPiece {
  family: PieceFamily;
  /** The exported React component, e.g. "PieChartCard". */
  component: string;
  /** The entry file that exports it. */
  file: string;
  /** Editable text props with their English starter values, e.g. { prop: "title" } → "Students by Subject". */
  fields: PieceField[];
  defaults: Record<string, string>;
  /** The first variant is the default. */
  variants: PieceVariant[];
  /** Generic sample data, keyed by prop. The exporter embeds only what a placed piece uses. */
  samples: JsonObject;
  size: PieceSize;
  minSize: PieceSize;
}

/**
 * Who owns an entry's installed files. "project": once copied, the files are the project's
 * source; Acaraje never overwrites or updates them, and a later install only reuses identical
 * files or reports a conflict.
 */
export type EntryOwnership = "project";

/** Where an entry's implementation comes from. v1 entries are original Acaraje components. */
export interface EntryProvenance {
  origin: "original";
  /** The license the installed files are distributed under (the Acaraje package's). */
  license: string;
  /** Visual references consulted for layout ideas; none of their code or assets is copied. */
  references: string[];
}

export interface EntryCompatibility {
  /**
   * Files the entry imports from the project through the "@/" alias (e.g. "lib/utils.ts").
   * Every Acaraje panel has them; `component add` refuses to install into a project without them.
   */
  projectFiles: string[];
}

export interface CatalogEntry {
  id: string;
  title: string;
  description: string;
  files: RegistryFile[];
  /** IDs of other entries whose files this entry imports (installed along with it). */
  registryDependencies: string[];
  /** npm packages the files import beyond a generated panel's own, with the range they were built against. */
  dependencies: Record<string, string>;
  compatibility: EntryCompatibility;
  ownership: EntryOwnership;
  /** A short usage example, shown by the CLI and kept in sync with the entry's props. */
  example: string;
  provenance: EntryProvenance;
  /** Present when the entry can be placed on a Whiteboard; absent for shared foundations. */
  piece?: WhiteboardPiece;
}

const SOURCE_EXTENSIONS = [".ts", ".tsx"];
const PROJECT_ALIAS = "@/";

function isSafeRelativePath(file: string): boolean {
  if (file === "" || file.includes("\\") || file.startsWith("/")) return false;
  const segments = file.split("/");
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/** The module specifiers a source file imports or re-exports. */
export function importSpecifiers(source: string): string[] {
  const specifiers = new Set<string>();
  const patterns = [
    /\bimport\s+(?:type\s+)?[^'";]*?\s+from\s+["']([^"']+)["']/g,
    /\bimport\s+["']([^"']+)["']/g,
    /\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})\s+from\s+["']([^"']+)["']/g,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.add(match[1]);
  }
  return [...specifiers];
}

/** The package a bare specifier names: "recharts", "@radix-ui/react-tabs" (sub-paths dropped). */
export function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** Resolves a relative import of `from` (an entry file path) against the catalog's file paths. */
function resolveRelative(from: string, specifier: string, paths: Set<string>): string | undefined {
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  const candidates = [base, ...SOURCE_EXTENSIONS.map((ext) => base + ext), ...SOURCE_EXTENSIONS.map((ext) => `${base}/index${ext}`)];
  return candidates.find((candidate) => paths.has(candidate));
}

/** Entry IDs reachable from `id` through registryDependencies, including `id`. */
function dependencyClosure(id: string, byId: Map<string, CatalogEntry>): Set<string> {
  const seen = new Set<string>();
  const visit = (current: string) => {
    if (seen.has(current)) return;
    seen.add(current);
    for (const next of byId.get(current)?.registryDependencies ?? []) visit(next);
  };
  visit(id);
  return seen;
}

function findCycle(entries: CatalogEntry[], byId: Map<string, CatalogEntry>): string[] | undefined {
  const state = new Map<string, "visiting" | "done">();
  const stack: string[] = [];
  const visit = (id: string): string[] | undefined => {
    if (state.get(id) === "done") return undefined;
    if (state.get(id) === "visiting") return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, "visiting");
    stack.push(id);
    for (const next of byId.get(id)?.registryDependencies ?? []) {
      if (!byId.has(next)) continue;
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, "done");
    return undefined;
  };
  for (const entry of entries) {
    const cycle = visit(entry.id);
    if (cycle) return cycle;
  }
  return undefined;
}

function validateSize(size: PieceSize, where: string): string[] {
  const issues: string[] = [];
  if (!Number.isInteger(size.columns) || size.columns < 1 || size.columns > GRID_COLUMNS) {
    issues.push(`${where}.columns must be a whole number from 1 to ${GRID_COLUMNS}`);
  }
  if (!Number.isInteger(size.rows) || size.rows < 1) issues.push(`${where}.rows must be a whole number of at least 1`);
  return issues;
}

function validatePiece(entry: CatalogEntry, piece: WhiteboardPiece): string[] {
  const where = `${entry.id}: piece`;
  const issues: string[] = [];
  if (!PIECE_FAMILIES.includes(piece.family)) issues.push(`${where}.family must be one of ${PIECE_FAMILIES.join(", ")}`);
  if (!/^[A-Z][A-Za-z0-9]*$/.test(piece.component)) issues.push(`${where}.component must be a PascalCase component name`);
  if (!entry.files.some((file) => file.path === piece.file)) issues.push(`${where}.file "${piece.file}" is not one of the entry's files`);
  else if (!new RegExp(`\\bexport\\s+(?:function|const)\\s+${piece.component}\\b`).test(sourceOf(entry, piece.file))) {
    issues.push(`${where}.file "${piece.file}" does not export ${piece.component}`);
  }

  const props = new Set<string>();
  for (const field of piece.fields) {
    if (props.has(field.prop)) issues.push(`${where}.fields repeats "${field.prop}"`);
    props.add(field.prop);
    if (typeof piece.defaults[field.prop] !== "string") issues.push(`${where}.defaults has no starter text for "${field.prop}"`);
  }
  for (const prop of Object.keys(piece.defaults)) {
    if (!props.has(prop)) issues.push(`${where}.defaults sets "${prop}", which is not an editable field`);
  }

  if (piece.variants.length === 0) issues.push(`${where}.variants must list at least one variant`);
  const variantIds = new Set<string>();
  for (const variant of piece.variants) {
    if (!ENTRY_ID_PATTERN.test(variant.id)) issues.push(`${where}.variants: "${variant.id}" must use lowercase letters, digits and hyphens`);
    if (variantIds.has(variant.id)) issues.push(`${where}.variants repeats "${variant.id}"`);
    variantIds.add(variant.id);
    if (variant.minSize) {
      const path = `${where}.variants.${variant.id}.minSize`;
      issues.push(...validateSize(variant.minSize, path));
      if (variant.minSize.columns > piece.size.columns || variant.minSize.rows > piece.size.rows) {
        issues.push(`${path} must not exceed size`);
      }
    }
    for (const [prop, value] of Object.entries(variant.defaults ?? {})) {
      if (!props.has(prop) || typeof value !== "string") issues.push(`${where}.variants: "${variant.id}" has invalid default "${prop}"`);
    }
    for (const prop of Object.keys(variant.props)) {
      if (props.has(prop)) issues.push(`${where}.variants: "${variant.id}" overrides the editable field "${prop}"`);
    }
  }
  for (const prop of Object.keys(piece.samples)) {
    if (props.has(prop)) issues.push(`${where}.samples: "${prop}" is an editable field, not sample data`);
  }

  issues.push(...validateSize(piece.size, `${where}.size`), ...validateSize(piece.minSize, `${where}.minSize`));
  if (piece.minSize.columns > piece.size.columns || piece.minSize.rows > piece.size.rows) {
    issues.push(`${where}.minSize must not exceed size`);
  }
  return issues;
}

const sourceCache = new WeakMap<RegistryFile, string>();
function sourceOf(entry: CatalogEntry, filePath: string): string {
  const file = entry.files.find((candidate) => candidate.path === filePath);
  if (!file) return "";
  let source = sourceCache.get(file);
  if (source === undefined) {
    source = file.write().toString();
    sourceCache.set(file, source);
  }
  return source;
}

/**
 * Checks a catalog against the contract and returns every problem found (none when valid):
 * entry IDs are well formed and unique; every file path is safe and belongs to one entry only;
 * registry dependencies exist and form no cycle; each npm package has one range across the
 * catalog; and every import in every file resolves the same way in components/acaraje/ and in a
 * Whiteboard: relative imports reach the entry's own files or its registry dependencies' files,
 * "@/" imports are declared project files, and bare imports are declared dependencies or
 * packages every generated panel has (`panelPackages`).
 */
export function validateCatalog(entries: CatalogEntry[], panelPackages: Iterable<string>): string[] {
  const issues: string[] = [];
  const basePackages = new Set(panelPackages);
  const byId = new Map<string, CatalogEntry>();
  const owners = new Map<string, string>();
  const ranges = new Map<string, { range: string; id: string }>();

  for (const entry of entries) {
    if (!ENTRY_ID_PATTERN.test(entry.id)) issues.push(`"${entry.id}": an entry ID must use lowercase letters, digits and hyphens`);
    if (byId.has(entry.id)) issues.push(`"${entry.id}": the entry ID is used more than once`);
    byId.set(entry.id, entry);
  }

  for (const entry of entries) {
    const at = entry.id;
    if (entry.title.trim() === "") issues.push(`${at}: title cannot be empty`);
    if (entry.description.trim() === "") issues.push(`${at}: description cannot be empty`);
    if (entry.files.length === 0) issues.push(`${at}: an entry must have at least one file`);
    if (entry.ownership !== "project") issues.push(`${at}: ownership must be "project"`);
    if (entry.example.trim() === "") issues.push(`${at}: example cannot be empty`);
    if (entry.provenance.origin !== "original") issues.push(`${at}: provenance.origin must be "original"`);
    if (entry.provenance.license.trim() === "") issues.push(`${at}: provenance.license cannot be empty`);
    for (const reference of entry.provenance.references) {
      if (!/^https:\/\/\S+$/.test(reference)) issues.push(`${at}: provenance reference "${reference}" must be an https URL`);
    }

    for (const file of entry.files) {
      if (!isSafeRelativePath(file.path)) {
        issues.push(`${at}: "${file.path}" must be a relative path with forward slashes and no "." or ".." segments`);
      } else if (!SOURCE_EXTENSIONS.includes(path.posix.extname(file.path))) {
        issues.push(`${at}: "${file.path}" must be a .ts or .tsx file`);
      }
      const owner = owners.get(file.path);
      if (owner !== undefined) issues.push(`${at}: "${file.path}" is already provided by ${owner}`);
      else owners.set(file.path, at);
    }

    for (const dependency of entry.registryDependencies) {
      if (dependency === entry.id) issues.push(`${at}: an entry cannot depend on itself`);
      else if (!byId.has(dependency)) issues.push(`${at}: depends on unknown entry "${dependency}"`);
    }

    for (const [name, range] of Object.entries(entry.dependencies)) {
      if (range.trim() === "") issues.push(`${at}: dependency "${name}" needs a version range`);
      const known = ranges.get(name);
      if (known && known.range !== range) {
        issues.push(`${at}: dependency "${name}" uses ${range}, but ${known.id} uses ${known.range}; use one range per package`);
      } else if (!known) ranges.set(name, { range, id: at });
    }

    for (const projectFile of entry.compatibility.projectFiles) {
      if (!isSafeRelativePath(projectFile)) issues.push(`${at}: project file "${projectFile}" must be a relative path`);
    }

    if (entry.piece) issues.push(...validatePiece(entry, entry.piece));
  }

  const cycle = findCycle(entries, byId);
  if (cycle) issues.push(`registry dependencies form a cycle: ${cycle.join(" → ")}`);

  // Import checks need well-formed IDs and dependencies; skip them while those are broken.
  if (issues.length > 0) return issues;

  for (const entry of entries) {
    const reachable = new Set(
      [...dependencyClosure(entry.id, byId)].flatMap((id) => byId.get(id)!.files.map((file) => file.path)),
    );
    const projectFiles = new Set(entry.compatibility.projectFiles);
    for (const file of entry.files) {
      for (const specifier of importSpecifiers(sourceOf(entry, file.path))) {
        const where = `${entry.id}: ${file.path} imports "${specifier}"`;
        if (specifier.startsWith(".")) {
          if (!resolveRelative(file.path, specifier, reachable)) {
            issues.push(`${where}, which is not a file of this entry or of its registry dependencies`);
          }
        } else if (specifier.startsWith(PROJECT_ALIAS)) {
          const target = specifier.slice(PROJECT_ALIAS.length);
          const declared = [target, ...SOURCE_EXTENSIONS.map((ext) => target + ext)].some((candidate) => projectFiles.has(candidate));
          if (!declared) issues.push(`${where}; list the project file in compatibility.projectFiles`);
        } else {
          const name = packageName(specifier);
          if (!(name in entry.dependencies) && !basePackages.has(name)) {
            issues.push(`${where}; add "${name}" to the entry's dependencies`);
          }
        }
      }
    }
  }
  return issues;
}

/** One file to write, with the entry it comes from. */
export interface ResolvedFile {
  path: string;
  content: string;
  entryId: string;
}

export type Resolution =
  | {
      ok: true;
      /** The requested entries and their registry dependencies, dependencies first. */
      entries: CatalogEntry[];
      files: ResolvedFile[];
      dependencies: Record<string, string>;
      projectFiles: string[];
    }
  | { ok: false; unknown: string[] };

/**
 * Resolves requested entry IDs (in any order, repeats allowed) to everything installing them
 * needs: the entries with their registry dependencies, each file once, the npm dependencies and
 * the project files they import. Expects a catalog validateCatalog accepted.
 */
export function resolveEntries(entries: CatalogEntry[], ids: string[]): Resolution {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const unknown = [...new Set(ids.filter((id) => !byId.has(id)))];
  if (unknown.length > 0) return { ok: false, unknown };

  const ordered: CatalogEntry[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const entry = byId.get(id)!;
    for (const dependency of entry.registryDependencies) visit(dependency);
    ordered.push(entry);
  };
  ids.forEach(visit);

  const files: ResolvedFile[] = ordered.flatMap((entry) =>
    entry.files.map((file) => ({ path: file.path, content: sourceOf(entry, file.path), entryId: entry.id })),
  );
  const dependencies: Record<string, string> = {};
  const projectFiles = new Set<string>();
  for (const entry of ordered) {
    Object.assign(dependencies, entry.dependencies);
    entry.compatibility.projectFiles.forEach((file) => projectFiles.add(file));
  }
  return { ok: true, entries: ordered, files, dependencies, projectFiles: [...projectFiles].sort() };
}
