// Compares the schema a panel was generated from with the current source schema, and classifies
// every difference. The same two inputs always produce the same changes in the same order, for
// Prisma and raw SQL alike (both parsers produce a PrismaSchema.ParsedSchema).

export type Severity = "info" | "warning" | "error";

export type ChangeKind =
  | "provider-changed"
  | "enum-added"
  | "enum-removed"
  | "enum-changed"
  | "model-added"
  | "model-removed"
  | "possible-rename"
  | "field-added"
  | "field-removed"
  | "field-type-changed"
  | "field-changed"
  | "relation-added"
  | "relation-removed"
  | "relation-changed"
  | "unsupported";

export type SchemaChange = {
  kind: ChangeKind;
  severity: Severity;
  // What the change is about; `model` names the route it affects.
  model?: string;
  field?: string;
  enum?: string;
  message: string;
};

export type ChangeSet = {
  changes: SchemaChange[];
  addedModels: string[];
  removedModels: string[];
  // Models present before and after whose fields or relations changed.
  changedModels: string[];
  hasErrors: boolean;
};

type NormalizedField = Omit<PrismaSchema.PrismaField, "rawLine">;
type NormalizedModel = { name: string; mapName?: string; indexes: string[]; fields: NormalizedField[] };
type NormalizedRelation = PrismaSchema.PrismaRelation;

export type NormalizedSchema = {
  provider: string | null;
  models: NormalizedModel[];
  enums: PrismaSchema.PrismaEnum[];
  relations: NormalizedRelation[];
};

const byName = <T extends { name: string }>(a: T, b: T) => compareText(a.name, b.name);

// Code-unit order, not locale order, so results don't depend on the machine's locale.
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Drops what carries no schema meaning (the raw source text and line formatting) and sorts every
// collection, so two schemas that differ only in declaration order or whitespace compare equal.
export function normalizeSchema(schema: PrismaSchema.ParsedSchema): NormalizedSchema {
  return {
    provider: schema.datasource?.provider ?? null,
    models: schema.models
      .map((model) => ({
        name: model.name,
        ...(model.mapName ? { mapName: model.mapName } : {}),
        indexes: [...model.indexes].sort(compareText),
        fields: model.fields
          .map(({ rawLine: _rawLine, ...field }) => ({
            ...field,
            relationFields: field.relationFields ?? [],
            attributes: [...field.attributes].sort(compareText),
          }))
          .sort(byName),
      }))
      .sort(byName),
    enums: schema.enums.map((e) => ({ name: e.name, values: [...e.values] })).sort(byName),
    relations: schema.relations
      .map((relation) => ({ ...relation }))
      .sort((a, b) => compareText(relationKey(a), relationKey(b))),
  };
}

const relationKey = (relation: NormalizedRelation) => `${relation.from}.${relation.fromField}`;

// Prisma's virtual relation fields (`author User`) are covered by the relation changes; listing
// them as field changes too would report the same edit twice.
function isVirtualRelationField(field: NormalizedField, modelNames: Set<string>): boolean {
  return modelNames.has(field.type);
}

const typeLabel = (field: NormalizedField) => `${field.type}${field.isList ? "[]" : ""}${field.isRequired ? "" : "?"}`;

function fieldDetails(before: NormalizedField, after: NormalizedField): string[] {
  const details: string[] = [];
  const flag = (key: "isRequired" | "isId" | "isUnique" | "hasDefault", label: string) => {
    if (before[key] !== after[key]) details.push(`${after[key] ? "now" : "no longer"} ${label}`);
  };
  flag("isRequired", "required");
  flag("isId", "the id");
  flag("isUnique", "unique");
  flag("hasDefault", "defaulted");
  if (before.hasDefault && after.hasDefault && before.defaultValue !== after.defaultValue) {
    details.push(`default ${before.defaultValue} → ${after.defaultValue}`);
  }
  if (JSON.stringify(before.pseudoEnumValues ?? []) !== JSON.stringify(after.pseudoEnumValues ?? [])) {
    details.push("allowed values changed");
  }
  if (JSON.stringify(before.relationFields) !== JSON.stringify(after.relationFields)) {
    details.push("relation columns changed");
  }
  const otherAttributes = (field: NormalizedField) => JSON.stringify(field.attributes);
  if (details.length === 0 && otherAttributes(before) !== otherAttributes(after)) {
    details.push("attributes changed");
  }
  return details;
}

// Two fields "look alike" when only their name differs — the signal for a possible rename.
const fieldShape = (field: NormalizedField) =>
  JSON.stringify([field.type, field.isList, field.isRequired, field.isId, field.isUnique]);

const modelShape = (model: NormalizedModel, modelNames: Set<string>) =>
  JSON.stringify(
    model.fields
      .filter((field) => !isVirtualRelationField(field, modelNames))
      .map((field) => [field.name, fieldShape(field)]),
  );

// Pairs each removed item with the single added item of the same shape, and only when that added
// item matches no other removed one: a hint for the developer, never applied as a rename.
function uniquePairs<T>(removed: T[], added: T[], shape: (item: T) => string): [T, T][] {
  const pairs: [T, T][] = [];
  for (const before of removed) {
    const candidates = added.filter((after) => shape(after) === shape(before));
    if (candidates.length !== 1) continue;
    const rivals = removed.filter((other) => shape(other) === shape(candidates[0]));
    if (rivals.length === 1) pairs.push([before, candidates[0]]);
  }
  return pairs;
}

function diffEnums(previous: NormalizedSchema, current: NormalizedSchema): SchemaChange[] {
  const before = new Map(previous.enums.map((e) => [e.name, e]));
  const after = new Map(current.enums.map((e) => [e.name, e]));
  const changes: SchemaChange[] = [];
  for (const [name, e] of after) {
    const old = before.get(name);
    if (!old) {
      changes.push({ kind: "enum-added", severity: "info", enum: name, message: `Enum ${name} was added.` });
    } else if (JSON.stringify(old.values) !== JSON.stringify(e.values)) {
      const removed = old.values.filter((value) => !e.values.includes(value));
      changes.push({
        kind: "enum-changed",
        // Removing a value can leave existing records holding a value the panel no longer offers.
        severity: removed.length ? "warning" : "info",
        enum: name,
        message: `Enum ${name} values changed: ${old.values.join(", ")} → ${e.values.join(", ")}.`,
      });
    }
  }
  for (const name of before.keys()) {
    if (!after.has(name)) {
      changes.push({ kind: "enum-removed", severity: "warning", enum: name, message: `Enum ${name} was removed.` });
    }
  }
  return changes;
}

function diffFields(
  model: string,
  before: NormalizedModel,
  after: NormalizedModel,
  modelNames: { previous: Set<string>; current: Set<string> },
): SchemaChange[] {
  const oldFields = before.fields.filter((field) => !isVirtualRelationField(field, modelNames.previous));
  const newFields = after.fields.filter((field) => !isVirtualRelationField(field, modelNames.current));
  const oldByName = new Map(oldFields.map((field) => [field.name, field]));
  const newByName = new Map(newFields.map((field) => [field.name, field]));
  const changes: SchemaChange[] = [];

  const added = newFields.filter((field) => !oldByName.has(field.name));
  const removed = oldFields.filter((field) => !newByName.has(field.name));

  for (const field of added) {
    changes.push({ kind: "field-added", severity: "info", model, field: field.name, message: `${model}.${field.name} (${typeLabel(field)}) was added.` });
  }
  for (const field of removed) {
    changes.push({
      kind: "field-removed",
      severity: "warning",
      model,
      field: field.name,
      message: `${model}.${field.name} was removed; the generated forms, tables and filters drop it.`,
    });
  }
  for (const [old, renamed] of uniquePairs(removed, added, fieldShape)) {
    changes.push({
      kind: "possible-rename",
      severity: "warning",
      model,
      field: old.name,
      message: `${model}.${old.name} may have been renamed to ${model}.${renamed.name}; it is handled as a removal plus an addition.`,
    });
  }

  for (const field of newFields) {
    const old = oldByName.get(field.name);
    if (!old) continue;
    if (old.type !== field.type || old.isList !== field.isList) {
      changes.push({
        kind: "field-type-changed",
        severity: "warning",
        model,
        field: field.name,
        message: `${model}.${field.name} changed type: ${typeLabel(old)} → ${typeLabel(field)}; existing records may not convert.`,
      });
      continue;
    }
    const details = fieldDetails(old, field);
    if (details.length) {
      changes.push({ kind: "field-changed", severity: "info", model, field: field.name, message: `${model}.${field.name}: ${details.join(", ")}.` });
    }
  }
  return changes;
}

function diffRelations(previous: NormalizedSchema, current: NormalizedSchema): SchemaChange[] {
  const before = new Map(previous.relations.map((relation) => [relationKey(relation), relation]));
  const after = new Map(current.relations.map((relation) => [relationKey(relation), relation]));
  const changes: SchemaChange[] = [];
  const describe = (relation: NormalizedRelation) => `${relation.from}.${relation.fromField} → ${relation.to} (${relation.type})`;

  for (const [key, relation] of after) {
    const old = before.get(key);
    if (!old) {
      changes.push({ kind: "relation-added", severity: "warning", model: relation.from, field: relation.fromField, message: `Relation ${describe(relation)} was added.` });
    } else if (JSON.stringify(old) !== JSON.stringify(relation)) {
      changes.push({
        kind: "relation-changed",
        severity: "warning",
        model: relation.from,
        field: relation.fromField,
        message: `Relation ${describe(old)} is now ${describe(relation)}.`,
      });
    }
  }
  for (const [key, relation] of before) {
    if (!after.has(key)) {
      changes.push({ kind: "relation-removed", severity: "warning", model: relation.from, field: relation.fromField, message: `Relation ${describe(relation)} was removed.` });
    }
  }
  return changes;
}

// Constructs the generator can't represent safely. Only what is new or changed is checked, so a
// construct an earlier generation already accepted never blocks an unrelated update.
function unsupportedChanges(previous: NormalizedSchema, current: NormalizedSchema): SchemaChange[] {
  const changes: SchemaChange[] = [];

  if (previous.provider !== current.provider) {
    changes.push({
      kind: "provider-changed",
      severity: "error",
      message: `The database provider changed (${previous.provider ?? "none"} → ${current.provider ?? "none"}); regenerate the panel with \`acaraje init\` instead.`,
    });
  }

  const oldFields = new Map(previous.models.flatMap((model) => model.fields.map((field) => [`${model.name}.${field.name}`, JSON.stringify(field)])));
  for (const model of current.models) {
    for (const field of model.fields) {
      const key = `${model.name}.${field.name}`;
      // The parser keeps the argument in the type name: `Unsupported("geometry")`.
      if (/^Unsupported\b/.test(field.type) && oldFields.get(key) !== JSON.stringify(field)) {
        changes.push({
          kind: "unsupported",
          severity: "error",
          model: model.name,
          field: field.name,
          message: `${key} uses Prisma's Unsupported type, which the generated panel can't read or write.`,
        });
      }
    }
  }

  // Route folders are named after models, so two names differing only in case would collide on
  // case-insensitive filesystems.
  const seen = new Map<string, string>();
  const previousNames = new Set(previous.models.map((model) => model.name));
  for (const model of current.models) {
    const folded = model.name.toLowerCase();
    const other = seen.get(folded);
    if (other && !(previousNames.has(other) && previousNames.has(model.name))) {
      changes.push({
        kind: "unsupported",
        severity: "error",
        model: model.name,
        message: `Models ${other} and ${model.name} differ only in letter case, so their generated routes would collide.`,
      });
    }
    seen.set(folded, model.name);
  }
  return changes;
}

const KIND_ORDER: ChangeKind[] = [
  "provider-changed",
  "unsupported",
  "enum-added",
  "enum-removed",
  "enum-changed",
  "model-added",
  "model-removed",
  "possible-rename",
  "field-added",
  "field-removed",
  "field-type-changed",
  "field-changed",
  "relation-added",
  "relation-removed",
  "relation-changed",
];

function compareChanges(a: SchemaChange, b: SchemaChange): number {
  return (
    compareText(a.model ?? a.enum ?? "", b.model ?? b.enum ?? "") ||
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    compareText(a.field ?? "", b.field ?? "") ||
    compareText(a.message, b.message)
  );
}

export function diffSchemas(previousSchema: PrismaSchema.ParsedSchema, currentSchema: PrismaSchema.ParsedSchema): ChangeSet {
  const previous = normalizeSchema(previousSchema);
  const current = normalizeSchema(currentSchema);
  const modelNames = {
    previous: new Set(previous.models.map((model) => model.name)),
    current: new Set(current.models.map((model) => model.name)),
  };

  const changes: SchemaChange[] = [];
  const oldModels = new Map(previous.models.map((model) => [model.name, model]));
  const newModels = new Map(current.models.map((model) => [model.name, model]));

  const addedModels = current.models.filter((model) => !oldModels.has(model.name));
  const removedModels = previous.models.filter((model) => !newModels.has(model.name));

  for (const model of addedModels) {
    changes.push({ kind: "model-added", severity: "info", model: model.name, message: `Model ${model.name} was added.` });
  }
  for (const model of removedModels) {
    changes.push({ kind: "model-removed", severity: "warning", model: model.name, message: `Model ${model.name} was removed.` });
  }
  const shapeBefore = (model: NormalizedModel) => modelShape(model, modelNames.previous);
  const shapeAfter = (model: NormalizedModel) => modelShape(model, modelNames.current);
  for (const [old, renamed] of uniquePairs(removedModels, addedModels, (model) =>
    removedModels.includes(model) ? shapeBefore(model) : shapeAfter(model),
  )) {
    changes.push({
      kind: "possible-rename",
      severity: "warning",
      model: old.name,
      message: `Model ${old.name} may have been renamed to ${renamed.name}; it is handled as a removal plus an addition, never as a rename.`,
    });
  }

  // Structured declarations (model.table) also carry what the raw lists don't: standalone CREATE
  // INDEX and ALTER TABLE statements, inline referential actions, CHECKs. Snapshots written before
  // they were recorded have none, which is never a change.
  const declaredTable = (schema: PrismaSchema.ParsedSchema, name: string) => schema.models.find((model) => model.name === name)?.table;

  for (const [name, model] of newModels) {
    const old = oldModels.get(name);
    if (!old) continue;
    changes.push(...diffFields(name, old, model, modelNames));
    const before = declaredTable(previousSchema, name);
    const after = declaredTable(currentSchema, name);
    if (old.mapName !== model.mapName || JSON.stringify(old.indexes) !== JSON.stringify(model.indexes)) {
      changes.push({ kind: "field-changed", severity: "info", model: name, message: `Model ${name}'s table mapping or indexes changed.` });
    } else if (before && after && JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({ kind: "field-changed", severity: "info", model: name, message: `Model ${name}'s keys, constraints or indexes changed.` });
    }
  }

  changes.push(...diffEnums(previous, current), ...diffRelations(previous, current), ...unsupportedChanges(previous, current));
  changes.sort(compareChanges);

  const touched = new Set(
    changes
      .filter((change) => change.model && oldModels.has(change.model) && newModels.has(change.model))
      .map((change) => change.model!),
  );

  return {
    changes,
    addedModels: addedModels.map((model) => model.name),
    removedModels: removedModels.map((model) => model.name),
    changedModels: [...touched].sort(compareText),
    hasErrors: changes.some((change) => change.severity === "error"),
  };
}
