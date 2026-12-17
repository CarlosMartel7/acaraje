import { code } from "ts-poet";

export default function writeSeedDependencyOrder() {
  return code`
/** Required foreign keys determine whether an automatic seed order exists.
 * Prefer optional targets first when they don't block that order. */
export function seedDependencyOrder(schema: Schema.SchemaData, available = new Set<string>()) {
  const models = new Map(schema.models.map((model) => [model.name, model]));
  const dependencies = new Map(schema.models.map((model) => [
    model.name, { required: new Set<string>(), optional: new Set<string>() },
  ]));

  for (const relation of schema.relations) {
    const source = models.get(relation.from);
    const field = source?.fields.find((candidate) => candidate.name === relation.fromField);
    if (!source || !field?.isRelation || field.isList || !field.relationFields?.length || !models.has(relation.to)) continue;
    const localColumns = relation.columnPairs?.map((pair) => pair.from) ?? field.relationFields;
    const required = field.isRequired && localColumns.every((name) =>
      source.fields.find((column) => column.name === name)?.isRequired ?? true,
    );
    dependencies.get(source.name)![required ? "required" : "optional"].add(relation.to);
  }

  const pending = new Set(models.keys());
  const ordered: string[] = [];
  while (pending.size > 0) {
    let ready = [...pending].filter((name) => [...dependencies.get(name)!.required].every((target) => !pending.has(target)));
    // Existing records can break a cycle even when none of its models ran yet.
    if (!ready.length && available.size) {
      ready = [...pending].filter(name => [...dependencies.get(name)!.required].every(target => !pending.has(target) || available.has(target)));
    }
    if (!ready.length) break;
    const next = ready.find((name) => [...dependencies.get(name)!.optional].every((target) => target === name || !pending.has(target)))
      ?? ready[0];
    ordered.push(next);
    pending.delete(next);
  }
  return { ordered, blocked: [...pending], dependencies };
}
`;
}
