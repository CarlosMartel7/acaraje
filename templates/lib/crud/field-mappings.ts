import { code } from "ts-poet";
import { FieldMapping } from "../../../src/shared/design-config";

// The form controls a field gets beyond its standard input, as generated from FIELDS.config.mappings
// in acaraje-design.json (already checked against the schema). Every option is resolved here, so
// the panel never reads the design file: an absent limit is null, never a default to look up.
// Shared by the record forms and the server's write validation, so it holds no secrets.
export type GeneratedFieldMapping =
  | {
      kind: "file";
      media: "image" | "document";
      multiple: boolean;
      acceptedMimeTypes: string[] | null;
      maxSizeBytes: number | null;
      maxItems: number | null;
      allowExternalUrls: boolean;
    }
  | { kind: "color"; format: "hex" };

export function resolveFieldMapping(mapping: FieldMapping): GeneratedFieldMapping {
  if (mapping.kind === "color") return { kind: "color", format: mapping.format };
  return {
    kind: "file",
    media: mapping.media,
    multiple: mapping.multiple,
    acceptedMimeTypes: mapping.acceptedMimeTypes ?? null,
    maxSizeBytes: mapping.maxSizeBytes ?? null,
    maxItems: mapping.maxItems ?? null,
    allowExternalUrls: mapping.allowExternalUrls,
  };
}

// Model -> field -> control, in the order the design file lists them.
export function fieldMappingTable(mappings: FieldMapping[]): Record<string, Record<string, GeneratedFieldMapping>> {
  const table: Record<string, Record<string, GeneratedFieldMapping>> = {};
  for (const mapping of mappings) {
    (table[mapping.model] ??= {})[mapping.field] = resolveFieldMapping(mapping);
  }
  return table;
}

export const writeFieldMappings = (mappings: FieldMapping[] = []) => code`
/** A Drive-backed file field: one storage path (or, where allowed, an http(s) URL) in a text
 *  field, or an ordered JSON array of them when \`multiple\` is set. */
export interface FileFieldMapping {
  kind: "file";
  /** How a selected file is shown: an image preview, or a filename with a download link. */
  media: "image" | "document";
  multiple: boolean;
  /** MIME types (or families such as "image/*") a file may have; null accepts any type. */
  acceptedMimeTypes: string[] | null;
  /** Largest file accepted, in bytes; null leaves only the panel's upload limit. */
  maxSizeBytes: number | null;
  /** Most files a multiple field holds; null for no limit. */
  maxItems: number | null;
  /** Whether an http(s) URL may be entered instead of a stored file. */
  allowExternalUrls: boolean;
}

/** A color picker writing the configured format to a text field. */
export interface ColorFieldMapping {
  kind: "color";
  format: "hex";
}

export type FieldMapping = FileFieldMapping | ColorFieldMapping;

/** Generated from FIELDS.config.mappings in acaraje-design.json: model -> field -> control. A field
 *  that isn't listed keeps its standard form control. */
export const FIELD_MAPPINGS: Record<string, Record<string, FieldMapping>> = ${JSON.stringify(fieldMappingTable(mappings), null, 2)};

/** The control mapped to a model's field, or null for a field with its standard control. */
export function fieldMapping(model: string, field: string): FieldMapping | null {
  return Object.prototype.hasOwnProperty.call(FIELD_MAPPINGS, model) && Object.prototype.hasOwnProperty.call(FIELD_MAPPINGS[model], field)
    ? FIELD_MAPPINGS[model][field]
    : null;
}

/** Every mapped field of a model, by field name. */
export function modelFieldMappings(model: string): Record<string, FieldMapping> {
  return Object.prototype.hasOwnProperty.call(FIELD_MAPPINGS, model) ? FIELD_MAPPINGS[model] : {};
}
`;

export default writeFieldMappings;
