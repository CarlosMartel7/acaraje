import fs from "fs";
import path from "path";

import writeParsedTriggers, { PARSED_TRIGGERS_DECLARATION } from "../../templates/lib/parsed-triggers";

export const PARSED_TRIGGERS_FILE = path.join("lib", "parsed-triggers.ts");

// The state lib/parsed-triggers.ts holds, read back as JSON (the file is never evaluated).
// undefined when the file is missing or isn't one the CLI wrote.
export function readParsedTriggers(baseDir: string = process.cwd()): Triggers.ParsedTriggers | undefined {
  let text: string;
  try {
    text = fs.readFileSync(path.join(baseDir, PARSED_TRIGGERS_FILE), "utf-8");
  } catch {
    return undefined;
  }
  const start = text.indexOf(PARSED_TRIGGERS_DECLARATION);
  const end = text.lastIndexOf(";");
  if (start === -1 || end === -1) return undefined;
  try {
    const value = JSON.parse(text.slice(start + PARSED_TRIGGERS_DECLARATION.length, end));
    if (value?.status === "verified" && value.catalog && Array.isArray(value.catalog.triggers)) return value;
    if (value?.status === "unavailable" && typeof value.reason === "string") return value;
  } catch {
    // Not a file the CLI wrote.
  }
  return undefined;
}

export function writeParsedTriggersFile(state: Triggers.ParsedTriggers, baseDir: string = process.cwd()): void {
  const file = path.join(baseDir, PARSED_TRIGGERS_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, writeParsedTriggers(state));
}
