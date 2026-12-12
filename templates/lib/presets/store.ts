import { code, imp } from "ts-poet";

const randomUUID = imp("randomUUID@crypto");
const getObjectStorage = imp("getObjectStorage@@/lib/storage");
const isPrivateStorage = imp("isPrivateStorage@@/lib/storage");
const presetDocumentKey = imp("presetDocumentKey@@/lib/storage");
const isKnownStorageError = imp("isKnownStorageError@@/lib/storage");
const filterSchema = imp("filterSchema@@/lib/crud/filter-schema");
const exportSchema = imp("exportSchema@@/lib/export/export-schema");
const findView = imp("findView@@/lib/views/catalog");
const PresetDocument = imp("t:PresetDocument@@/lib/presets/contract");
const TablePreset = imp("t:TablePreset@@/lib/presets/contract");
const emptyPresetDocument = imp("emptyPresetDocument@@/lib/presets/contract");
const parsePresetDocument = imp("parsePresetDocument@@/lib/presets/contract");
const parsePresetName = imp("parsePresetName@@/lib/presets/contract");
const parsePresetSettings = imp("parsePresetSettings@@/lib/presets/contract");
const parseSourceKey = imp("parseSourceKey@@/lib/presets/contract");
const presetNamed = imp("presetNamed@@/lib/presets/contract");
const PresetSource = imp("t:PresetSource@@/lib/presets/sources");
const modelPresetSource = imp("modelPresetSource@@/lib/presets/sources");
const viewPresetSource = imp("viewPresetSource@@/lib/presets/sources");
const checkPresetSettings = imp("checkPresetSettings@@/lib/presets/sources");

/**
 * lib/presets/store.ts: the shared presets, kept in this installation's preset document in the
 * panel's storage (lib/storage/protected.ts names it and keeps Drive away from it). Server-only,
 * reached through the signed-in REST routes or tRPC router. Every account that can use the panel
 * sees and manages the same presets.
 *
 * Presets need a private store: on a public one the document would be readable by anyone with its
 * URL, so presets are unavailable there. An absent document is an empty collection; a document that
 * isn't valid JSON, breaks the contract or has another format version is left exactly as it is,
 * and no preset can be changed until someone corrects it.
 *
 * Each change reads the current document again, applies itself and writes the whole document back.
 * There is no conditional write: two changes made at the same moment can still overwrite each other,
 * and the last write wins.
 */
export const writePresetStore = () => code`
/** The largest document read or written: far more presets than anyone keeps, and a bound on memory. */
export const MAX_PRESET_DOCUMENT_BYTES = 1024 * 1024;

export type PresetUnavailableReason = "public-storage" | "no-installation" | "storage-unavailable" | "invalid-document" | "unsupported-version";

/** What a table is told about its presets: the list, or why presets can't be used right now. */
export type PresetList =
  | { status: "ready"; presets: ${TablePreset}[] }
  | { status: "unavailable"; reason: PresetUnavailableReason; message: string };

export type PresetErrorCode = "invalid-request" | "unknown-source" | "not-found" | "duplicate-name" | "too-large" | "unavailable";

const STATUS: Record<PresetErrorCode, 400 | 404 | 409 | 412 | 413 | 503> = {
  "invalid-request": 400,
  "unknown-source": 404,
  "not-found": 404,
  "duplicate-name": 409,
  "too-large": 413,
  unavailable: 503,
};

/** A refused preset change. The message is the panel's own, safe to show. */
export class PresetError extends Error {
  readonly code: PresetErrorCode;
  readonly status: 400 | 404 | 409 | 412 | 413 | 503;
  constructor(code: PresetErrorCode, message: string, status?: 412) {
    super(message);
    this.name = "PresetError";
    this.code = code;
    this.status = status ?? STATUS[code];
  }
}

/**
 * How an HTTP route answers a failed preset call: a refused change with its own message and code;
 * anything else is logged here and answers \`fallback\`, since its message may hold storage details.
 */
export function presetErrorReply(err: unknown, fallback: string): { status: number; body: { error: string; code?: PresetErrorCode } } {
  if (err instanceof PresetError) return { status: err.status, body: { error: err.message, code: err.code } };
  console.error(fallback + ":", err);
  return { status: 500, body: { error: fallback } };
}

type Read = { ok: true; key: string; document: ${PresetDocument} } | { ok: false; reason: PresetUnavailableReason; message: string };

const DOCUMENT_PROBLEM =
  " The file is kept as it is; correct or remove it in storage to use presets again.";

async function readBounded(body: ReadableStream<Uint8Array>): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PRESET_DOCUMENT_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The current document, or why presets are unavailable. Never changes anything. */
async function readDocument(): Promise<Read> {
  if (!${isPrivateStorage}()) {
    return {
      ok: false,
      reason: "public-storage",
      message: "Presets need private storage. This panel's store is public, so anyone with a file's URL could read them.",
    };
  }
  const key = ${presetDocumentKey}();
  if (!key) {
    return {
      ok: false,
      reason: "no-installation",
      message: "acaraje.installation.json doesn't hold this installation's id, so the panel can't tell which preset file is its own.",
    };
  }

  let bytes: Uint8Array | null;
  try {
    const opened = await ${getObjectStorage}().openFile(key);
    if (!opened) return { ok: true, key, document: ${emptyPresetDocument}() };
    bytes = await readBounded(opened.body);
  } catch (err) {
    // A known storage failure says what to fix; anything else may hold hosts or tokens.
    if (!${isKnownStorageError}(err)) console.error("Reading the preset document failed:", err);
    return {
      ok: false,
      reason: "storage-unavailable",
      message: "Presets couldn't be read from storage" + (${isKnownStorageError}(err) ? ": " + err.message : ". Check that the store is reachable."),
    };
  }
  if (bytes === null) {
    return { ok: false, reason: "invalid-document", message: key + " is larger than " + MAX_PRESET_DOCUMENT_BYTES + " bytes." + DOCUMENT_PROBLEM };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, reason: "invalid-document", message: key + " isn't valid JSON." + DOCUMENT_PROBLEM };
  }
  const parsed = ${parsePresetDocument}(raw);
  if (!parsed.ok) {
    return { ok: false, reason: parsed.problem === "unsupported-version" ? "unsupported-version" : "invalid-document", message: parsed.error + "." + DOCUMENT_PROBLEM };
  }
  return { ok: true, key, document: parsed.document };
}

/** The shared presets of one table (by source key), in name order. */
export async function listPresets(source: unknown): Promise<PresetList> {
  if (typeof source !== "string" || !${parseSourceKey}(source)) throw new PresetError("invalid-request", "Name the table whose presets to list");
  const read = await readDocument();
  if (!read.ok) return { status: "unavailable", reason: read.reason, message: read.message };
  const presets = read.document.presets
    .filter((preset) => preset.source === source)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  return { status: "ready", presets };
}

/** The table a source key names, as the panel has it now, or null. */
export function presetSourceFor(key: string): ${PresetSource} | null {
  const parsed = ${parseSourceKey}(key);
  if (!parsed) return null;
  if (parsed.kind === "model") {
    const source = ${modelPresetSource}(${filterSchema}, ${exportSchema}, parsed.name);
    // Keys are canonical: "model:product" doesn't name Product.
    return source && source.key === key ? source : null;
  }
  const view = ${findView}(parsed.name);
  return view ? ${viewPresetSource}(view.summary) : null;
}

/** Reads the document for a change, refusing when presets are unavailable. */
async function documentForChange(): Promise<{ key: string; document: ${PresetDocument} }> {
  const read = await readDocument();
  if (read.ok) return read;
  const blocked = read.reason === "invalid-document" || read.reason === "unsupported-version";
  throw new PresetError("unavailable", read.message, blocked ? 412 : undefined);
}

async function writeDocument(key: string, document: ${PresetDocument}): Promise<void> {
  const body = Buffer.from(JSON.stringify(document, null, 2) + "\\n", "utf-8");
  if (body.byteLength > MAX_PRESET_DOCUMENT_BYTES) {
    throw new PresetError("too-large", "The presets would take more than " + MAX_PRESET_DOCUMENT_BYTES + " bytes. Delete some presets first.");
  }
  try {
    await ${getObjectStorage}().uploadFile(key, body, { contentType: "application/json", size: body.byteLength });
  } catch (err) {
    if (!${isKnownStorageError}(err)) console.error("Writing the preset document failed:", err);
    throw new PresetError("unavailable", "The presets couldn't be saved to storage" + (${isKnownStorageError}(err) ? ": " + err.message : ". Try again."));
  }
}

function nameOf(raw: unknown): string {
  const name = ${parsePresetName}(raw);
  if (!name.ok) throw new PresetError("invalid-request", name.error);
  return name.value;
}

/**
 * Settings checked against the source's current table: a preset is only saved when every column,
 * filter and sort in it fits. Columns the request leaves out are stored hidden.
 */
function settingsFor(raw: unknown, source: ${PresetSource}) {
  const parsed = ${parsePresetSettings}(raw);
  if (!parsed.ok) throw new PresetError("invalid-request", parsed.error);
  const check = ${checkPresetSettings}(parsed.value, source);
  if (check.issues.length > 0) {
    throw new PresetError("invalid-request", "These settings don't fit " + source.label + ": " + check.issues.map((issue) => issue.message).join(" "));
  }
  return check.settings;
}

function sourceOf(key: unknown): ${PresetSource} {
  const source = typeof key === "string" ? presetSourceFor(key) : null;
  if (!source) throw new PresetError("unknown-source", "The panel has no table " + JSON.stringify(key));
  return source;
}

function duplicate(name: string, label: string): PresetError {
  return new PresetError("duplicate-name", 'A preset named "' + name + '" already exists for ' + label + ". Update it, or choose another name.");
}

function presetAt(document: ${PresetDocument}, id: unknown): ${TablePreset} {
  const preset = typeof id === "string" ? document.presets.find((candidate) => candidate.id === id) : undefined;
  if (!preset) throw new PresetError("not-found", "This preset no longer exists. Someone may have deleted it.");
  return preset;
}

/** Saves the current table settings as a new preset of \`source\`. A taken name is refused, never overwritten. */
export async function createPreset(input: { source?: unknown; name?: unknown; settings?: unknown }): Promise<${TablePreset}> {
  const source = sourceOf(input.source);
  const name = nameOf(input.name);
  const settings = settingsFor(input.settings, source);
  const { key, document } = await documentForChange();
  if (${presetNamed}(document, source.key, name)) throw duplicate(name, source.label);
  const now = new Date().toISOString();
  const preset: ${TablePreset} = { id: ${randomUUID}(), source: source.key, name, settings, createdAt: now, updatedAt: now };
  await writeDocument(key, { ...document, presets: [...document.presets, preset] });
  return preset;
}

/** Replaces a preset's settings with the table's current ones (an explicit update). */
export async function updatePreset(id: unknown, rawSettings: unknown): Promise<${TablePreset}> {
  const { key, document } = await documentForChange();
  const current = presetAt(document, id);
  const source = presetSourceFor(current.source);
  if (!source) throw new PresetError("unknown-source", "The table of this preset is no longer in the panel, so its settings can't be updated.");
  const updated: ${TablePreset} = { ...current, settings: settingsFor(rawSettings, source), updatedAt: new Date().toISOString() };
  await writeDocument(key, { ...document, presets: document.presets.map((preset) => (preset.id === current.id ? updated : preset)) });
  return updated;
}

/** Renames a preset. Works for presets whose settings need review or whose table is gone. */
export async function renamePreset(id: unknown, rawName: unknown): Promise<${TablePreset}> {
  const name = nameOf(rawName);
  const { key, document } = await documentForChange();
  const current = presetAt(document, id);
  if (${presetNamed}(document, current.source, name, current.id)) throw duplicate(name, presetSourceFor(current.source)?.label ?? "this table");
  const renamed: ${TablePreset} = { ...current, name, updatedAt: new Date().toISOString() };
  await writeDocument(key, { ...document, presets: document.presets.map((preset) => (preset.id === current.id ? renamed : preset)) });
  return renamed;
}

/** Deletes a preset. */
export async function deletePreset(id: unknown): Promise<{ deleted: string }> {
  const { key, document } = await documentForChange();
  const current = presetAt(document, id);
  await writeDocument(key, { ...document, presets: document.presets.filter((preset) => preset.id !== current.id) });
  return { deleted: current.id };
}
`;

export default writePresetStore;
