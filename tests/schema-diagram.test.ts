/**
 * The Models diagram's mapping (lib/schema-diagram.ts): every model and every table only the
 * database has becomes a card with all its columns; every relation and every foreign key only the
 * database has becomes one edge. Edges link columns only when the metadata pairs them, keep a
 * composite key's pairs together and in key order, and fall back to linking the cards when the
 * column mapping is unavailable. Provenance comes from the key's comparison with the catalog.
 */
import fs from "fs";
import os from "os";
import path from "path";

import { normalizeCatalog } from "../src/metadata/catalog";
import { verifiedSet } from "../src/metadata/snapshot";
import { prismaParser } from "../src/steps/prisma-parser";
import { sqlParser } from "../src/steps/sql-parser";
import { generateComponents } from "../src/steps/generate-components";
import { generateRestOfApi } from "../src/steps/generate-rest-of-api";
import writeParsedSchema from "../templates/lib/parsed-schema";
import { loadGeneratedModule } from "./helpers/generated-module";

jest.setTimeout(60000);

const tmpDirs: string[] = [];
afterAll(() => tmpDirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true })));

function tmp(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `acaraje-diagram-${label}-`));
  tmpDirs.push(dir);
  return dir;
}

function parse(kind: "prisma" | "sql", text: string): PrismaSchema.ParsedSchema {
  const file = path.join(tmp("schema"), kind === "prisma" ? "schema.prisma" : "schema.sql");
  fs.writeFileSync(file, text);
  return kind === "prisma" ? prismaParser(file) : sqlParser(file, "PostgreSql");
}

/** A panel with the Schemas and Relations endpoints and lib/schema-diagram.ts, as init writes them. */
function panel(schema: PrismaSchema.ParsedSchema, metadata?: SchemaMetadata.Snapshot): string {
  const dir = tmp("panel");
  generateRestOfApi("rest", dir);
  generateComponents("Acaraje", "rest", dir);
  fs.writeFileSync(path.join(dir, "lib", "parsed-schema.ts"), writeParsedSchema(schema, metadata).toString());
  return dir;
}

/** What the two protected endpoints serve, the way the diagram receives them. */
async function responses(dir: string): Promise<{ schemas: Schema.SchemasResponse; relations: Relations.RelationsData }> {
  const json = (body: unknown) => ({ body });
  const route = loadGeneratedModule(dir, "app/api/schemas/route.ts", { "next/server": { NextResponse: { json } } });
  const schemas = (await route.GET()).body;
  const relations = loadGeneratedModule(dir, "lib/schema-metadata.ts").relationsData();
  // Through JSON, as the browser gets them.
  return JSON.parse(JSON.stringify({ schemas, relations }));
}

const diagramOf = (dir: string, schemas: Schema.SchemasResponse, relations: Relations.RelationsData): SchemaDiagram.Diagram =>
  loadGeneratedModule(dir, "lib/schema-diagram.ts").schemaDiagram(schemas, relations);

const PRISMA = `
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Tenant {
  id        Int        @id
  customers Customer[]
}

model Customer {
  tenantId Int
  id       Int
  tenant   Tenant  @relation(fields: [tenantId], references: [id])
  orders   Order[]

  @@id([tenantId, id])
}

model Order {
  id         Int      @id
  tenantId   Int      @map("tenant_id")
  customerId Int      @map("customer_id")
  note       String?
  customer   Customer @relation(fields: [tenantId, customerId], references: [tenantId, id])
}

model Employee {
  id        Int        @id
  managerId Int?
  manager   Employee?  @relation("Management", fields: [managerId], references: [id])
  reports   Employee[] @relation("Management")
}

model Tag {
  id    Int    @id
  label String
}
`;

describe("a Prisma schema the catalog hasn't verified", () => {
  const schema = parse("prisma", PRISMA);
  const dir = panel(schema);

  test("every model is a card, isolated ones included, with all its columns, keys and nullability", async () => {
    const { schemas, relations } = await responses(dir);
    const { cards } = diagramOf(dir, schemas, relations);
    expect(cards.map((card) => card.id)).toEqual(["model:Tenant", "model:Customer", "model:Order", "model:Employee", "model:Tag"]);
    const order = cards.find((card) => card.id === "model:Order")!;
    expect(order).toMatchObject({ model: "Order", table: "Order", title: "Order", status: "unverified" });
    expect(order.columns).toEqual([
      { name: "id", type: "Int", nullable: false, primaryKey: true, foreignKey: false },
      { name: "tenant_id", type: "Int", nullable: false, primaryKey: false, foreignKey: true },
      { name: "customer_id", type: "Int", nullable: false, primaryKey: false, foreignKey: true },
      { name: "note", type: "String", nullable: true, primaryKey: false, foreignKey: false },
    ]);
    expect(cards.find((card) => card.id === "model:Customer")!.columns.filter((c) => c.primaryKey).map((c) => c.name)).toEqual(["tenantId", "id"]);
    expect(cards.find((card) => card.id === "model:Tag")!.columns.map((c) => c.name)).toEqual(["id", "label"]);
  });

  test("a composite key is one edge with its column pairs in key order", async () => {
    const { schemas, relations } = await responses(dir);
    const edge = diagramOf(dir, schemas, relations).edges.find((e) => e.id === "relation:Order.customer")!;
    expect(edge).toEqual({
      id: "relation:Order.customer",
      source: "model:Order",
      target: "model:Customer",
      pairs: [
        { from: "tenant_id", to: "tenantId" },
        { from: "customer_id", to: "id" },
      ],
      precision: "columns",
      provenance: "unverified",
      status: "unverified",
      differences: [],
      name: null,
      label: "Order.customer",
      type: expect.any(String),
    });
  });

  test("a self-relation links two columns of the same card", async () => {
    const { schemas, relations } = await responses(dir);
    const edge = diagramOf(dir, schemas, relations).edges.find((e) => e.id === "relation:Employee.manager")!;
    expect(edge).toMatchObject({ source: "model:Employee", target: "model:Employee", pairs: [{ from: "managerId", to: "id" }], precision: "columns" });
  });

  test("one edge per relation: back-relations draw nothing more", async () => {
    const { schemas, relations } = await responses(dir);
    expect(diagramOf(dir, schemas, relations).edges.map((e) => e.id)).toEqual(["relation:Customer.tenant", "relation:Order.customer", "relation:Employee.manager"]);
  });

  test("links only the cards when the column mapping is unavailable or names a column no card has", async () => {
    const { schemas, relations } = await responses(dir);
    const unpaired = relations.relations.map((r) => (r.fromField === "customer" ? { ...r, columnPairs: [] } : r));
    const unknownColumn = relations.relations.map((r) => (r.fromField === "tenant" ? { ...r, columnPairs: [{ from: "tenantId", to: "missing" }] } : r));
    const fallback = (list: Relations.RelationMetadata[], id: string) =>
      diagramOf(dir, schemas, { ...relations, relations: list }).edges.find((e) => e.id === id)!;
    expect(fallback(unpaired, "relation:Order.customer")).toMatchObject({ source: "model:Order", target: "model:Customer", pairs: [], precision: "tables" });
    expect(fallback(unknownColumn, "relation:Customer.tenant")).toMatchObject({ pairs: [], precision: "tables" });
  });

  test("a key that names no referenced columns references the target's primary key", async () => {
    const { schemas, relations } = await responses(dir);
    const list = relations.relations.map((r) => (r.fromField === "customer" ? { ...r, columnPairs: r.columnPairs.map((p) => ({ ...p, to: "" })) } : r));
    const edge = diagramOf(dir, schemas, { ...relations, relations: list }).edges.find((e) => e.id === "relation:Order.customer")!;
    expect(edge.pairs).toEqual([
      { from: "tenant_id", to: "tenantId" },
      { from: "customer_id", to: "id" },
    ]);
  });

  test("a model the snapshot has no table for shows its scalar fields", async () => {
    const { schemas, relations } = await responses(dir);
    const withoutTables = { ...schemas, metadata: { ...schemas.metadata, tables: schemas.metadata.tables.filter((t) => t.model !== "Order") } };
    const { cards, edges } = diagramOf(dir, withoutTables, relations);
    expect(cards.map((card) => card.id)).toContain("model:Order");
    expect(cards.find((card) => card.id === "model:Order")).toEqual({
      id: "model:Order",
      model: "Order",
      table: null,
      schema: null,
      title: "Order",
      status: null,
      columns: [
        { name: "id", type: "Int", nullable: false, primaryKey: true, foreignKey: false },
        { name: "tenantId", type: "Int", nullable: false, primaryKey: false, foreignKey: true },
        { name: "customerId", type: "Int", nullable: false, primaryKey: false, foreignKey: true },
        { name: "note", type: "String", nullable: true, primaryKey: false, foreignKey: false },
      ],
    });
    // Its key's database columns aren't on the card, so the edge links the cards only.
    expect(edges.find((e) => e.id === "relation:Order.customer")).toMatchObject({ precision: "tables", pairs: [] });
  });

  test("the same input always gives the same diagram", async () => {
    const { schemas, relations } = await responses(dir);
    expect(diagramOf(dir, schemas, relations)).toEqual(diagramOf(dir, JSON.parse(JSON.stringify(schemas)), JSON.parse(JSON.stringify(relations))));
  });
});

describe("a SQL schema verified against the catalog", () => {
  const SQL = `
CREATE TABLE customers (
  tenant_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, id)
);
CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers (tenant_id, id) ON DELETE CASCADE
);
CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL
);
`;
  const schema = parse("sql", SQL);
  const row = (table: string, name: string) => ({ schema_name: "public", table_name: table, column_name: name, data_type: "integer", nullable: false, default_value: null, generated: null, is_identity: false });
  const constraint = (table: string, name: string, kind: "p" | "f", columns: string[], ref?: { table: string; columns: string[]; onDelete: string }) => ({
    schema_name: "public",
    table_name: table,
    constraint_name: name,
    kind,
    columns,
    definition: "",
    ref_schema: ref ? "public" : null,
    ref_table: ref?.table ?? null,
    ref_columns: ref?.columns ?? null,
    on_delete: ref?.onDelete ?? null,
    on_update: ref ? "a" : null,
  });
  const catalog = normalizeCatalog("postgresql", {
    searchPath: { rows: [{ schemas: JSON.stringify(["public"]) }] },
    columns: {
      rows: [
        row("customers", "tenant_id"),
        row("customers", "id"),
        row("orders", "id"),
        row("orders", "tenant_id"),
        row("orders", "customer_id"),
        row("audit", "id"),
        row("audit", "order_id"),
        row("legacy_events", "id"),
        row("legacy_events", "audit_id"),
      ],
    },
    constraints: {
      rows: [
        constraint("customers", "customers_pkey", "p", ["tenant_id", "id"]),
        constraint("orders", "orders_pkey", "p", ["id"]),
        constraint("orders", "orders_customer_fkey", "f", ["tenant_id", "customer_id"], { table: "customers", columns: ["tenant_id", "id"], onDelete: "r" }),
        constraint("audit", "audit_pkey", "p", ["id"]),
        constraint("audit", "audit_order_fkey", "f", ["order_id"], { table: "orders", columns: ["id"], onDelete: "c" }),
        constraint("legacy_events", "legacy_events_pkey", "p", ["id"]),
        constraint("legacy_events", "legacy_events_audit_fkey", "f", ["audit_id"], { table: "audit", columns: ["id"], onDelete: "c" }),
      ],
    },
    indexes: { rows: [] },
    routines: { rows: [] },
  });

  test("the catalog fixture normalizes", () => {
    expect(catalog.ok).toBe(true);
  });

  const set = catalog.ok ? verifiedSet({ orm: "pure-sql", schema, fullSchema: schema }, catalog.catalog, { now: new Date("2026-12-07T12:00:00.000Z") }) : null;

  test("a key the database has differently is verified, with its differences", async () => {
    const dir = panel(schema, set!.schemaMetadata);
    const { schemas, relations } = await responses(dir);
    const edge = diagramOf(dir, schemas, relations).edges.find((e) => e.source === "model:orders")!;
    expect(edge).toMatchObject({
      target: "model:customers",
      pairs: [
        { from: "tenant_id", to: "tenant_id" },
        { from: "customer_id", to: "id" },
      ],
      precision: "columns",
      provenance: "verified",
      status: "differs",
      differences: ["onDelete"],
      name: "orders_customer_fkey",
    });
  });

  test("a table only the database has is a card, and keys only the database has are verified edges", async () => {
    const dir = panel(schema, set!.schemaMetadata);
    const { schemas, relations } = await responses(dir);
    const { cards, edges } = diagramOf(dir, schemas, relations);
    expect(cards.map((card) => card.id)).toEqual(["model:customers", "model:orders", "model:audit", "table:public.legacy_events"]);
    expect(cards[3]).toMatchObject({ model: null, table: "legacy_events", title: "legacy_events", status: "verified-only" });
    expect(edges.filter((e) => e.id.startsWith("database-key:")).map(({ source, target, pairs, provenance, status, type }) => ({ source, target, pairs, provenance, status, type }))).toEqual([
      { source: "model:audit", target: "model:orders", pairs: [{ from: "order_id", to: "id" }], provenance: "verified", status: "verified-only", type: null },
      { source: "table:public.legacy_events", target: "model:audit", pairs: [{ from: "audit_id", to: "id" }], provenance: "verified", status: "verified-only", type: null },
    ]);
  });
});

// Type-checked with every generated panel in tests/generated-panel-typecheck.test.ts.
test("lib/schema-diagram.ts reads nothing but its arguments", () => {
  const dir = panel(parse("prisma", PRISMA));
  const text = fs.readFileSync(path.join(dir, "lib", "schema-diagram.ts"), "utf-8");
  expect(text).not.toMatch(/^import /m);
});

describe("the automatic layout", () => {
  const dir = panel(parse("prisma", PRISMA));
  const lib = loadGeneratedModule(dir, "lib/schema-diagram-layout.ts");
  type Position = { x: number; y: number };

  async function laidOut() {
    const { schemas, relations } = await responses(dir);
    const diagram = diagramOf(dir, schemas, relations);
    return { diagram, positions: lib.layoutDiagram(diagram) as Map<string, Position> };
  }

  const box = (card: SchemaDiagram.Card, at: Position) => ({ left: at.x, top: at.y, right: at.x + lib.CARD_WIDTH, bottom: at.y + lib.cardHeight(card) });

  test("places every card, isolated ones included, without overlaps", async () => {
    const { diagram, positions } = await laidOut();
    expect([...positions.keys()].sort()).toEqual(diagram.cards.map((card) => card.id).sort());
    const boxes = diagram.cards.map((card) => box(card, positions.get(card.id)!));
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
      }
    }
  });

  test("puts referenced cards to the left of the cards that reference them, and isolated cards below", async () => {
    const { diagram, positions } = await laidOut();
    const at = (id: string) => positions.get(id)!;
    expect(at("model:Tenant").x).toBeLessThan(at("model:Customer").x);
    expect(at("model:Customer").x).toBeLessThan(at("model:Order").x);
    const linkedBottom = Math.max(
      ...diagram.cards.filter((card) => card.id !== "model:Tag").map((card) => box(card, at(card.id)).bottom),
    );
    expect(at("model:Tag").y).toBeGreaterThan(linkedBottom);
  });

  test("sizes each card by its column count", async () => {
    const { diagram } = await laidOut();
    const order = diagram.cards.find((card) => card.id === "model:Order")!;
    expect(lib.cardHeight(order)).toBe(lib.CARD_HEADER_HEIGHT + 4 * lib.CARD_ROW_HEIGHT + lib.CARD_PADDING);
  });

  test("the same diagram always gets the same positions", async () => {
    const first = await laidOut();
    const second = await laidOut();
    expect([...second.positions.entries()]).toEqual([...first.positions.entries()]);
  });

  test("lays out a large schema with every card placed and none overlapping", () => {
    // 200 tables of 12 columns: chains, fan-ins, self-relations, composite keys and 40 isolated tables.
    const cards: SchemaDiagram.Card[] = Array.from({ length: 200 }, (_, i) => ({
      id: "model:T" + i, model: "T" + i, table: "t" + i, schema: null, title: "T" + i, status: null,
      columns: Array.from({ length: 12 }, (_, c) => ({ name: "c" + c, type: "int", nullable: false, primaryKey: c === 0, foreignKey: c > 0 && c < 3 })),
    }));
    const edge = (id: string, source: number, target: number, pairs: number): SchemaDiagram.Edge => ({
      id, source: "model:T" + source, target: "model:T" + target,
      pairs: Array.from({ length: pairs }, (_, p) => ({ from: "c" + (p + 1), to: "c" + p })),
      precision: "columns", provenance: "verified", status: "match", differences: [], name: null, label: id, type: null,
    });
    const edges = [
      ...Array.from({ length: 159 }, (_, i) => edge("chain" + i, i + 1, Math.floor(i / 3), i % 5 === 0 ? 2 : 1)),
      ...Array.from({ length: 20 }, (_, i) => edge("self" + i, i * 7, i * 7, 1)),
    ];
    const diagram = { cards, edges };
    const started = Date.now();
    const positions: Map<string, Position> = lib.layoutDiagram(diagram);
    expect(Date.now() - started).toBeLessThan(10000);
    expect(positions.size).toBe(200);
    const boxes = cards.map((card) => box(card, positions.get(card.id)!)).sort((a, b) => a.left - b.left);
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        if (b.left >= a.right) break;
        expect(a.bottom <= b.top || b.bottom <= a.top).toBe(true);
      }
    }
  });

  test("a schema of only isolated tables is a grid", () => {
    const card = (i: number): SchemaDiagram.Card => ({ id: "model:M" + i, model: "M" + i, table: "m" + i, schema: null, title: "M" + i, status: null, columns: [] });
    const positions: Map<string, Position> = lib.layoutDiagram({ cards: Array.from({ length: 6 }, (_, i) => card(i)), edges: [] });
    const step = lib.CARD_WIDTH + 48;
    expect([...positions.values()].map(({ x, y }) => [x / step, y > 0 ? 1 : 0])).toEqual([
      [0, 0], [1, 0], [2, 0], [3, 0],
      [0, 1], [1, 1],
    ]);
  });
});

describe("the Models diagram", () => {
  const dir = panel(parse("prisma", PRISMA));
  const read = (file: string) => fs.readFileSync(path.join(dir, "components", "routes", "schemas", file), "utf-8");
  // The components' third-party modules aren't installed in the CLI; only flowEdges is called.
  const stubs = {
    "@xyflow/react/dist/style.css": {},
    "@xyflow/react": { MarkerType: { ArrowClosed: "arrowclosed" }, Position: { Left: "left", Right: "right" } },
    react: {},
    "lucide-react": {},
    "@/lib/utils": {},
    "next/link": {},
    "@/components/ui/button": {},
    "@/components/ui/card": {},
    "@/components/ui/skeleton": {},
    "@/query/hooks/use-relations": {},
  };
  const view = () => loadGeneratedModule(dir, "components/routes/schemas/diagram.tsx", stubs);

  async function flow(change?: (relations: Relations.RelationsData) => Relations.RelationsData) {
    const { schemas, relations } = await responses(dir);
    const diagram = diagramOf(dir, schemas, change ? change(relations) : relations);
    const positions = loadGeneratedModule(dir, "lib/schema-diagram-layout.ts").layoutDiagram(diagram);
    return view().flowEdges(diagram, positions) as { id: string; source: string; target: string; sourceHandle: string; targetHandle: string; label?: string; data: { relationship: SchemaDiagram.Edge } }[];
  }

  test("a composite key draws one line per column pair, all carrying the one relationship", async () => {
    const lines = (await flow()).filter((e) => e.data.relationship.id === "relation:Order.customer");
    // Order references Customer, which is laid out to its left: lines leave Order's left side.
    expect(lines.map(({ id, sourceHandle, targetHandle }) => ({ id, sourceHandle, targetHandle }))).toEqual([
      { id: "relation:Order.customer#0", sourceHandle: "column:tenant_id:source:left", targetHandle: "column:tenantId:target:right" },
      { id: "relation:Order.customer#1", sourceHandle: "column:customer_id:source:left", targetHandle: "column:id:target:right" },
    ]);
  });

  test("a self-relation loops on the card's right side", async () => {
    const [line] = (await flow()).filter((e) => e.data.relationship.id === "relation:Employee.manager");
    expect(line).toMatchObject({ source: "model:Employee", target: "model:Employee", sourceHandle: "column:managerId:source:right", targetHandle: "column:id:target:right" });
  });

  test("a relationship without a column mapping links the card headers, and says so", async () => {
    const lines = await flow((relations) => ({ ...relations, relations: relations.relations.map((r) => (r.fromField === "customer" ? { ...r, columnPairs: [] } : r)) }));
    expect(lines.filter((e) => e.data.relationship.id === "relation:Order.customer")).toEqual([
      expect.objectContaining({ id: "relation:Order.customer", sourceHandle: "card:source:left", targetHandle: "card:target:right", label: "column mapping unavailable" }),
    ]);
  });

  test("every column and every card header has handles on both sides", () => {
    const card = read("diagram-card.tsx");
    expect(card).toContain("<Handles column={column.name} />");
    expect(card).toContain("<Handles column={null} />");
    expect(card).toContain('(["source", "target"] as const)');
    expect(card).toContain('(["left", "right"] as const)');
  });

  test("Models switches between List and Diagram, and the diagram fits the whole schema on opening", () => {
    const index = read("index.tsx");
    expect(index).toContain('<TabsTrigger value="list"');
    expect(index).toContain('<TabsTrigger value="diagram"');
    expect(index).toContain('searchParams.get("view") === "diagram"');
    expect(index).toContain("<SchemaDiagramView schemas={data} />");
    const diagram = read("diagram.tsx");
    expect(diagram).toMatch(/\n\s+fitView\n/);
    expect(diagram).toContain('import "@xyflow/react/dist/style.css";');
  });

  test("the diagram is drawn from the Schemas and Relations responses only", () => {
    const imports = [read("diagram.tsx"), read("diagram-card.tsx")].join("\n").match(/^import .*$/gm)!.join("\n");
    expect(imports).not.toMatch(/@\/lib\/(db|prisma|parsed-schema|parsed-routines)|acaraje-catalog|fetch\(/);
    expect(read("diagram.tsx")).toContain("useRelations()");
  });

  describe("selection and provenance", () => {
    async function setup() {
      const { schemas, relations } = await responses(dir);
      const diagram = diagramOf(dir, schemas, relations);
      const positions = loadGeneratedModule(dir, "lib/schema-diagram-layout.ts").layoutDiagram(diagram);
      return { diagram, positions, lib: view() };
    }
    type Line = { id: string; style: { strokeDasharray?: string; opacity: number; stroke?: string }; data: { relationship: SchemaDiagram.Edge } };

    test("selecting a card emphasises it, the cards it links to and the linked columns, and keeps every card", async () => {
      const { diagram, lib } = await setup();
      const emphasis = lib.emphasisOf(diagram, { kind: "card", id: "model:Customer" });
      expect([...emphasis.cards].sort()).toEqual(["model:Customer", "model:Order", "model:Tenant"]);
      expect([...emphasis.relationships].sort()).toEqual(["relation:Customer.tenant", "relation:Order.customer"]);
      expect([...emphasis.columns.get("model:Customer")].sort()).toEqual(["id", "tenantId"]);
      expect([...emphasis.columns.get("model:Order")]).toEqual(["tenant_id", "customer_id"]);
      // Emphasis never removes anything: every card and every line is still drawn.
      expect(diagram.cards).toHaveLength(5);
    });

    test("selecting one line of a composite key selects the whole relationship", async () => {
      const { diagram, positions, lib } = await setup();
      const emphasis = lib.emphasisOf(diagram, { kind: "relationship", id: "relation:Order.customer" });
      const lines: Line[] = lib.flowEdges(diagram, positions, emphasis);
      expect(lines).toHaveLength(4);
      const emphasised = lines.filter((line) => line.style.opacity === 1).map((line) => line.id);
      expect(emphasised).toEqual(["relation:Order.customer#0", "relation:Order.customer#1"]);
      expect(lines.filter((line) => line.style.opacity < 1).map((line) => line.id)).toEqual(["relation:Customer.tenant#0", "relation:Employee.manager#0"]);
      expect([...emphasis.cards].sort()).toEqual(["model:Customer", "model:Order"]);
    });

    test("verified keys are solid lines, unverified ones dashed", async () => {
      const { diagram, positions, lib } = await setup();
      const verified = { ...diagram, edges: diagram.edges.map((e: SchemaDiagram.Edge) => (e.id === "relation:Order.customer" ? { ...e, provenance: "verified", status: "match" } : e)) };
      const lines: Line[] = lib.flowEdges(verified, positions);
      expect(lines.filter((l) => l.data.relationship.id === "relation:Order.customer").map((l) => l.style.strokeDasharray)).toEqual([undefined, undefined]);
      expect(lines.filter((l) => l.data.relationship.id === "relation:Customer.tenant").map((l) => l.style.strokeDasharray)).toEqual(["6 4"]);
    });

    test("the selection states the provenance in words, and a legend explains the line styles", () => {
      const diagram = read("diagram.tsx");
      for (const words of [
        "Verified: the database has this foreign key as the schema declares it.",
        "Unverified: declared in the schema; the database catalog hasn't confirmed it.",
        "Unverified: no foreign key in the schema or the database backs this relation.",
        "The column mapping is unavailable: only the two tables are known.",
      ]) expect(diagram).toContain(words);
      expect(diagram).toContain("<Legend />");
      expect(diagram).toContain("Open in List");
      expect(diagram).toContain("View in Relations");
    });

    test("Fit all refits the whole diagram, cards move for this view only, and reopening lays it out afresh", () => {
      const diagram = read("diagram.tsx");
      expect(diagram).toContain("Fit all");
      expect(diagram).toContain("fitView({ ...FIT_VIEW, duration: 300 })");
      expect(diagram).not.toContain("nodesDraggable={false}");
      // Positions start from the automatic layout and are kept nowhere but in the component's state.
      expect(diagram).toContain("useState(initialNodes)");
      expect(diagram).not.toMatch(/localStorage|sessionStorage|searchParams/);
    });
  });
});
