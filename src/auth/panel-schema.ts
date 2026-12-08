import { BETTER_AUTH_FIELDS, BetterAuthConfig, BetterAuthModel, DesignConfig, isBetterAuth } from "../shared/design-config";

// The schema the generic panel is generated from. In a Better Auth panel the four models mapped in
// AUTH.config.models (user, session, account and verification, defaults included) hold session
// tokens, password hashes and verification values: they belong to Better Auth's own endpoints and
// to `acaraje init`'s account setup, never to the generic record pages, CRUD APIs (REST or tRPC),
// relation lookups, stats or seeding. Both init and update-schema generate from this schema, so the
// panel's lib/parsed-schema.ts never lists those models and update-schema never brings them back.

export function authModelNames(auth: BetterAuthConfig): string[] {
  return (Object.keys(BETTER_AUTH_FIELDS) as BetterAuthModel[]).map((model) => auth.models[model].model);
}

export type PanelSchemaResult = { ok: true; schema: PrismaSchema.ParsedSchema } | { ok: false; issues: string[] };

// `schema` without the authentication models. Relations (and declared foreign keys) to or from them are dropped, so no business
// model gets a lookup into them: a Prisma relation field pointing at one disappears, and a foreign-key
// column referencing one (its Prisma scalar or its SQL column) stays as a plain field. A mapping that
// names a model the schema doesn't have can't be excluded, so it stops the caller instead.
export function withoutAuthModels(schema: PrismaSchema.ParsedSchema, auth: BetterAuthConfig): PanelSchemaResult {
  const names = authModelNames(auth);
  const present = new Set(schema.models.map((model) => model.name));
  const issues = (Object.keys(BETTER_AUTH_FIELDS) as BetterAuthModel[])
    .filter((model) => !present.has(auth.models[model].model))
    .map((model) => `AUTH.config.models.${model}.model: model "${auth.models[model].model}" was not found in the schema`);
  if (issues.length) return { ok: false, issues };

  const excluded = new Set(names);
  const pointsAtAuth = (model: string, field: string) =>
    schema.relations.some((relation) => relation.from === model && relation.fromField === field && excluded.has(relation.to));

  // Declared foreign keys name the database tables, which a model may @@map to another name.
  const excludedTables = new Set(
    schema.models.filter((model) => excluded.has(model.name)).map((model) => model.table?.name ?? model.mapName ?? model.name),
  );

  const models = schema.models
    .filter((model) => !excluded.has(model.name))
    .map((model) => ({
      ...model,
      ...(model.table
        ? { table: { ...model.table, foreignKeys: model.table.foreignKeys.filter((key) => !excludedTables.has(key.references.table)) } }
        : {}),
      fields: model.fields
        // A Prisma relation field is typed by the model it points at; it isn't a column.
        .filter((field) => !(field.isRelation && excluded.has(field.type)))
        .map((field) =>
          field.isRelation && pointsAtAuth(model.name, field.name)
            ? { ...field, isRelation: false, relationFields: [], attributes: field.attributes.filter((attribute) => attribute !== "FOREIGN KEY") }
            : field,
        ),
    }));

  return {
    ok: true,
    schema: {
      ...schema,
      models,
      relations: schema.relations.filter((relation) => !excluded.has(relation.from) && !excluded.has(relation.to)),
    },
  };
}

// The schema the generic panel is generated from, for any design: unchanged in the environment-based
// mode, without the authentication models in a Better Auth one.
export function panelSchema(schema: PrismaSchema.ParsedSchema, design: DesignConfig): PanelSchemaResult {
  return isBetterAuth(design) ? withoutAuthModels(schema, design.AUTH.config) : { ok: true, schema };
}
