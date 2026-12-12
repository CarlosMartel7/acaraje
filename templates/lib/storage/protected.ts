import crypto from "crypto";
import { code, imp } from "ts-poet";

const installation = imp("installation=@/acaraje.installation.json");

/** The project file that identifies this panel installation in a store other installations may share. */
export const INSTALLATION_FILE = "acaraje.installation.json";

/** A new installation's identity: written once by init, then never rewritten by the CLI. */
export function newInstallationFile(): string {
  return `${JSON.stringify({ id: crypto.randomUUID() }, null, 2)}\n`;
}

/** Where every installation's preset document lives: one file per installation id. */
export const PRESET_DOCUMENT_FOLDER = "acaraje/presets/";

/**
 * lib/storage/protected.ts: the stored objects the panel keeps for itself, which Drive must never
 * overwrite or delete. Today that is one file: this installation's Saved Table Presets document,
 * at acaraje/presets/<installation id>.json. The installation id comes from acaraje.installation.json
 * in the project root (a static import, so a deployed panel has the id it was built with), which
 * keeps installations sharing a store apart. Only this installation's own file is protected; the
 * folder around it isn't reserved.
 */
export const writeStorageProtected = () => code`
import { StorageRequestError } from "./errors";
import { normalizeFolderPrefix } from "./paths";

const INSTALLATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/;

/** This installation's id, or null when ${INSTALLATION_FILE} doesn't hold a usable one. */
export function installationId(): string | null {
  const id = (${installation} as { id?: unknown } | null)?.id;
  return typeof id === "string" && INSTALLATION_ID.test(id) ? id : null;
}

/** The exact key of this installation's preset document, or null without an installation id. */
export function presetDocumentKey(): string | null {
  const id = installationId();
  return id ? "${PRESET_DOCUMENT_FOLDER}" + id + ".json" : null;
}

/** The keys Drive may not write or delete. */
export function protectedStorageKeys(): string[] {
  const key = presetDocumentKey();
  return key ? [key] : [];
}

const PROTECTED_MESSAGE = "is kept by the panel for its shared table presets and can't be changed or deleted from Drive";

/** Refuses a Drive write to a protected key. */
export function assertWritableKey(key: string): void {
  if (protectedStorageKeys().includes(key)) throw new StorageRequestError(\`"\${key}" \${PROTECTED_MESSAGE}.\`);
}

/**
 * Refuses a Drive deletion that would remove a protected file: the file itself, or any folder it is
 * in (deleting a folder deletes everything under its exact prefix). Nothing is deleted then.
 */
export function assertDeletable(selection: { files: string[]; folders: string[] }): void {
  for (const key of protectedStorageKeys()) {
    if (selection.files.includes(key)) throw new StorageRequestError(\`"\${key}" \${PROTECTED_MESSAGE}.\`);
    const folder = selection.folders.find((folderId) => {
      const prefix = normalizeFolderPrefix(folderId);
      return prefix !== "" && key.startsWith(prefix);
    });
    if (folder !== undefined) {
      throw new StorageRequestError(\`The folder "\${folder}" holds "\${key}", which \${PROTECTED_MESSAGE}. Delete the other files instead.\`);
    }
  }
}
`;

export default writeStorageProtected;
