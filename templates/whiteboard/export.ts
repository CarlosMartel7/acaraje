import { registrySource } from "../registry/source";

// Turns the Whiteboard's board into one editable TSX page. It runs in the browser and reads the
// same board, props (propsFor), reading order and geometry as the editor, so the exported page
// matches the preview: positions and heights on the eight-column grid, stacking order on narrow
// screens, the selected variants, the edited text and only the samples the page uses. Each note
// becomes a comment next to its piece and is never rendered.
export const writeWhiteboardExport = registrySource(`
import { type Board, type Placement, propsFor, readingOrder } from "./board";
import { GRID_GAP, ROW_HEIGHT, pieceHeight } from "./geometry";
import { GRID_COLUMNS, type JsonValue, PIECES, type PieceDefinition } from "./pieces";

export interface ExportOptions {
  /** The exported page's folder name, e.g. "page-1": names the page component. */
  routeName: string;
  /** The Whiteboard's URL, e.g. "/school-admin/whiteboard", quoted in the file's header. */
  whiteboardRoute: string;
}

/** A route folder name the export can use: lowercase letters, digits and single hyphens. */
export const ROUTE_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const RESERVED = new Set(
  "break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof let new null return super switch this throw true try typeof var void while with yield".split(
    " ",
  ),
);

function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

function camelCase(text: string): string {
  return words(text)
    .map((word, index) => (index === 0 ? word.toLowerCase() : word[0].toUpperCase() + word.slice(1).toLowerCase()))
    .join("");
}

function pascalCase(text: string): string {
  return words(text)
    .map((word) => word[0].toUpperCase() + word.slice(1).toLowerCase())
    .join("");
}

/** The page component's name: "page-1" → "Page1", "enrollment-overview" → "EnrollmentOverviewPage". */
export function pageComponentName(routeName: string): string {
  const name = pascalCase(routeName) || "Exported";
  const safe = /^[0-9]/.test(name) ? "Page" + name : name;
  return safe.includes("Page") ? safe : safe + "Page";
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * A value as a readable JavaScript literal: unquoted keys where possible, flat objects and arrays
 * of primitives on one line, one item per line otherwise.
 */
export function literal(value: JsonValue, indent = ""): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const inner = indent + "  ";
  const flat = (items: JsonValue[]) => items.every((item) => item === null || typeof item !== "object");
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    if (flat(value)) return "[" + value.map((item) => literal(item)).join(", ") + "]";
    return "[\\n" + value.map((item) => inner + literal(item, inner)).join(",\\n") + ",\\n" + indent + "]";
  }
  const entries = Object.entries(value).map(([key, item]) => (IDENTIFIER.test(key) ? key : JSON.stringify(key)) + ": " + literal(item, inner));
  if (entries.length === 0) return "{}";
  if (flat(Object.values(value))) return "{ " + entries.join(", ") + " }";
  return "{\\n" + entries.map((entry) => inner + entry).join(",\\n") + ",\\n" + indent + "}";
}

/** A JSX attribute: a plain string when that reads the same, an expression otherwise. */
function attribute(name: string, value: JsonValue, constants: Map<string, string>): string {
  const constant = constants.get(name);
  if (constant) return name + "={" + constant + "}";
  if (typeof value === "string" && /^[A-Za-z0-9 .,:;!?'()\\-/%#+]*$/.test(value)) return name + '="' + value + '"';
  return name + "={" + literal(value) + "}";
}

/** A note as JSX comment lines; "*\\/" can't end the comment early. */
function noteComment(note: string, indent: string): string[] {
  const lines = note.trim().replace(/\\*\\//g, "* /").split(/\\r?\\n/);
  if (lines.length === 1) return [indent + "{/* Agent note — " + lines[0] + " */}"];
  return [indent + "{/* Agent note —", ...lines.map((line) => indent + "    " + line), indent + "*/}"];
}

/**
 * A Tailwind class for a grid line: the scale's class when Tailwind 3 has one, an arbitrary value
 * otherwise. Spans have no arbitrary form (the scale stops at 12), so a longer span is given by its
 * end line instead; start and end lines take arbitrary values.
 */
function line(prefix: "col-start" | "col-span" | "row-start" | "row-span", value: number, start: number): string {
  if ((prefix === "col-span" || prefix === "row-span") && value > 12) {
    return "lg:" + prefix.replace("span", "end") + "-[" + (start + value) + "]";
  }
  const max = prefix === "row-start" || prefix === "col-start" ? 13 : 12;
  return "lg:" + prefix + "-" + (value <= max ? String(value) : "[" + value + "]");
}

/** Where a placed piece sits: its own height when stacked, its grid area from the lg breakpoint on. */
export function sectionClasses(placement: Pick<Placement, "column" | "row" | "columns" | "rows">): string {
  return [
    "h-[" + pieceHeight(placement.rows) + "px]",
    "min-h-0",
    "overflow-hidden",
    line("col-start", placement.column + 1, placement.column + 1),
    line("col-span", placement.columns, placement.column + 1),
    line("row-start", placement.row + 1, placement.row + 1),
    line("row-span", placement.rows, placement.row + 1),
    "lg:h-auto",
  ].join(" ");
}

/** The page's grid: one column, then GRID_COLUMNS columns of ROW_HEIGHT rows from the lg breakpoint. */
export const GRID_CLASSES =
  "grid grid-cols-1 gap-[" + GRID_GAP + "px] p-6 lg:grid-cols-" + GRID_COLUMNS + " lg:auto-rows-[" + ROW_HEIGHT + "px]";

/** The Registry IDs a final dashboard installs to use the same components outside the Whiteboard. */
export function registryIds(board: Board): string[] {
  return [...new Set(readingOrder(board.placements).map((placement) => placement.pieceId))];
}

/** The exported page's TSX source. */
export function exportPage(board: Board, options: ExportOptions): string {
  const placements = readingOrder(board.placements);
  const pieceOf = (placement: Placement): PieceDefinition => {
    const piece = PIECES.find((candidate) => candidate.id === placement.pieceId);
    if (!piece) throw new Error("Unknown piece " + placement.pieceId);
    return piece;
  };

  const imports = new Map<string, Set<string>>();
  const declarations: string[] = [];
  const usedNames = new Set<string>(PIECES.map((piece) => piece.componentName));
  usedNames.add(pageComponentName(options.routeName));
  const uniqueName = (base: string) => {
    let name = base && !RESERVED.has(base) && /^[A-Za-z_]/.test(base) ? base : "piece" + pascalCase(base);
    for (let index = 2; usedNames.has(name); index++) name = name.replace(/[0-9]*$/, "") + index;
    usedNames.add(name);
    return name;
  };

  const sections: string[] = [];
  for (const placement of placements) {
    const piece = pieceOf(placement);
    const names = imports.get(piece.module) ?? new Set<string>();
    names.add(piece.componentName);
    imports.set(piece.module, names);

    const props = propsFor(piece, placement);
    const constants = new Map<string, string>();
    for (const [prop, value] of Object.entries(props)) {
      if (value === null || typeof value !== "object" || piece.fields.some((field) => field.prop === prop)) continue;
      const name = uniqueName(camelCase((placement.fields.title || piece.title) + " " + prop));
      // Typed as the prop it feeds, so literal values (a tab's "chart", a variant name) keep their
      // literal types, and real data replacing the sample is checked against the component.
      const type = "ComponentProps<typeof " + piece.componentName + '>["' + prop + '"]';
      declarations.push("const " + name + ": " + type + " = " + literal(value) + ";");
      constants.set(prop, name);
    }

    // Visible text first, then the variant's props, then data: the order a reader looks for them.
    const variant = piece.variants.find((candidate) => candidate.id === placement.variantId) ?? piece.variants[0];
    const order = [...piece.fields.map((field) => field.prop), ...Object.keys(variant.props), ...Object.keys(props)];
    const attributes = [...new Set(order)].filter((prop) => prop in props).map((prop) => attribute(prop, props[prop], constants));
    if (placement.note.trim() !== "") sections.push(...noteComment(placement.note, "      "));
    sections.push('      <section className="' + sectionClasses(placement) + '">');
    sections.push("        <" + piece.componentName);
    for (const attr of attributes) sections.push("          " + attr);
    sections.push("        />");
    sections.push("      </section>");
  }

  const importLines = [...imports.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([module, names]) => "import { " + [...names].sort().join(", ") + ' } from "../_components/' + module + '";');
  const ids = registryIds(board);

  return [
    "// Exported from the Acaraje Whiteboard at " + options.whiteboardRoute + ".",
    "// It renders the preview copies in ../_components/ with sample data, so it only runs while this",
    "// Whiteboard exists. To build the final dashboard outside it:",
    ids.length > 0 ? "//   npx acaraje component add " + ids.join(" ") : "//   (add pieces first)",
    '// then import the components from "@/components/acaraje/…", replace the samples with real data,',
    "// and move the page to its own route.",
    "",
    ...(declarations.length > 0 ? ['import type { ComponentProps } from "react";', ""] : []),
    ...importLines,
    ...(declarations.length > 0 ? ["", declarations.join("\\n\\n")] : []),
    "",
    "export default function " + pageComponentName(options.routeName) + "() {",
    "  return (",
    '    <div className="' + GRID_CLASSES + '">',
    ...sections,
    "    </div>",
    "  );",
    "}",
    "",
  ].join("\\n");
}
`);

export default writeWhiteboardExport;
