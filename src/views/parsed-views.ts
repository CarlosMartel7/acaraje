import fs from "fs";
import path from "path";

import writeParsedViews from "../../templates/lib/parsed-views";
import { PARSED_VIEWS_FILE } from "../metadata/metadata-files";
import { viewSnapshot } from "../metadata/snapshot";

// Recording the views one catalog read found in lib/parsed-views.ts, which every Database Views page
// and endpoint reads (through lib/views/catalog.ts). Only the views part of the metadata set is
// replaced: a view change touches no table, and the tables' metadata stays as update-schema last
// verified it. The file is written next to its target and moved into place, so a failed write
// leaves the previous one.

export type PublishViewsResult = { ok: true; snapshot: SchemaMetadata.ViewSnapshot } | { ok: false; error: string };

export function publishVerifiedViews(
  catalog: SchemaMetadata.Catalog,
  { baseDir = process.cwd(), now = new Date() }: { baseDir?: string; now?: Date } = {},
): PublishViewsResult {
  const snapshot = viewSnapshot(catalog, now.toISOString());
  const target = path.join(baseDir, PARSED_VIEWS_FILE);
  const temporary = `${target}.acaraje-tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(temporary, writeParsedViews(snapshot).toString());
    fs.renameSync(temporary, target);
    return { ok: true, snapshot };
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    return { ok: false, error: `${PARSED_VIEWS_FILE} couldn't be written (${(error as Error).message})` };
  }
}
