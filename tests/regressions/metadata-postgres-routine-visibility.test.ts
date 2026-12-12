/**
 * PostgreSQL routine definitions enter the panel's snapshot only when the panel's database role may
 * see them, by the rule information_schema.routines applies: a routine is listed when the role owns
 * it (or belongs to the owning role) or may execute it, and its definition only when the role owns
 * it. Collection is scoped to the schemas of the panel connection's search path. A withheld
 * definition is reported as such, never as an empty body.
 *
 * tests/postgres-catalog/ checks the same rule against a real server with a least-privilege role.
 */
import { CATALOG_QUERIES, normalizeCatalog } from "../../src/metadata/catalog";

const routineSql = CATALOG_QUERIES.postgresql.routines.sql.join("\n");

test("collection is scoped to the search path and to routines the role may see", () => {
  expect(routineSql).toContain("n.nspname = ANY (pg_catalog.current_schemas(false))");
  expect(routineSql).toMatch(/pg_catalog\.pg_has_role\(p\.proowner, 'USAGE'\) OR pg_catalog\.has_function_privilege\(p\.oid, 'EXECUTE'\)/);
});

test("a definition is read only for routines the role owns", () => {
  expect(routineSql).toMatch(/WHEN p\.prokind IN \('a', 'w'\) OR NOT pg_catalog\.pg_has_role\(p\.proowner, 'USAGE'\) THEN NULL/);
});

test("a withheld definition is reported as inaccessible", () => {
  const routine = (name: string, visible: boolean) => ({
    schema_name: "public",
    routine_name: name,
    kind: "f",
    identity_arguments: "",
    argument_names: "[]",
    argument_modes: "[]",
    argument_types: "[]",
    returns: "integer",
    language: "sql",
    definition: visible ? `CREATE FUNCTION public.${name}() ...` : null,
    definition_visible: visible,
  });
  const result = normalizeCatalog("postgresql", {
    searchPath: { rows: [{ schemas: '["public"]' }] },
    columns: { rows: [] },
    constraints: { rows: [] },
    indexes: { rows: [] },
    routines: { rows: [routine("mine", true), routine("shared", false)] },
  });
  if (!result.ok) throw new Error(result.error);
  expect(result.catalog.routines!.map((r) => [r.name, r.definition !== null])).toEqual([
    ["mine", true],
    ["shared", false],
  ]);
  // Views have their own unavailable entries; this regression is about routines.
  expect(result.catalog.unavailable.filter((entry) => entry.section.startsWith("routine"))).toEqual([
    {
      section: "routine-definitions",
      kind: "inaccessible",
      reason: expect.stringContaining("only to its owner"),
    },
  ]);
});
