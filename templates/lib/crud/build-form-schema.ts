import { code, imp } from "ts-poet";

const z = imp("z@zod")
const getEnumValues = imp("getEnumValues@@/lib/enum-values")
const isGeneratedField = imp("isGeneratedField@@/lib/crud/duplication")
const FieldMapping = imp("t:FieldMapping@@/lib/crud/field-mappings")
const normalizeHexColor = imp("normalizeHexColor@@/lib/crud/field-values")
const readFileReferences = imp("readFileReferences@@/lib/crud/field-values")

export const writeBuildFormSchema = () => code`
/** Same eligibility rules DynamicForm has always used: skip list back-relations, auto ids,
 *  timestamps, and relation fields with no FK column to write through. A key is "auto" when it
 *  has a default or the database generates it (AUTOINCREMENT, SERIAL, IDENTITY, ...). */
export function isEditableField(field: Schema.Field): boolean {
  if (field.isList) return false;
  if (field.isId && (field.hasDefault || ${isGeneratedField}(field))) return false;
  if (["createdAt", "updatedAt"].includes(field.name)) return false;
  if (field.isRelation && (!field.relationFields || field.relationFields.length === 0)) return false;
  return true;
}

export function editableFields(fields: Schema.Field[]): Schema.Field[] {
  return fields.filter(isEditableField);
}

/** The form-state key a field's value lives under. Relation fields write through their FK column
 *  (e.g. \`user\` -> \`userId\`) — the same column the raw scalar FK field (also present in \`fields\`)
 *  writes through, so both controls end up editing the same form value. */
export function formKey(field: Schema.Field): string {
  return field.isRelation ? (field.relationFields?.[0] ?? field.name) : field.name;
}

function emptyToUndefined(val: unknown) {
  return val === "" || val === undefined || val === null ? undefined : val;
}

/** The form schema of a mapped field (lib/crud/field-mappings.ts): a file field holds its selected
 *  references (a list, even for a single file), a color field "#rrggbb" or "". Clearing is refused
 *  where the server refuses it. */
function mappedFieldSchema(field: Schema.Field, mapping: ${FieldMapping}) {
  if (mapping.kind === "color") {
    const color = ${z}.string().refine((v) => v === "" || ${normalizeHexColor}(v) !== null, "Write the color as #RRGGBB");
    return field.isRequired ? color.refine((v) => v !== "", "is required") : color;
  }
  let list = ${z}.array(${z}.string());
  if (!mapping.multiple && field.isRequired) list = list.min(1, "is required");
  if (mapping.multiple && field.isRequired && !field.hasDefault) list = list.min(1, "needs at least one file");
  if (mapping.multiple && mapping.maxItems !== null) list = list.max(mapping.maxItems, \`holds at most \${mapping.maxItems} files\`);
  return list;
}

/** Mapped fields by field name; empty for a form with standard controls only. */
export type FormFieldMappings = Record<string, ${FieldMapping}>;

/** A mapped field's form value from what the record holds: a file field's references as a list
 *  (at most one for a single field, whose path is read literally), a color field's text or "".
 *  \`coerceFormValues\` turns it back into the stored shape, so an untouched field round-trips. */
export function mappedFieldDefault(mapping: ${FieldMapping}, stored: unknown): string[] | string {
  if (mapping.kind === "color") return typeof stored === "string" ? stored : "";
  const references = ${readFileReferences}(stored, mapping.multiple);
  return mapping.multiple ? references : references.slice(0, 1);
}

/** Validation-only Zod schema keyed by \`formKey\`. Required fields with a DB default, and booleans,
 *  are never required client-side — matches the leniency DynamicForm always had ("leave for server
 *  to catch"). Submission coercion is a separate step, see \`coerceFormValues\`. */
export function buildFormSchema(fields: Schema.Field[], enums: Schema.EnumType[], mappings: FormFieldMappings = {}) {
  const shape: Record<string, ${z}.ZodTypeAny> = {};

  for (const field of editableFields(fields)) {
    const key = formKey(field);
    const mapping = field.isRelation ? undefined : mappings[field.name];
    if (mapping) {
      shape[key] = mappedFieldSchema(field, mapping);
      continue;
    }

    if (field.type === "Boolean") {
      shape[key] = ${z}.boolean();
      continue;
    }

    const enumValues = ${getEnumValues}(field, enums);
    let base: ${z}.ZodTypeAny;
    if (enumValues && enumValues.length > 0) {
      base = ${z}.enum(enumValues as [string, ...string[]]);
    } else if (field.type === "Int") {
      base = ${z}.coerce.number().int();
    } else if (field.type === "Float" || field.type === "Decimal") {
      base = ${z}.coerce.number();
    } else if (field.type === "DateTime") {
      base = ${z}.string().refine((v) => !Number.isNaN(new Date(v).getTime()), "Invalid date");
    } else {
      base = ${z}.string();
    }

    const required = field.isRequired && !field.hasDefault;
    const withEmpty = ${z}.preprocess(emptyToUndefined, base);
    shape[key] = required ? withEmpty : withEmpty.optional();
  }

  return ${z}.object(shape);
}

/** Builds the payload actually sent to the API — same per-type coercion the server has always
 *  expected (parseInt/parseFloat/ISO datetime/boolean), skipping unset optional fields. A mapped
 *  field is always sent, so clearing it reaches the server: null for an empty single file or
 *  color, the ordered list for a multiple field. */
export function coerceFormValues(fields: Schema.Field[], values: Record<string, unknown>, mappings: FormFieldMappings = {}): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const field of editableFields(fields)) {
    const key = formKey(field);
    const val = values[key];
    const mapping = field.isRelation ? undefined : mappings[field.name];
    if (mapping) {
      if (mapping.kind === "color") data[key] = val === "" || val === undefined ? null : val;
      else {
        const list = Array.isArray(val) ? (val as string[]) : [];
        data[key] = mapping.multiple ? list : (list[0] ?? null);
      }
      continue;
    }
    if (val === undefined || val === "") continue;
    if (field.type === "Int") data[key] = parseInt(String(val), 10);
    else if (field.type === "Float" || field.type === "Decimal") data[key] = parseFloat(String(val));
    else if (field.type === "Boolean") data[key] = val === true || val === "true";
    else if (field.type === "DateTime") data[key] = new Date(String(val)).toISOString();
    else data[key] = val;
  }
  return data;
}
`;

export default writeBuildFormSchema;
